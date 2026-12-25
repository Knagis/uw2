// The turn of a ship that the computer sails (battle.md section 8): all but the hero's flagship. Nothing in it is random but the attack at the end.
import { g } from "../../gen/globals.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { take_time } from "../../machine/pace.ts";
import { idiv16, lt16, mul16, s16, shl16, u8, udiv16 } from "../../x86/int.ts";
import { ship_ptr } from "../core/tables.ts";
import { battle_ai_pick_destination } from "./ai_goals.ts";
import { battle_ai_build_maps } from "./ai_maps.ts";
import { ship_in_battle } from "./battle_scene.ts";
import { battle_board } from "./boarding.ts";
import { battle_plot_path, battle_sail_path } from "./courses.ts";
import { battle_fire } from "./fire.ts";
import { col_of, Mark, marks, row_of } from "./hexes.ts";
import { battle_unit_can_fire_at } from "./range.ts";
import { battle_check_flagship_lost, battle_unit_active, battle_unit_adjacent_to_hex, enemies_of, is_players, UnitOrder } from "./units.ts";

// ------------------------------------------------------------ whom to attack
/** How a ship attacks. */
export const Attack = { not: 0, fire: 1, board: 2 } as const;

/**
 * How can g.battle_cur_unit attack this ship from where it is now (see Attack)? The original asks first for what the orders want, but both at once are never possible: guns
 * don't reach a ship right beside it. @addr 0000:E7DA
 */
export function battle_ai_attack_choice(target: BattleUnit): s16 {
    if (battle_unit_active(target) === 0) {
        return Attack.not;
    }
    const unit = g.battle_cur_unit;
    const [col, row] = [col_of(target.pos), row_of(target.pos)];
    if (battle_unit_can_fire_at(unit, col, row) !== 0) {
        return Attack.fire;
    }
    return battle_unit_adjacent_to_hex(unit, col, row) !== 0 ? Attack.board : Attack.not;
}

/**
 * Looks for a ship that g.battle_cur_unit can attack: the one that the player has chosen for it, else the first one of the main enemy, then of who helps him. It's
 * g.battle_ai_target then. Returns how, see Attack. @addr 0000:E853
 */
export function battle_cpu_pick_target(): s16 {
    const unit = g.battle_cur_unit;
    if (unit.orders & UnitOrder.has_target) {
        const how = battle_ai_attack_choice(unit.target);
        if (how !== Attack.not) {
            g.battle_ai_target = unit.target;
            return how;
        }
    }
    for (const enemy of enemies_of(unit)) {
        const how = battle_ai_attack_choice(enemy);
        if (how !== Attack.not) {
            g.battle_ai_target = enemy;
            return how;
        }
    }
    return Attack.not;
}

/** g.battle_cur_unit attacks if it can. @addr 0000:E8C8 */
export function battle_cpu_attack(): void {
    const how = battle_cpu_pick_target(), target = g.battle_ai_target;
    const attack = (): void => {
        if (how === Attack.fire) {
            battle_fire(target);
        } else if (how === Attack.board) {
            battle_board(target);
        }
    };
    if (how !== Attack.not && is_players(target)) {
        take_time(attack); // with `quick_battles` the rest was faster
    } else {
        attack();
    }
}

// ------------------------------------------------------------ the turn
/** Does the fleet of g.battle_cur_side still have courage? Its flagship must have more than 40 % of its sailors and of its durability, and it mustn't have left. @addr 0000:996A */
export function battle_morale_holds(): s16 {
    const { flagship } = g.battle_cur_side;
    const { slot } = flagship;
    const enough = idiv16(s16(shl16(ship_ptr(slot.ship).max_sailors, 2)), 10);
    return lt16(enough, slot.sailors) && u8(udiv16(mul16(slot.max_durability, 4), 10)) < slot.durability && (flagship.orders & UnitOrder.left) === 0 ? 1 : 0;
}

/** After g.battle_cur_unit has sailed: it attacks if its hex was good for that, not if somebody just happens to be there. @addr 0000:A13F */
export function battle_ai_attack_after_move(): void {
    const unit = g.battle_cur_unit;
    if (battle_unit_active(unit) !== 0 && marks.get(unit.pos) & Mark.choice) {
        battle_cpu_attack();
    }
}

/**
 * The turn of g.battle_cur_unit. When its flagship is in a bad state it flees from now on, see battle_morale_holds. Returns 0 if the battle is over. A ship at the edge that
 * flees has left, but still makes its way to where the ship before it went, if it could get there: nobody sees it, it only takes its time. @addr 0000:A257
 */
export function battle_ai_ship_turn(): s16 {
    const unit = g.battle_cur_unit;
    if (battle_unit_active(unit) === 0) {
        return 1;
    }
    if (battle_morale_holds() === 0) {
        const { orders } = unit;
        unit.orders = u8(orders | UnitOrder.flee);
        if (unit.orders !== orders) {
            gameEvent?.({ kind: "ordersChanged", ship: ship_in_battle(unit), orders: unit.orders });
        }
    }
    battle_ai_build_maps();
    battle_ai_pick_destination();
    battle_plot_path();
    battle_sail_path();
    battle_ai_attack_after_move();
    return battle_check_flagship_lost();
}
