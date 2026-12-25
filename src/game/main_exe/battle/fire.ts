// Volleys (battle.md section 5): how much damage one does, what it hits, and what comes after it. The order of the random numbers is part of the game.
import { g } from "../../gen/globals.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { rand_n, uint_max, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, imul16, mul16, s16, shr16, u16, u8 } from "../../x86/int.ts";
import { lmul, uldiv } from "../../x86/longmath.ts";
import { ship_ptr, ship_type_ptr } from "../core/tables.ts";
import { ship_in_battle } from "./battle_scene.ts";
import { battle_unit_crewless, battle_unit_sink, reward_attack } from "./losses.ts";
import { battle_anim_cannon_fire } from "./moving_pictures.ts";
import { Ability, battle_has_gunnery, battle_pooled_attribute, battle_pooled_battle_level } from "./officers.ts";
import { battle_unit_distance, fighters_of_hero } from "./units.ts";

/** How strong a volley of this ship is over so many steps. With 0 steps, which happens where a lost ship lies, it's a byte of unit.shots. */
export const firepower_over = (unit: BattleUnit, steps: u8): u8 => unit.firepower(u16(steps - 1));

const DIVISOR = 40, DIVISOR_WITH_GUNNERY = 20;
const LEAST_PERCENT = 50, LEAST_MAXIMUM = 50;

/**
 * The damage of a volley over so many steps, at least 1, with two random numbers. About: guns × strength × (Leadership × (Battle Level + 50) / 100) / 40,000, twice as much
 * with Gunnery, and of that 50 to 100 %, more if somebody is good at Swordplay; but not over 50 to 100, depending on the captain's Battle Level. Two guns need two fighting
 * sailors. @addr 0000:D785
 */
export function battle_volley_damage(unit: BattleUnit, distance: u16): u16 {
    const leadership = battle_pooled_attribute(Ability.leadership, unit);
    const command = u16(idiv16(s16(mul16(battle_pooled_battle_level(unit), leadership)), 100) + shr16(leadership, 1));
    const fighters = fighters_of_hero(unit, unit.slot.sailors) ?? u16(uldiv(imul16(unit.combat_pct, unit.slot.sailors), 100));
    const guns = uint_min(shr16(fighters, 1), shr16(unit.slot.guns, 1));
    const strength = uldiv(mul16(firepower_over(unit, u8(distance)), guns), 10);
    const divisor = battle_has_gunnery(unit) ? DIVISOR_WITH_GUNNERY : DIVISOR;
    const full = u16(uldiv(lmul(uldiv(strength + divisor - 1, divisor), command), 100));
    const percent = u16(rand_n(shr16(battle_pooled_attribute(Ability.swordplay, unit), 1)) + LEAST_PERCENT);
    const damage = u16(uldiv(lmul(full, percent), 100));
    const maximum = u16(rand_n(shr16(unit.captain.battle_level, 1)) + LEAST_MAXIMUM);
    return uint_max(1, uint_min(damage, maximum));
}

/** What else a volley can hit. */
const Part = { max_durability: 1, power: 2, tacking: 4 } as const;
const ALL_PARTS = 7;
const ONE_TO_THREE_PARTS = [1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 3, 3, 5, 5, 6, 6, 7] as const;
const TWO_OR_THREE_PARTS = [3, 3, 5, 5, 6, 6, 7] as const;

/** Which parts a volley with this damage hits. Under 10 mostly none; from 20 on two at least, and from 40 on all. */
function parts_hit(damage: u16): u8 {
    let parts: u8 = 0;
    if (damage >= 10 || rand_n(5) === 0) {
        parts = ONE_TO_THREE_PARTS[rand_n(ONE_TO_THREE_PARTS.length)]!;
    }
    if (damage >= 20) {
        parts = TWO_OR_THREE_PARTS[rand_n(TWO_OR_THREE_PARTS.length)]!;
    }
    return damage >= 40 ? ALL_PARTS : parts; // not a table size
}

/** What a part of the ship or the crew loses: half of the damage and up to 2 more, but not more than there is. */
const part_of = (damage: u16, what: u16): u16 => uint_min(what, u16(rand_n(3) + shr16(damage, 1)));

/** What a volley of g.battle_cur_unit does to the target: it loses durability and sailors, and perhaps Power, Tacking and a point of its highest durability. @addr 0000:E4DB */
export function battle_apply_volley(target: BattleUnit): void {
    const { slot } = target;
    const attacker = g.battle_cur_unit;
    const damage = battle_volley_damage(attacker, u8(battle_unit_distance(attacker, target)));
    const parts = parts_hit(damage);
    const { durability, sailors, max_durability, power, turn } = slot;

    slot.durability = u8(uint_min(u16(durability - uint_min(durability, damage)), max_durability));
    slot.sailors = u16(sailors - part_of(damage, sailors));
    if (parts & Part.max_durability) {
        const least = shr16(ship_type_ptr(ship_ptr(slot.ship).type).durability, 2);
        slot.max_durability = u8(uint_max(least, u16(max_durability - 1)));
    }
    if (parts & Part.power) {
        slot.power = u8(power - part_of(damage, power));
    }
    if (parts & Part.tacking) {
        slot.turn = u8(turn - part_of(damage, turn));
    }
    gameEvent?.({
        kind: "volleyFired", ship: ship_in_battle(attacker), target: ship_in_battle(target), durability: u8(durability - slot.durability), sailors: u16(sailors - slot.sailors),
        max_durability: u8(max_durability - slot.max_durability), power: u8(power - slot.power), tacking: u8(turn - slot.turn),
    });
}

/** g.battle_cur_unit fires at the target, which can sink or lose its last sailors. @addr 0000:E672 */
export function battle_fire(target: BattleUnit): void {
    battle_apply_volley(target);
    battle_anim_cannon_fire(target);
    if (target.slot.durability === 0) {
        battle_unit_sink(target);
    } else if (target.slot.sailors === 0) {
        battle_unit_crewless(target);
    } else {
        reward_attack();
    }
    const unit = g.battle_cur_unit;
    unit.shots = u16(unit.shots - 1);
}
