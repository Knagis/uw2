// Option `too_much_debt` (decomp repo, docs/port/guild_credit.md): whoever owes the bank too much gets no new job in a Guild and isn't let into a palace, and a debt has no way out but gold.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { borrow, repay } from "../scripts/bot/bank.ts";
import { play, type Script } from "../scripts/bot/game.ts";
import { Hands, MenuOf, save } from "../scripts/bot/hands.ts";
import { handle_interrupts } from "../scripts/bot/interrupts.ts";
import { START } from "../scripts/bot/make_start.ts";
import { g } from "../src/game/gen/globals.ts";
import type { NationId, PortId } from "../src/game/gen/ids.ts";
import { calendar_month_end } from "../src/game/main_exe/core/month.ts";
import { fame_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { bank_balance, bank_month_ends, owes_too_much, set_bank_balance } from "../src/game/main_exe/port/bank.ts";
import { Job, job, Mission } from "../src/game/main_exe/port/job.ts";
import { pay_from_all } from "../src/game/main_exe/port/job_steps.ts";
import { job_terms } from "../src/game/main_exe/port/job_terms.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { STORY_OVER } from "../src/game/main_exe/story/script.ts";
import type { s32, u16, u32, u8 } from "../src/game/x86/int.ts";
import { agree, game, listen, move_to, options_off, port_called } from "./bot_game.ts";
import { GUILD_MENU, has_fame, has_offers, into, into_guild, JOB_ASSIGNMENT, NOON } from "./guild_game.ts";

afterEach(options_off);
const OPTION = ["too_much_debt"] as const, BOTH = ["too_much_debt", "guild_jobs"] as const;
const ALL = [[], ["guild_jobs"], OPTION, BOTH] as const satisfies readonly (readonly OptionId[])[];
const NO_JOBS = "You owe the bank too much money. I have no jobs for you.", NO_WAY_IN = "You owe the bank too much money. I can't let you in.";
/** For each title from 0 on: more than this is too much. */
const LIMITS = [25_000, 25_000, 82_000, 182_000, 322_000, 500_000, 500_000, 500_000, 500_000, 500_000];
const OTTOMAN = 2 as NationId, COUNTRY_INFO = 1, MEET_RULER = 0;
const Offer = { transport: 0, buy: 1, letter: 2, pirates: 3, debt: 4 } as const;

const owes = (gold: number): void => set_bank_balance(-gold as s32);
const has_gold = (gold: number): void => {
    g.gold = gold as u32;
};
const debt_now = (): number => 0 - bank_balance();
/** No fame, so that no ruler looks for him; a title, and a debt. His own story is over: in its first chapter Ali is a peasant who isn't let into the palace. */
function is_known(title: number, debt: number): void {
    g.snr_hero.section = STORY_OVER;
    has_fame(0, title);
    fame_ptr(g.hero_id).piracy = 0 as u16;
    owes(debt);
}
/** Job Assignment without a job. True: there is a list; it is closed again. */
function* has_jobs(h: Hands): Script<boolean> {
    yield* into_guild(h);
    const hears = listen();
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    const has_list = h.now.kind === "menu" && !h.sees_menu(GUILD_MENU);
    assert.equal(hears().includes(NO_JOBS), !has_list);
    yield* h.back_to(GUILD_MENU);
    return has_list;
}
/** Is he let into the palace? */
function* gets_an_audience(h: Hands): Script<boolean> {
    yield* h.leave();
    g.time_tick = NOON as u8;
    const hears = listen(), is_in = yield* h.enter(Building.palace);
    assert.equal(hears().includes(NO_WAY_IN), !is_in);
    return is_in;
}
function* takes(h: Hands, kind: number): Script {
    yield* into_guild(h);
    has_offers([kind, kind, kind], [11, 22, 33]);
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    yield* h.answer({ item: 0 });
    yield* h.until(() => h.sees_yes_no);
    yield* h.say(true);
}

// ------------------------------------------------------------ how much is too much
test("each title: exactly at the limit, and one gold piece more; no debt, savings; the option switched off", () => {
    game(OPTION, function* () {
        for (const [title, limit] of LIMITS.entries()) {
            const at = (debt: number): boolean => {
                is_known(title, debt);
                return owes_too_much();
            };
            assert.deepEqual([at(limit), at(limit + 1), at(3_000_000), at(0), at(-5000), at(-1_000_000)], [false, true, true, false, false, false], `title ${title}`);
        }
        is_known(9, 3_000_000);
        setOption("too_much_debt", false);
        assert.equal(owes_too_much(), false);
    });
});

test("at the limit both doors are open, one gold piece more and both are shut: with this option only, whatever the other one is", () => {
    for (const options of ALL) {
        const is_on = (options as readonly OptionId[]).includes("too_much_debt");
        for (const title of [1, 5, 9]) {
            game(options, function* (h) {
                for (const [debt, is_open] of [[LIMITS[title]!, true], [LIMITS[title]! + 1, !is_on], [0, true]] as const) {
                    is_known(title, debt);
                    assert.deepEqual([yield* has_jobs(h), yield* gets_an_audience(h)], [is_open, is_open], `${options.join()}: title ${title}, ${debt}`);
                }
            });
        }
    }
});

test("no other Guild and no other palace either; paid back in the bank, everything is open again; Country Info always is", () => {
    game(OPTION, function* (h) {
        is_known(2, 82_100);
        for (const name of ["Istanbul", "Lisbon", "Calicut"]) {
            yield* h.leave();
            move_to(port_called(name));
            assert.equal(yield* has_jobs(h), false, name);
        }
        for (const name of ["Lisbon", "London", "Istanbul"]) {
            yield* h.leave();
            move_to(port_called(name));
            assert.equal(yield* gets_an_audience(h), false, name);
        }
        yield* into_guild(h);
        yield* h.choose(GUILD_MENU, COUNTRY_INFO);
        assert.ok(!h.sees_menu(GUILD_MENU), "the list of countries");
        yield* h.back_to(GUILD_MENU);
        has_gold(100);
        yield* into(h, Building.bank);
        assert.equal(yield* repay(h, 100), 100);
        assert.equal(bank_balance(), -82_000);
        assert.deepEqual([yield* has_jobs(h), yield* gets_an_audience(h)], [true, true]);
    });
});

test("who borrows more than 500,000 at once as a Duke is shut out at once", () => {
    game(OPTION, function* (h) {
        is_known(9, 0);
        yield* into(h, Building.bank);
        assert.equal(yield* borrow(h, 500_001), 500_001);
        assert.deepEqual([yield* has_jobs(h), yield* gets_an_audience(h)], [false, false]);
    });
});

test("what he owes already is taken off what the bank lends", () => {
    game(OPTION, function* (h) {
        is_known(1, 5000);
        yield* into(h, Building.bank);
        assert.equal(yield* borrow(h, 100_000), 6000);
        assert.equal(debt_now(), 11_000);
    });
});

test("the most that the bank lends isn't too much; it is after so many months without paying", () => {
    game(OPTION, function* () {
        assert.deepEqual(LIMITS.map((_, title) => {
            is_known(title, 10_000 * title * title + 1000);
            let months = 0;
            for (; !owes_too_much(); months++) {
                bank_month_ends();
            }
            return months;
        }), [34, 9, 8, 8, 8, 8, 4, 1, 0, 0]);
    });
});

// ------------------------------------------------------------ the Guild
test("his ruler looks for him: the debt comes first, and the invitation is still there when he has paid", () => {
    game(OPTION, function* (h) {
        is_known(1, LIMITS[1]! + 1);
        fame_ptr(g.hero_id).trade = 3000 as u16; // enough for the second title
        yield* into_guild(h);
        job.mission = (job.mission | Mission.waits | Mission.invited) as u8;
        const { mission } = job, hears = listen();
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        yield* h.back_to(GUILD_MENU);
        assert.match(hears(), new RegExp(NO_JOBS));
        assert.equal(job.mission, mission);
        assert.equal(yield* gets_an_audience(h), false);
        assert.equal(job.mission, mission);
        owes(LIMITS[1]!);
        yield* into_guild(h);
        hears();
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        const says = hears();
        assert.ok(h.sees_menu(GUILD_MENU) && !says.includes(NO_JOBS) && /Sultan|Suleiman/.test(says), says);
        assert.equal(yield* gets_an_audience(h), true);
    });
});

test("a job that he has goes on: it is paid, and only then there is no other", () => {
    for (const options of [OPTION, BOTH]) {
        game(options, function* (h) {
            is_known(1, 0);
            yield* takes(h, Offer.letter);
            assert.equal(job.chapter, Job.letter);
            owes(100_000);
            const { gold } = g, hears = listen();
            yield* h.back_to(GUILD_MENU);
            yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
            if (h.sees_yes_no) {
                yield* h.say(false);
            }
            yield* h.back_to(GUILD_MENU);
            assert.ok(!hears().includes(NO_JOBS), "about the job that he has");
            yield* h.leave();
            for (const port of [job.target, options === OPTION ? job.port : job.target] as PortId[]) { // the original pays where he got it
                yield* h.leave();
                move_to(port);
                g.time_tick = NOON as u8;
                yield* h.enter(Building.guild);
            }
            assert.deepEqual([job.chapter, g.gold > gold], [0, true], options.join());
            assert.equal(yield* has_jobs(h), false);
        });
    }
});

test("given up, and what that costs is the last straw: no list of new jobs; without such a loan there is one", () => {
    for (const [debt, is_open] of [[0, true], [LIMITS[1]! - 1, false]] as const) {
        game(BOTH, function* (h) {
            is_known(1, debt);
            yield* takes(h, Offer.buy);
            yield* h.back_to(GUILD_MENU);
            agree(true);
            yield* into(h, Building.market); // the head trader asks, and there is an advance
            const { advance } = job_terms.now!;
            assert.ok(advance !== undefined && advance > 0);
            has_gold(debt === 0 ? advance : 0);
            yield* into(h, Building.market); // does he want to give up?
            agree(false);
            assert.deepEqual([job.chapter, bank_balance()], [0, debt === 0 ? 0 : -debt - advance]);
            assert.equal(yield* has_jobs(h), is_open);
        });
    }
    // Defeat Pirates is given up in the Guild itself, and costs no gold: the debt that he has already counts
    for (const [debt, is_open] of [[LIMITS[1]!, true], [LIMITS[1]! + 1, false]] as const) {
        game(BOTH, function* (h) {
            is_known(1, 0);
            yield* takes(h, Offer.pirates);
            owes(debt);
            yield* h.back_to(GUILD_MENU);
            yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
            const hears = listen();
            yield* h.say(true);
            yield* h.until(() => h.sees_menu(GUILD_MENU));
            assert.deepEqual([job.chapter, hears().includes(NO_JOBS)], [0, false], "no list opens by itself");
            yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
            assert.equal(!h.sees_menu(GUILD_MENU), is_open);
        });
    }
});

// ------------------------------------------------------------ the palace
test("a royal mission goes on: the Guild helps, but the ruler can only be told when he has paid", () => {
    game(OPTION, function* (h) {
        is_known(1, 0);
        const capital = g.cur_port;
        job.set({ kind: Job.royal_letter, port: capital, target: port_called("Lisbon"), amount: 0, months: 3 as u16, deadline: 60_000 as u16 });
        g.snr_shared.section = Job.royal_letter;
        g.snr_shared.subsection = 1;
        owes(30_000);
        yield* into_guild(h);
        const hears = listen();
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        yield* h.back_to(GUILD_MENU);
        assert.ok(!hears().includes(NO_JOBS));
        assert.equal(yield* gets_an_audience(h), false);
        assert.equal(job.chapter, Job.royal_letter);
        owes(0);
        assert.equal(yield* gets_an_audience(h), true);
        yield* h.choose(MenuOf.palace, MEET_RULER);
        assert.notEqual(hears(), "", "the ruler asks how it's going");
    });
});

test("without a title he isn't let in as ever; a nation that hates him seizes him first", () => {
    game(OPTION, function* (h) {
        is_known(0, 5000);
        yield* h.leave();
        g.time_tick = NOON as u8;
        const hears = listen();
        assert.equal(yield* h.enter(Building.palace), false);
        const says = hears();
        assert.ok(says !== "" && !says.includes(NO_WAY_IN), says);
        is_known(1, 30_000);
        fame_ptr(g.hero_id).set_nation_fame(OTTOMAN, 0 as u8);
        g.time_tick = NOON as u8;
        assert.equal(yield* h.enter(Building.palace), false);
        assert.ok(!hears().includes(NO_WAY_IN), "under arrest");
    });
});

/** A new game as this hero (0 = João), in the street of his port. */
function new_game(hero: number, options: readonly OptionId[], script: (h: Hands) => Script): void {
    options_off();
    for (const id of options) {
        setOption(id, true);
    }
    const h = new Hands(handle_interrupts), RIGHT = 0x4D00, ENTER = 0x1C0D, TITLE_MENU = 56;
    let is_done = false;
    play(new Uint8Array(readFileSync(START)), (function* (): Script {
        h.now = yield undefined;
        yield* h.choose(TITLE_MENU, 1);
        for (let i = 0; i < hero; i++) {
            yield* h.answer({ key: RIGHT });
        }
        yield* h.answer({ key: ENTER });
        yield* h.say(true);
        yield* h.answer({ name: "" });
        yield* h.answer({ name: "" });
        yield* h.say(true);
        yield* h.until((now) => now.kind === "street");
        yield* script(h);
        is_done = true;
    })());
    for (const id of options) {
        setOption(id, false);
    }
    assert.ok(is_done);
}

test("Otto's story at the palace of London goes on with any debt, else London would send him away from every door", () => {
    for (const options of [OPTION, []]) {
        new_game(2, options, function* (h) {
            owes(900_000);
            g.time_tick = NOON as u8;
            const opens = function* (): Script<boolean> {
                g.time_tick = NOON as u8;
                return yield* h.enter(Building.market);
            };
            assert.equal(yield* opens(), false);
            const hears = listen();
            g.time_tick = NOON as u8;
            yield* h.enter(Building.palace);
            const says = hears();
            assert.ok(says.length > 500 && !says.includes(NO_WAY_IN), says);
            assert.equal(yield* opens(), true);
        });
    }
});

test("Ali's scene with the Sultan goes on with any debt, else all of Istanbul would send him away, the Harbor and the bank, too", () => {
    for (const options of [OPTION, []]) {
        game(options, function* (h) {
            is_known(1, 900_000);
            yield* h.leave();
            [g.snr_hero.section, g.snr_hero.subsection] = [1 as u8, 1 as u8];
            for (const building of [Building.harbor, Building.bank, Building.market]) {
                g.time_tick = NOON as u8;
                assert.equal(yield* h.enter(building), false);
            }
            const { gold } = g, hears = listen();
            g.time_tick = NOON as u8;
            const is_in = yield* h.enter(Building.palace);
            if (options === OPTION) {
                assert.equal(is_in, false);
                const says = hears();
                assert.ok(/I'm glad you made it/.test(says) && !says.includes(NO_WAY_IN), says);
            } else {
                assert.ok(is_in);
                yield* h.choose(MenuOf.palace, MEET_RULER);
                yield* h.back_to(MenuOf.palace);
            }
            assert.deepEqual([g.gold - gold, g.snr_hero.section], [500_000, 2]);
            yield* into(h, Building.bank);
            assert.equal(yield* gets_an_audience(h), options !== OPTION, "that was all");
        });
    }
    game(OPTION, function* (h) { // the other one, near the end of his story
        is_known(1, 900_000);
        [g.snr_hero.section, g.snr_hero.subsection] = [4 as u8, 0 as u8];
        yield* h.leave();
        g.time_tick = NOON as u8;
        const { gold } = g, hears = listen();
        assert.equal(yield* h.enter(Building.palace), false);
        const says = hears();
        assert.ok(/I have heard much of your adventures/.test(says) && !says.includes(NO_WAY_IN), says);
        assert.deepEqual([g.gold - gold, g.snr_hero.section], [1_000_000, 5]);
    });
});

// ------------------------------------------------------------ the debt itself
test("the end of a month: with the option a debt grows to 3,000,000, else to 1,000,000; one that is larger already stays; savings as ever", () => {
    for (const options of ALL) {
        const is_on = (options as readonly OptionId[]).includes("too_much_debt");
        game(options, function* () {
            const after = (debt: number): number => {
                owes(debt);
                bank_month_ends();
                return debt_now();
            };
            assert.deepEqual([1, 950, 1000, 10_009, 500_001, 909_090].map(after), [1, 1045, 1100, 11_009, 550_001, 999_999]);
            assert.deepEqual([909_092, 1_000_000, 1_000_001, 2_500_050, 2_727_272, 2_727_273, 2_999_999, 3_000_000].map(after),
                is_on ? [1_000_001, 1_100_000, 1_100_001, 2_750_055, 2_999_999, 3_000_000, 3_000_000, 3_000_000] : [1_000_000, 1_000_000, 1_000_001, 2_500_050, 2_727_272, 2_727_273, 2_999_999, 3_000_000]);
            assert.deepEqual([0, -1000, -999_999, -1_000_000].map(after), [0, -1030, -1_000_000, -1_000_000]);
            if (!is_on) {
                for (const debt of [950_000, 1_000_000]) {
                    owes(debt);
                    bank_month_ends();
                    assert.deepEqual([g.bank_hundreds, g.bank_remainder], [-10_000, 0], "kept as the original keeps it");
                }
            }
            owes(1_500_000);
            calendar_month_end();
            assert.equal(bank_balance(), is_on ? -1_650_000 : -1_500_000, "as the game does it");
        });
    }
});

test("what a job costs is never forgotten, up to 3,000,000; without the option as before, and a larger debt stays", () => {
    for (const options of ALL) {
        const is_on = (options as readonly OptionId[]).includes("too_much_debt");
        game(options, function* () {
            const pays = (debt: number, gold: number, costs: number): readonly [string, number, number] => {
                owes(debt);
                has_gold(gold);
                return [pay_from_all(costs as s32), g.gold, debt_now()];
            };
            assert.deepEqual(pays(0, 500, 400), ["purse", 100, 0]);
            assert.deepEqual(pays(-5000, 500, 4000), ["account", 0, -1500]);
            assert.deepEqual(pays(499_999, 0, 1_000_000), ["loan", 0, is_on ? 1_499_999 : 1_000_000]);
            assert.deepEqual(pays(1_000_000, 300, 1000), ["loan", 0, is_on ? 1_000_700 : 1_000_000]);
            assert.deepEqual(pays(1_500_000, 0, 1000), ["loan", 0, is_on ? 1_501_000 : 1_500_000]);
            assert.deepEqual(pays(2_999_999, 0, 1_000_000), ["loan", 0, is_on ? 3_000_000 : 2_999_999]);
        });
    }
});

test("an arrest takes four fifths of the gold and the savings; a debt only without the option", () => {
    for (const options of [[], OPTION, ["arrest_fine"], ["arrest_fine", "too_much_debt"]] as const) {
        const is_on = (options as readonly OptionId[]).includes("too_much_debt");
        game(options, function* (h) {
            for (const [gold, account, left, account_left] of [[1001, 500, 201, 100], [1000, -100_000, 200, is_on ? -100_000 : -20_000], [1000, -2_500_000, 200, is_on ? -2_500_000 : -500_000], [0, 0, 0, 0]] as const) {
                Object.assign(g.hero, { swordplay: 0, battle_level: 0 });
                for (let tries = 0; tries === 0 || fame_ptr(g.hero_id).nation_fame(OTTOMAN) !== 100; tries++) { // the guard may not know him
                    assert.ok(tries < 50);
                    is_known(1, -account);
                    has_gold(gold);
                    fame_ptr(g.hero_id).set_nation_fame(OTTOMAN, 0 as u8);
                    yield* h.leave();
                    g.time_tick = NOON as u8;
                    yield* h.enter(Building.palace);
                }
                assert.deepEqual([g.gold, bank_balance()], [left, account_left], `${options.join()}: ${gold}, ${account}`);
            }
        });
    }
});

test("a debt of 2,345,678 in the bank: what it says, paid back in parts; saved and loaded, with the option switched off, too", () => {
    const file = game(OPTION, function* (h) {
        is_known(9, 2_345_678);
        yield* h.leave();
        yield* save(h, 0);
    });
    for (const options of [OPTION, []]) {
        game(options, function* (h) {
            assert.equal(bank_balance(), -2_345_678);
            has_gold(3_000_000);
            yield* into(h, Building.bank);
            const hears = listen();
            assert.equal(yield* borrow(h, 1000), 0, "no more of it");
            assert.equal(yield* repay(h, 345_678), 345_678);
            assert.match(hears(), /2345678.*2000000/);
            assert.equal(bank_balance(), -2_000_000);
            assert.equal(yield* repay(h, 2_000_000), 2_000_000);
            assert.deepEqual([bank_balance(), g.gold], [0, 654_322]);
        }, { file });
    }
});
