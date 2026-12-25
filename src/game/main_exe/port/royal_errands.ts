// The ruler's letters and treaties with the option `royal_missions` (decomp repo, docs/port/royal_missions.md): the hero has to see another ruler, and the Guild of a town far away: that one has the letter,
// or it has to read the treaty out. What the ruler at home and the other one say beside that are the texts of the story script (SNR0 sections 7 and 8), and once the hero has only one place left to go,
// the script itself goes on.
import { g } from "../../gen/globals.ts";
import type { NationId, PortId } from "../../gen/ids.ts";
import { uint_min } from "../../kl/math.ts";
import { DAYS_THERE, ERRAND_HALVES, OWN_TOWNS } from "../../shared/rules.ts";
import { mul16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { journal_errand } from "../core/job_journal.ts";
import { type OurText, text_print_ours } from "../core/our_texts.ts";
import { nation_ptr, port_ptr } from "../core/tables.ts";
import { snr_panels_close_all } from "../story/panels.ts";
import { STORY_HERE } from "../story/script.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ways_from, ways_to_ports } from "../world/sea_distance.ts";
import { CONTROLLER, NATIONS_WITH_PORTS, own_nation } from "./controller.ts";
import { type Dice, level_with_something, LEVELS, ports_by_level } from "./job_offers.ts";
import { guild_says } from "./job_steps.ts";
import { Job, job } from "./job.ts";
import { About, first_found, recent_jobs } from "./recent_jobs.ts";
import { mission_dice, mission_level } from "./royal_missions.ts";
import { may_give_up, offer, says, says_and_waits, says_ours, type Texts } from "./royal_offer.ts";
import { type Errand, royal } from "./royal_terms.ts";
import { CELLS_A_DAY, is_known, text_put_position_of, with_region_of } from "./sellers.ts";
import { Building } from "./town.ts";

// ------------------------------------------------------------ which town
/** In cells of the chart, for the levels 1 to 4. */
const LONGEST_VOYAGE: readonly u16[] = DAYS_THERE.map((days) => udiv16(u16(mul16(u16(mul16(days, CELLS_A_DAY)), ERRAND_HALVES)), 2));

/**
 * The town with the Guild: as far from the capital in which the hero is as the Guild's letters of the mission's level, and not so far from the other capital that the whole voyage would be too long for it. If at least
 * `enough` of them are `better` it's such a one. None to which something had to go not long ago, if there is any other. Undefined: there is no town for any level.
 */
function drawn_town(random: Dice, other_capital: PortId, better: (town: PortId) => boolean, enough: u16 = 1): PortId | undefined {
    const ways = ways_to_ports(), from_other = ways_from(other_capital), towns = ports_by_level(ways);
    const voyage = (town: PortId): s32 => s32(ways[town]! + from_other[town]! + ways[other_capital]!);
    const fits = (level: u16): PortId[] => (towns[level] ?? []).filter((town) => town !== other_capital && (level === LEVELS || voyage(town) <= LONGEST_VOYAGE[level - 1]!));
    const all = first_found(recent_jobs.to_avoid(About.port), (some) => {
        const left = (level: u16): PortId[] => fits(level).filter((town) => !some.includes(town)), level = level_with_something(mission_level(), (one) => left(one).length > 0);
        return level && left(level);
    });
    if (!all) {
        return undefined;
    }
    const best = all.filter(better), some = best.length >= enough ? best : all;
    return some[random(u16(some.length))];
}

const belongs_to = (nation: NationId, town: PortId): boolean => (port_ptr(town).flags & CONTROLLER) === nation;

/** Where the hero has to go next: to the town, to the other ruler, or home. */
export function next_stop({ kind, is_town_done }: Errand): "town" | "abroad" | "home" {
    const is_town_first = kind === Job.royal_letter;
    if (is_town_first && !is_town_done) {
        return "town";
    }
    if (!job.is_heard_abroad) {
        return "abroad";
    }
    return is_town_done ? "home" : "town";
}

// ------------------------------------------------------------ talking
/** The script's texts for a letter or a treaty, those with a nation from the one for the first nation on, and how much closer the two nations come. */
interface ErrandTexts extends Texts {
    /** "I need someone to take these documents to King Manuel of Portugal. Will you help me out?" By the other nation. */
    readonly asks: u16;
    /** The other ruler: "Documents from King Manuel? Ah, thank you." By the hero's nation. */
    readonly hears: u16;
    /** The same later: "Hurry back and give King Manuel my best." */
    readonly goodbye: u16;
    readonly closer: u8;
}
const TEXTS: Readonly<Record<Errand["kind"], ErrandTexts>> = {
    [Job.royal_letter]: { greeting: 154, asks: 156, refused: 162, reward: 163, given_up: 172, hears: 173, goodbye: 179, closer: 5 },
    [Job.treaty]: { greeting: 185, asks: 187, refused: 193, reward: 194, given_up: 203, hears: 204, goodbye: 210, closer: 10 },
};

/** The ruler names the town and its part of the world, and where it is if the hero hasn't seen it. */
function names_town(town: PortId, seen: OurText, not_seen: OurText): void {
    with_region_of(town, (region) => says_ours(is_known(town) ? seen : not_seen, port_ptr(town).name, region));
    if (!is_known(town)) {
        text_put_position_of(town);
    }
    ui_wait_key_caret();
}

// ------------------------------------------------------------ at home
/** False: there is no town for the letter. Then the script goes on. */
export function offers_errand(kind: Errand["kind"]): boolean {
    const random = mission_dice(), texts = TEXTS[kind];
    const others = first_found(recent_jobs.to_avoid(About.port), (some) => {
        const left = NATIONS_WITH_PORTS.filter((nation) => nation !== own_nation() && !some.includes(nation_ptr(nation).capital_port));
        return left.length > 0 ? left : undefined;
    })!;
    const about = others[random(u16(others.length))]!, target = nation_ptr(about).capital_port;
    const town = kind === Job.royal_letter ? drawn_town(random, target, (one) => !belongs_to(about, one)) : undefined; // his own people would have brought it to him
    if (kind === Job.royal_letter && town === undefined) {
        return false;
    }
    job.set({ subject: about, target });
    offer(texts, () => {
        if (town !== undefined) {
            names_town(town, "royal_letter_at", "royal_letter_around");
            says(u16(texts.asks + about));
        } else {
            says_and_waits(u16(texts.asks + about));
            says_ours("royal_treaty_offer");
        }
    }, { kind, about, town, is_town_done: false });
    return true;
}

/** The hero comes home. False: the script goes on: he has been everywhere, or everything that is left to do the script knows. */
export function hears_of_errand(errand: Errand): boolean {
    const { kind, town } = errand;
    if (town === undefined || next_stop(errand) !== "town") {
        return false;
    }
    may_give_up(TEXTS[kind], () => with_region_of(town, (region) => says_ours(kind === Job.royal_letter ? "royal_letter_missing" : "royal_treaty_unread", port_ptr(town).name, region)));
    return true;
}

// ------------------------------------------------------------ at the other ruler's
const BEST_FRIENDS = 100;
/** What each of two nations thinks of the other. */
function become_closer(one: NationId, other: NationId, points: u8): void {
    for (const [nation, of] of [[one, other], [other, one]] as const) {
        nation_ptr(nation).set_friendship(of, u8(uint_min(BEST_FRIENDS, u16(nation_ptr(nation).friendship(of) + points))));
    }
}

/** The hero has brought him the letter, or he agrees to the treaty and names the town where it has to be read out: one of his own if enough of them are as far away as they should be. */
function is_heard(errand: Errand): void {
    const { kind, about } = errand, { hears, closer } = TEXTS[kind];
    says_and_waits(u16(hears + own_nation()));
    job.is_heard_abroad = true;
    become_closer(about, own_nation(), closer);
    if (kind === Job.royal_letter) {
        journal_errand(errand, true);
        return;
    }
    const random = mission_dice();
    random(1); // the nation's
    const town = drawn_town(random, g.hero_fleet.home_port, (one) => belongs_to(about, one), OWN_TOWNS);
    if (town === undefined) {
        return; // the terms don't fit any more, and for the script he is ready to go home
    }
    const signed: Errand = { ...errand, town };
    royal.agree(signed);
    names_town(town, "royal_treaty_at", "royal_treaty_around");
    journal_errand(signed, false);
}

/** Meet Ruler in the capital of the other nation. */
export function other_ruler_hears(errand: Errand): void {
    const { kind, town } = errand;
    switch (next_stop(errand)) {
        case "abroad":
            is_heard(errand);
            break;
        case "home":
            says_and_waits(u16(TEXTS[kind].goodbye + own_nation()));
            break;
        case "town":
            if (kind === Job.treaty && town !== undefined) {
                names_town(town, "royal_treaty_at", "royal_treaty_around");
            } else {
                says_ours("royal_letter_where");
                ui_wait_key_caret();
            }
    }
}

/** The capital in which the other ruler waits. */
export const is_at_other_ruler = ({ about }: Errand): boolean => nation_ptr(about).capital_port === g.cur_port;

// ------------------------------------------------------------ in the Guild of the town
/** Does somebody behind the door at which the hero stands have the ruler's letter, or wait for his treaty? */
export function is_errand_waited_for(building: u8): boolean {
    const { errand } = royal;
    return building === Building.guild && errand !== undefined && next_stop(errand) === "town" && errand.town === g.cur_port;
}

/** The Guild does its part, whatever the hero owes the bank: it's the ruler's business. snr_match_shared_route has been called, for the script's texts. */
export function guild_helps_with_errand(): void {
    const errand = royal.errand!, { kind, about } = errand, done: Errand = { ...errand, is_town_done: true };
    if (kind === Job.royal_letter) {
        guild_says(() => text_print_ours("guild_has_letter", port_ptr(nation_ptr(about).capital_port).name));
    } else {
        guild_says(() => text_print_ours("guild_reads_treaty", g.nation_names(own_nation()), g.nation_names(about)));
    }
    ui_wait_key_caret();
    royal.agree(done);
    journal_errand(done, kind === Job.treaty);
    snr_panels_close_all();
    g.snr_shared.set_vars(STORY_HERE, 1);
}
