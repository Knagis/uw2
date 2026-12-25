// The payment for a job of the option `guild_jobs` (decomp repo, docs/port/guild_goods.md), and how much a debt really is. Everything else about it is in the variables of the shared story, as if it were
// one of the original's (port/job.ts), so the DOS game can go on with such a game. But a variable has only 16 bits: the real numbers are kept beside the game's memory, and in a saved game behind the slots of
// KOUKAI2.DAT. While it is there, the job belongs to the port's own code (job_talks.ts); without it the story script goes on with the job.
import type { FleetId, GoodsId, PortId } from "../../gen/ids.ts";
import { FLEETS, GOODS_COUNT, PERSONS, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { STEPS } from "../../shared/rules.ts";
import { is_object } from "../../shared/save_extras.ts";
import { type s32, u16, u8 } from "../../x86/int.ts";
import { Job, job } from "./job.ts";

/** More about a debt. Whether the debtor has paid is in the script's variable (job.subject). */
export interface DebtKept {
    /** Gold ingots that he owes. The script's variable has a smaller debt for the DOS game. */
    readonly ingots: u16;
    /** person_t.portrait of the debtor: with another one it isn't he any more, but somebody new in his record. */
    readonly face: u16;
    /** Piracy fame for the hero: more than trade fame if the debtor has a fleet. */
    readonly piracy: u16;
    /** 1: he has refused to pay at sea, and won't talk about it there any more. */
    readonly refused: u8;
}
/** More about goods to take somewhere. How many lots are still missing there is in the script's variable (job.amount). */
export interface TransportKept {
    readonly goods: GoodsId;
    /** So many lots in all; until they are on board, as many as the head trader would like to send. */
    readonly lots: u16;
    /** What each missing one costs the hero. */
    readonly price: u16;
    /** The level of the job, for the fame if the ships take fewer. A job from before it was kept here has none, and the fame that was agreed. */
    readonly level?: u16;
}
/** Has the pirate lost his fleet, and to whom? The hero has beaten him, in time or after the deadline, or somebody else has. */
export const Beaten = { no: 0, in_time: 1, late: 2, by_others: 3 } as const;
export type Beaten = (typeof Beaten)[keyof typeof Beaten];
/** More about a pirate to beat. */
export interface PirateKept {
    /** His fleet: without it he isn't a target any more. */
    readonly fleet: FleetId;
    /** person_t.portrait, as for a debtor. */
    readonly face: u16;
    readonly beaten: Beaten;
}
export interface JobTerms {
    /** Job.transport, Job.buy_goods, Job.letter, Job.pirates or Job.debt. */
    readonly kind: u16;
    /** The port of the Guild that offered it; for goods to buy also where the head trader waits for them. For a debt Venice, where the DOS game wants the money. */
    readonly port: PortId;
    /** The goods to buy, the port to which the letter or the goods go, the pirate, or the debtor. */
    readonly about: u16;
    /** The gold that he gets at the end. */
    readonly payment: s32;
    /** Only for goods to buy: the gold that he gets first. A job from before it was kept here has none: then it is job.advance. */
    readonly advance?: s32;
    /** Only for a debt. */
    readonly debt?: DebtKept;
    /** Only for goods to take somewhere. */
    readonly transport?: TransportKept;
    /** Only for a pirate. */
    readonly pirate?: PirateKept;
}

/** Do they belong to the job that the hero has now? Something else may have ended it, e.g. his country has exiled him. */
function is_for_job({ kind, port, about, transport }: JobTerms): boolean {
    const missing = u16(job.amount);
    return job.chapter === kind && job.kind === kind && job.port === port && about === (kind === Job.buy_goods ? job.subject : u8(job.target)) &&
        (!transport || (transport.goods === job.subject && missing > 0 && transport.lots >= missing));
}

class AgreedTerms {
    #terms: JobTerms | undefined;

    /** Undefined: the hero has no job, or one that the story script knows. */
    public get now(): JobTerms | undefined {
        return this.#terms && is_for_job(this.#terms) ? this.#terms : undefined;
    }
    public agree(terms: JobTerms): void {
        this.#terms = terms;
    }
    /** The job is over, or this is another game. */
    public forget(): void {
        this.#terms = undefined;
    }
    public save(): JobTerms | null {
        return this.#terms ? { ...this.#terms } : null;
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(terms: JobTerms | null | undefined): void {
        this.#terms = terms ? { ...terms } : undefined;
    }
}
export const job_terms = new AgreedTerms();

const FILE_VERSION = 1, MOST_GOLD: s32 = 600_000_000, MOST_INGOTS = 100, MOST_FAME = 50_000, MOST_LOTS = 10_000, WORD = 0x10000;
/** So many things of each kind there can be for JobTerms.about. */
const ABOUT: Readonly<Record<number, number>> = { [Job.transport]: PORT_SUPPLY_FIRST, [Job.buy_goods]: GOODS_COUNT, [Job.letter]: PORT_SUPPLY_FIRST, [Job.pirates]: PERSONS.count, [Job.debt]: PERSONS.count };

/** The whole number with this name, below `end`; NaN: it isn't there, or not right. */
function number_in(data: Readonly<Record<string, unknown>>, name: string, end: number): number {
    const value = data[name];
    return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < end ? value : NaN;
}
/** The same for several. Undefined: one of them isn't right. */
function numbers_in(data: unknown, ends: Readonly<Record<string, number>>): object | undefined {
    const numbers = is_object(data) ? Object.entries(ends).map(([name, end]) => [name, number_in(data, name, end)] as const) : [["", NaN] as const];
    return numbers.some(([, value]) => Number.isNaN(value)) ? undefined : Object.fromEntries(numbers);
}

/** What only a job of its kind has. Undefined: it isn't right. */
function more_in(data: Readonly<Record<string, unknown>>): Partial<JobTerms> | undefined {
    switch (data.kind) {
        case Job.debt: {
            const debt = numbers_in(data.debt, { ingots: MOST_INGOTS + 1, face: WORD, piracy: MOST_FAME + 1, refused: 2 }) as DebtKept | undefined;
            return debt && { debt };
        }
        case Job.pirates: {
            const pirate = numbers_in(data.pirate, { fleet: FLEETS.count, face: WORD, beaten: Beaten.by_others + 1 }) as PirateKept | undefined;
            return pirate && { pirate };
        }
        case Job.transport: {
            const has_level = is_object(data.transport) && data.transport.level !== undefined;
            const transport = numbers_in(data.transport, { goods: GOODS_COUNT, lots: MOST_LOTS + 1, price: WORD, ...(has_level && { level: STEPS.length + 1 }) }) as TransportKept | undefined;
            return transport && { transport };
        }
        case Job.buy_goods:
            return data.advance === undefined ? {} : numbers_in(data, { advance: MOST_GOLD + 1 });
        default:
            return {};
    }
}

/** For a saved game: `{ v: 1, kind: 2, port: 0, about: 28, payment: 620000, advance: 68800 }`, see JobTerms. With the options off, too, as long as the hero has such a job. */
export const job_terms_in_file = {
    save(): unknown {
        const { now } = job_terms;
        return now && { v: FILE_VERSION, ...now };
    },
    /** Nothing that doesn't look right, or belongs to another job than the game. */
    load(data: unknown): void {
        const about = is_object(data) && data.v === FILE_VERSION && typeof data.kind === "number" ? ABOUT[data.kind] : undefined;
        if (!is_object(data) || about === undefined) {
            return;
        }
        const terms = numbers_in(data, { kind: Job.debt + 1, port: PORT_SUPPLY_FIRST, about, payment: MOST_GOLD + 1 }) as JobTerms | undefined;
        const more = more_in(data);
        if (terms && more) {
            job_terms.agree({ ...terms, ...more });
        }
    },
};
