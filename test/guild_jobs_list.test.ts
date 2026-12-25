// Option `guild_jobs` (decomp repo, docs/port/guild_goods.md, "Variety"): the Guild's list of three jobs, and what it remembers of the last ones.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, save } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, GoodsId, PortId } from "../src/game/gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { fleet_captain_loses_fleet } from "../src/game/main_exe/battle/ending.ts";
import { fame_ptr, fleet_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { drawn_debt } from "../src/game/main_exe/port/debt_offers.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { drawn_goods_job, drawn_letter, wanted_goods } from "../src/game/main_exe/port/job_offers.ts";
import { own_offers } from "../src/game/main_exe/port/job_talks.ts";
import { About, recent_jobs, recent_jobs_in_file } from "../src/game/main_exe/port/recent_jobs.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { ways_by_sea, ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { agree, game, listen, move_to, options_off, port_called, port_name } from "./bot_game.ts";
import { GUILD_MENU, has_fame, has_offers, into_guild, JOB_ASSIGNMENT, NOON, some_seeds, TOP } from "./guild_game.ts";

afterEach(options_off);
const OPTION = ["guild_jobs"] as const;
const KINDS = [Job.transport, Job.buy_goods, Job.letter, Job.pirates, Job.debt] as const;
const PIRATES = [61, 62, 63, 64, 65, 66, 67, 68, 69] as const;
/** As the script counts them. */
const [TRANSPORT, BUY_GOODS, LETTER, PIRATE, DEBT] = KINDS.map((kind) => kind - 1) as [number, number, number, number, number];

const kinds = (): number[] => own_offers().map((offer) => offer!.kind);
const are_different = (list: readonly number[]): boolean => list.length === 3 && new Set(list).size === 3;
/** All pirates lie in this port. */
function pirates_in(port: string): void {
    const { x, y } = port_ptr(port_called(port));
    for (const id of PIRATES) {
        const fleet = fleet_ptr(id as FleetId);
        [fleet.x, fleet.y, fleet.flags] = [x, y, (fleet.flags | 0x10) as u8];
    }
}

test("three different kinds in every Guild of the world; the option takes no random number of the game", () => {
    game(OPTION, function* () {
        const { rand_state } = g, seeds = some_seeds(PORT_SUPPLY_FIRST + 2);
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            move_to(port);
            has_offers([2, 2, 2], seeds.slice(port));
            assert.ok(are_different(kinds()), `${port_name(port)}: ${kinds().join()}`);
        }
        assert.equal(g.rand_state, rand_state);
        setOption("guild_jobs", false);
        assert.deepEqual(own_offers(), []);
    });
});

test("in Europe the lines are those of the script, but for one that comes again: there it is any of the other kinds", () => {
    game(OPTION, function* () {
        has_fame(TOP);
        fame_ptr(g.hero_id).piracy = TOP as u16;
        pirates_in("Athens");
        has_offers([DEBT, BUY_GOODS, LETTER]);
        assert.deepEqual(own_offers().map((offer) => [offer!.kind, offer!.part]), [[Job.debt, 1], [Job.buy_goods, 0], [Job.letter, 0]]);
        has_offers([PIRATE, TRANSPORT, DEBT]);
        assert.deepEqual(own_offers().map((offer) => [offer!.kind, offer!.part]), [[Job.pirates, 0], [Job.transport, 0], [Job.debt, 1]]);
        const second = new Set<number>(), third = new Set<number>();
        for (const seed of some_seeds(40)) {
            has_offers([BUY_GOODS, BUY_GOODS, LETTER], [seed, 7, 99]);
            const list = kinds();
            assert.ok(are_different(list) && list[0] === Job.buy_goods, list.join());
            assert.ok(list[2] === Job.letter || list[1] === Job.letter);
            second.add(list[1]!);
            third.add(list[2]!);
        }
        assert.deepEqual([second.size, third.size], [4, 4], "any of the four others");
    });
});

test("outside Europe each kind is in three lists of five, in any line; without a pirate near enough there are the other four", () => {
    game(OPTION, function* () {
        const counts = (port: string, count: number): { all: number[]; lines: number[] } => {
            move_to(port_called(port));
            const lists = some_seeds(count).map((seed, i) => {
                has_offers([2, 2, 2], [seed, 7 * i, 99]);
                return kinds();
            });
            assert.ok(lists.every(are_different));
            const share = (test_of: (list: readonly number[]) => boolean): number => lists.filter(test_of).length / count;
            return { all: KINDS.map((kind) => share((list) => list.includes(kind))), lines: [0, 1, 2].map((i) => share((list) => list[i] === Job.letter)) };
        };
        pirates_in("Calicut");
        const near = counts("Calicut", 200);
        assert.ok(near.all.every((share) => share > 0.48 && share < 0.72), near.all.join(" "));
        assert.ok(near.lines.every((share) => share > 0.1 && share < 0.3), near.lines.join(" "));
        const far = counts("Zeiton", 100);
        assert.equal(far.all[KINDS.indexOf(Job.pirates)], 0);
        assert.ok(far.all.every((share, i) => KINDS[i] === Job.pirates || share > 0.6 && share < 0.9), far.all.join(" "));
    });
});

test("what there is nothing for isn't offered, and another kind takes its line", () => {
    game(OPTION, function* () {
        for (const id of PIRATES) {
            fleet_captain_loses_fleet(fleet_ptr(id as FleetId).admiral);
        }
        for (const seed of some_seeds(10)) {
            has_offers([PIRATE, LETTER, DEBT], [seed, 7, 99]);
            const list = kinds();
            assert.ok(are_different(list) && !list.includes(Job.pirates), list.join());
        }
        move_to(port_called("Panama")); // nobody there would want to have anything
        for (const seed of some_seeds(10)) {
            has_offers([2, 2, 2], [seed, 7, 99]);
            assert.deepEqual(kinds().toSorted(), [Job.transport, Job.letter, Job.debt]);
        }
    });
});

/** Asks about the job of this kind, and says YES or NO. Returns where or to whom it sends him. */
function* asks_about(h: Hands, kind: number, says_yes = false): Script<number> {
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    yield* h.answer({ item: own_offers().findIndex((offer) => offer!.kind === kind) });
    yield* h.until(() => h.sees_yes_no);
    yield* h.say(says_yes);
    return job.target;
}

test("a letter and goods for another port never go to the same one", () => {
    const target = (kind: number, first: number, second: number): number => {
        let of_job = -1;
        game(OPTION, function* (h) {
            yield* into_guild(h);
            has_offers([first, second, DEBT], [4277, 4277, 4277]);
            const ways = ways_to_ports(), both = drawn_letter(4277 as u16, ways, [])!.target;
            of_job = yield* asks_about(h, kind);
            assert.equal(of_job === both, kind === first + 1, "the same draw, so the second one goes elsewhere");
        });
        return of_job;
    };
    for (const order of [[TRANSPORT, LETTER], [LETTER, TRANSPORT]] as const) {
        assert.notEqual(target(Job.letter, ...order), target(Job.transport, ...order));
    }
});

// ------------------------------------------------------------ the last jobs
test("what a new job shouldn't be about: the last three jobs, then the last two, then the last one", () => {
    recent_jobs.forget();
    assert.deepEqual(recent_jobs.to_avoid(About.goods), [[]]);
    const add = (kind: number, about: number): void => recent_jobs.add({ kind: kind as u16, about: about as u16 });
    add(Job.buy_goods, 1);
    assert.deepEqual([recent_jobs.to_avoid(About.goods), recent_jobs.to_avoid(About.port)], [[[1]], [[]]]);
    add(Job.letter, 2);
    add(Job.buy_goods, 3);
    assert.deepEqual(recent_jobs.to_avoid(About.goods), [[3, 1], [3], [3]]);
    assert.deepEqual(recent_jobs.to_avoid(About.port), [[2], [2], []]);
    add(Job.transport, 4);
    assert.deepEqual(recent_jobs.to_avoid(About.port), [[4, 2], [4], [4]]);
    assert.deepEqual(recent_jobs.to_avoid(About.goods), [[3], [3], []], "the first one is forgotten");
    recent_jobs.forget();
});

test("goods to buy: never those of the last job, and if possible not those of the two before it, on the same level", () => {
    game(OPTION, function* () {
        move_to(port_called("Naples"));
        const ways = ways_to_ports(), of_first_level = wanted_goods(ways).filter(({ level }) => level === 1).map(({ goods }) => goods);
        assert.equal(of_first_level.length, 3);
        const [a, b, c] = of_first_level as [GoodsId, GoodsId, GoodsId];
        const drawn = (...to_avoid: GoodsId[][]): GoodsId[] => {
            const jobs = some_seeds(100).map((seed) => drawn_goods_job(seed, ways, to_avoid)!.wanted).filter(({ level }) => level === 1);
            assert.ok(jobs.length > 80, "a beginner's job stays one");
            return [...new Set(jobs.map(({ goods }) => goods))].toSorted((x, y) => x - y);
        };
        assert.deepEqual(drawn([]), of_first_level);
        assert.deepEqual(drawn([a]), [b, c]);
        assert.deepEqual(drawn([a, b], [a]), [c]);
        assert.deepEqual(drawn([a, b, c], [a, b], [a]), [c]);
        assert.deepEqual(drawn([c, a, b], [c, a], [c]), [b], "the one that was longest ago");
        move_to(port_called("Cartegena")); // only one thing is wanted there
        const there = ways_to_ports(), only = drawn_goods_job(1 as u16, there)!.wanted.goods;
        assert.equal(drawn_goods_job(1 as u16, there, [[only]]), undefined);
    });
});

test("done, and asked again: the next one is another, also after saving and loading", () => {
    const FIRST = Job.buy_goods;
    /** Takes the first job for goods, refuses the head trader's terms, and comes back. */
    function* takes_goods(h: Hands): Script<number> {
        yield* into_guild(h);
        has_offers([BUY_GOODS, LETTER, DEBT], [4277, 7, 99]);
        yield* asks_about(h, FIRST, true);
        const goods = job.subject;
        yield* h.leave();
        listen();
        agree(false);
        g.time_tick = NOON as u8;
        assert.ok(yield* h.enter(Building.market));
        assert.equal(job.chapter, 0);
        yield* h.leave();
        return goods;
    }
    const taken: number[] = [];
    const file = game(OPTION, function* (h) {
        move_to(port_called("Naples"));
        for (let i = 0; i < 4; i++) {
            taken.push(yield* takes_goods(h));
        }
        assert.deepEqual(recent_jobs.save().map(({ about }) => about), taken.slice(1).toReversed());
        move_to(port_called("Istanbul"));
        yield* save(h, 1);
    });
    assert.ok(new Set(taken.slice(0, 3)).size === 3 && taken[3] === taken[0], `the same seed each time: ${taken.join()}`);
    game(OPTION, function* (h) {
        assert.deepEqual(recent_jobs.save().map(({ about }) => about), taken.slice(1).toReversed());
        move_to(port_called("Naples"));
        assert.equal(yield* takes_goods(h), taken[1]);
    }, { file, slot: 1 });
    game(OPTION, function* () {
        assert.deepEqual(recent_jobs.save(), [], "another game");
    });
});

test("the same for letters, debts and pirates", () => {
    game(OPTION, function* (h) {
        has_fame(TOP);
        fame_ptr(g.hero_id).piracy = 0 as u16;
        pirates_in("Athens");
        const add = (kind: number, about: number): void => recent_jobs.add({ kind: kind as u16, about: about as u16 });
        /** Whom or where the Guild's job of this kind is about, always from the same seed. */
        const asked = function* (kind: number): Script<number> {
            yield* into_guild(h);
            has_offers([kind - 1, kind % 5, (kind + 1) % 5], [4277, 7, 99]);
            return yield* asks_about(h, kind);
        };
        const ways = ways_by_sea(), letter = drawn_letter(4277 as u16, ways.to_ports, [])!.target, debtor = drawn_debt(4277 as u16, ways, [])!.debtor;
        assert.deepEqual([yield* asked(Job.letter), yield* asked(Job.transport), yield* asked(Job.debt)], [letter, letter, debtor]);
        add(Job.letter, letter);
        assert.notEqual(yield* asked(Job.letter), letter);
        assert.notEqual(yield* asked(Job.transport), letter, "nor other things there");
        recent_jobs.forget();
        add(Job.transport, letter);
        assert.notEqual(yield* asked(Job.letter), letter, "nor a letter after the goods");
        assert.equal(yield* asked(Job.debt), debtor);
        add(Job.debt, debtor);
        assert.notEqual(yield* asked(Job.debt), debtor);

        const only = yield* asked(Job.pirates);
        for (const id of PIRATES) {
            const { admiral } = fleet_ptr(id as FleetId);
            if (admiral !== only) {
                fleet_captain_loses_fleet(admiral);
            }
        }
        assert.equal(yield* asked(Job.pirates), only);
        add(Job.pirates, only);
        has_offers([PIRATE, LETTER, DEBT]);
        assert.ok(are_different(kinds()) && !kinds().includes(Job.pirates), "nobody else is near");
        add(Job.letter, letter);
        assert.equal(yield* asked(Job.pirates), only, "after another job he can be the one again");
    });
});

test("what is in a saved game counts only as far as it looks right, and only with the option", () => {
    game(OPTION, function* () {
        assert.equal(recent_jobs_in_file.save(), undefined, "nothing yet");
        const loads = (data: unknown): unknown => {
            recent_jobs.forget();
            recent_jobs_in_file.load(data);
            return recent_jobs.save();
        };
        const jobs = [{ kind: Job.buy_goods, about: 28 }, { kind: Job.letter, about: 5 }, { kind: Job.debt, about: 100 }];
        assert.deepEqual(loads({ v: 1, jobs }), jobs);
        assert.deepEqual(recent_jobs_in_file.save(), { v: 1, jobs });
        setOption("guild_jobs", false);
        assert.equal(recent_jobs_in_file.save(), undefined);
        for (const wrong of [undefined, null, 5, [], {}, { v: 2, jobs }, { v: 1 }, { v: 1, jobs: 5 }, { v: 1, jobs: [null, 5, {}, { kind: 2 }, { kind: "2", about: 1 }, { kind: 2, about: 1000 }, { kind: 2, about: -1 }, { kind: 2, about: 1.5 }, { kind: 9, about: 1 }] }]) {
            assert.deepEqual(loads(wrong), [], JSON.stringify(wrong));
        }
        assert.deepEqual(loads({ v: 1, jobs: [{ kind: 2, about: 1000 }, ...jobs] }), jobs);
    });
});
