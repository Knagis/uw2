// Where a ship of the computer wants to go (battle.md section 8): one function for each plan, see g.battle_strategy_handlers. They look through the hexes that
// battle_ai_find_candidates has marked, row by row from the top, and write the best one to g.battle_ai_destination; of two equal ones the first. If there is none at all it's
// the upper left corner, and then no way is found and the ship stays.
import { g } from "../../gen/globals.ts";
import type { HexId } from "../../gen/ids.ts";
import { BATTLE_COLUMNS, BATTLE_ROWS } from "../../gen/limits.ts";
import { uint_max, uint_min } from "../../kl/math.ts";
import { call_handler } from "../../machine/far_call.ts";
import { mul16, type s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { attack_value, battle_hex_distance, battle_hex_is_exit, col_of, exposure, hex_at, HexBit, Mark, marks, row_of } from "./hexes.ts";
import { battle_unit_leave } from "./losses.ts";
import { battle_enemy_main_side, battle_unit_hex_distance, UnitOrder } from "./units.ts";

const NONE_YET = 0xFF; // steps and danger: more than any hex has
const FAR = 10; // steps: from here on it makes no difference

/** A hex that can be chosen. */
interface Candidate {
    readonly hex: HexId;
    readonly col: s16;
    readonly row: s16;
    /** Steps from where the ship is now. */
    readonly moved: u8;
}

function* candidates(): Generator<Candidate, void> {
    for (let row = 0; row < BATTLE_ROWS; row++) {
        for (let col = 0; col < BATTLE_COLUMNS; col++) {
            const hex = hex_at(col, row);
            if (marks.get(hex) & Mark.possible) {
                yield { hex, col, row, moved: u8(battle_unit_hex_distance(g.battle_cur_unit, col, row)) };
            }
        }
    }
}

/** So many tenths of a value, rounded up to a multiple of 10. As a byte: over 250 it's 4. */
function tenths_of(tenths: u16, value: u8): u8 {
    const part = u8(udiv16(u16(mul16(mul16(tenths, value), 10)), 100));
    return u8(mul16(udiv16(part + 9, 10), 10));
}

// ------------------------------------------------------------ close on somebody
/**
 * As near as possible to this hex, but anything within the range of the own guns is near enough. Among those equally near, the one most worth attacking from; but the farther
 * away the target still is, the less a later hex needs to be worth to take the place of the best one so far: 90 % of it with 3 steps, 20 % from 10 steps on. If it's exactly
 * that, the one farther from here wins. @addr 0000:9D4B
 */
export function battle_ai_close_on_target(to_col: s16, to_row: s16): void {
    let best: HexId = 0;
    let [nearest, most, farthest]: [u8, u8, u8] = [NONE_YET, 0, 0];
    for (const { hex, col, row, moved } of candidates()) {
        const steps = u8(uint_max(u8(battle_hex_distance(col, row, to_col, to_row)), g.battle_cur_unit.gun_range));
        const value = attack_value.get(hex);
        const enough = tenths_of(u16(12 - uint_min(FAR, steps)), most);
        if (steps < nearest || steps === nearest && (value > enough || value === enough && moved > farthest)) {
            best = hex;
            [nearest, most, farthest] = [steps, value, moved];
        }
    }
    g.battle_ai_destination = best;
}

const close_on = (hex: HexId): void => battle_ai_close_on_target(col_of(hex), row_of(hex));

/** Attack: towards the ship that the player has chosen for it, or the flagship of the main enemy. @addr 0000:9FDF */
export function battle_ai_pack_attack(): void {
    const unit = g.battle_cur_unit;
    close_on((unit.orders & UnitOrder.has_target ? unit.target : battle_enemy_main_side(unit).flagship).pos);
}

/** Attack and fight back: towards the own flagship. @addr 0000:9E7F */
export function battle_ai_fightback_attack(): void {
    close_on(g.battle_cur_side.flagship.pos);
}

// ------------------------------------------------------------ keep out of danger
/**
 * Fight back without attacking: as near as possible to the own flagship, also if it's lost. Among those equally near, the least dangerous; but the nearer it is, the safer a
 * later hex has to be to take the place of the best one so far: 30 % of its danger with 3 steps; from 10 steps on any less is enough. @addr 0000:9EA2
 */
export function battle_ai_near_flagship(): void {
    const { pos } = g.battle_cur_side.flagship;
    let best: HexId = 0;
    let [nearest, least, farthest]: [u8, u8, u8] = [NONE_YET, NONE_YET, 0];
    for (const { hex, col, row, moved } of candidates()) {
        const steps = u8(battle_hex_distance(col, row, col_of(pos), row_of(pos)));
        const danger = exposure.get(hex);
        const enough = tenths_of(uint_min(FAR, steps), least);
        if (steps < nearest || steps === nearest && (danger < enough || danger === enough && moved > farthest)) {
            best = hex;
            [nearest, least, farthest] = [steps, danger, moved];
        }
    }
    g.battle_ai_destination = best;
}

/** Neither attack nor fight back: the least dangerous hex, and the farthest of those. @addr 0000:A018 */
export function battle_ai_least_exposed(): void {
    let best: HexId = 0;
    let [least, farthest]: [u8, u8] = [NONE_YET, 0];
    for (const { hex, moved } of candidates()) {
        const danger = exposure.get(hex);
        if (danger < least || danger === least && moved > farthest) {
            best = hex;
            [least, farthest] = [danger, moved];
        }
    }
    g.battle_ai_destination = best;
}

// ------------------------------------------------------------ flee
const RIGHT = BATTLE_COLUMNS - 1, BOTTOM = BATTLE_ROWS - 1;
const MID_COLS = [25, 26] as const, MID_ROWS = [23, 24] as const;
/** The corners and the middle of each side. */
const EDGE_HEXES: readonly (readonly [col: s16, row: s16])[] = [
    [0, 0], [RIGHT, 0], [0, BOTTOM], [RIGHT, BOTTOM],
    [MID_COLS[0], 0], [MID_COLS[1], 0], [0, MID_ROWS[0]], [0, MID_ROWS[1]], [RIGHT, MID_ROWS[0]], [RIGHT, MID_ROWS[1]], [MID_COLS[0], BOTTOM], [MID_COLS[1], BOTTOM],
];

/**
 * Is it land? The original confuses column and row, so it looks at another hex, and for the right edge at numbers of other ships, which are never 0x80 or more: there it's
 * never land. Option `flee_right_edge`: it looks at the hex itself.
 */
const seems_land = (col: s16, row: s16): boolean => (g.battle_map(opt.flee_right_edge ? hex_at(col, row) : u16(mul16(BATTLE_COLUMNS, col) + row)) & HexBit.blocked) !== 0;

/** How many steps it is from here to the nearest of the hexes at the edge to which a ship flees, and which aren't land. 0xFF if all are. @addr 0000:9A0D */
export function battle_ai_pick_edge_hex(col: s16, row: s16): u8 {
    let nearest: u8 = NONE_YET;
    for (const [to_col, to_row] of EDGE_HEXES) {
        const steps = u8(battle_hex_distance(col, row, to_col, to_row));
        if (steps < nearest && !seems_land(to_col, to_row)) {
            nearest = steps;
        }
    }
    return nearest;
}

/**
 * Away from here: at the edge of the map the ship leaves the battle; g.battle_ai_destination stays what the ship before has written, and the rest of the turn goes on.
 * Otherwise it goes to the farthest hex at the edge that it can reach, or nearer to the edge, wherever the enemy is. @addr 0000:9C65
 */
export function battle_ai_flee(): void {
    const { pos } = g.battle_cur_unit;
    if (battle_hex_is_exit(col_of(pos), row_of(pos)) !== 0) {
        battle_unit_leave();
        return;
    }
    let [exit, on_the_way]: [HexId, HexId] = [0, 0];
    let [farthest, nearest]: [u8, u8] = [0, NONE_YET];
    for (const { hex, col, row, moved } of candidates()) {
        if (battle_hex_is_exit(col, row) !== 0) {
            if (moved > farthest) {
                exit = hex;
                farthest = moved;
            }
            continue;
        }
        const steps = battle_ai_pick_edge_hex(col, row);
        if (steps < nearest) {
            on_the_way = hex;
            nearest = steps;
        }
    }
    g.battle_ai_destination = farthest !== 0 ? exit : on_the_way;
}

// ------------------------------------------------------------ which of them
const PLANS = 16;

/** Decides where g.battle_cur_unit goes: g.battle_ai_destination. @addr 0000:A0D2 */
export function battle_ai_pick_destination(): void {
    call_handler(g.battle_strategy_handlers(g.battle_cur_unit.orders & (PLANS - 1)));
}
