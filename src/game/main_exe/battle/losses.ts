// Ships that are out: they have sunk, left, or have no crew any more (battle.md sections 5 to 8). All of them stay in the chain of their side, with their last place and their
// shots, and the computer's ships go on reckoning with them.
import { g } from "../../gen/globals.ts";
import type { HexId } from "../../gen/ids.ts";
import { BattleUnit } from "../../gen/types.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { mul16, u16, u8 } from "../../x86/int.ts";
import { ship_in_battle } from "./battle_scene.ts";
import { HexBit } from "./hexes.ts";
import { battle_draw_all_ships, battle_erase_ship } from "./map_view.ts";
import { captain_learns } from "./officers.ts";
import { enemies_of, is_heros, UnitOrder } from "./units.ts";

const EXP_FOR_ATTACK = 10, EXP_FOR_LAST_HIT = 10; // the second one for each point of durability that the ship could have

/** Battle experience for the captain of g.battle_cur_unit, if he is one of the hero's. */
function add_exp(exp: u16): void {
    if (is_heros(g.battle_cur_side)) {
        captain_learns(g.battle_cur_unit.captain, exp);
    }
}

/** After an attack by g.battle_cur_unit that didn't finish the target. */
export const reward_attack = (): void => add_exp(EXP_FOR_ATTACK);

const reward_last_hit = (target: BattleUnit): void => add_exp(u16(mul16(EXP_FOR_LAST_HIT, target.slot.max_durability)));

/** Nobody has the order to attack this ship any more. Only its enemies can have it. @addr 0000:E359 */
export function battle_clear_targets_on(unit: BattleUnit): void {
    for (const enemy of enemies_of(unit)) {
        if (enemy.orders & UnitOrder.has_target && enemy.target.p === unit.p) {
            enemy.target = new BattleUnit(0);
            enemy.orders = u8(enemy.orders & ~UnitOrder.has_target);
        }
    }
}

/** The ship whose turn it is, g.battle_cur_unit, leaves the battle. @addr 0000:E3A4 */
export function battle_unit_leave(): void {
    const unit = g.battle_cur_unit;
    battle_erase_ship(unit);
    battle_clear_targets_on(unit);
    unit.orders = u8(unit.orders | UnitOrder.left);
    gameEvent?.({ kind: "shipLeft", ship: ship_in_battle(unit) });
}

/** The ship sinks: g.battle_cur_unit has hit it. @addr 0000:E421 */
export function battle_unit_sink(unit: BattleUnit): void {
    reward_last_hit(unit);
    battle_erase_ship(unit);
    battle_clear_targets_on(unit);
    unit.slot.status = 0;
    gameEvent?.({ kind: "shipSunk", ship: ship_in_battle(unit) });
}

/** From now on this hex counts as land. */
function block_hex(hex: HexId): void {
    g.set_battle_map(hex, u8(g.battle_map(hex) & HexBit.picture | HexBit.blocked));
}

/** A ship without a crew stays where it is, and nobody can sail there. */
export function becomes_wreck(unit: BattleUnit): void {
    block_hex(unit.pos);
    battle_clear_targets_on(unit);
    battle_draw_all_ships();
    gameEvent?.({ kind: "shipCrewless", ship: ship_in_battle(unit) });
}

/** The ship has no crew any more, because g.battle_cur_unit has attacked it. @addr 0000:E463 */
export function battle_unit_crewless(unit: BattleUnit): void {
    reward_last_hit(unit);
    becomes_wreck(unit);
}
