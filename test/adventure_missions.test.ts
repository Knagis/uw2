// Options `discovery_mission_left` and `treasure_search_ends` (decomp repo, docs/port/halved_fame.md): what the ruler wants from a hero whose adventure fame is his greatest,
// when discoveries or treasures run out. The mission going on is in discovery_mission.test.ts.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { FastDevice } from "../scripts/bot/device.ts";
import { G, g } from "../src/game/gen/globals.ts";
import { DISCOVERIES } from "../src/game/gen/limits.ts";
import { DosFatal } from "../src/game/machine/exit.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { discovery_ptr, fame_ptr, nation_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { choose_adventure_mission } from "../src/game/main_exe/port/adventure_missions.ts";
import { Job, job, Mission } from "../src/game/main_exe/port/job.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { snr_dispatch_shared } from "../src/game/main_exe/story/stories.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";

const DISCOVERIES_OPTION = "discovery_mission_left", TREASURE_OPTION = "treasure_search_ends";
const NEITHER: readonly OptionId[] = [], BOTH: readonly OptionId[] = [DISCOVERIES_OPTION, TREASURE_OPTION];
const ALL_WAYS = [NEITHER, [DISCOVERIES_OPTION], [TREASURE_OPTION], BOTH] as const;
const MISSING = 0x80, SIGHTED = 0x40, FOUND = 0x20, REPORTED = 0x10; // discovery_t.flags; at the place of a treasure FOUND = the hero has bought the map, REPORTED = he has dug it up
const TREASURES_BROUGHT = 40; // variable of the shared story
const FIRST_TREASURE = 90, TREASURES = 7;
const MEET_RULER = 21; // where a building would be
const TRADE = 0, PIRACY = 1, ADVENTURE = 2;
const SEEDS = 30;
/** The game hangs: the port's message. */
const HANGS = -1;

const switch_on = (options: readonly OptionId[]): void => {
    for (const id of BOTH) {
        setOption(id, options.includes(id));
    }
};
afterEach(() => switch_on(NEITHER));

/** What is left in the world: how many points of discoveries, how many treasures, and how many of the others the ruler has got. */
interface Left {
    readonly points: number;
    readonly treasures: number;
    readonly brought?: number;
}
const FULL: Left = { points: 200, treasures: TREASURES }, ALL_REPORTED: Left = { points: 0, treasures: 2 }, FEW: Left = { points: 40, treasures: 2 };
const ALL_BROUGHT: Left = { points: 200, treasures: 0, brought: TREASURES }, ONE_NOT_BROUGHT: Left = { points: 200, treasures: 0, brought: TREASURES - 1 };
const NOTHING: Left = { points: 0, treasures: 0, brought: TREASURES }, NOTHING_ONE_NOT_BROUGHT: Left = { points: 0, treasures: 0, brought: TREASURES - 1 };
const FEW_ALL_BROUGHT: Left = { points: 40, treasures: 0, brought: TREASURES }, FEW_ONE_NOT_BROUGHT: Left = { points: 40, treasures: 0, brought: TREASURES - 1 };

function are_left({ points, treasures, brought = 0 }: Left): void {
    for (let id = 0; id < DISCOVERIES.count; id++) {
        const place = discovery_ptr(id as never), one = id < 2 && points > 0;
        place.value = (one ? points / 2 : 100) as u8;
        place.flags = (id >= 50 ? MISSING : one ? (id === 1 ? FOUND | SIGHTED : 0) : FOUND | REPORTED) as u8;
        place.item = 5 as u8;
    }
    for (let i = 0; i < TREASURES; i++) {
        const place = discovery_ptr(60 + i as never), gone = i < TREASURES - treasures;
        place.item = FIRST_TREASURE + i as u8;
        place.flags = (gone ? MISSING | FOUND | (i === 0 ? 0 : REPORTED) : MISSING) as u8; // of the first he has only the map
    }
    discovery_ptr(70 as never).item = 97 as u8; // one for a story
    g.set_snr_shared_vars(TREASURES_BROUGHT as u16, brought as u16);
}

/** João has this title and the most fame of this kind, enough for a mission; he is in the capital, on the day that `seed` says. */
function at_home(title: number, kind = ADVENTURE, seed = 0): void {
    Object.assign(fame_ptr(g.hero_id), { trade: 0, piracy: 0, adventure: 0, title });
    Object.assign(fame_ptr(g.hero_id), { [["trade", "piracy", "adventure"][kind]!]: 50_000 });
    g.hero_fleet.home_port = g.cur_port = nation_ptr((g.hero.nation_flags & 7) as never).capital_port;
    g.hero.sea_exp = (100 + 7 * seed) as typeof g.hero.sea_exp;
    g.snr_shared.section = 0 as u8;
    g.snr_shared.subsection = 0 as u8;
    job.mission = 0 as u8;
}
/** The mission that the script draws when he enters a building. The Guild has a route of its own there. */
function draws(building: number = Building.market): number {
    snr_dispatch_shared(g.cur_port, building);
    return job.next_mission;
}
/** He goes to the Palace and sees the ruler, as palace_cmd_meet_ruler does it, who is about to offer this. */
function is_offered(): number {
    job.mission = (Mission.waits | Mission.invited) as u8;
    snr_dispatch_shared(g.cur_port, Building.palace);
    g.snr_shared.section = job.next_mission as u8;
    g.snr_shared.subsection = 0 as u8;
    snr_dispatch_shared(g.cur_port, Building.palace);
    choose_adventure_mission();
    const { section, subsection } = g.snr_shared;
    assert.deepEqual([job.kind, subsection], [section, 1]);
    return section;
}
/** The ruler says what he wants, and the hero accepts. HANGS: the ruler looks for a treasure for ever. */
function accepts(): number {
    let questions = 0;
    const device = new FastDevice((question) => {
        assert.ok(question.kind === "menu" && question.yes_no && ++questions === 1);
        return { item: 0 };
    });
    host.attach(device);
    try {
        snr_dispatch_shared(g.cur_port, MEET_RULER);
    } catch (e) {
        assert.ok(e instanceof DosFatal && /never stops/.test(e.message), String(e));
        return HANGS;
    } finally {
        device.detach();
    }
    assert.deepEqual([job.kind, g.snr_shared.subsection, questions], [g.snr_shared.section, 2, 1]);
    return job.chapter;
}
function begin(): void {
    startGame();
    g.options = (g.options & ~1) as u8; // no animations
    snr_open_files();
    game_set_hero_record_ptrs();
    ds.wr8(G.str_event_dat + 7, 0x31 as u8); // as game_init_runtime_state
    Object.assign(g.date, { year: 1, month: 5 }); // the seed is a product with both
}
const only = (kinds: ReadonlySet<number>): number | string => (kinds.size === 1 ? [...kinds][0]! : `[${[...kinds]}]`);

const { discoveries: D, treasure: T, treaty: TREATY, royal_letter: LETTER } = Job;
/**
 * What the ruler wants in place of discoveries and of a treasure, by the options: none, `discovery_mission_left`, `treasure_search_ends`, both. A pair: the script draws one of the two.
 * Up to the first title it only draws discoveries. A hero without a title or with the first needs 50 points, with the second 50, with the 8th 150.
 */
type Wanted = number | readonly [instead_of_discoveries: number, instead_of_treasure: number];
const WANTED: readonly (readonly [what: string, left: Left, titles: readonly number[], by_options: readonly [Wanted, Wanted, Wanted, Wanted]])[] = [
    ["both are left", FULL, [0, 1], [D, D, D, D]],
    ["both are left", FULL, [2, 8], [[D, T], [D, T], [D, T], [D, T]]],
    ["all discoveries reported", ALL_REPORTED, [0, 1], [LETTER, T, LETTER, T]],
    ["all discoveries reported", ALL_REPORTED, [2, 8], [TREATY, T, TREATY, T]],
    ["too few discoveries", FEW, [0, 1], [D, T, D, T]],
    ["too few discoveries", FEW, [2, 8], [[D, T], [T, T], [D, T], [T, T]]],
    ["all treasures brought", ALL_BROUGHT, [0, 1, 2, 8], [LETTER, LETTER, D, D]],
    ["one treasure not brought", ONE_NOT_BROUGHT, [0, 1], [D, D, D, D]],
    ["one treasure not brought", ONE_NOT_BROUGHT, [2, 8], [[D, HANGS], [D, HANGS], [D, D], [D, D]]],
    ["nothing is left", NOTHING, [0, 1], [Job.royal_trade, Job.royal_trade, Job.royal_trade, Job.royal_trade]], // as the script; no hero without a title has brought a treasure
    ["nothing is left", NOTHING, [2, 8], [TREATY, TREATY, TREATY, TREATY]],
    ["nothing is left, one treasure not brought", NOTHING_ONE_NOT_BROUGHT, [0, 1], [LETTER, LETTER, LETTER, LETTER]],
    ["nothing is left, one treasure not brought", NOTHING_ONE_NOT_BROUGHT, [2, 8], [TREATY, TREATY, TREATY, TREATY]],
    ["too few discoveries, all treasures brought", FEW_ALL_BROUGHT, [0, 1], [LETTER, LETTER, LETTER, LETTER]],
    ["too few discoveries, all treasures brought", FEW_ALL_BROUGHT, [2, 8], [LETTER, LETTER, TREATY, TREATY]],
    ["too few discoveries, one treasure not brought", FEW_ONE_NOT_BROUGHT, [0, 1], [D, LETTER, D, LETTER]],
    ["too few discoveries, one treasure not brought", FEW_ONE_NOT_BROUGHT, [2, 8], [[D, HANGS], [TREATY, HANGS], [D, TREATY], [TREATY, TREATY]]],
];

test("the ruler wants discoveries or a treasure as long as there is one of them; a letter or treaty that the script has drawn for another reason stays", () => {
    begin();
    for (const [what, left, titles, by_options] of WANTED) {
        for (const title of titles) {
            const come_of = new Map<number, number>(); // the talk about a mission is the same with any option
            for (const [way, options] of ALL_WAYS.entries()) {
                const wanted = by_options[way]!, [for_discoveries, for_treasure] = typeof wanted === "number" ? [wanted, wanted] : wanted;
                const instead_of = new Map<number, Set<number>>([[D, new Set()], [T, new Set()]]);
                for (let seed = 0; seed < SEEDS; seed++) {
                    switch_on(NEITHER);
                    are_left(FULL);
                    at_home(title, ADVENTURE, seed);
                    const usual = draws(); // the same random numbers, and nothing has run out
                    switch_on(options);
                    are_left(left);
                    at_home(title, ADVENTURE, seed);
                    draws();
                    const offered = is_offered();
                    if (usual === LETTER || usual === TREATY) {
                        assert.ok(title > 0);
                        assert.equal(offered, usual, `${what}, title ${title}, ${options}, seed ${seed}`);
                    } else {
                        if (!come_of.has(offered)) {
                            come_of.set(offered, accepts());
                        }
                        instead_of.get(usual)!.add(come_of.get(offered)!);
                    }
                }
                const where = `${what}, title ${title}, options ${options}`;
                assert.equal(only(instead_of.get(D)!), for_discoveries, where);
                if (title > 1) {
                    assert.equal(only(instead_of.get(T)!), for_treasure, where);
                }
            }
        }
    }
});

test("the Guild's route draws the same", () => {
    begin();
    for (const [, left, titles] of WANTED) {
        for (const options of ALL_WAYS) {
            switch_on(options);
            are_left(left);
            for (let seed = 0; seed < SEEDS; seed++) {
                at_home(titles[0]!, ADVENTURE, seed);
                const drawn = draws();
                at_home(titles[0]!, ADVENTURE, seed);
                assert.equal(draws(Building.guild), drawn);
            }
        }
    }
});

test("most trade or piracy fame: what is left makes no difference", () => {
    begin();
    for (const kind of [TRADE, PIRACY]) {
        for (const title of [0, 1, 2, 8]) {
            for (let seed = 0; seed < SEEDS; seed++) {
                switch_on(NEITHER);
                are_left(FULL);
                at_home(title, kind, seed);
                const usual = draws();
                for (const options of ALL_WAYS) {
                    switch_on(options);
                    for (const left of [ALL_REPORTED, FEW, ALL_BROUGHT, NOTHING]) {
                        are_left(left);
                        at_home(title, kind, seed);
                        draws();
                        assert.equal(is_offered(), usual);
                    }
                }
            }
        }
    }
});

test("the ruler looks when he makes the offer: a collector has bought the last ones since it was drawn, or the hero has bought the last map", () => {
    begin();
    const seed_for = (kind: number): number => {
        for (let seed = 0; seed < SEEDS; seed++) {
            at_home(3, ADVENTURE, seed);
            if (draws() === kind) {
                return seed;
            }
        }
        assert.fail(`${kind} is never drawn`);
    };
    switch_on(BOTH);
    are_left(FULL);
    seed_for(D);
    are_left(ALL_REPORTED);
    assert.deepEqual([is_offered(), accepts()], [T, T]);
    assert.equal(job.subject, FIRST_TREASURE + TREASURES - 2);
    const LAST_TREASURE = FIRST_TREASURE + TREASURES - 1;
    for (const [place, item] of [[0, FIRST_TREASURE], [66, LAST_TREASURE], [DISCOVERIES.count - 1, LAST_TREASURE]] as const) { // only one is left, wherever it is
        are_left(FULL);
        seed_for(D);
        are_left(NOTHING);
        discovery_ptr(place as never).item = item as u8;
        discovery_ptr(place as never).flags = MISSING as u8;
        assert.deepEqual([is_offered(), accepts()], [T, T]);
    }
    are_left(FULL);
    seed_for(D);
    are_left(NOTHING);
    assert.equal(is_offered(), TREATY);
    are_left(FULL);
    seed_for(T);
    are_left(ONE_NOT_BROUGHT);
    assert.equal(is_offered(), D);
});

test("only an offer changes: not a mission that goes on, nor anything in another port", () => {
    begin();
    switch_on(BOTH);
    are_left(NOTHING);
    for (const kind of [D, T]) {
        for (const [part, elsewhere] of [[2, 0], [1, 1], [0, 0]] as const) {
            at_home(3);
            g.snr_shared.section = kind as u8;
            g.snr_shared.subsection = part as u8;
            job.set({ kind: kind as u16 });
            g.cur_port = (g.cur_port + elsewhere) as typeof g.cur_port;
            choose_adventure_mission();
            assert.deepEqual([g.snr_shared.section, job.kind], [kind, kind]);
        }
    }
});

test("a search that never ends: the port says so, and doesn't hang", () => {
    begin();
    are_left(ONE_NOT_BROUGHT);
    at_home(3);
    g.snr_shared.section = T as u8;
    g.snr_shared.subsection = 1 as u8;
    assert.throws(() => snr_dispatch_shared(g.cur_port, MEET_RULER), (e: Error) => e instanceof DosFatal && /never stops/.test(e.message));
});
