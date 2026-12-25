// Sailors and mates: in the Pub, in the Lodge, and in the menu Crew (F2), which is there in the street and at sea.
import { g } from "../../src/game/gen/globals.ts";
import type { PersonId, ShipSlotId } from "../../src/game/gen/ids.ts";
import { ID_NONE } from "../../src/game/gen/limits.ts";
import { crew_find_by_post, mates, Post } from "../../src/game/main_exe/core/crew.ts";
import { person_ptr, ship_slot_ptr, supply_ptr } from "../../src/game/main_exe/core/tables.ts";
import { RECRUITED } from "../../src/game/main_exe/port/pub_crew.ts";
import { List } from "../../src/game/main_exe/ui/list.ts";
import { Keys, Stuck } from "./device.ts";
import { active_ships } from "./fleet.ts";
import type { Script } from "./game.ts";
import { type Hands, MenuOf } from "./hands.ts";

const InPub = { recruit: 0, dismiss: 1, treat: 2, meet: 3 } as const;
const InLodge = { check_in: 0, gossip: 1 } as const;
/** The menu for a guest of the Pub: Treat, Gossip, Hire; and for one of the Lodge: Meet, Hire. */
const GUEST = { menu: 12, treat: 0, hire: 2 } as const, LODGER = { menu: 3, hire: 1 } as const;
const CREW = 27;
const InCrew = { change_captain: 0, change_duty: 1, transfer: 2, assign: 3 } as const;

/** How many sailors a ship is to have. */
export interface Manning {
    readonly slot: ShipSlotId;
    readonly sailors: number;
}
const missing = (manning: readonly Manning[]): number => manning.reduce((sum, { slot, sailors }) => sum + Math.max(sailors - ship_slot_ptr(slot).sailors, 0), 0);

/**
 * Pub > Recruit Crew: hires sailors until each ship has so many, the first ones first, if so many want to come and the hero can pay them. Once a day. Returns how many he has hired.
 */
export function* recruit(h: Hands, manning: readonly Manning[]): Script<number> {
    const wanted = missing(manning);
    if (wanted === 0 || (g.day_flags & RECRUITED) !== 0) {
        return 0;
    }
    yield* h.choose(MenuOf.pub, InPub.recruit);
    if (h.sees_yes_no) { // hardly anybody will come
        yield* h.say(true);
    }
    if (!h.sees_number) {
        return 0; // no gold, no free bunk, or nobody
    }
    let left = Math.min(wanted, g.numpad_max);
    const hired = left;
    yield* h.enter_number(left);
    for (const { slot, sailors } of manning) {
        const now = ship_slot_ptr(slot).sailors, more = Math.min(sailors - now, left);
        if (more > 0) {
            yield* h.choose_in_list(List.ship_sailors, slot);
            yield* h.enter_number(now + more);
            left -= more;
        }
    }
    yield* h.back_to(MenuOf.pub);
    return hired;
}

/** Pub > Dismiss Crew: so many sailors stay on these ships. */
export function* dismiss(h: Hands, manning: readonly Manning[]): Script {
    const fewer = manning.filter(({ slot, sailors }) => ship_slot_ptr(slot).sailors > sailors);
    if (fewer.length === 0) {
        return;
    }
    yield* h.choose(MenuOf.pub, InPub.dismiss);
    for (const { slot, sailors } of fewer) {
        yield* h.choose_in_list(List.ship_sailors, slot);
        yield* h.enter_number(sailors);
        yield* h.say(true);
    }
    yield* h.back_to(MenuOf.pub);
}

/** Pub > Treat: a round for everybody, so many bottles at most. More sailors want to come then: up to 100 for each title and one more. Returns what it cost. */
export function* treat(h: Hands, bottles = 50): Script<number> {
    const gold = g.gold;
    yield* h.choose(MenuOf.pub, InPub.treat);
    if (h.sees_number) {
        yield* h.enter_number(Math.min(bottles, g.numpad_max));
    }
    yield* h.back_to(MenuOf.pub);
    return gold - g.gold;
}

/** A guest of the Pub who likes the hero less than this doesn't join him; a drink helps. */
const LIKES_HIM = 31, MOST_DRINKS = 6;

/**
 * Asks everybody in the Pub or in the Lodge, where the hero is now, whom `wants` likes, to join the crew, until one says yes. Returns the new mate; he has no duty yet. In the Pub he must like the hero
 * already, in the Lodge that doesn't matter; and nobody follows somebody whom he is better than. `treats`: buys drinks for a guest of the Pub until he likes the hero.
 */
export function* hire_mate(h: Hands, wants: (person: PersonId) => boolean, treats = false): Script<PersonId | undefined> {
    const in_pub = h.sees_menu(MenuOf.pub);
    const [building, item, guest] = in_pub ? [MenuOf.pub, InPub.meet, GUEST] as const : [MenuOf.lodge, InLodge.gossip, LODGER] as const;
    const before = new Set(mates()), asked = new Set<number>();
    yield* h.choose(building, item);
    while (h.sees_list(List.person)) {
        const people = Array.from({ length: h.items }, (_, i) => g.list_result(i));
        const next = people.find((person) => !asked.has(person) && !before.has(person as PersonId) && person_ptr(person as PersonId).post === Post.none && wants(person as PersonId));
        if (next === undefined) {
            break;
        }
        asked.add(next);
        yield* h.choose_in_list(List.person, next);
        if (!h.sees_menu(guest.menu)) {
            continue; // he has nothing to say
        }
        for (let drinks = 0; treats && in_pub && drinks < MOST_DRINKS && person_ptr(next as PersonId).loyalty < LIKES_HIM && h.sees_menu(GUEST.menu); drinks++) {
            yield* h.choose(GUEST.menu, GUEST.treat);
        }
        if (!h.sees_menu(guest.menu)) {
            continue; // no gold for a drink
        }
        yield* h.choose(guest.menu, guest.hire);
        if (h.sees_yes_no) {
            yield* h.say(true); // his wages
        }
        if (h.sees_menu(guest.menu)) {
            yield* h.answer({ key: Keys.esc });
        }
        if (mates().includes(next as PersonId)) {
            break;
        }
    }
    yield* h.back_to(building);
    return mates().find((person) => !before.has(person));
}

/** Lodge > Check In: sleeps until 8:00 the next morning. He is in the street then. */
export function* sleep(h: Hands): Script {
    yield* h.choose(MenuOf.lodge, InLodge.check_in);
    yield* h.leave();
}

// ------------------------------------------------------------ the menu Crew
/** In the menu Crew: the item, `run` in its windows, and out again. */
function* in_crew_menu(h: Hands, item: number, run: () => Script): Script {
    yield* h.answer({ key: Keys.f2 });
    yield* h.choose(CREW, item);
    yield* run();
    yield* h.back_to(CREW);
    yield* h.answer({ key: Keys.esc });
}

/** What the sailors of a ship do, in percent; the rest would fight. */
export interface Shares {
    readonly slot: ShipSlotId;
    readonly helm: number;
    readonly lookout: number;
}

/** Assign Crew: a percent for each key, as for a player. */
export function* assign(h: Hands, shares: readonly Shares[]): Script {
    const others = shares.filter(({ slot, helm, lookout }) => supply_ptr(slot).helm !== helm || supply_ptr(slot).lookout !== lookout);
    if (others.length === 0) {
        return;
    }
    // each button takes a percent from one task and gives it to the next one: helm, lookout, combat
    const Button = { less_helm: 0, less_lookout: 2, more_lookout: 3, less_combat: 4 } as const;
    yield* in_crew_menu(h, InCrew.assign, function* () {
        for (const { slot, helm, lookout } of others) {
            yield* h.choose_in_grid(active_ships().indexOf(slot), 1);
            const supply = supply_ptr(slot);
            while (supply.helm !== helm || supply.lookout !== lookout) {
                yield* h.choose_in_grid(
                    supply.lookout > lookout ? Button.less_lookout : supply.helm < helm ? Button.less_combat : supply.helm > helm ? Button.less_helm : Button.more_lookout, 2);
            }
            yield* h.answer({ key: Keys.esc });
        }
    });
}

/** Transfer Crew: moves sailors between the ships, so that each has so many. There must be enough of them; who is left over is dismissed. */
export function* transfer(h: Hands, manning: readonly Manning[]): Script {
    const changed = manning.filter(({ slot, sailors }) => ship_slot_ptr(slot).sailors !== sailors);
    if (changed.length === 0) {
        return;
    }
    const by_fewer = [...changed].sort((a, b) => (a.sailors - ship_slot_ptr(a.slot).sailors) - (b.sailors - ship_slot_ptr(b.slot).sailors));
    yield* in_crew_menu(h, InCrew.transfer, function* () {
        for (const { slot, sailors } of by_fewer) {
            yield* h.choose_in_grid(active_ships().indexOf(slot), 1);
            yield* h.enter_number(Math.min(sailors, g.numpad_max));
        }
        yield* h.answer({ key: Keys.esc });
        if (h.sees_yes_no) {
            yield* h.say(true);
        }
    });
}

/** Change Job Duty: gives a mate the duty of first mate, bookkeeper or chief navigator (core/crew.ts, Post). Not a captain. */
export function* give_duty(h: Hands, mate: PersonId, post: number): Script {
    if (person_ptr(mate).post === post) {
        return;
    }
    if (person_ptr(mate).post === Post.captain || post < Post.first_mate || post > Post.chief_navigator) {
        throw new Stuck(`mate ${mate} can't have duty ${post}`);
    }
    yield* in_crew_menu(h, InCrew.change_duty, function* () {
        yield* h.choose_in_grid(post - Post.first_mate, 1);
        yield* h.choose_in_list(List.mate, mate);
    });
}

/**
 * Change Captain: this mate, or the hero, commands the ship in this place from now on. Two captains change places. False: that would leave the hero without a ship, which the game doesn't allow.
 */
export function* give_command(h: Hands, slot: ShipSlotId, person: PersonId): Script<boolean> {
    const { captain } = supply_ptr(slot);
    if (captain === g.hero_id && person !== captain && person_ptr(person).post !== Post.captain) {
        return false;
    }
    if (captain === person) {
        return true;
    }
    yield* in_crew_menu(h, InCrew.change_captain, function* () {
        yield* h.choose_in_grid(active_ships().indexOf(slot), 1);
        yield* h.choose_in_list(List.mate, person);
    });
    return supply_ptr(slot).captain === person;
}

/** Who has this duty. */
export const holder_of = (post: number): PersonId | undefined => {
    const person = crew_find_by_post(post as 0);
    return person === ID_NONE ? undefined : person;
};
export { mates, Post };
