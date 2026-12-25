// How the computer's ships, and those of the hero but his flagship, get to the hex that they have chosen (battle.md section 8): the search for the way, and sailing it. All
// ways that the ship can sail in one turn are tried, at most five steps. The order decides which of two equal ones it takes.
import { G, g } from "../../gen/globals.ts";
import type { HexDirectionId, HexId } from "../../gen/ids.ts";
import { uint_min } from "../../kl/math.ts";
import { mem_fill } from "../../kl/str.ts";
import { u16, u8 } from "../../x86/int.ts";
import { battle_hex_distance, col_of, DIRECTIONS, Mark, marks, neighbour_of, row_of, turned } from "./hexes.ts";
import { battle_ship_step } from "./map_view.ts";
import { battle_movement_points, battle_turn_rate, FULL_CHARGE, next_steps, WAYS } from "./sailing_points.ts";
import { battle_enemy_main_side, UnitOrder } from "./units.ts";

export const PATH_STEPS = 10; // the bytes of g.battle_path
export const PATH_END = 0x0F; // behind the last step. All directions are lower
const NO_WAY_YET = 0x0F; // g.battle_path_turns
/** In a mark: the direction of the bow with which the ship can attack from there, or ANY_FACING. */
export const FACING = 0x0F;
export const ANY_FACING = 0x0F;

/** How often the ship turns on the way that is tried now, g.battle_path_tried. @addr 0000:E00C */
export function battle_path_turn_count(): u8 {
    let { facing } = g.battle_cur_unit;
    let turns = 0;
    for (let step: u16 = 0; step < PATH_STEPS && g.battle_path_tried(step) < DIRECTIONS; step++) {
        if (g.battle_path_tried(step) !== facing) {
            turns++;
        }
        facing = g.battle_path_tried(step);
    }
    return u8(turns);
}

/** The way that is tried now is the best one so far. @addr 0000:E04E */
export function battle_copy_path(): void {
    for (let step: u16 = 0; step < PATH_STEPS; step++) {
        g.set_battle_path(step, g.battle_path_tried(step));
    }
}

/**
 * The way that is tried now has come to this hex, with the bow in direction `facing`. If that is g.battle_ai_destination: where the ship can attack, the last way that ends
 * with the right facing counts, with however many turns; elsewhere the first one with the fewest turns. @addr 0000:E074
 */
export function battle_path_consider(hex: HexId, facing: HexDirectionId): void {
    if (hex !== g.battle_ai_destination) {
        return;
    }
    const turns = battle_path_turn_count();
    const wanted = marks.get(hex) & FACING;
    if (wanted !== ANY_FACING) {
        if (wanted === facing) {
            battle_copy_path();
        }
    } else if (turns < g.battle_path_turns) {
        battle_copy_path();
        g.battle_path_turns = turns;
    }
}

/** Tries all ways from here to g.battle_ai_destination. `step`: how many steps it has taken to come here; the rest as for next_steps. @addr 0000:E0CD */
export function battle_path_with_facing(from: HexId, facing: HexDirectionId, points: u8, step: u16, charge: u16): void {
    if (from === g.battle_ai_destination) {
        battle_path_consider(from, facing);
        return;
    }
    for (const next of next_steps(from, facing, points, charge)) {
        g.set_battle_path_tried(step, next.facing);
        battle_path_with_facing(next.hex, next.facing, next.points, u16(step + 1), next.charge);
        g.set_battle_path_tried(step, PATH_END);
    }
}

/** Where g.battle_cur_unit turns to when it stays where it is: so that it can attack, else by up to 60° towards its target or the enemy's flagship. @addr 0000:E1F5 */
export function battle_turn_toward_target(): HexDirectionId {
    const unit = g.battle_cur_unit;
    const mark = marks.get(unit.pos);
    if (mark & Mark.choice) {
        return mark & FACING;
    }
    const target = unit.orders & UnitOrder.has_target ? unit.target : battle_enemy_main_side(unit).flagship;
    let best: HexDirectionId = 0xFF;
    let fewest: u8 = 0xFF;
    for (const way of WAYS) {
        const direction = turned(unit.facing, way);
        const steps = u8(battle_hex_distance(...neighbour_of(col_of(unit.pos), row_of(unit.pos), direction), col_of(target.pos), row_of(target.pos)));
        if (steps < fewest) {
            fewest = steps;
            best = direction;
        }
    }
    return best;
}

/**
 * Looks for the way of g.battle_cur_unit to g.battle_ai_destination and writes it into g.battle_path. If there is none it's empty, and the ship doesn't even turn. @addr
 * 0000:E2F7
 */
export function battle_plot_path(): void {
    mem_fill(PATH_STEPS, PATH_END, G.battle_path);
    mem_fill(PATH_STEPS, PATH_END, G.battle_path_tried);
    const unit = g.battle_cur_unit;
    g.battle_path_turns = NO_WAY_YET;
    if (unit.pos === g.battle_ai_destination) {
        g.set_battle_path(0, battle_turn_toward_target());
    } else {
        battle_path_with_facing(unit.pos, unit.facing, u8(battle_movement_points(unit)), 0, unit.turn_charge);
    }
}

/** g.battle_cur_unit sails along g.battle_path. If it is already at g.battle_ai_destination it only turns, which costs it nothing of unit.turn_charge. @addr 0000:A16D */
export function battle_sail_path(): void {
    const unit = g.battle_cur_unit;
    const moves = unit.pos === g.battle_ai_destination ? 0 : 1;
    for (let step: u16 = 0; step < PATH_STEPS && g.battle_path(step) < DIRECTIONS; step++) {
        const was = unit.facing;
        unit.facing = g.battle_path(step);
        unit.turn_charge = unit.facing !== was && moves !== 0 ? 0 : u8(uint_min(FULL_CHARGE, u16(battle_turn_rate(unit) + unit.turn_charge)));
        battle_ship_step(moves);
    }
}
