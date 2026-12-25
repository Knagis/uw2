// The player chooses a hex on the map: the next step of a course, or a ship. The 13 x 12 hexes in view are the items of the picker of all menus, so 2 4 6 8 and the arrow keys move a cursor
// over them, and Enter takes one. Hexes without a mark do nothing.
//
// Option `battle_course_keys` gives the arrow keys (not 2 4 6 8) another meaning: for a course they sail, see course_key; for a ship they jump from one to the next, see ship_key.
import { g } from "../../gen/globals.ts";
import type { HexDirectionId, HexId } from "../../gen/ids.ts";
import { BATTLE_SIDES, BATTLE_VIEW_COLUMNS, BATTLE_VIEW_ROWS } from "../../gen/limits.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { Key } from "../../kl/input/kbd.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { imul16, irem16, s16, type u8, u16, udiv16, urem16 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { set_hit_rect } from "../ui/menu.ts";
import { with_looking } from "../ui/looking.ts";
import { CANCELLED, Grid, ui_grid_picker, watching_cursor } from "../ui/picker.ts";
import { battle_look_around, battle_panel_guard, battle_panel_show, battle_panel_shown } from "./map_view.ts";
import { own_keys, type OwnMeaning } from "../ui/shortcuts.ts";
import { battle_hex_distance, battle_hex_in_view, col_of, hex_at, Mark, marks, neighbour_of, row_of, turned } from "./hexes.ts";
import { hex_names } from "./hex_names.ts";
import { HALF_HEX, is_on_map } from "./map_pieces.ts";
import { WAYS } from "./sailing_points.ts";
import { active_enemies, ships_of_others, ships_to_order } from "./ship_marks.ts";
import { enemies_of, NO_SHIP, ships_of } from "./units.ts";

// ------------------------------------------------------------ the course that the player plots
/** Nothing is plotted yet: the course is only the hex where the flagship is. The cursor of every picker begins at the end of the course. */
export function begin_course(): void {
    const { pos, facing } = g.battle_cur_unit;
    g.battle_course_steps = 0;
    g.set_battle_course(0, pos);
    g.set_battle_course_facings(0, facing);
}

/** The hex where the course ends. */
export const course_end = (): HexId => g.battle_course(g.battle_course_steps);

// ------------------------------------------------------------ any hex in view
const HEX_SIZE = 32;

/** Says where the hexes in view are, for the cursor and the mouse. The odd columns lie half a hex lower. @addr 0000:B7DE */
export function battle_build_cell_hitboxes(): void {
    let item = 0;
    for (let row = 0; row < BATTLE_VIEW_ROWS; row++) {
        for (let col = 0; col < BATTLE_VIEW_COLUMNS; col++) {
            const lower = irem16(g.battle_view_col + col, 2) === 0 ? 0 : HALF_HEX;
            set_hit_rect(item++, s16(HEX_SIZE * col), s16(HEX_SIZE * row + lower), HEX_SIZE, HEX_SIZE);
        }
    }
    set_hit_rect(item, 0, 0, HEX_SIZE * BATTLE_VIEW_COLUMNS, HEX_SIZE * BATTLE_VIEW_ROWS + HALF_HEX);
}

/** The item of the picker that is this hex. It has to be in view. */
export const item_of = (hex: HexId): s16 => s16(imul16(s16(row_of(hex) - g.battle_view_row), BATTLE_VIEW_COLUMNS) + col_of(hex) - g.battle_view_col);
/** And the other way round. */
const hex_of = (item: u16): HexId => hex_at(s16(urem16(item, BATTLE_VIEW_COLUMNS) + g.battle_view_col), s16(udiv16(item, BATTLE_VIEW_COLUMNS) + g.battle_view_row));

/** What battle_pick_hex returns for Esc. */
const NO_HEX: HexId = 0xFFFF;

/**
 * Lets the player choose any hex in view. The cursor begins at `first`: in the original always where the course ends. Returns the hex, or NO_HEX. Option `look_around`: he can look around
 * meanwhile.
 * @addr 0000:B864
 */
export function battle_pick_hex(first: HexId = course_end()): HexId {
    g.menu_cursor = item_of(first);
    const item = itemLabels.during({ names: hex_names() }, () =>
        with_looking(battle_look_around, () => ui_grid_picker(BATTLE_VIEW_COLUMNS * BATTLE_VIEW_ROWS, BATTLE_VIEW_COLUMNS, Grid.cancellable | Grid.keep_cursor)));
    return item === CANCELLED ? NO_HEX : hex_of(item);
}

// ------------------------------------------------------------ the next step of a course
/** Can the player choose this hex now? Outside of the view there is nothing to choose. */
const is_choice = (col: s16, row: s16): boolean => battle_hex_in_view(col, row) !== 0 && (marks.get(hex_at(col, row)) & Mark.choice) !== 0;

/** Where the arrows sail: straight on, or 60° to one side; see WAYS. */
const COURSE_ARROWS: Readonly<Record<number, u8>> = { [Key.up]: 0, [Key.right]: 1, [Key.left]: 5 };
const NOTHING: OwnMeaning = { key: 0 };
const choose = (hex: HexId): OwnMeaning => ({ item: item_of(hex), key: Key.enter });

/**
 * Option `battle_course_keys`: Up is the next step straight on, Left and Right are the ones to the sides, Down takes the last one back, and Enter ends the course, as Esc does. All of them do what
 * the cursor would do. If 4 or another number key has moved the cursor away from the end of the course, Enter takes the hex where it is.
 */
function course_key(key: u8): OwnMeaning | undefined {
    const way = COURSE_ARROWS[key];
    const end = course_end();
    if (way !== undefined) {
        const [col, row] = neighbour_of(col_of(end), row_of(end), turned(g.battle_course_facings(g.battle_course_steps), way));
        return is_choice(col, row) ? choose(hex_at(col, row)) : NOTHING;
    }
    switch (key) {
        case Key.down:
            return g.battle_course_steps > 0 ? choose(end) : NOTHING;
        case Key.enter:
            return g.menu_cursor === item_of(end) ? { key: Key.esc } : undefined;
        default:
            return undefined;
    }
}

/** What battle_pick_marked_hex returns besides a direction. */
export const Picked = {
    /** The hex where the course ends. */
    end: 0x80,
    /** Esc. */
    none: 0xFF,
} as const;

/**
 * Lets the player choose the next hex of the course: straight on or 60° to one side, and only where `marks` has a Mark.choice. Returns the direction, or one of Picked. Option `battle_course_keys`:
 * see course_key. @addr 0000:B8E6
 */
export function battle_pick_marked_hex(): u8 {
    const end = course_end(), facing = g.battle_course_facings(g.battle_course_steps);
    battle_build_cell_hitboxes();
    for (;;) {
        const hex = opt.battle_course_keys ? own_keys.during(course_key, battle_pick_hex) : battle_pick_hex();
        if (hex === NO_HEX) {
            return Picked.none;
        }
        if (hex === end) {
            return Picked.end;
        }
        for (const way of WAYS) {
            const direction: HexDirectionId = turned(facing, way);
            if (hex === hex_at(...neighbour_of(col_of(end), row_of(end), direction)) && (marks.get(hex) & Mark.choice) !== 0) {
                return direction;
            }
        }
    }
}

// ------------------------------------------------------------ a ship
/** Where the arrows point: right, down. */
const ARROWS: Readonly<Record<number, readonly [number, number]>> = { [Key.up]: [0, -1], [Key.down]: [0, 1], [Key.left]: [-1, 0], [Key.right]: [1, 0] };

const FAR = 10_000; // pixels; farther than any ship in view

/**
 * The hex of the ship to which an arrow jumps: the nearest one within 45° of its direction, or if there is none, the nearest of the others on that side. Undefined: none is there.
 */
function next_ship(from: HexId, ships: readonly HexId[], [right, down]: readonly [number, number]): HexId | undefined {
    const at = (hex: HexId): readonly [x: number, y: number] => {
        const { left, top } = g.menu_hit_rects(u16(item_of(hex)));
        return [left, top];
    };
    const [x, y] = at(from);
    let best: HexId | undefined, shortest = Infinity;
    for (const hex of ships) {
        const [dx, dy] = [at(hex)[0] - x, at(hex)[1] - y];
        const ahead = dx * right + dy * down, aside = Math.abs(dx * down) + Math.abs(dy * right);
        const way = ahead + aside + (aside > ahead ? FAR : 0);
        if (ahead > 0 && way < shortest) {
            [best, shortest] = [hex, way];
        }
    }
    return best;
}

/** Option `battle_course_keys`: an arrow jumps to the next one of these ships that lies in its direction. */
const ship_key = (ships: readonly HexId[]) => (key: u8): OwnMeaning | undefined => {
    const arrow = ARROWS[key];
    if (!arrow) {
        return undefined;
    }
    const to = next_ship(hex_of(u16(g.menu_cursor)), ships, arrow);
    return to === undefined ? NOTHING : { item: item_of(to), key: 0 };
};

/** The one of these hexes that is nearest to the flagship; the first one of several. */
function nearest(hexes: readonly HexId[]): HexId | undefined {
    const from = course_end();
    const distance = (hex: HexId): s16 => battle_hex_distance(col_of(from), row_of(from), col_of(hex), row_of(hex));
    let best: HexId | undefined;
    for (const hex of hexes) {
        best = best === undefined || distance(hex) < distance(best) ? hex : best;
    }
    return best;
}

/**
 * Lets the player choose one of these ships, where `marks` has any bit of `mark`. Returns NO_SHIP for Esc. Option `battle_course_keys`: the cursor begins at the nearest one, and the arrows jump from one
 * to the next.
 */
function pick_ship(mark: u8, ships: () => Iterable<BattleUnit>): BattleUnit {
    battle_build_cell_hitboxes();
    const is_marked = (hex: HexId): boolean => (marks.get(hex) & mark) !== 0;
    for (;;) {
        let hex: HexId;
        if (opt.battle_course_keys) {
            const marked = [...ships()].map(({ pos }) => pos).filter((pos) => battle_hex_in_view(col_of(pos), row_of(pos)) !== 0 && is_marked(pos));
            hex = own_keys.during(ship_key(marked), () => battle_pick_hex(nearest(marked)));
        } else {
            hex = battle_pick_hex();
        }
        if (hex === NO_HEX) {
            return NO_SHIP;
        }
        if (is_marked(hex)) {
            for (const unit of ships()) {
                if (unit.pos === hex) {
                    return unit;
                }
            }
        }
    }
}

/** The ship on this hex, if it is in view and has one of the marks `marked`. One that has sunk or left isn't there any more, but another ship can be on its hex now. */
function ship_on_choice(hex: HexId, marked: number): BattleUnit | undefined {
    if (battle_hex_in_view(col_of(hex), row_of(hex)) === 0 || (marks.get(hex) & marked) === 0) {
        return undefined;
    }
    for (let side = 0; side < BATTLE_SIDES; side++) {
        for (const unit of ships_of(g.battle_sides(side))) {
            if (unit.pos === hex && is_on_map(unit)) {
                return unit;
            }
        }
    }
    return undefined;
}

/**
 * Option `panel_shows_ship`: while `pick` lets the player choose one of the ships with the marks `marked`, the panel shows the one under the cursor, else what it showed before; afterwards that again,
 * or with `keep` the chosen ship.
 */
export function panel_follows_cursor(pick: () => BattleUnit, keep: boolean, marked: number = Mark.choice): BattleUnit {
    if (!opt.panel_shows_ship) {
        return pick();
    }
    const before = battle_panel_shown();
    const chosen = battle_panel_guard(() => watching_cursor((item) => battle_panel_show(ship_on_choice(hex_of(u16(item)), marked) ?? before), pick));
    battle_panel_show(keep && chosen.p !== 0 ? chosen : before);
    return chosen;
}

/** The marks of battle_mark_attack_targets: the enemies that battle_pick_target offers. */
export const ATTACK_TARGETS = Mark.in_range | Mark.beside;

/** Lets the player choose an enemy that battle_mark_attack_targets has marked. NO_SHIP: Esc. @addr 0000:B9CF */
export function battle_pick_target(): BattleUnit {
    return pick_ship(ATTACK_TARGETS, active_enemies);
}

/** Lets the player choose one of his other ships, after battle_mark_own_ships. @addr 0000:BA44 */
export function battle_pick_own_ship(): BattleUnit {
    return pick_ship(Mark.choice, ships_to_order);
}

/**
 * Lets the player choose an enemy as the target of an order, after battle_mark_enemy_ships. NO_SHIP: Esc. In the original a ship that is lost can be meant: where it sank or left, another one
 * may have come. Option `order_lost_ship`: only ships that are there. @addr 0000:BA91
 */
export function battle_pick_enemy_ship(): BattleUnit {
    return pick_ship(Mark.choice, opt.order_lost_ship ? active_enemies : () => enemies_of(g.battle_cur_unit));
}

/**
 * Lets the player choose a ship of another fleet, after battle_mark_other_ships. NO_SHIP: Esc. One that has sunk can't be chosen, but one that has left can, if another ship is there now. Option
 * `order_lost_ship`: only those on the map. @addr 0000:BAFB
 */
export function battle_pick_ship_hex(): BattleUnit {
    const can_be_seen = opt.order_lost_ship ? is_on_map : (unit: BattleUnit): boolean => unit.slot.durability !== 0;
    return pick_ship(Mark.choice, () => [...ships_of_others()].filter(can_be_seen));
}
