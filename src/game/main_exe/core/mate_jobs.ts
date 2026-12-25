// Option `mate_jobs` (decomp repo, docs/port/mate_roles.md): each of the three jobs of the hero's mates is good for one thing. The chief navigator sails, the first mate fights and looks
// after the crew, the bookkeeper sees to the money. What they do for the others is where it belongs; here is only whose abilities count beside the hero's own.
import { g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { ID_NONE } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { LEVELS_ABOVE } from "../../shared/rules.ts";
import { u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { crew_find_by_post, Post } from "./crew.ts";
import { person_ptr } from "./tables.ts";

const NEGOTIATION = 0x01; // person_t.skills

const holder = (post: u8): Person | undefined => {
    const mate = opt.mate_jobs ? crew_find_by_post(post) : ID_NONE;
    return mate === ID_NONE ? undefined : person_ptr(mate);
};

/** The Navigation Level with which a ship of the hero's fleet sails: its captain's. With the option on the hero's own ship: his chief navigator's if that's higher, but at most LEVELS_ABOVE more than his own. */
export function sailing_level(captain: PersonId): u8 {
    const own = person_ptr(captain).sea_level;
    const navigator = captain === g.hero_id ? holder(Post.chief_navigator) : undefined;
    return navigator === undefined ? own : u8(Math.max(own, Math.min(navigator.sea_level, own + LEVELS_ABOVE)));
}

/** What the captain of a ship can do for its crew: with the option on the hero's own ship the better of him and his first mate counts. */
export function care_of(captain: PersonId, ability: (person: Person) => u8): u8 {
    const own = ability(person_ptr(captain)), first_mate = captain === g.hero_id ? holder(Post.first_mate) : undefined;
    return first_mate === undefined ? own : u8(Math.max(own, ability(first_mate)));
}

/** With the option: does the hero or his bookkeeper know Negotiation? Without it nobody asks. */
export const can_negotiate = (): boolean => opt.mate_jobs && [g.hero, holder(Post.bookkeeper)].some((person) => person !== undefined && (person.skills & NEGOTIATION) !== 0);
