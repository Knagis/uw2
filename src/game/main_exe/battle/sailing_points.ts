// How far a ship can sail in one turn (battle.md section 4). It has points for that, more with a good captain, much power and strong wind. Each step costs some of them,
// least with the wind. A turn by 60° is only possible when unit.turn_charge has reached 50: it grows with every step, faster for ships with a good tacking, and begins at
// 0 again after a turn.
import { g } from "../../gen/globals.ts";
import type { HexDirectionId, HexId } from "../../gen/ids.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { uint_max, uint_min } from "../../kl/math.ts";
import { idiv16, mul16, s16, shl16, u16, u8, udiv16 } from "../../x86/int.ts";
import { battle_hex_on_map, col_of, DIRECTIONS, hex_at, is_free, Mark, marks, neighbour_of, row_of, turned } from "./hexes.ts";
import { Ability, battle_captain_ability } from "./officers.ts";

const STRAIGHT_ON = 5; // points
export const FULL_CHARGE = 100;
const CHARGE_TO_TURN = 50; // unit.turn_charge
const AGAINST_THE_WIND = 3; // g.battle_wind_weight: from here on a turn costs more

/** The points that a step in this direction costs a ship with its bow in direction `facing`. They can differ by one turn. @addr 0000:D4A3 */
export function battle_step_cost(direction: HexDirectionId, facing: HexDirectionId, unit: BattleUnit): u8 {
    const wind = g.battle_wind_weight(direction);
    const { power, turn: tacking } = unit.slot;
    if (direction === facing) {
        return u8(udiv16(mul16(power, wind), 100) + STRAIGHT_ON);
    }
    return wind < AGAINST_THE_WIND ? 5 : u8(10 - udiv16(mul16(tacking, 5), 100));
}

/** A fifteenth more for each level of the captain in navigation. */
const with_level = (value: u16, unit: BattleUnit): u16 => u16(value + udiv16(u16(mul16(unit.captain.sea_level, value)), 15));

/** How much unit.turn_charge grows with every step, 0 to 100. @addr 0000:D4F2 */
export function battle_turn_rate(unit: BattleUnit): u16 {
    const seamanship = battle_captain_ability(Ability.seamanship, unit);
    const rate = u16(idiv16(s16(mul16(unit.slot.turn, seamanship)), 200));
    return uint_min(FULL_CHARGE, with_level(rate, unit));
}

/** Is this enough to turn by 60°? @addr 0000:D533 */
export function battle_turn_allowed(charge: u16): s16 {
    return charge >= CHARGE_TO_TURN ? 1 : 0;
}

/** The points that this ship has for one turn: 10 to 25. @addr 0000:D53F */
export function battle_movement_points(unit: BattleUnit): u16 {
    const seamanship = battle_captain_ability(Ability.seamanship, unit);
    const speed = u16(udiv16(shl16(mul16(unit.slot.power, g.battle_wind_strength), 3), 150) + 20);
    return uint_max(10, uint_min(25, with_level(udiv16(u16(mul16(speed, seamanship)), 100), unit)));
}

/** Straight on, or 60° to one side. In this order: the original tries left, ahead and right. */
export const WAYS = [5, 0, 1] as const;

/** A step of a course, and what the ship has after it. */
interface Step {
    readonly col: s16;
    readonly row: s16;
    readonly hex: HexId;
    readonly facing: HexDirectionId;
    readonly points: u8;
    readonly charge: u16;
}

/** The steps, up to three, that g.battle_cur_unit can do next from this hex, with its bow in direction `facing`, so many points left, and this turn_charge. */
export function* next_steps(from: HexId, facing: HexDirectionId, points: u8, charge: u16): Generator<Step, void> {
    const unit = g.battle_cur_unit;
    const charged = uint_min(FULL_CHARGE, u16(battle_turn_rate(unit) + charge));
    for (const way of WAYS) {
        if (way !== 0 && battle_turn_allowed(charged) === 0) {
            continue;
        }
        const direction = turned(facing, way);
        const [col, row] = neighbour_of(col_of(from), row_of(from), direction);
        const cost = battle_step_cost(direction, facing, unit);
        if (battle_hex_on_map(col, row) === 0 || !is_free(hex_at(col, row)) || points < cost) {
            continue;
        }
        yield { col, row, hex: hex_at(col, row), facing: direction, points: u8(points - cost), charge: way === 0 ? charged : 0 };
    }
}

/**
 * Marks all hexes (Mark.possible) that g.battle_cur_unit can sail to from here in this turn: see next_steps. battle_mark_reachable clears the marks first. @addr 0000:D8C5
 */
export function battle_plot_reachable(from: HexId, facing: HexDirectionId, points: u8, charge: u16): void {
    for (const step of next_steps(from, facing, points, charge)) {
        marks.set(step.hex, u8(marks.get(step.hex) | Mark.possible));
        battle_plot_reachable(step.hex, step.facing, step.points, step.charge);
    }
}

/**
 * Shows where g.battle_cur_unit can sail from here: battle_plot_reachable with all other marks cleared. The hexes where the next step can go, up to three, are also marked
 * as Mark.choice. @addr 0000:D9E1
 */
export function battle_mark_reachable(from: HexId, facing: HexDirectionId, points: u8, charge: u16): void {
    marks.fill(Mark.none);
    marks.set(from, u8(marks.get(from) | Mark.possible));
    battle_plot_reachable(from, facing, points, charge);
    for (const way of WAYS) {
        // At the edge of the map this can be a hex outside, so another one or other memory. Only where the mark is already there it changes something.
        const hex = hex_at(...neighbour_of(col_of(from), row_of(from), turned(facing, way)));
        if (marks.get(hex) & Mark.possible) {
            marks.set(hex, u8(marks.get(hex) | Mark.choice));
        }
    }
}
