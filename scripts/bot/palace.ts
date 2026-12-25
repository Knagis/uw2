// The Palace of a capital: missions and titles from the king of the hero's nation, and the Tax Free Permit. The hero must be inside (Hands.enter), where he gets only with a title or when his king is
// looking for him.
//
// How a title comes: when the greatest fame of the hero is 500 x (title + 1)² or more, the king wants to see him (job.mission waits, from the next building on that he goes into). The Harbor of a port of
// his nation tells him so (invited). Then Meet Ruler offers a mission: goods, a letter, allied ports ... (port/job.ts); who refuses loses half of his fame. When it's done, Meet Ruler gives the title.
import { g } from "../../src/game/gen/globals.ts";
import { own_nation } from "../../src/game/main_exe/port/controller.ts";
import { fame_ptr, nation_ptr } from "../../src/game/main_exe/core/tables.ts";
import { FIRST_MISSION, Job, job, Mission } from "../../src/game/main_exe/port/job.ts";
import type { Script } from "./game.ts";
import { type Hands, MenuOf } from "./hands.ts";

const MEET_RULER = 0;
const RULER = 55;
const TAX_FREE_PERMIT = 2;

export const title = (): number => fame_ptr(g.hero_id).title;
export const capital = (): number => nation_ptr(own_nation()).capital_port;

export interface RoyalMission {
    /** See Job in port/job.ts; from royal_trade on. */
    readonly kind: number;
    /** What it's about, e.g. the goods, how many, and how many months there are; see `job`. */
    readonly subject: number;
    readonly amount: number;
    readonly months: number;
}
/** The mission that the hero is on. */
export const mission = (): RoyalMission | undefined =>
    (job.chapter >= FIRST_MISSION && job.chapter <= Job.fleet ? { kind: job.kind, subject: job.subject, amount: job.amount, months: job.months } : undefined);
/** Does the king look for the hero? `known`: he has been told so, and gets into the Palace. */
export const is_wanted = (): { readonly waits: boolean; readonly known: boolean } => ({ waits: (job.mission & Mission.waits) !== 0, known: (job.mission & Mission.invited) !== 0 });

/** What came of a visit to the king. */
export interface Audience {
    /** A new title. */
    readonly title: number | undefined;
    /** The mission that he is on afterwards. */
    readonly mission: RoyalMission | undefined;
}

/**
 * Meet Ruler: takes on a mission if the king offers one and `accepts` says yes, and gets the title for one that is done. `accepts` can look at what he wants: a player has read it when he is asked. No
 * costs half of the fame, and the king has something else in mind another day, if what is left is enough. (With option `halved_fame` the first mate asks whether he accepts that: he does.)
 */
export function* meet_ruler(h: Hands, accepts: boolean | ((offer: RoyalMission) => boolean)): Script<Audience> {
    const before = title();
    yield* h.choose(MenuOf.palace, MEET_RULER);
    if (h.sees_yes_no) { // "Are you up to the challenge?"; for a mission that isn't done yet: do you want to give up?
        const offer = mission();
        yield* h.say(typeof accepts === "boolean" ? accepts : offer !== undefined && accepts(offer));
    }
    while (h.sees_yes_no) {
        yield* h.say(true);
    }
    yield* h.back_to(MenuOf.palace);
    return { title: title() > before ? title() : undefined, mission: mission() };
}

/** Meet Ruler > Tax Free Permit: valid until the end of March or September. False: he didn't get it. */
export function* tax_free_permit(h: Hands): Script<boolean> {
    const items = (): number => Array.from({ length: 20 }, (_, i) => g.inventory(i)).filter((item) => item !== 0xFF).length;
    const before = items();
    yield* h.choose(MenuOf.palace, MEET_RULER);
    if (h.sees_menu(RULER)) {
        yield* h.choose(RULER, TAX_FREE_PERMIT);
        while (h.sees_yes_no) {
            yield* h.say(true);
        }
    }
    yield* h.back_to(MenuOf.palace);
    return items() > before;
}
