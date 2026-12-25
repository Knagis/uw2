// Option `royal_missions` (decomp repo, docs/port/royal_missions.md): which mission the ruler has for the hero, and what a refusal costs. What the missions of the port's own are about
// is in royal_goods.ts and royal_discovery.ts, what the ruler says about them in royal_talks.ts. The others are still those of the story script (SNR0 sections 7, 8, 11 and 12).
import { G, g } from "../../gen/globals.ts";
import type { PortId } from "../../gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { CERTAIN_FROM, LETTER_PERCENT, OTHER_FAME_IN, OTHER_FAME_PART, royal_level, TREATY_PERCENT } from "../../shared/rules.ts";
import { mul16, u16, udiv16 } from "../../x86/int.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { fame_ptr, nation_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ruler_panel } from "../story/guild_messages.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { CONTROLLER, NATIONS_WITH_PORTS, own_nation } from "./controller.ts";
import { FIRST_MISSION, Job, MissionPart } from "./job.ts";
import { type Dice, dice } from "./job_offers.ts";
import { royal } from "./royal_terms.ts";

/** What the script has in its variables when it has drawn a mission. The seed: of its random numbers, at that moment. */
export const Drawn = { greatest_fame: 9, for_that_fame: 10, title: 29, seed: 31, treasures_brought: 40, discoveries_reported: 41 } as const;
/** Kinds of fame, as the script counts them. */
export const FameOf = { trade: 0, piracy: 1, adventure: 2 } as const;
const PERCENT = 100;

/** The level of a mission that he gets now. */
export const mission_level = (): u16 => u16(royal_level(fame_ptr(g.hero_id).title));

/** With the option, and such a title, the ruler wants one certain discovery in place of many. */
export const wants_certain_discovery = (): boolean => opt.royal_missions && fame_ptr(g.hero_id).title >= CERTAIN_FROM;

/** How many ports with a Market belong to the hero's nation, and how many more it can win: not the capitals of the others. */
export function ports_of_nation(): { readonly own: u16; readonly to_win: u16 } {
    const nation = own_nation(), capitals = NATIONS_WITH_PORTS.map((one) => nation_ptr(one).capital_port);
    let own: u16 = 0, to_win: u16 = 0;
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        if ((port_ptr(port).flags & CONTROLLER) === nation) {
            own++;
        } else if (!capitals.includes(port)) {
            to_win++;
        }
    }
    return { own, to_win };
}

// ------------------------------------------------------------ which kind
/** So many random numbers belong to the kind; those of the mission itself come after them. */
const FOR_KIND = 4;
function random_numbers(skipped: number): Dice {
    const random = dice(g.snr_shared_vars(Drawn.seed));
    for (let i = 0; i < skipped; i++) {
        random(1);
    }
    return random;
}
/** For the mission that the script has drawn last: the same every time that he sees the ruler, until another one is drawn. */
export const mission_dice = (): Dice => random_numbers(FOR_KIND);

const FAME_FOR_FIRST_TITLE = 500; // for the n-th one n x n times as much: so the script reckons
/** The fame by which the mission goes: the greatest, but one time in five another one, if there is one that is a quarter of what the title needs. */
function fame_that_counts(random: Dice, title: u16): u16 {
    const { trade, piracy, adventure } = fame_ptr(g.hero_id), greatest = g.snr_shared_vars(Drawn.greatest_fame);
    const enough = udiv16(mul16(FAME_FOR_FIRST_TITLE, mul16(u16(title + 1), u16(title + 1))), OTHER_FAME_PART);
    const others = [trade, piracy, adventure].flatMap((fame, kind) => (kind !== greatest && fame >= enough ? [u16(kind)] : []));
    return random(OTHER_FAME_IN) === 0 && others.length > 0 ? others[random(u16(others.length))]! : greatest;
}

/** The kind of the next mission, in place of that of the script: whenever the hero enters a building and has enough fame for one. */
export function drawn_royal_mission(): u16 {
    const random = random_numbers(0), title = g.snr_shared_vars(Drawn.title), chance = title > 0 ? random(PERCENT) : PERCENT;
    if (chance < LETTER_PERCENT) {
        return Job.royal_letter;
    }
    if (chance < u16(LETTER_PERCENT + TREATY_PERCENT)) {
        return Job.treaty;
    }
    const fame = fame_that_counts(random, title), is_first = random(2) === 0;
    if (fame === FameOf.trade) {
        return is_first ? Job.royal_trade : Job.allied_ports;
    }
    if (fame === FameOf.piracy) {
        return Job.fleet;
    }
    return is_first || title < 2 ? Job.discoveries : Job.treasure; // as in the script: a treasure from Squire on
}

// ------------------------------------------------------------ a refusal
/** Has the ruler not overlooked one yet this year? */
export const is_refusal_free = (): boolean => opt.royal_missions && royal.overlooked?.year !== g.date.year;

/** The hero has said NO to a mission. If it's free, the ruler says so; it's over, and he has lost nothing. */
export function overlooks_refusal(): boolean {
    if (!is_refusal_free()) {
        return false;
    }
    royal.overlooked = { year: g.date.year, month: g.date.month };
    ruler_panel();
    text_print_ours("royal_overlooked");
    ui_wait_key_caret();
    return true;
}

/** The same in the story script, right after its question: is it over? */
export function overlooks_refusal_in_story(): boolean {
    const is_refused = g.snr_vars_ptr === G.snr_shared_vars && g.snr_section >= FIRST_MISSION && g.snr_subsection === MissionPart.offer && (g.snr_shared_flags(0) & 1) === 0;
    return is_refused && overlooks_refusal();
}

/** Until the next month the ruler doesn't look for the hero again: the script doesn't get to set its flag Mission.waits, by which everybody else knows of it. It sets no other one while there is no job. */
export function is_left_in_peace(): boolean {
    const { overlooked } = royal;
    return opt.royal_missions && g.snr_vars_ptr === G.snr_shared_vars && g.snr_section === 0 && overlooked?.year === g.date.year && overlooked.month === g.date.month;
}
