// What decides a duel (battle.md section 10): what both have in their hands and wear, what the computer does, and what a strike takes. Attack and defence are numbers
// that go into different terms; there is no table that says which one beats which.
import { g } from "../../gen/globals.ts";
import type { ItemId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE } from "../../gen/limits.ts";
import type { DuelCombatant, Person } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { idiv16, imul16, mul16, s16, shl16, shr16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { item_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";

// ------------------------------------------------------------ both sides
/** The points of both together. Who has none is beaten. */
export const ALL_POINTS = 200;

/** Is it the hero who attacks in this exchange? */
export const hero_attacks = (): boolean => g.duel_attacker === g.duel_player_side;

/** The points of the hero and of his opponent. */
export function duel_points(): { readonly hero: u16; readonly foe: u16 } {
    const [challenger, other]: readonly [u16, u16] = [g.duel_balance, u16(ALL_POINTS - g.duel_balance)];
    return g.duel_player_side === 0 ? { hero: challenger, foe: other } : { hero: other, foe: challenger };
}

/** Who fights against the hero. */
export const duel_opponent = (): Person => (g.duel_player_side === 0 ? g.duel_other : g.duel_challenger);

/** What both have in their hands and wear. */
export const duel_arms = (): { readonly hero: DuelCombatant; readonly foe: DuelCombatant } =>
    ({ hero: g.duel_combatants(g.duel_player_side), foe: g.duel_combatants(u16(1 - g.duel_player_side)) });

// ------------------------------------------------------------ moves
const MOVE_BITS = 2;
/** Attacks: Thrust, Slash, Strike. Defences: Parry, Block, Dodge. */
export type Move = 0 | 1 | 2;

/** A history with one more move in it. */
const with_move = (history: u8, move: u8): u8 => u8(shl16(history, MOVE_BITS) | move);
/** The newest move of a history, and the one before it, which was a defence if this is an attack. */
export const moves_of = (history: u8): { readonly move: Move; readonly previous: Move } =>
    ({ move: (history & 3) as Move, previous: ((history >> MOVE_BITS) & 3) as Move });

/** What the hero and his opponent have done last. */
export const duel_histories = (): { readonly hero: u8; readonly foe: u8 } => {
    const [challenger, other] = [g.duel_history_challenger, g.duel_history_other];
    return g.duel_player_side === 0 ? { hero: challenger, foe: other } : { hero: other, foe: challenger };
};

/** The challenger has made this move, or the other one. */
export function remember_move(is_challenger: boolean, move: u8): void {
    if (is_challenger) {
        g.duel_history_challenger = with_move(g.duel_history_challenger, move);
    } else {
        g.duel_history_other = with_move(g.duel_history_other, move);
    }
}

/** A roll of 0 to 9 below the first number gives the first move, above the second number the third, else the second. */
type Odds = readonly [below: number, above: number];
const MOSTLY_FIRST: Odds = [6, 7], MOSTLY_SECOND: Odds = [2, 7], MOSTLY_THIRD: Odds = [2, 3], EVEN: Odds = [3, 6];
/** By the family of the weapon: 0 straight or none, 1 fencing, 2 curved, 3 heavy. Each family is used for the attack in which it's better. */
const ATTACKS: readonly Odds[] = [EVEN, MOSTLY_FIRST, MOSTLY_SECOND, MOSTLY_THIRD];
const HEAVY_ARMOUR = 60, LIGHT_ARMOUR = 20;

/**
 * The computer chooses its attack or defence, by chance and by what it has in its hands and wears. It does so before the player sees his menu. As none of its men wears an armour below 20 or from 60 on,
 * it blocks six times out of ten.
 * @addr 0FC4:14C9
 */
export function duel_ai_choose_move(): void {
    const { family, armour_rating } = duel_arms().foe;
    const rating = s16(armour_rating);
    const defences = rating >= HEAVY_ARMOUR ? MOSTLY_FIRST : rating >= LIGHT_ARMOUR ? MOSTLY_SECOND : MOSTLY_THIRD;
    const [below, above] = hero_attacks() ? defences : ATTACKS[family] ?? EVEN;
    const roll = rand_n(10);
    remember_move(g.duel_player_side !== 0, roll < below ? 0 : roll > above ? 2 : 1);
}

// ------------------------------------------------------------ what a strike takes
/** How strong somebody's attack is without a weapon. @addr 0FC4:1684 */
export function duel_base_power(p: Person): s16 {
    return s16(idiv16(s16(mul16(p.swordplay, p.battle_level)), 50) + (p.swordplay >> 1));
}

const MOST_DAMAGE = 50; // before the level of the attacker is added
const MOST_LEVELS = 20; // of the defender's count

/**
 * How many points the attack of this exchange takes; 0: it's warded off. Takes two random numbers.
 * - power = (weapon + swordplay / 2 + swordplay * level / 50) * (4 - the attacker's last defence) / 4, and of this a part: 25 % for each number of the attack, 50 % for a weapon, and the rating of the
 *   weapon if it belongs to this attack
 * - protection = armour + the defender's level, at most 20, + 10 for Parry, 5 for Block
 * - damage = (100 - protection) % of the power, at most 50, + random(level / 2)
 * - it's warded off if random(100) <= 2 * (5, 7, 9 for Parry, Block, Dodge) * (4 - the defender's last attack) - armour / 2
 *
 * Both tests take negative numbers for very large ones: with a protection over 100 the damage is 50 and more, and with heavy armour some defences always ward off (option `duel_armour_wrap`).
 * @addr 0FC4:2529
 */
export function duel_compute_damage(): u16 {
    const by_challenger = g.duel_attacker === 0;
    const [attacker, defender] = by_challenger ? [g.duel_challenger, g.duel_other] : [g.duel_other, g.duel_challenger];
    const [attack, defence] = by_challenger ? [moves_of(g.duel_history_challenger), moves_of(g.duel_history_other)] : [moves_of(g.duel_history_other), moves_of(g.duel_history_challenger)];
    const { weapon_rating, family } = g.duel_combatants(g.duel_attacker);
    const { armour_rating } = g.duel_combatants(u16(1 - g.duel_attacker));

    const percent = u16((weapon_rating !== 0 ? 50 : 0) + 25 * attack.move + (family === attack.move + 1 ? weapon_rating : 0));
    const strength = shr16(u16(mul16(u16(weapon_rating + duel_base_power(attacker)), 4 - attack.previous)), 2);
    const power = udiv16(u16(mul16(strength, percent)), 100);
    const protection = u16((2 - defence.move) * 5 + armour_rating + uint_min(defender.battle_level, MOST_LEVELS));
    const damage = uint_min(u16(idiv16(s16(imul16(s16(100 - protection), s16(power))), 100)), MOST_DAMAGE);
    const more = rand_n(shr16(attacker.battle_level, 1));

    const roll = rand_n(100);
    const score = u16(2 * (2 * defence.move + 5) * (4 - defence.previous) - (armour_rating >> 1));
    const is_warded_off = opt.duel_armour_wrap ? s16(score) >= s16(roll) : score >= roll;
    return is_warded_off ? 0 : u16(damage + more);
}

// ------------------------------------------------------------ what they fight with
/** item_t.kind: the lower four bits, and whether the hero wears it. The first four kinds are the families of swords. */
const KIND = 0x0F, WORN = 0x10, HEAVY_SWORD = 3, ARMOUR = 6;

/** The opponent's weapon by his battle level, 8 levels each. */
const WEAPONS: readonly ItemId[] = [15, 7, 13];
/** From level 24 on, by his navigation level modulo 3. */
const BEST_WEAPONS: readonly ItemId[] = [12, 14, 11];
/** His armour by his navigation level, 8 levels each. */
const ARMOURS: readonly ItemId[] = [17, 18, 19, 19];
const BEST_LEVEL = 24;

/**
 * The hero fights with his items in use. His opponent has no items; what he fights with follows from his levels: from Saber to Blue Crescent, from Chain Mail to Plate Mail.
 * The ratings of all armours that the hero wears are added. The game lets him put on only one, and he can't sell it or give it away then. But in Joao's story Poseidon's Staff comes in place of the last of
 * 20 items (SNR1, section 3, part 12), and an armour that he wore there is still worn when he buys it again. Option `duel_armour_sum`: only the best one counts.
 * @addr 0FC4:268C
 */
export function duel_setup_equipment(): void {
    const { hero, foe } = duel_arms();
    hero.family = 0;
    hero.armour = ID_NONE;
    hero.weapon = ID_NONE;
    hero.armour_rating = 0;
    hero.weapon_rating = 0;
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const id = g.inventory(i);
        if (id === ID_NONE) {
            continue;
        }
        const { kind, stat } = item_ptr(id);
        if ((kind & WORN) === 0) {
            continue;
        }
        if ((kind & KIND) <= HEAVY_SWORD) {
            hero.weapon = id;
            hero.family = kind & KIND;
            hero.weapon_rating = stat;
        } else if ((kind & KIND) === ARMOUR && !opt.duel_armour_sum) {
            hero.armour = id;
            hero.armour_rating = u16(hero.armour_rating + stat);
        } else if ((kind & KIND) === ARMOUR && stat >= hero.armour_rating) {
            hero.armour = id;
            hero.armour_rating = stat;
        }
    }

    const { battle_level, sea_level } = duel_opponent();
    foe.weapon = battle_level >= BEST_LEVEL ? BEST_WEAPONS[urem16(sea_level, 3)]! : WEAPONS[battle_level >> 3]!;
    const weapon = item_ptr(foe.weapon);
    foe.family = weapon.kind & KIND;
    foe.weapon_rating = weapon.stat;
    foe.armour = ARMOURS[uint_min(sea_level, BEST_LEVEL) >> 3]!;
    foe.armour_rating = item_ptr(foe.armour).stat;
}
