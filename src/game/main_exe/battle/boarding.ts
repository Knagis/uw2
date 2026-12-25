// When a ship boards another one beside it (battle.md section 6): both crews fight, or the enemy's commander wants a duel with the hero.
import { g } from "../../gen/globals.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { rand_n, uint_max, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { imul16, mul16, shr16, u16, u8, udiv16 } from "../../x86/int.ts";
import { uldiv } from "../../x86/longmath.ts";
import { opt } from "../options.ts";
import { ship_in_battle } from "./battle_scene.ts";
import { battle_duel } from "./duel.ts";
import { ALL_POINTS } from "./duel_rules.ts";
import { battle_unit_crewless, becomes_wreck, reward_attack } from "./losses.ts";
import { battle_anim_boarding } from "./moving_pictures.ts";
import { Ability, battle_captain_ability, battle_pooled_attribute } from "./officers.ts";
import { battle_enemy_main_side, fighters_of_hero, HELPER, is_heros } from "./units.ts";

const MOST_KILLED = 50;
const LEAST_PERCENT = 50;

/**
 * How many of the other crew this ship's crew kills in one fight: 1 to 50, with two random numbers. About: fighting sailors × unit.boarding %, and of that 50 to 100 %, more
 * if somebody is good at Swordplay. Even without a crew it's 1. @addr 0000:D708
 */
export function battle_boarding_kills(unit: BattleUnit): u16 {
    const sailors = u16(rand_n(10) + unit.slot.sailors);
    const fighters = fighters_of_hero(unit, sailors) ?? u16(uldiv(mul16(sailors, unit.combat_pct), 100));
    const percent = u16(rand_n(shr16(battle_pooled_attribute(Ability.swordplay, unit), 1)) + LEAST_PERCENT);
    const strength = u16(uldiv(imul16(unit.boarding, fighters), 100));
    return uint_max(1, uint_min(MOST_KILLED, udiv16(u16(mul16(strength, percent)), 100)));
}

/** One crew strikes at the other. Returns how many sailors it loses. */
function strike(by: BattleUnit, at: BattleUnit): u16 {
    const killed = battle_boarding_kills(by);
    const { slot } = at;
    const lost = uint_min(slot.sailors, killed);
    slot.sailors = u16(slot.sailors - lost);
    return lost;
}

/** The crew of g.battle_cur_unit fights with that of the target. Whoever is left there strikes back. @addr 0000:E6C5 */
export function battle_boarding_fight(target: BattleUnit): void {
    const attacker = g.battle_cur_unit;
    const target_lost = strike(attacker, target);
    const lost = strike(target, attacker);
    gameEvent?.({ kind: "boarded", ship: ship_in_battle(attacker), target: ship_in_battle(target), lost, target_lost });
}

/** Is it the hero's flagship, or the flagship of a helper's fleet that is the hero's? */
function is_heros_flagship(target: BattleUnit): boolean {
    const main = battle_enemy_main_side(g.battle_cur_unit);
    return [main, main.at(HELPER)].some((side) => is_heros(side) && side.flagship.p === target.p);
}

/** Does the enemy's commander, whose flagship boards the hero's, challenge him? The better he is with the sword and the fewer sailors the hero has, the more often. */
function wants_duel(target: BattleUnit): boolean {
    const unit = g.battle_cur_unit;
    if (u16(rand_n(15) + battle_captain_ability(Ability.swordplay, unit)) < g.hero.swordplay) {
        return false;
    }
    return rand_n(target.slot.sailors) <= battle_captain_ability(Ability.luck, unit);
}

/** g.duel_balance has the hero's points between two duels, but those of the challenger in a duel. */
function turn_points(): void {
    g.duel_balance = u8(ALL_POINTS - g.duel_balance);
}

/**
 * g.battle_cur_unit boards the target beside it. If both are flagships and the target is the hero's, there may be a duel in place of the fight. If the ship that boards loses
 * its own last sailors it stays in the way as a ship, and orders to attack it stay too (option `boarder_without_crew`). @addr 0000:E704
 */
export function battle_board(target: BattleUnit): void {
    if (g.battle_cur_side.flagship.p === g.battle_cur_unit.p && is_heros_flagship(target) && wants_duel(target)) {
        turn_points();
        battle_duel(0, target);
        turn_points();
        return;
    }
    battle_boarding_fight(target);
    battle_anim_boarding(target);
    if (target.slot.sailors === 0) {
        battle_unit_crewless(target);
    } else {
        reward_attack();
    }
    if (opt.boarder_without_crew && g.battle_cur_unit.slot.sailors === 0) {
        becomes_wreck(g.battle_cur_unit);
    }
}
