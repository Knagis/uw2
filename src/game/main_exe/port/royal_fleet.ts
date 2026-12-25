// The fleet that the ruler wants beaten, with the option `royal_missions` (decomp repo, docs/port/royal_missions.md): one captain by name, the stronger the more piracy fame the hero has. In the
// original (SNR0 section 12) any fleet of the nation will do, and for the DOS game it still does. How he is found, and what becomes of him, is as for the Guild's pirate (wanted.ts).
import { g } from "../../gen/globals.ts";
import type { FleetId, NationId, PersonId, PortId } from "../../gen/ids.ts";
import { FLEETS_PER_NATION, ID_NONE, NATION_NONE } from "../../gen/limits.ts";
import { CAPTAIN_STRENGTH, FAR_CHOICE, FAR_PERCENT } from "../../shared/rules.ts";
import { s32, type s16, u16, u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { journal_job_agreed } from "../core/job_journal.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { is_hidden } from "../core/hidden_ports.ts";
import { fame_ptr, fleet_ptr, nation_ptr, person_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_clear_window_text } from "../ui/talk.ts";
import { is_merchant } from "../world/fleets.ts";
import { go_home } from "../world/orders.ts";
import { ways_to_ports } from "../world/sea_distance.ts";
import { NATIONS_WITH_PORTS, own_nation } from "./controller.ts";
import { type Dice, level_of_fame, level_of_way, level_with_something } from "./job_offers.ts";
import { mate_tells, ruler_gives_title } from "./job_steps.ts";
import { Beaten } from "./job_terms.ts";
import { Job, job, MissionPart } from "./job.ts";
import { can_be_hunted, durability_of, port_of_pirate, ships_of_fleet } from "./pirate_offers.ts";
import { About, first_found, recent_jobs } from "./recent_jobs.ts";
import { ruler_gives_document } from "./royal_documents.ts";
import { mission_dice } from "./royal_missions.ts";
import { may_give_up, offer, says_and_waits, says_ours, type Texts } from "./royal_offer.ts";
import { type FleetWanted, royal } from "./royal_terms.ts";
import { with_region_of } from "./sellers.ts";
import { fate_of as fate_of_hunted, guest_tells_where, type Hunted, names_of, waits_for_hero } from "./wanted.ts";

// ------------------------------------------------------------ who it can be
/** The fleets that a hero's story needs, by their numbers, up to this chapter of it: it sends whoever commands them against him. That it has something to do with them right now a flag of the fleet says. */
interface ForStory {
    readonly first: FleetId;
    readonly last: FleetId;
    readonly until: u8;
}
/** Read from SNR1 to SNR6. By the hero; the stories of the others have no fleets but those of heroes and of Antonio Khan. */
const FOR_STORIES: Partial<Readonly<Record<number, readonly ForStory[]>>> = {
    0: [{ first: 25, last: 29, until: 3 }, { first: 15, last: 19, until: 5 }],
    1: [{ first: 25, last: 29, until: 6 }, { first: 15, last: 19, until: 7 }],
    2: [{ first: 18, last: 18, until: 1 }, { first: 11, last: 11, until: 3 }, { first: 15, last: 19, until: 4 }],
};
const is_for_story = (id: FleetId): boolean => (FOR_STORIES[g.hero_id] ?? []).some(({ first, last, until }) => id >= first && id <= last && g.snr_hero.section <= until);

const SCALE = 10_000, MERCHANTS_SHOOT = 3; // merchants have only about a third of the shots of others
/** How hard a fleet is to beat: how much its ships stand, how many guns they have, and its captain's Battle Level, which counts as in a volley. */
export function fleet_strength(id: FleetId): u16 {
    const fleet = fleet_ptr(id), guns = ships_of_fleet(fleet).reduce((sum, ship) => sum + ship.guns, 0);
    const all = lmul(lmul(durability_of(fleet), guns), s32(person_ptr(fleet.admiral).battle_level + 50));
    return u16(ldiv(all, is_merchant(id) && id < NATION_NONE * FLEETS_PER_NATION ? MERCHANTS_SHOOT * SCALE : SCALE));
}

/** A captain whom the ruler can name. */
export interface Captain {
    readonly nation: NationId;
    readonly fleet: FleetId;
    /** The port near which he is. */
    readonly port: PortId;
    /** For heroes of this level of piracy fame. */
    readonly level: u16;
}
/** All of a nation, or of the pirates: none of a hero or of Antonio Khan, who have the first fleet of each, none whom the hero's story needs, and none near a port that it hides. */
export function captains_of(nation: NationId): Captain[] {
    const all: Captain[] = [];
    for (let n = 1; n < FLEETS_PER_NATION; n++) {
        const id: FleetId = u8(nation * FLEETS_PER_NATION + n), fleet = fleet_ptr(id);
        if (can_be_hunted(fleet) && !is_for_story(id)) {
            const port = port_of_pirate(fleet), strength = fleet_strength(id);
            if (!is_hidden(port)) {
                all.push({ nation, fleet: id, port, level: u16(CAPTAIN_STRENGTH.filter((least) => strength >= least).length + 1) });
            }
        }
    }
    return all;
}

/** Whom the ruler wants beaten: the nation that his own is after, as in the script; if it has no captain for the hero, those that he likes least first. */
function enemies(): NationId[] {
    const own = own_nation(), { enemy } = nation_ptr(own), all: NationId[] = [...NATIONS_WITH_PORTS, NATION_NONE];
    const dislike = (nation: NationId): number => (nation === enemy ? -1 : nation_ptr(own).friendship(nation));
    return all.filter((nation) => nation !== own).toSorted((a, b) => dislike(a) - dislike(b));
}

/**
 * Those of the level of the hero's piracy fame who are as near as the Guild's jobs of that level go, of the first nation that has some. If none has, as at the start the pirates, who are all strong, for
 * a beginner: weaker ones who are near, then the nearest one who is far away, and only then a stronger one. None: there is nobody at all.
 */
function near_ones(nations: readonly (readonly Captain[])[], ways: readonly u16[], own_level: u16): readonly Captain[] {
    const choices = nations.flatMap((all) => {
        const level = level_with_something(own_level, (one) => all.some((captain) => captain.level === one));
        const by_way = all.filter((captain) => captain.level === level).toSorted((a, b) => ways[a.port]! - ways[b.port]!), near = by_way.filter(({ port }) => level_of_way(ways[port]!) <= own_level);
        return level === undefined ? [] : [{ some: near.length > 0 ? near : by_way.slice(0, 1), is_of_level: level === own_level, is_weaker: level < own_level, is_near: near.length > 0 }];
    });
    const chosen = choices.find(({ is_of_level, is_near }) => is_of_level && is_near) ?? choices.find(({ is_weaker, is_near }) => is_weaker && is_near)
        ?? choices.find(({ is_of_level, is_weaker }) => is_of_level || is_weaker) ?? choices[0];
    return chosen?.some ?? [];
}
/** Those of his level who are as far away as the Guild's jobs of that level or of the one below it go: of the first nation that has some, and of the next ones until there is a choice. */
function far_ones(nations: readonly (readonly Captain[])[], ways: readonly u16[], own_level: u16): readonly Captain[] {
    const far = nations.map((all) => all.filter(({ level, port }) => level === own_level && [own_level, own_level - 1].includes(level_of_way(ways[port]!))));
    return far.reduce((some, more) => (some.length < FAR_CHOICE ? [...some, ...more] : some), []);
}

/**
 * The captain: right for the hero, and near; but the higher the hero's level, the more often one who is far away, so that he has to be looked for. Undefined: there is nobody. `except`: these must not
 * be named again.
 */
export function drawn_captain(random: Dice, except: readonly PersonId[] = []): Captain | undefined {
    const ways = ways_to_ports(), own_level = level_of_fame(fame_ptr(g.hero_id).piracy);
    const nations = enemies().map((nation) => captains_of(nation).filter(({ fleet }) => !except.includes(fleet_ptr(fleet).admiral)));
    const far = random(100) < FAR_PERCENT[own_level - 1]! ? far_ones(nations, ways, own_level) : [], some = far.length > 0 ? far : near_ones(nations, ways, own_level);
    return some.length > 0 ? some[random(u16(some.length))] : undefined;
}

// ------------------------------------------------------------ the captain of the mission
const who = ({ captain, fleet, face, beaten }: FleetWanted): Hunted => ({ commander: captain, fleet, face, beaten });
function captain_now(): FleetWanted | undefined {
    const { mission } = royal;
    return mission?.kind === Job.fleet ? mission : undefined;
}
/** The captain whom the hero's ruler wants beaten, if he has such a mission. */
export function wanted_captain(): Hunted | undefined {
    const now = captain_now();
    return now && who(now);
}
const fate_of = (now: FleetWanted): Beaten => fate_of_hunted(who(now));

/** Somebody is about to lose his fleet. If it's the one whom the ruler wants beaten, that is remembered: only the first time counts. */
export function captain_loses_fleet(commander: PersonId, by_hero: boolean): void {
    const now = captain_now();
    if (now?.captain === commander && fate_of(now) === Beaten.no) {
        royal.agree({ ...now, beaten: by_hero ? Beaten.in_time : Beaten.by_others });
    }
}

/** After a battle in which the hero has taken their fleets from these commanders. The script counts any fleet of the nation, so its flag is put right, for the DOS game; and a mate says so if it was he. */
export function captain_hunt_after_battle(beaten: readonly PersonId[]): void {
    const now = captain_now();
    if (!now) {
        return;
    }
    job.is_fleet_beaten = now.beaten === Beaten.in_time;
    if (job.is_fleet_beaten && beaten.includes(now.captain)) {
        mate_tells("royal_fleet_beaten", ...names_of(person_ptr(now.captain)));
    }
}

// ------------------------------------------------------------ at the ruler's
const FOR_FLEET: Texts = { greeting: 244, refused: 260, reward: 261, given_up: 270 };
const ATTACKED_BY = 246; // "The Portuguese fleet has been attacking our merchant ships." By the nation, and after each of them a question
const WELL_DONE = 271;

const terms_for = ({ nation, fleet }: Captain): FleetWanted => {
    const { admiral } = fleet_ptr(fleet);
    return { kind: Job.fleet, about: nation, captain: admiral, fleet, face: person_ptr(admiral).portrait, beaten: Beaten.no };
};
/** The ruler names him, says how many ships he has, and where he was seen. */
function names_captain({ port, fleet: id }: Captain, text: "royal_fleet" | "royal_fleet_next"): void {
    const fleet = fleet_ptr(id), ships = ships_of_fleet(fleet).length;
    with_region_of(port, (region) => says_ours(text, ...names_of(person_ptr(fleet.admiral)), ships, g.plural_endings(ships === 1 ? 1 : 0), region));
}

/** Nobody whose fleet the hero had to beat not long ago, if there is anybody else, and never one of `except`. */
const another_captain = (...except: readonly PersonId[]): Captain | undefined =>
    first_found([...recent_jobs.to_avoid(About.enemy), []], (some) => drawn_captain(mission_dice(), [...except, ...some] as PersonId[]));

/** False: there is nobody to beat. Then the script goes on. */
export function offers_fleet(): boolean {
    const drawn = another_captain();
    if (!drawn) {
        return false;
    }
    job.set({ subject: drawn.nation });
    const agrees = offer(FOR_FLEET, () => {
        says_and_waits(u16(ATTACKED_BY + 2 * drawn.nation));
        names_captain(drawn, "royal_fleet");
    }, terms_for(drawn));
    if (agrees) {
        job.is_fleet_beaten = false;
        waits_for_hero(fleet_ptr(drawn.fleet));
    }
    return true;
}

/** Somebody else was faster: the ruler names another one. If there is nobody left, any fleet of that nation will do, as in the original. */
function names_another(gone: FleetWanted): void {
    says_ours("royal_fleet_gone", ...names_of(person_ptr(gone.captain)));
    ui_wait_key_caret();
    const drawn = another_captain(gone.captain); // even if he has a new fleet by now
    if (!drawn) {
        royal.end();
        says_ours("royal_fleet_any", g.nation_adjectives(gone.about));
        ui_wait_key_caret();
        return;
    }
    job.set({ subject: drawn.nation });
    royal.agree(terms_for(drawn));
    recent_jobs.add({ kind: Job.fleet, about: fleet_ptr(drawn.fleet).admiral });
    waits_for_hero(fleet_ptr(drawn.fleet));
    names_captain(drawn, "royal_fleet_next");
    ui_wait_key_caret();
    journal_job_agreed(Job.fleet, MissionPart.goes_on);
}

/** The hero comes home. */
export function hears_of_fleet(now: FleetWanted): void {
    switch (fate_of(now)) {
        case Beaten.by_others:
            names_another(now);
            break;
        case Beaten.no:
            if (may_give_up(FOR_FLEET, () => says_ours("royal_fleet_waits", ...names_of(person_ptr(now.captain))))) {
                go_home(fleet_ptr(now.fleet));
            }
            break;
        default:
            says_and_waits(WELL_DONE);
            ruler_gives_title();
            ruler_gives_document("letter", now.about);
    }
}

// ------------------------------------------------------------ in the Pub
/**
 * A guest to whom the hero has bought a drink tells near which port the captain is, in any Pub, or that he has lost his fleet to somebody else. Returns 1, or 0 if the hero needn't know that:
 * then the guest tells something else.
 */
export function guest_tells_of_captain(): s16 {
    const now = captain_now(), fate = now && fate_of(now);
    if (!now || fate === Beaten.in_time) {
        return 0;
    }
    ui_clear_window_text();
    if (fate === Beaten.by_others) {
        text_print_ours("royal_fleet_gone_pub", ...names_of(person_ptr(now.captain)));
        ui_wait_key_caret();
    } else {
        guest_tells_where(who(now));
    }
    return 1;
}
