// What the computer knows about the hexes around a ship before it decides where the ship goes (battle.md section 8): where it can go, how much of the enemy's fire it gets
// there, and what it could attack from there. All sums are bytes and wrap: 200 twice is 144. That makes some strong enemies look weak, and is part of how the original plays.
import { g } from "../../gen/globals.ts";
import type { HexDirectionId, HexId } from "../../gen/ids.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { s16, type u16, u8 } from "../../x86/int.ts";
import { firepower_over } from "./fire.ts";
import { attack_value, battle_hex_distance, battle_hex_on_map, col_of, DIRECTIONS, exposure, hex_at, is_free, Mark, marks, neighbour_of, row_of, turned } from "./hexes.ts";
import { battle_unit_can_fire_at, battle_unit_can_fire_from } from "./range.ts";
import { battle_movement_points, next_steps, WAYS } from "./sailing_points.ts";
import { battle_unit_active, battle_unit_hex_distance, enemies_of, friends_of, UnitOrder } from "./units.ts";

const FARTHEST = 5; // how far the guns reach

// ------------------------------------------------------------ what the enemy can do
/** What this enemy can do to a ship on the hex: fire at it without turning, or board it if it's beside it. Added to `exposure`. @addr 0000:DABD */
export function battle_ai_add_threat(col: s16, row: s16, enemy: BattleUnit): void {
    const steps = u8(battle_unit_hex_distance(enemy, col, row));
    if (steps === 0) {
        return;
    }
    const hex = hex_at(col, row);
    const add = (threat: u8): void => exposure.set(hex, u8(exposure.get(hex) + threat));
    if (battle_unit_can_fire_at(enemy, col, row) !== 0) {
        add(firepower_over(enemy, steps));
    }
    if (steps === 1) {
        add(enemy.boarding);
    }
}

/** Fills `exposure` with what all enemies of g.battle_cur_unit can do, also those that have sunk or left: only whether a ship has shots is asked. @addr 0000:DB31 */
export function battle_ai_exposure_map(): void {
    for (const enemy of enemies_of(g.battle_cur_unit)) {
        const [center_col, center_row] = [col_of(enemy.pos), row_of(enemy.pos)];
        for (let row = s16(center_row - FARTHEST); row <= s16(center_row + FARTHEST); row++) {
            for (let col = s16(center_col - FARTHEST); col <= s16(center_col + FARTHEST); col++) {
                if (battle_hex_on_map(col, row) !== 0) {
                    battle_ai_add_threat(col, row, enemy);
                }
            }
        }
    }
}

// ------------------------------------------------------------ what the ship can do
/**
 * What g.battle_cur_unit could attack from this hex with its bow in direction `facing`, also a ship that has sunk or left. The more dangerous an enemy is, the more it's
 * worth: its own firepower over that distance, or its strength when boarding; twice as much for the way of fighting that the orders want. `attack_value` gets the best one,
 * and `marks` gets the facing; everything else that was in the mark is gone. @addr 0000:DBC8
 */
export function battle_ai_value_map(col: s16, row: s16, facing: HexDirectionId): void {
    const unit = g.battle_cur_unit;
    if ((unit.orders & (UnitOrder.attack | UnitOrder.chase)) === 0) {
        return;
    }
    const hex = hex_at(col, row);
    const [times_fire, times_board] = unit.orders & UnitOrder.fire ? [2, 1] : [1, 2];
    const offer = (value: u8): void => {
        if (value >= attack_value.get(hex)) {
            attack_value.set(hex, value);
            marks.set(hex, u8(facing | Mark.choice));
        }
    };
    for (const enemy of enemies_of(unit)) {
        const [to_col, to_row] = [col_of(enemy.pos), row_of(enemy.pos)];
        const steps = u8(battle_hex_distance(col, row, to_col, to_row));
        if (battle_unit_can_fire_from(unit, col, row, facing, to_col, to_row) !== 0) {
            offer(u8(firepower_over(enemy, steps) * times_fire));
        }
        if (steps === 1) {
            offer(u8(enemy.boarding * times_board));
        }
    }
}

/**
 * Sails all courses from here in mind, see next_steps, and looks from each hex what could be attacked. A hex can be chosen (Mark.possible) only if the ship could sail on from
 * there, so never one for which it needs its last points. @addr 0000:DCEB
 */
export function battle_ai_search_courses(from: HexId, facing: HexDirectionId, points: u8, charge: u16): void {
    for (const next of next_steps(from, facing, points, charge)) {
        battle_ai_value_map(next.col, next.row, next.facing);
        marks.set(from, u8(marks.get(from) | Mark.possible));
        battle_ai_search_courses(next.hex, next.facing, next.points, next.charge);
    }
}

// ------------------------------------------------------------ what it leaves to others
const ALL_BUT_ONE = 5;

/**
 * A ship of the own side needs room: g.battle_cur_unit can't choose the hex ahead of it, nor its last free neighbour if five are taken. At the edge of the map, where a hex
 * has only five neighbours, the hex in the upper left corner can't be chosen in place of the sixth. @addr 0000:DE0F
 */
export function battle_ai_block_neighbour(unit: BattleUnit): void {
    if (battle_unit_active(unit) === 0) {
        return;
    }
    const keep_free = (hex: HexId): void => {
        if (marks.get(hex) & Mark.possible) {
            marks.set(hex, Mark.none);
        }
    };
    let taken = 0;
    let last_free: HexId = 0;
    for (let direction: HexDirectionId = 0; direction < DIRECTIONS; direction++) {
        const [col, row] = neighbour_of(col_of(unit.pos), row_of(unit.pos), direction);
        if (battle_hex_on_map(col, row) === 0) {
            continue;
        }
        const hex = hex_at(col, row);
        if (is_free(hex) || hex === g.battle_cur_unit.pos) {
            last_free = hex;
        } else {
            taken++;
        }
        if (direction === unit.facing) {
            keep_free(hex);
        }
    }
    if (taken === ALL_BUT_ONE) {
        keep_free(last_free);
    }
}

/** battle_ai_block_neighbour for all ships beside which g.battle_cur_unit fights, and itself: it doesn't go to the hex straight ahead. @addr 0000:DF37 */
export function battle_mark_ally_blocks(): void {
    for (const friend of friends_of(g.battle_cur_unit)) {
        battle_ai_block_neighbour(friend);
    }
}

// ------------------------------------------------------------ all together
/**
 * Marks where g.battle_cur_unit can go, and fills the two other maps. It can also stay where it is, unless it can't sail anywhere but could attack from there: then
 * battle_ai_value_map has taken the mark away, and there may be no hex to choose at all. @addr 0000:DF70
 */
export function battle_ai_find_candidates(): void {
    const unit = g.battle_cur_unit;
    const { pos, facing } = unit;
    const points = u8(battle_movement_points(unit));
    marks.set(pos, u8(marks.get(pos) | Mark.possible));
    battle_ai_exposure_map();
    for (const way of WAYS) {
        battle_ai_value_map(col_of(pos), row_of(pos), turned(facing, way));
    }
    battle_ai_search_courses(pos, facing, points, unit.turn_charge);
    battle_mark_ally_blocks();
}

/** Makes the three maps for g.battle_cur_unit: `marks`, `attack_value` and `exposure`. @addr 0000:A0FB */
export function battle_ai_build_maps(): void {
    marks.fill(Mark.none);
    attack_value.fill(0);
    exposure.fill(0);
    battle_ai_find_candidates();
}
