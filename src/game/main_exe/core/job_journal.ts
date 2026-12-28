// Option `journal_jobs`: the jobs of the Guild and the missions of a ruler in the journal (decomp repo, docs/port/conveniences.md). Info > Journal can show them (port/journal_window.ts),
// but the original never writes them. Here an entry is written when the hero has agreed and everything is known, with the numbers that the person has said, and another one when the
// story script ends the job (SNR0, JohanLi's storylines/common-quests-and-royal-missions.md), with how it ended where its place in the script says that for certain.
import { u16, type u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { FIRST_MISSION, Job, job, MissionPart } from "../port/job.ts";
import { job_terms } from "../port/job_terms.ts";
import { type Errand, royal } from "../port/royal_terms.ts";
import { agreed_part, job_entry_kind, journal_add_entry, LogKind } from "./journal.ts";

/** LogKind.job_goods, in place of the port: the job is to buy goods and bring them to the trader. */
const BUY = 0x217;

/** How a job ended, the first value of LogKind.job_over. A mission has only the first two, as LogKind.order. */
export const Ended = { turned_down: 19, done: 20, late: 21, failed: 22, money_spent: 23 } as const;
export type Ended = (typeof Ended)[keyof typeof Ended];
const { turned_down, done, late, failed, money_spent } = Ended;

/**
 * Where SNR0 asks for the next chapter (operation F1, which ends the job), by chapter, by part and by the place in that part, and what that means. A given-up job counts as turned down.
 * In the comments: what the person has said last.
 */
const ENDINGS: Readonly<Record<number, Readonly<Record<number, Readonly<Record<number, Ended>>>>>> = {
    [Job.transport]: {
        0: { 0x00C9: turned_down }, // "Oh well, I'll just ask someone else."
        1: {
            0x0068: done, // "Thank you! Here's your payment."
            0x00EC: turned_down, // "... Maybe it's too tough an assignment for you?" YES
            0x00F9: failed, // "Your deadline has long since passed."
            0x01C8: turned_down, // "... You look like you'd prefer to give up. Would you?" YES
            0x0237: failed, // "I'm sorry but your deadline has already passed."
        },
    },
    [Job.buy_goods]: {
        0: { 0x00C6: turned_down }, // "Oh well, I guess I'll just have to ask someone else."
        1: {
            0x0089: done, // "Thanks! Here's the reward I promised."
            0x00FC: turned_down, // "Are you going to give up? ..." YES
            0x016B: failed, // "I'm sorry, but you missed the deadline."
        },
    },
    [Job.letter]: {
        0: {
            0x0068: done, // "Thank you very much. Here's your reward."
            0x007E: late, // "Hey, I heard the delivery was late. That means you only get half ..."
            0x00F5: turned_down, // "... Maybe you want to admit your incompetence?" YES
            0x012F: failed, // "You missed the deadline, you fool."
        },
    },
    [Job.pirates]: {
        0: {
            0x00A4: late, // "Well, it looks like you finally got rid of those pirates for me. But it ..."
            0x00E3: done, // "Wow! You really showed those pirates. ..."
            0x0164: turned_down, // how many are left, and whether he gives up: YES
            0x019E: failed, // "I'm sorry, but the purpose of a deadline is to make sure things get done ..."
        },
    },
    [Job.debt]: {
        0: { 0x00B7: turned_down }, // "I see. I will just have to ask someone else then."
        1: {
            0x00BD: done, // "And here is your payment."
            0x00CF: late, // "Well, you did bring the money, but it was past the deadline. ..."
            0x0112: money_spent, // "It doesn't look like you have the money with you." "It seems I was a fool to trust you. ..."
            0x01C0: turned_down, // "... But you can quit now if you ..." YES
            0x0230: failed, // "The deadline has already passed." "I feel like a fool for trusting you. ..."
        },
    },
    // the missions: "What? You refuse to do my bidding?!", the new title, and "Go. Leave this place. I no longer wish to see your face."
    [Job.royal_trade]: { 1: { 0x014C: turned_down }, 2: { 0x00D8: done, 0x0128: turned_down } },
    [Job.royal_letter]: { 1: { 0x013B: turned_down }, 2: { 0x00C4: done, 0x0150: turned_down } },
    [Job.treaty]: { 1: { 0x013B: turned_down }, 2: { 0x00C4: done, 0x0150: turned_down } },
    [Job.allied_ports]: { 1: { 0x015D: turned_down }, 2: { 0x00FA: done, 0x012C: done, 0x0177: turned_down } },
    [Job.discoveries]: { 1: { 0x00F3: turned_down }, 2: { 0x00F0: done, 0x014C: turned_down } },
    [Job.treasure]: { 1: { 0x0121: turned_down }, 2: { 0x0117: done, 0x015E: turned_down } },
    [Job.fleet]: { 1: { 0x0173: turned_down }, 2: { 0x0166: turned_down, 0x0193: done } },
};

/** Where in the script a mission of the ruler ends that the hero has refused. */
export const refusal_ends_at = (chapter: u8): u16 => u16(Number(Object.keys(ENDINGS[chapter]![MissionPart.offer]!)[0]));

/** For a pirate of the option `guild_jobs` who he is, and his portrait: with another one in his record it isn't he any more. The original's entry doesn't use these two values. */
function pirate_values(): readonly number[] {
    const { now } = job_terms;
    return now?.pirate ? [now.about, now.pirate.face] : [];
}

/** The same for the captain whom the ruler wants beaten. */
function captain_values(): readonly number[] {
    const { mission } = royal;
    return mission?.kind === Job.fleet ? [mission.captain, mission.face] : [];
}

/** The town of an errand + 1, as soon as it's known. */
const town_of = (errand: Errand | undefined): readonly number[] => (errand?.town === undefined ? [] : [errand.town + 1]);

/** The values of the entry for the job that the hero has just agreed to, after its kind, as the person has said them. */
function agreed_values(chapter: u8): readonly number[] {
    switch (chapter) {
        case Job.transport:
            return [job.target, job.subject, job.months, job.amount]; // "Will you transport 60 lots of Wool to London within 1 month?"
        case Job.buy_goods:
            return [BUY, job.subject, job.months, job.amount];
        case Job.letter:
            return [job.target, job.months];
        case Job.pirates:
            return [job.months, job.amount, ...pirate_values()];
        case Job.debt:
            return [job.target, job.target, job.months]; // the debtor, for his given and his family name
        case Job.royal_trade:
            return [job.subject, job.amount]; // goods, lots
        case Job.royal_letter: // option `royal_missions`: with the town whose Guild has the letter; the original's entry doesn't use this value, nor the one after it
        case Job.treaty:
            return [job.subject, ...town_of(royal.errand)];
        case Job.treasure:
            return [job.subject]; // the item
        case Job.fleet: // option `royal_missions`: with the captain and his portrait, as for a pirate; the original's entry doesn't use these two values
            return [job.subject, ...captain_values()];
        case Job.allied_ports:
            return [job.ports_asked];
        case Job.discoveries: // option `royal_missions`: a certain one; the original's entry doesn't use this value
            return royal.mission ? [royal.mission.about + 1] : [];
        default:
            return [];
    }
}

/** Writes an entry; the values that it doesn't use are 0. */
function add_entry(kind: u16, values: readonly number[]): void {
    const [a = 0, b = 0, c = 0, d = 0] = values;
    journal_add_entry(kind, u16(a), u16(b), u16(c), u16(d));
}

/**
 * The hero has agreed to the job of this chapter, if it has come to the part where that is so (agreed_part): writes what it is. The Guild calls this for a letter and the pirates, the
 * shared story for the others.
 */
export function journal_job_agreed(chapter: u8, part: u8): void {
    if (!opt.journal_jobs || chapter === 0 || part !== agreed_part(chapter)) {
        return;
    }
    const { kind, order } = job_entry_kind(chapter);
    add_entry(kind, order === undefined ? agreed_values(chapter) : [order, ...agreed_values(chapter)]);
}

/**
 * Option `royal_missions`: the ruler's letter or treaty has come one stop farther. `is_over`: only the way home is left. The Guild has handed out the letter: the original's entry, that it has to be
 * delivered. In the DOS game each of them is like that one.
 */
export function journal_errand(errand: Errand, is_over: boolean): void {
    if (opt.journal_jobs) {
        const { kind, order } = job_entry_kind(errand.kind), is_on_its_way = errand.kind === Job.royal_letter && !is_over;
        add_entry(kind, [order!, errand.about, ...(is_on_its_way ? [] : [...town_of(errand), is_over ? 1 : 0])]);
    }
}

/** How the story has ended the job of this chapter: by the place in this part of it (story/operations.ts, `chapter_end`). Undefined: the place doesn't say it. */
export const how_job_ended = (chapter: u8, part: u8, at: u16): Ended | undefined => ENDINGS[chapter]?.[part]?.[at];

/** The story has ended the job of this chapter: writes how, if that is known. */
export function journal_job_ended(chapter: u8, ended: Ended | undefined): void {
    if (opt.journal_jobs && ended !== undefined) {
        journal_job_over(chapter, ended);
    }
}

/** A job of the Guild or a mission, whether the script has ended it or our own code (port/job_talks.ts, port/debts.ts, port/discovery_mission.ts), has ended like this. */
export function journal_job_over(kind: u8, ended: Ended): void {
    if (!opt.journal_jobs) {
        return;
    }
    if (kind < FIRST_MISSION) {
        add_entry(LogKind.job_over, [ended, kind]);
    } else {
        add_entry(LogKind.order, [ended]);
    }
}
