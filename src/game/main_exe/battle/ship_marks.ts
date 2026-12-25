// Marks on ships that the player can choose: to attack them, to give them orders, to look at them. Each is drawn on the map, if it's in view, and written into `marks`, where the
// pickers of hex_picker.ts find it. Nobody clears `marks` here.
import { g } from "../../gen/globals.ts";
import { BATTLE_SIDES } from "../../gen/limits.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { host } from "../../machine/host.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { type s16, type u16, u8 } from "../../x86/int.ts";
import { battle_scene } from "./battle_scene.ts";
import { battle_hex_distance, battle_hex_in_view, col_of, Mark, Marker, marks, row_of } from "./hexes.ts";
import { battle_draw_marker } from "./map_pieces.ts";
import { battle_unit_can_fire_from } from "./range.ts";
import { battle_unit_active, enemies_of, is_heros, ships_of, UnitOrder } from "./units.ts";

const is_in_view = (unit: BattleUnit): boolean => battle_hex_in_view(col_of(unit.pos), row_of(unit.pos)) !== 0;
export const is_active = (unit: BattleUnit): boolean => battle_unit_active(unit) !== 0;

/** Writes a mark for this ship, and draws it if the player can see the hex. */
function mark_ship(unit: BattleUnit, mark: u8, marker: u16): void {
    if (is_in_view(unit)) {
        battle_draw_marker(col_of(unit.pos), row_of(unit.pos), marker);
    }
    marks.set(unit.pos, u8(marks.get(unit.pos) | mark));
}

/**
 * Marks the enemies that the ship whose turn it is could attack from where its course ends, also outside of the view: those that its guns reach, and those beside it. Returns 1 if there are
 * any. @addr 0000:A292
 */
export function battle_mark_attack_targets(): s16 {
    const step = g.battle_course_steps;
    const from = g.battle_course(step), facing = g.battle_course_facings(step);
    const [col, row] = [col_of(from), row_of(from)];
    let found: s16 = 0;
    for (const unit of enemies_of(g.battle_cur_unit)) {
        if (!is_active(unit)) {
            continue;
        }
        const [to_col, to_row] = [col_of(unit.pos), row_of(unit.pos)];
        if (battle_unit_can_fire_from(g.battle_cur_unit, col, row, facing, to_col, to_row)) {
            mark_ship(unit, Mark.in_range, Marker.in_range);
            found = 1;
        }
        if (battle_hex_distance(col, row, to_col, to_row) === 1) {
            mark_ship(unit, Mark.beside, Marker.beside);
            found = 1;
        }
    }
    return found;
}

/** Marks those of these ships that are in view; returns 1 if there are any. */
function mark_choices(units: Iterable<BattleUnit>, marker: u16): s16 {
    let found: s16 = 0;
    for (const unit of units) {
        if (is_in_view(unit)) {
            mark_ship(unit, Mark.choice, marker);
            found = 1;
        }
    }
    sceneShown?.(battle_scene(host.irq0));
    return found;
}

/** The ships that come after the flagship, without those that are lost: to these it can give orders. */
export function* ships_to_order(): Generator<BattleUnit, void> {
    for (let unit = g.battle_cur_unit.next; unit.p !== 0; unit = unit.next) {
        if (is_active(unit)) {
            yield unit;
        }
    }
}

/** Marks the ships in view to which the flagship can give orders. @addr 0000:A3C9 */
export function battle_mark_own_ships(): s16 {
    return mark_choices(ships_to_order(), Marker.choice);
}

/** The enemies that still take part. */
export function* active_enemies(): Generator<BattleUnit, void> {
    for (const unit of enemies_of(g.battle_cur_unit)) {
        if (is_active(unit)) {
            yield unit;
        }
    }
}

/** Marks the enemies in view, as targets of an order. @addr 0000:A44A */
export function battle_mark_enemy_ships(): s16 {
    return mark_choices(active_enemies(), Marker.possible);
}

/** The ships of all other fleets, also of who helps the hero, and also the lost ones. */
export function* ships_of_others(): Generator<BattleUnit, void> {
    for (let side = 0; side < BATTLE_SIDES; side++) {
        if (!is_heros(g.battle_sides(side))) {
            yield* ships_of(g.battle_sides(side));
        }
    }
}

const has_left = (unit: BattleUnit): boolean => (unit.orders & UnitOrder.left) !== 0;

/** Marks the ships of all other fleets in view, for Info > Other Ships; also the place where one has sunk. @addr 0000:A4E6 */
export function battle_mark_other_ships(): s16 {
    return mark_choices([...ships_of_others()].filter((unit) => !has_left(unit)), Marker.possible);
}
