// The last jobs that the hero has taken from a Guild with the option `guild_jobs`, and the last missions of his ruler with the option `royal_missions`, so that the next one is another (decomp repo,
// docs/port/guild_goods.md, "Variety"). Kept beside the game's memory, and with a saved game behind the slots of KOUKAI2.DAT.
import { GOODS_COUNT, PERSONS, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { is_object } from "../../shared/save_extras.ts";
import type { u16 } from "../../x86/int.ts";
import type { KeptWithSave } from "../core/save_extras.ts";
import { opt } from "../options.ts";
import { FIRST_MISSION, Job } from "./job.ts";
import type { JobTerms } from "./job_terms.ts";

/** Which kind of job or mission it was, and what it was about. */
type RecentJob = Pick<JobTerms, "kind" | "about">;
/** So many are remembered, of the Guild's and of the ruler's. */
const REMEMBERED = 3;

/** What they can be about, and the kinds that are about it: the goods to buy; the port to which something goes, for a letter or a treaty of the ruler the other capital; whose fleet has to be beaten; who owes. */
export const About = {
    goods: [Job.buy_goods, Job.royal_trade], port: [Job.transport, Job.letter, Job.royal_letter, Job.treaty], enemy: [Job.pirates, Job.fleet], debtor: [Job.debt],
} as const satisfies Readonly<Record<string, readonly u16[]>>;
/** So many of each there can be. */
const COUNTS: Readonly<Record<keyof typeof About, number>> = { goods: GOODS_COUNT, port: PORT_SUPPLY_FIRST, enemy: PERSONS.count, debtor: PERSONS.count };

class RecentJobs {
    /** The last one first. */
    #of_guild: readonly RecentJob[] = [];
    #of_ruler: readonly RecentJob[] = [];

    public add({ kind, about }: RecentJob): void {
        const with_it = (jobs: readonly RecentJob[]): readonly RecentJob[] => [{ kind, about }, ...jobs].slice(0, REMEMBERED);
        if (kind < FIRST_MISSION) {
            this.#of_guild = with_it(this.#of_guild);
        } else {
            this.#of_ruler = with_it(this.#of_ruler);
        }
    }
    /**
     * What a new job or mission shouldn't be about, a list for each try: at first all that is remembered, then without the oldest job of a Guild and the oldest mission, and so on. The last job and the last
     * mission are in all of them, if they were about such a thing.
     */
    public to_avoid(kinds: readonly u16[]): readonly (readonly u16[])[] {
        const tries: (readonly u16[])[] = [];
        for (let count = Math.max(this.#of_guild.length, this.#of_ruler.length, 1); count > 0; count--) {
            tries.push([...this.#of_guild.slice(0, count), ...this.#of_ruler.slice(0, count)].filter(({ kind }) => kinds.includes(kind)).map(({ about }) => about));
        }
        return tries;
    }

    /** Another game, new or loaded. */
    public forget(): void {
        this.#of_guild = [];
        this.#of_ruler = [];
    }
    public save(): readonly RecentJob[] {
        return [...this.#of_guild, ...this.#of_ruler];
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(jobs: readonly RecentJob[] | undefined): void {
        this.forget();
        jobs?.toReversed().forEach((one) => this.add(one));
    }
}
export const recent_jobs = new RecentJobs();

/** What is found in the first of several tries that finds something. */
export function first_found<A, T>(tries: readonly A[], find: (one: A) => T | undefined): T | undefined {
    for (const one of tries) {
        const found = find(one);
        if (found !== undefined) {
            return found;
        }
    }
    return undefined;
}

const FILE_VERSION = 1;
/** For a saved game, the Guild's and after them the ruler's, the last one first: `{ v: 1, jobs: [{ kind: 2, about: 28 }, { kind: 6, about: 17 }] }`. */
export const recent_jobs_in_file: KeptWithSave = {
    save() {
        const jobs = recent_jobs.save();
        return (opt.guild_jobs || opt.royal_missions) && jobs.length > 0 ? { v: FILE_VERSION, jobs } : undefined;
    },
    /** What doesn't look right is left out. */
    load(data) {
        const jobs: readonly unknown[] = is_object(data) && data.v === FILE_VERSION && Array.isArray(data.jobs) ? data.jobs : [];
        for (const one of jobs.toReversed()) {
            const { kind, about } = is_object(one) ? one : {}, what = Object.entries(About).find(([, kinds]) => (kinds as readonly unknown[]).includes(kind))?.[0] as keyof typeof About | undefined;
            if (what && typeof about === "number" && Number.isInteger(about) && about >= 0 && about < COUNTS[what]) {
                recent_jobs.add({ kind: kind as u16, about: about as u16 });
            }
        }
    },
};
