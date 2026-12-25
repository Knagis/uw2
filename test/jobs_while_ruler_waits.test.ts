// Option `jobs_while_ruler_waits` (decomp repo, docs/port/options.md): the Guild has other jobs every day also while the ruler waits for the hero. In the original the story then jumps over the list.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { PortId } from "../src/game/gen/ids.ts";
import { fame_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { Mission } from "../src/game/main_exe/port/job.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { snr_dispatch_shared } from "../src/game/main_exe/story/stories.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { has_fame, play_as } from "./ruler_game.ts";

const OPTIONS: readonly OptionId[] = ["jobs_while_ruler_waits", "guild_jobs"];
afterEach(() => OPTIONS.forEach((option) => setOption(option, false)));

const LISBON = 0, OUTSIDE_EUROPE = 42, LETTER = 2;
/** Variables: the first six are the list; where he is; the kind of jobs for his title; and those with which the script calculates. */
const LIST = 6, PORT = 7, RANK_BAND = 23, SCRATCH = [9, 10, 11];
/** Fame for the first title; for the n-th one n x n times as much. */
const ENOUGH = 500;
const MULTIPLIER = 0x5D588B65n;

interface Visit {
    /** The shared story's variables afterwards, and the state of its random numbers. */
    readonly vars: number[];
    readonly rng: number;
}
/** The hero comes into this Guild on each of these days of July 1522. */
function comes_in(days: number, { fame = ENOUGH, title = 0, port = LISBON, option }: { fame?: number; title?: number; port?: number; option?: OptionId } = {}): Visit[] {
    play_as(5);
    OPTIONS.forEach((one) => setOption(one, one === option));
    has_fame([fame, 0, 0]);
    fame_ptr(g.hero_id).title = title as u8;
    g.hero.sea_exp = 856 as u16;
    g.cur_port = port as PortId;
    return Array.from({ length: days }, (_, day) => {
        Object.assign(g.date, { year: 21, month: 6, day });
        snr_dispatch_shared(port as PortId, Building.guild);
        assert.equal((g.snr_shared_flags(2) & Mission.waits) !== 0, fame >= ENOUGH * (title + 1) ** 2);
        return { vars: Array.from({ length: 64 }, (_, i) => g.snr_shared_vars(i as u16)), rng: g.snr_rng };
    });
}
const different_lists = (visits: readonly Visit[]): number => new Set(visits.map(({ vars }) => vars.slice(0, LIST).join())).size;

/** What the script would have drawn after the mission. */
function with_list({ vars, rng }: Visit, title: number, port: number): number[] {
    let state = BigInt(rng);
    const next = (bound: number): number => {
        state = BigInt.asUintN(32, state * MULTIPLIER + 1n);
        return Number(state >> 8n & 0x7FFFn) % bound;
    };
    const kinds = [0, 1, 2].map(() => (port < OUTSIDE_EUROPE ? next(5) : LETTER));
    const seeds = [0, 1, 2].map((i) => {
        if (i > 0) {
            next(1);
        }
        return Number(state >> 8n & 0xFFFFn);
    });
    const all = [...vars];
    all.splice(0, LIST, ...kinds, ...seeds);
    all[PORT] = port;
    all[RANK_BAND] = Math.floor(Math.min(title, 6) / 3);
    return all;
}

test("the original: the same three jobs from the day on that his ruler waits; else other ones each day", () => {
    assert.equal(different_lists(comes_in(20)), 1);
    assert.equal(different_lists(comes_in(20, { fame: ENOUGH - 1 })), 20);
});

test("with the option, and always with guild_jobs: the list as the script draws it, with the next random numbers after those for the mission, which stays the same", () => {
    const without_scratch = (vars: readonly number[]): number[] => vars.map((value, i) => (SCRATCH.includes(i) ? 0 : value));
    for (const port of [LISBON, OUTSIDE_EUROPE - 1, OUTSIDE_EUROPE, 99]) {
        for (const title of [0, 3, 8]) {
            const how = { fame: ENOUGH * (title + 1) ** 2, title, port }, expected = comes_in(12, how).map((visit) => with_list(visit, title, port));
            for (const option of OPTIONS) {
                const fixed = comes_in(12, { ...how, option });
                assert.deepEqual(fixed.map(({ vars }) => without_scratch(vars)), expected.map(without_scratch), `${port} ${title} ${option}`);
                assert.equal(different_lists(fixed), 12);
            }
        }
    }
});

test("while he doesn't wait nothing changes", () => {
    const original = comes_in(20, { fame: ENOUGH - 1 });
    for (const option of OPTIONS) {
        assert.deepEqual(comes_in(20, { fame: ENOUGH - 1, option }), original);
    }
});
