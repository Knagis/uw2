// What the guns of a ship can hit (battle.md section 5). They stand at its sides, so the target has to be to the left or to the right of the ship, and at least two steps
// away: ships side by side can only board.
import type { HexDirectionId } from "../../gen/ids.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { int_abs } from "../../kl/math.ts";
import { type s16, urem16 } from "../../x86/int.ts";
import { col_of, offset_to, row_of, steps_to } from "./hexes.ts";

/** Can guns that reach `range` steps hit the hex to_col, to_row from a ship at col, row whose bow points to `facing`? @addr 0000:D5B2 */
export function battle_can_fire(col: s16, row: s16, facing: HexDirectionId, range: s16, to_col: s16, to_row: s16): s16 {
    const [right, down] = offset_to(col, row, to_col, to_row);
    const steps = steps_to(right, down);
    if (steps > range || steps === 1) {
        return 0;
    }
    const [dx, dy] = [int_abs(right), int_abs(down)];
    let is_beside: boolean;
    switch (urem16(facing, 3)) { // a ship looks the same to its guns when it turns around
        case 0: // north or south
            is_beside = dy <= dx;
            break;
        case 1: // north-east or south-west: the target is up and to the left, or down and to the right
            is_beside = dx <= dy && (right <= 0 && down <= 0 || right >= 0 && down >= 0);
            break;
        default: // south-east or north-west
            is_beside = dx <= dy && (right <= 0 && down >= 0 || right >= 0 && down <= 0);
    }
    return is_beside ? 1 : 0;
}

/** Can this ship fire at that hex from where it is? Without shots it can't. @addr 0000:D699 */
export function battle_unit_can_fire_at(unit: BattleUnit, to_col: s16, to_row: s16): s16 {
    return battle_unit_can_fire_from(unit, col_of(unit.pos), row_of(unit.pos), unit.facing, to_col, to_row);
}

/** Could this ship fire at that hex if it were at col, row, with its bow in this direction? @addr 0000:D6DB */
export function battle_unit_can_fire_from(unit: BattleUnit, col: s16, row: s16, facing: HexDirectionId, to_col: s16, to_row: s16): s16 {
    return unit.shots === 0 ? 0 : battle_can_fire(col, row, facing, unit.gun_range, to_col, to_row);
}
