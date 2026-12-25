// Who commands a ship in a battle, and what he is good at (battle.md sections 4, 5 and 7). On the hero's own ship his First Mate and his Chief Navigator help him: where
// something is "pooled", the best of the three counts.
import { g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { ID_NONE, MATES_MOST } from "../../gen/limits.ts";
import type { BattleUnit, Person } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { s16, u16, u8 } from "../../x86/int.ts";
import { crew_find_by_post, Post } from "../core/crew.ts";
import { level_add_exp } from "../core/levels.ts";
import { id_of_person, person_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ship_remove } from "../port/ships.ts";
import { report_ship_lost } from "../sea/ships_lost.ts";

/** The abilities of a person, in the order of person_t. */
export const Ability = { leadership: 0, seamanship: 1, knowledge: 2, intuition: 3, courage: 4, swordplay: 5, charm: 6, luck: 7 } as const;
const ABILITIES = 0x14; // person_t.leadership
const GUNNERY = 0x04; // person_t.skills

const ability_of = (person: Person, ability: u8): u8 => ds.rd8(person.p + ABILITIES + ability);

/** Who decides how well this ship does: its captain, and on the hero's ship also the First Mate and the Chief Navigator, if he has them. Option `mate_jobs`: only the First Mate. */
function* officers_of(unit: BattleUnit): Generator<Person, void> {
    yield unit.captain;
    if (unit.captain.p === g.hero.p) {
        for (const post of opt.mate_jobs ? [Post.first_mate] : [Post.first_mate, Post.chief_navigator]) {
            const mate = crew_find_by_post(post);
            if (mate !== ID_NONE) {
                yield person_ptr(mate);
            }
        }
    }
}

function best_of(unit: BattleUnit, value: (officer: Person) => u8): u8 {
    let best: u8 = 0;
    for (const officer of officers_of(unit)) {
        best = value(officer) > best ? value(officer) : best;
    }
    return best;
}

/** The captain's own ability (see Ability), without the help of others. @addr 0000:D1D5 */
export function battle_captain_ability(ability: u8, unit: BattleUnit): u8 {
    return ability_of(unit.captain, ability);
}

/** This ability (see Ability) of whoever is best at it, pooled. @addr 0000:D1E1 */
export function battle_pooled_attribute(ability: u8, unit: BattleUnit): u8 {
    return best_of(unit, (officer) => ability_of(officer, ability));
}

/** The Battle Level, pooled. @addr 0000:D247 */
export function battle_pooled_battle_level(unit: BattleUnit): u8 {
    return best_of(unit, (officer) => officer.battle_level);
}

/** Does the captain, or one of those who help him, know Gunnery? @addr 0000:D29C */
export function battle_has_gunnery(unit: BattleUnit): s16 {
    for (const officer of officers_of(unit)) {
        if (officer.skills & GUNNERY) {
            return 1;
        }
    }
    return 0;
}

export const BATTLE_LEVEL = 0x1D, BATTLE_EXP = 0x20; // person_t
const MOST = 100;

/**
 * More battle experience for somebody. With each level that he gains, Courage grows by 0 to 2 and Swordplay by 0 or 1; see also level_add_exp. @addr 0000:E3BE
 */
export function sailor_add_battle_exp(person: Person, exp: u16): void {
    const gained = level_add_exp(u16(person.p + BATTLE_LEVEL), u16(person.p + BATTLE_EXP), person, s16(exp));
    for (let i = 0; i < gained; i++) {
        person.courage = u8(uint_min(MOST, u16(rand_n(3) + person.courage)));
        person.swordplay = u8(uint_min(MOST, u16(rand_n(2) + person.swordplay)));
    }
    if (gained !== 0) {
        gameEvent?.({ kind: "levelGained", person: id_of_person(person), skill: "battle", level: person.battle_level });
    }
}

/** Battle experience for the captain of a ship in the hero's fleet. Option `mate_jobs`: the First Mate, who helps the hero on his ship, learns as much as he does. */
export function captain_learns(captain: Person, exp: u16): void {
    sailor_add_battle_exp(captain, exp);
    const mate = opt.mate_jobs && captain.p === g.hero.p ? crew_find_by_post(Post.first_mate) : ID_NONE;
    if (mate !== ID_NONE) {
        sailor_add_battle_exp(person_ptr(mate), exp);
    }
}

/** person_t.loyalty: captains with less leave the hero when it gets serious. */
export const LOYAL = 40;
const FIRST_PORT = 3, PORTS_TO_WAIT_IN = 54; // where a captain who has left goes

/** The captain of this ship doesn't want to serve the hero any more, and sails away with the ship. Later he can be met in a port. @addr 0000:E8E5 */
export function sailor_dismiss(slot: ShipSlotId): void {
    report_ship_lost(slot, "deserted", true);
    const { captain } = supply_ptr(slot);
    for (let i = 0; i < MATES_MOST; i++) {
        if (g.mate_roster(i) === captain) {
            g.set_mate_roster(i, ID_NONE);
        }
    }
    ship_remove(slot);
    const person = person_ptr(captain);
    person.post = Post.none;
    person.fleet = ID_NONE;
    person.port = u8(rand_n(PORTS_TO_WAIT_IN) + FIRST_PORT);
}
