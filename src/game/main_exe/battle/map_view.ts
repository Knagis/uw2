// What a battle looks like as a whole: the part of the map around the hero's flagship with all ships, the small map and the panel beside it (battle.md section 2 and 12).
// Which part of the map is in view decides more than the picture: volleys outside of it draw no random numbers (battle_anim_cannon_fire).
import { G, g } from "../../gen/globals.ts";
import type { HexId } from "../../gen/ids.ts";
import { BATTLE_COLUMNS, BATTLE_ROWS, BATTLE_SIDES, BATTLE_VIEW_COLUMNS, BATTLE_VIEW_ROWS } from "../../gen/limits.ts";
import type { BattleSide, BattleUnit } from "../../gen/types.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { text_pen, text_puts, text_px, text_set_pos, text_set_pos_centered } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { timer_wait } from "../../kl/timer/timer.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { ds } from "../../machine/mem.ts";
import { screen } from "../../machine/vga.ts";
import { LET_GO, look_offset } from "../ui/looking.ts";
import { host } from "../../machine/host.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { s16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { ship_ptr, ship_type_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { draw_dial } from "../sea/side_panels.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { battle_scene, in_battle, shown_on_map } from "./battle_scene.ts";
import { battle_clear_message_box } from "./box.ts";
import { col_of, hex_at, HexBit, Mark, Marker, marks, neighbour_of, row_of } from "./hexes.ts";
import { battle_draw_marker, battle_draw_ship, battle_draw_tile_if_visible, battle_minimap_dot, battle_minimap_draw_ship, LAND, WATER } from "./map_pieces.ts";
import { battle_mark_attack_targets } from "./ship_marks.ts";
import { is_friend, is_heros, ships_of } from "./units.ts";

// ------------------------------------------------------------ which part of the map is in view
/** Places the view so that this ship is in its middle, as far as the edges of the map allow. Draws nothing. @addr 0000:F584 */
export function battle_view_clamp(unit: BattleUnit): void {
    const first = (at: s16, most: u8): u8 => u8(Math.min(Math.max(s16(at - 6), 0), most));
    g.battle_view_col = first(col_of(unit.pos), BATTLE_COLUMNS - BATTLE_VIEW_COLUMNS);
    g.battle_view_row = first(row_of(unit.pos), BATTLE_ROWS - BATTLE_VIEW_ROWS);
}

/** Places the view around the hero's flagship. Draws nothing. @addr 0000:F5CD */
export function battle_view_center_flagship(): void {
    battle_view_clamp(heros_side().flagship);
}

/** The side with the hero's own fleet. */
function heros_side(): BattleSide {
    let side: u16 = 0;
    while (side < BATTLE_SIDES - 1 && !is_heros(g.battle_sides(side))) {
        side++;
    }
    return g.battle_sides(side);
}

const SCROLL_PAUSE = 4;

/**
 * Scrolls until the ship whose turn it is, g.battle_cur_unit, is in the middle: one hex after another, across and down at the same time. Only the hero's flagship does that, after it has moved.
 * @addr 0000:A68F
 */
export function battle_view_scroll_to_flagship(): void {
    const { battle_view_col: from_col, battle_view_row: from_row } = g;
    battle_view_clamp(g.battle_cur_unit);
    const { battle_view_col: to_col, battle_view_row: to_row } = g;
    g.battle_view_col = from_col;
    g.battle_view_row = from_row;
    while (g.battle_view_col !== to_col || g.battle_view_row !== to_row) {
        g.battle_view_col = u8(g.battle_view_col + Math.sign(to_col - g.battle_view_col));
        g.battle_view_row = u8(g.battle_view_row + Math.sign(to_row - g.battle_view_row));
        timer_wait(SCROLL_PAUSE);
        battle_redraw_map();
    }
}

/** Ticks (1/60 s) between two looks at host.look while the player looks around. */
const LOOKS_EVERY = 1;

/**
 * Option `look_around`: the player looks around the map, a hex at a time for each step of host.look, beginning with `first`, until he lets go. Then everything is as before: the view, which decides
 * about random numbers and captures, the picture with its marks and the menu over it, and what is known about it (shown_on_map). The game stands still meanwhile.
 */
export function battle_look_around(first: u8): void {
    const [col, row] = [g.battle_view_col, g.battle_view_row];
    mouse_hide();
    const [picture, shown] = [screen.save(), shown_on_map.save()];
    const within = (at: number, most: number): u8 => u8(Math.min(Math.max(at, 0), most));
    for (let step = first; step !== LET_GO; step = host.look()) {
        const [right, down] = look_offset(step);
        const [to_col, to_row] = [within(s16(g.battle_view_col + right), BATTLE_COLUMNS - BATTLE_VIEW_COLUMNS), within(s16(g.battle_view_row + down), BATTLE_ROWS - BATTLE_VIEW_ROWS)];
        if (to_col !== g.battle_view_col || to_row !== g.battle_view_row) {
            [g.battle_view_col, g.battle_view_row] = [to_col, to_row];
            battle_redraw_map();
        }
        timer_wait(LOOKS_EVERY);
    }
    [g.battle_view_col, g.battle_view_row] = [col, row];
    screen.restore(picture);
    shown_on_map.restore(shown);
    sceneShown?.(battle_scene(host.irq0));
    mouse_show();
}

// ------------------------------------------------------------ the map
/** Draws sea and coast of the whole view. Ships and marks are gone. @addr 0000:C189 */
export function battle_draw_view_tiles(): void {
    for (let row = 0; row < BATTLE_ROWS; row++) {
        for (let col = 0; col < BATTLE_COLUMNS; col++) {
            battle_draw_tile_if_visible(col, row);
        }
    }
    shown_on_map.clear();
}

/** Draws the land on the small map, and the wrecks. What was water stays as it is. @addr 0000:BFA3 */
export function battle_minimap_draw(): void {
    for (let row = 0; row < BATTLE_ROWS; row++) {
        for (let col = 0; col < BATTLE_COLUMNS; col++) {
            if ((g.battle_map(hex_at(col, row)) & HexBit.blocked) !== 0) {
                battle_minimap_dot(col, row, LAND);
            }
        }
    }
}

/** Draws both maps without ships. battle_draw_all_ships has to follow. @addr 0000:C3E4 */
export function battle_draw_field(): void {
    battle_draw_view_tiles();
    battle_minimap_draw();
}

/** Draws all ships on both maps. @addr 0000:BF6A */
export function battle_draw_all_ships(): void {
    for (let side = 0; side < BATTLE_SIDES; side++) {
        for (const unit of ships_of(g.battle_sides(side))) {
            battle_draw_ship(unit);
            battle_minimap_draw_ship(unit);
        }
    }
    sceneShown?.(battle_scene(host.irq0));
}

/** Draws both maps with all ships. Marks are gone afterwards. @addr 0000:C3ED */
export function battle_redraw_map(): void {
    battle_draw_field();
    battle_draw_all_ships();
}

/**
 * Marks where the player's course can go: the hexes that battle_plot_reachable has found, the steps plotted so far, and the enemies that the ship could attack from the last one. Returns 1 if
 * there is a next step.
 * @addr 0000:A57A
 */
export function battle_draw_course_marks(): s16 {
    let can_go_on: s16 = 0;
    const here = g.battle_course(g.battle_course_steps);
    for (let row = g.battle_view_row; row < g.battle_view_row + BATTLE_VIEW_ROWS; row++) {
        for (let col = g.battle_view_col; col < g.battle_view_col + BATTLE_VIEW_COLUMNS; col++) {
            const hex = hex_at(col, row);
            const mark = marks.get(hex);
            if ((mark & Mark.possible) === 0 || hex === here) {
                continue;
            }
            if ((mark & Mark.choice) !== 0) {
                battle_draw_marker(col, row, Marker.choice);
                can_go_on = 1;
            } else {
                battle_draw_marker(col, row, Marker.possible);
            }
        }
    }
    for (let step = 1; step <= g.battle_course_steps; step++) {
        const hex = g.battle_course(step);
        battle_draw_marker(col_of(hex), row_of(hex), u16(Marker.course | g.battle_course_facings(step)));
    }
    battle_mark_attack_targets();
    sceneShown?.(battle_scene(host.irq0));
    return can_go_on;
}

// ------------------------------------------------------------ ships that move or go
const STEP_PAUSE = 8;

/** Clears what g.battle_map says about a ship on this hex, also that a wreck is in the way. */
function leave_hex(hex: HexId): void {
    g.set_battle_map(hex, g.battle_map(hex) & HexBit.picture);
}

/** Takes the ship from its hex on both maps. What is drawn there now is the sea. */
function undraw(hex: HexId): void {
    battle_draw_tile_if_visible(col_of(hex), row_of(hex));
    battle_minimap_dot(col_of(hex), row_of(hex), WATER);
}

/** The ship whose turn it is, g.battle_cur_unit, sails one hex ahead; with `moves` 0 it stays and only its new direction is shown. Takes 8 timer units. @addr 0000:C3F6 */
export function battle_ship_step(moves: s16): void {
    const unit = g.battle_cur_unit;
    const from = unit.pos;
    const to = moves !== 0 ? hex_at(...neighbour_of(col_of(from), row_of(from), unit.facing)) : from;
    unit.pos = to;
    undraw(from);
    battle_draw_ship(unit);
    battle_minimap_draw_ship(unit);
    sceneShown?.(battle_scene(host.irq0));
    timer_wait(STEP_PAUSE);
    const ship_there = g.battle_map(from) & HexBit.taken;
    leave_hex(from);
    leave_hex(to);
    g.set_battle_map(to, g.battle_map(to) | ship_there);
}

/** A ship has sunk or left: takes it off both maps, and others can go to its hex. @addr 0000:C4DF */
export function battle_erase_ship(unit: BattleUnit): void {
    undraw(unit.pos);
    leave_hex(unit.pos);
    shown_on_map.take_ship(unit);
    sceneShown?.(battle_scene(host.irq0));
}

// ------------------------------------------------------------ beside the map
const PANEL_LEFT = 54, PANEL_RIGHT = 77;
const VALUES = 70; // the column of most numbers
const SHOTS = 74;
/** Option `panel_shows_ship`: the colour of the panel's paper, and the height of a line. */
const PAPER = 7, LINE = 16;
/** The state of the console, g.text_x to g.text_just_wrapped, which writing the panel changes. */
const TEXT_STATE_BYTES = G.text_just_wrapped + 2 - G.text_x;

/** @unsaved Option `panel_shows_ship`: set only while the player gives orders, in menus, and no snapshot is taken there */
let panel_ship: BattleUnit | undefined;

/**
 * Writes the panel: the hero's flagship and the time. After each ship's turn, so also the damage is shown only then. Option `panel_shows_ship`: another ship while the player gives orders, see
 * battle_panel_show; of a ship that isn't his or his helpers' without the shots, which Info > Other Ships doesn't show either.
 * @addr 0000:C1E1
 */
export function battle_draw_flagship_panel(): void {
    const unit = panel_ship ?? heros_side().flagship;
    const { slot } = unit;
    const ship = ship_ptr(slot.ship), type = ship_type_ptr(ship.type);
    const write = (x_col: s16, y: s16, format: u16, ...values: readonly number[]): void => {
        text_set_pos(x_col, y);
        text_printf(format, ...values);
    };
    in_battle(() => {
        g.text_left = PANEL_LEFT;
        g.text_right = PANEL_RIGHT;
        text_puts(G.str_battle_panel_colors);
        text_set_pos_centered(u16(ship.name), 60, 21, 216);
        text_printf(G.fmt_battle_ship_name, ship.name);
        write(56, 296, G.fmt_battle_hour, udiv16(g.time_tick, 3));
        write(59, 296, G.fmt_battle_minute, u16(urem16(g.time_tick, 3) * 20));
        write(VALUES, 232, G.fmt_battle_crew, slot.sailors, ship.max_sailors);
        write(VALUES, 248, G.fmt_battle_durability, slot.durability, slot.max_durability);
        write(VALUES, 264, G.fmt_battle_tacking, slot.turn, type.turn);
        write(VALUES, 280, G.fmt_battle_power, slot.power, type.power);
        if (panel_ship === undefined || is_friend(unit)) {
            write(SHOTS, 296, G.fmt_battle_shots, unit.shots);
        } else {
            gfx_fill_rect(SHOTS, 296, 3, LINE, PAPER);
        }
    });
}

/** Option `panel_shows_ship`: the ship that the panel shows in place of the flagship; undefined: the flagship. */
export const battle_panel_shown = (): BattleUnit | undefined => panel_ship;

/** Option `panel_shows_ship`: runs `run`. If the game is ended meanwhile, the panel forgets the ship that it shows, without drawing. */
export function battle_panel_guard<T>(run: () => T): T {
    try {
        return run();
    } catch (error) {
        panel_ship = undefined;
        throw error;
    }
}

/**
 * Option `panel_shows_ship`: the panel shows this ship from now on, in place of the hero's flagship; undefined, or with the option off: the flagship again. If that is another ship than now, it is
 * drawn at once, without changing anything that the game remembers about the text that it writes.
 */
export function battle_panel_show(unit: BattleUnit | undefined): void {
    const { flagship } = heros_side();
    const [now, next] = [panel_ship ?? flagship, (opt.panel_shows_ship ? unit : undefined) ?? flagship];
    panel_ship = next.p === flagship.p ? undefined : next;
    if (next.p === now.p) {
        return;
    }
    const text = ds.readCopy(G.text_x, TEXT_STATE_BYTES), pen = text_pen.save();
    mouse_hide();
    in_battle(() => {
        const name = u16(ship_ptr(now.slot.ship).name); // covered by paper, as wide as it was written: the next name can be shorter
        text_set_pos_centered(name, 60, 21, 216);
        const x = text_pen.x;
        gfx_fill_rect(u16(x >> 3), 216, u16(((x + text_px(name) + 7) >> 3) - (x >> 3)), LINE, PAPER);
    });
    battle_draw_flagship_panel();
    mouse_show();
    ds.write(G.text_x, text);
    text_pen.restore(pen);
}

const RIGHT_SIDE = 26; // picture of GRAPH.DAT
/** The sea's dials have 8 directions. These are the ones that look like the 6 of a battle. */
const WIND_DIALS = [0, 1, 3, 4, 5, 7] as const;

/**
 * Draws everything beside the map: the panel, the small map without dots, the wind, the empty message box. battle_draw_field and battle_draw_all_ships have to follow. @addr 0000:C36B
 */
export function battle_redraw_full(): void {
    in_battle(() => pic_draw_graph_record(416, 0, RIGHT_SIDE));
    battle_draw_flagship_panel();
    in_battle(() => {
        gfx_fill_rect(53, 8, 26, 192, WATER);
        draw_dial(55, 230, WIND_DIALS[g.battle_wind_dir]!);
        battle_clear_message_box();
    });
}
