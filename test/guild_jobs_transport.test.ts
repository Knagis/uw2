// Option `guild_jobs` (decomp repo, docs/port/guild_transport.md): goods that the head trader of the Guild's own port loads, paid in the port where they go.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf, save } from "../scripts/bot/hands.ts";
import { sell } from "../scripts/bot/market.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, PortId, ShipId } from "../src/game/gen/ids.ts";
import { CARGO_PLACES, GOODS_COUNT, ID_NONE, PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { is_hidden } from "../src/game/main_exe/core/hidden_ports.ts";
import { LogKind } from "../src/game/main_exe/core/journal.ts";
import { OUR_TEXTS } from "../src/game/main_exe/core/our_texts.ts";
import { fame_ptr, port_economy_ptr, port_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { bank_balance, set_bank_balance } from "../src/game/main_exe/port/bank.ts";
import { day_in_months, Job, job } from "../src/game/main_exe/port/job.ts";
import { dice, drawn_target, fleet_room, level_of_way, port_level, usual_price } from "../src/game/main_exe/port/job_offers.ts";
import { is_waited_for, own_offers } from "../src/game/main_exe/port/job_talks.ts";
import { job_terms, job_terms_in_file, type JobTerms } from "../src/game/main_exe/port/job_terms.ts";
import { market_sell_price } from "../src/game/main_exe/port/market_prices.ts";
import { base_price_in } from "../src/game/main_exe/port/sellers.ts";
import { goods_on_board, room_for_goods, ship_cargo_used } from "../src/game/main_exe/port/ships.ts";
import { recent_jobs } from "../src/game/main_exe/port/recent_jobs.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { drawn_transport, fame_for_lots, goods_for, payment_for_fewer, share_of, type Transport, transport_terms } from "../src/game/main_exe/port/transport_offers.ts";
import { are_loaded } from "../src/game/main_exe/port/transports.ts";
import { set_story_flag } from "../src/game/main_exe/story/script.ts";
import { ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import { FULL_FAME_FROM } from "../src/game/shared/rules.ts";
import type { s32, u16, u32, u8 } from "../src/game/x86/int.ts";
import { agree, game, goods_name, journal_entries, listen, move_to, options_off, port_called, port_name } from "./bot_game.ts";
import { goes_to_sea, GUILD_MENU, has_fame, has_offers, into, into_guild, JOB_ASSIGNMENT, NOON, TOP } from "./guild_game.ts";

afterEach(options_off);
const OPTION = ["guild_jobs"] as const, WITH_JOURNAL = [...OPTION, "journal_jobs"] as const;
const GIVEN_UP = 19, DONE = 20, FAILED = 22; // in the journal
const TRANSPORT = Job.transport - 1; // in the list of offers

const fame = (): number => fame_ptr(g.hero_id).trade;
const is_over = (): boolean => job.chapter === 0 && g.snr_shared.subsection === 0 && job_terms.now === undefined;
const ended = (how: number): void => assert.deepEqual(journal_entries().at(-1), [LogKind.job_over, how, Job.transport, 0, 0]);
/** Below 0 the deadline is over. */
const has_days = (days: number): void => job.set({ deadline: (day_in_months(0) + days) as u16 });
const on_board = (): number => goods_on_board(job.subject as GoodsId);
/** What each missing lot costs. */
const price = (): number => job_terms.now!.transport!.price;

/** The first ship can carry so much, and has nothing on board but its water and food. */
function has_empty_hold(room: number): void {
    for (let i = 0; i < CARGO_PLACES; i++) {
        supply_ptr(0).set_cargo_goods(i, ID_NONE);
        supply_ptr(0).set_cargo_qty(i, 0 as u16);
    }
    ship_ptr(ship_slot_ptr(0).ship).max_cargo = (room + ship_cargo_used(0)) as u16;
}
/** So many of these goods are in this place of the first ship. */
function has_cargo(goods: number, amount: number, place = 0): void {
    supply_ptr(0).set_cargo_goods(place, amount === 0 ? ID_NONE : goods as GoodsId);
    supply_ptr(0).set_cargo_qty(place, amount as u16);
}

/** Asks the Guild about the first transport in the list and says YES or NO. Returns what the Guild has said; the hero is still there. */
function* takes_job(h: Hands, says_yes = true, seed = 4277): Script<string> {
    yield* into_guild(h);
    has_offers([TRANSPORT, TRANSPORT, TRANSPORT], [seed, 2, 3]);
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    const hears = listen();
    yield* h.answer({ item: 0 });
    yield* h.until(() => h.sees_yes_no);
    const says = hears();
    yield* h.say(says_yes);
    return says;
}
/** Goes into the Market of the port where he is, and answers every question of the head trader like this. Returns what is said. */
function* sees_trader(h: Hands, says_yes = false): Script<string> {
    yield* h.leave();
    g.time_tick = NOON as u8;
    const hears = listen();
    agree(says_yes);
    assert.ok(yield* h.enter(Building.market), "he always gets in afterwards");
    agree(false);
    return hears();
}
/** Takes such a job on the highest level, with room for so many lots, and gets the goods. The hero is in the street then. */
function* has_goods_loaded(h: Hands, room = 2000, trade = 9000): Script {
    has_fame(trade, 9);
    has_empty_hold(room);
    yield* takes_job(h);
    yield* sees_trader(h, true);
    assert.deepEqual([job.chapter, g.snr_shared.subsection, on_board()], [Job.transport, 1, job.amount]);
    yield* h.leave();
}
/** Job Assignment with such a job. Returns what the Guild says up to its question, and after the answer. */
function* asks_about_job(h: Hands, gives_up: boolean): Script<{ readonly asks: string; readonly says: string }> {
    yield* into_guild(h);
    const hears = listen();
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    yield* h.until(() => h.sees_yes_no);
    const asks = hears();
    yield* h.say(gives_up);
    yield* h.until(() => h.sees_menu(GUILD_MENU));
    return { asks, says: hears() };
}

// ------------------------------------------------------------ what is offered
test("in every port: to a port as far away as the level says, with goods that fetch more there, as many as fit the fleet", () => {
    game(OPTION, function* () {
        has_fame(TOP);
        let without_better = 0;
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            move_to(port);
            has_empty_hold([100, 1000, 6000][port % 3]!);
            const ways = ways_to_ports(), targets: PortId[] = [];
            for (let seed = 0; seed < 30; seed++) {
                const others = targets.slice(-2), one = drawn_transport((seed * 977) as u16, ways, others)!, name = `${port_name(port)} to ${port_name(one.target)}, ${goods_name(one.goods)}`;
                const { target, goods, lots } = one, way = ways[target]!, paid = Math.min(level_of_way(way), port_level());
                assert.deepEqual(drawn_target(dice((seed * 977) as u16), ways, others), { target, paid }, "drawn as a letter's");
                assert.ok(target !== port && !is_hidden(target) && !others.includes(target), name);

                const here = base_price_in(port, goods), there = port_economy_ptr(target), usual = usual_price(goods, there);
                assert.ok(here !== undefined, `${name}: sold here`);
                assert.equal(one.price, Math.max(here, usual_price(goods), base_price_in(target, goods) ?? 0, usual), name);
                if (base_price_in(target, goods) !== undefined || usual <= here) {
                    without_better++;
                    for (let other: GoodsId = 0; other < GOODS_COUNT; other++) {
                        const cost = base_price_in(port, other);
                        assert.ok(cost === undefined || base_price_in(target, other) !== undefined || usual_price(other, there) <= cost, `${name}: ${goods_name(other)} would be better`);
                    }
                }
                assert.ok(lots >= 30 && lots % 10 === 0 && lots <= [300, 1000, 1500, 2500, 3000][paid - 1]!, `${name}: ${lots}`);
                assert.ok(lots === 30 || (lots * one.price <= 300_000 && lots <= 2 * fleet_room().room), `${name}: ${lots}`);
                const { fame: least, ...terms } = transport_terms(lots, way, paid as u16);
                assert.deepEqual({ months: one.months, payment: one.payment, level: one.level }, { ...terms, level: paid });
                assert.ok(one.fame >= least && one.fame <= fame_for_lots(paid as u16, 3000 as u16), name);
                assert.ok(one.months * 30 >= 2 * way / 10, "twice the way at 10 cells a day");
                targets.push(target);
            }
        }
        assert.ok(without_better > 0 && without_better < 1000, `${without_better} of 3,000 with goods that aren't worth more there`);
    });
});

test("any of the goods, and as many as for goods to buy: a part of the fleet's room", () => {
    game(OPTION, function* () {
        has_fame(TOP);
        has_empty_hold(1000);
        const ways = ways_to_ports(), all = Array.from({ length: 2000 }, (_, seed) => drawn_transport(seed as u16, ways, [])!), { target } = all[0]!, { ships, room } = fleet_room();
        assert.deepEqual([...new Set(all.filter((one) => one.target === target).map(({ goods }) => goods))].toSorted((a, b) => a - b), goods_for(target).map(({ goods }) => goods));
        const cheap = all.filter((one) => one.price < 100);
        assert.ok(cheap.length > 500 && cheap.every(({ lots }) => lots >= Math.floor(room * 0.3 / 10) * 10 && lots <= 2 * room));
        const more = cheap.filter(({ lots }) => lots > room * 0.7).length / cheap.length;
        assert.ok(more > 0.15 && more < 0.25, `${more}`);
        assert.ok(cheap.some(({ lots }) => lots > room) && ships === 1, "one time in five up to what one more ship would give");
    });
});

test("which goods: what the target doesn't sell and pays more for; else anything that is sold here", () => {
    game(OPTION, function* () {
        const names = (from: string, to: string): string => {
            move_to(port_called(from));
            return goods_for(port_called(to)).map(({ goods, price: each }) => `${goods_name(goods)} ${each}`).join(", ");
        };
        assert.equal(names("Lisbon", "London"), "Olive Oil 38, Wine 58, Rock Salt 65, Velvet 90, Linen Cloth 65, Dye 130");
        assert.equal(names("Lisbon", "Seville"), "Rock Salt 65", "the only thing that Seville doesn't sell");
        assert.equal(names("Macao", "Lisbon"), "Ginger 55, Tea 200, Pearl 310, Art 400, Porcelain 120");
        assert.equal(names("Zeiton", "Macao"), "Silk 50");
        assert.match(names("Calicut", "Lisbon"), /^Clove \d+, /, "the first of all goods");
    });
});

test("what a transport brings: gold for each lot and each day of the way, trade fame, twice the time", () => {
    const terms = ([lots, way, level]: readonly [number, number, number]): readonly number[] => Object.values(transport_terms(lots as u16, way as u16, level as u16));
    assert.deepEqual(([[200, 50, 1], [300, 80, 1], [900, 120, 2], [1450, 200, 3], [1750, 300, 4], [2200, 430, 5], [3000, 510, 5], [30, 90, 2], [1000, 9, 1]] as const).map(terms), [
        [1, 5000, 100], [1, 7200, 100], [1, 54_000, 200], [2, 145_000, 350], [2, 262_500, 600], [3, 473_000, 1000], [4, 765_000, 1000], [1, 5000, 100], [1, 5000, 100],
    ]);
    assert.deepEqual([share_of(473_000 as s32, 1100 as u16, 2200 as u16), share_of(765_000 as s32, 2999 as u16, 3000 as u16), share_of(5000 as s32, 0 as u16, 200 as u16), share_of(5000 as s32, 1 as u16, 200 as u16)], [236_500, 764_700, 0, 0]);
    assert.deepEqual([payment_for_fewer(473_000 as s32, 1100 as u16, 2200 as u16), payment_for_fewer(54_000 as s32, 30 as u16, 900 as u16)], [236_500, 5000]);
});

test("the fame goes by the lots: half of that for as many goods to buy, and by those that the ships take", () => {
    assert.deepEqual([30, 100, 200, 250, 350, 490, 500, 3000].map((lots) => [1, 2, 3, 4, 5].map((level) => fame_for_lots(level as u16, lots as u16))), [
        [100, 100, 100, 100, 100], [100, 100, 140, 171, 200], [100, 200, 280, 342, 400], [100, 200, 350, 428, 500], [100, 200, 350, 600, 700], [100, 200, 350, 600, 980], [100, 200, 350, 600, 1000], [100, 200, 350, 600, 1000],
    ]);
    game(OPTION, function* (h) {
        has_fame(TOP);
        has_empty_hold(3000);
        const some_here = (count: number): Transport[] => {
            const ways = ways_to_ports();
            return Array.from({ length: count }, (_, seed) => drawn_transport(seed as u16, ways, [])!);
        };
        const all = some_here(500), home = g.cur_port, dear: Transport[] = [];
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            move_to(port);
            g.cur_port_economy.commerce = 1000 as u16; // so that it has jobs of all levels
            dear.push(...some_here(20).filter(({ level, lots }) => lots < FULL_FAME_FROM[level - 1]!));
        }
        move_to(home);
        assert.ok(dear.length > 0 && [...all, ...dear].every(({ level, fame: brings }) => brings === fame_for_lots(level, 3000 as u16)), `${dear.length} have only fewer lots because these are so dear: all of the fame`);

        /** The fame for a job for which the ships take so many lots. `change`: something happens to it before. */
        const loaded = function* (room: number, change = (): void => {}): Script<number[]> {
            recent_jobs.forget();
            has_empty_hold(3000);
            yield* takes_job(h, true, all.findIndex(({ level, lots }) => level === 5 && lots >= 900));
            const { fame: agreed } = job;
            change();
            has_empty_hold(room);
            yield* sees_trader(h, true);
            const result = [agreed, job.amount, job.fame];
            yield* asks_about_job(h, true);
            return result;
        };
        assert.deepEqual(yield* loaded(600), [1000, 600, 1000]);
        assert.deepEqual(yield* loaded(200), [1000, 200, 400]);
        assert.deepEqual(yield* loaded(30), [1000, 30, 100]);
        assert.deepEqual(yield* loaded(200, () => {
            const { transport: { level: _, ...before }, ...terms } = job_terms.now! as Required<JobTerms>;
            job_terms.agree({ ...terms, transport: before });
        }), [1000, 200, 1000], "a job from before the fame went by the lots");
        assert.deepEqual(yield* loaded(400, () => job.set({ fame: 700 })), [1000, 400, 700], "never more than agreed");
    });
});

// ------------------------------------------------------------ taking it
test("the job from the Guild's list to the payment: loaded here, paid there, and what the DOS game finds", () => {
    game(WITH_JOURNAL, function* (h) {
        has_fame(9000, 9);
        has_empty_hold(2000);
        const istanbul = g.cur_port, gold = g.gold;
        port_ptr(drawn_transport(4277 as u16, ways_to_ports(), [])!.target).flags |= 0x10;
        const guild = yield* takes_job(h), target = job.target as PortId, name = port_name(target), goods = job.subject as GoodsId, lots = job.amount, { months } = job, { payment, transport } = job_terms.now!;
        assert.match(guild, new RegExp(`\\|Old Guild Worker\\| I've got a job for you\\. I need you to transport some goods from the port of Istanbul to ${name}\\. Will you take on this job\\?$`));
        assert.deepEqual([job.chapter, job.kind, g.snr_shared.subsection, job.port, on_board(), g.gold], [Job.transport, Job.transport, 0, istanbul, 0, gold]);
        assert.deepEqual(job_terms.now, { kind: Job.transport, port: istanbul, about: target, payment, transport: { goods, lots, price: transport!.price, level: transport!.level } });
        assert.notEqual(journal_entries().at(-1)?.[0], LogKind.job_goods, "nothing is agreed yet");
        assert.equal(g.snr_shared_vars(21 as u16), Math.min(payment, 32_767));
        set_story_flag(0 as u8, true); // from an earlier job

        const trader = yield* sees_trader(h, true), each = Math.max(transport!.price, market_sell_price(goods));
        assert.match(trader, new RegExp(`\\|Head Trader\\| Will you transport ${lots} lots of ${goods_name(goods)} to ${name} within ${months} month${months === 1 ? "" : "s"}\\? \\|Head Trader\\| I would pay you ${payment} gold\\. Each lot that gets lost will cost you ${each}\\. You'll do it, won't you\\? .*\\|Head Trader\\| Alright then, I'll load your ship\\.`));
        assert.deepEqual([job.amount, on_board(), g.gold, job.deadline, g.snr_shared.subsection], [lots, lots, gold, day_in_months(months as u16), 1]);
        assert.equal(g.snr_shared_vars(21 as u16), Math.min(payment, 32_767), "what the DOS game would pay");
        assert.equal(g.snr_shared_flags(0) & 1, 0, "for the DOS game: not delivered yet");
        assert.deepEqual(journal_entries().at(-1), [LogKind.job_goods, target, goods, months, lots]);
        assert.ok(!(yield* sees_trader(h)).includes("Head Trader|"), "here nobody asks any more");
        yield* h.leave();
        move_to(target === port_called("Athens") ? port_called("Naples") : port_called("Athens"));
        assert.ok(!(yield* sees_trader(h, true)).includes("Head Trader|"), "nor anywhere else");
        assert.deepEqual([on_board(), g.gold], [lots, gold]);

        yield* h.leave();
        move_to(target);
        has_days(0); // the last day is not too late
        has_cargo(goods, 50, 3); // his own
        const reward = job.fame, end = yield* sees_trader(h);
        assert.match(end, /\|Head Trader\| Thank you! Here's your payment\./);
        assert.ok(!/still need|settle/.test(end), "that was all");
        assert.ok(is_over());
        assert.deepEqual([goods_on_board(goods), g.gold, fame()], [50, gold + payment, 9000 + reward]);
        assert.equal(g.snr_shared_vars(63 as u16), 1, "the hero's own story has to wait, as after everything that the script tells");
        ended(DONE);
        assert.ok(!(yield* sees_trader(h, true)).includes("Head Trader|"));
        assert.deepEqual([goods_on_board(goods), g.gold], [50, gold + payment], "paid only once");
    });
});

test("a port that he hasn't seen yet is named with its position; NO in the Guild and NO in the Market end it without a trace", () => {
    game(WITH_JOURNAL, function* (h) {
        has_empty_hold(500);
        for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
            port_ptr(port as PortId).flags &= ~0x10;
        }
        const { gold } = g, trade = fame();
        assert.match(yield* takes_job(h, false), /\|Old Guild Worker\| I've got goods here for the port of [A-Z][A-Za-z. ]*, around \d+ ?@ ?[NS] \d+ ?@ ?[EW] ?\. Will you take them there\?$/);
        assert.ok(is_over());
        assert.equal(h.items, 3, "the list is still there");
        yield* takes_job(h);
        assert.match(yield* sees_trader(h, false), /\|Head Trader\| Oh well, I'll just ask someone else\./);
        assert.ok(is_over());
        assert.deepEqual([g.gold, fame(), goods_on_board(job.subject as GoodsId)], [gold, trade, 0]);
        ended(GIVEN_UP);
        yield* takes_job(h);
        assert.equal(job.chapter, Job.transport, "the Guild has jobs again");
    });
});

test("one month and one lot are written as such", () => {
    game(OPTION, function* (h) {
        has_fame(0);
        has_empty_hold(500);
        yield* takes_job(h);
        assert.equal(job.months, 1);
        const { amount } = job;
        job.set({ months: 2 });
        assert.match(yield* sees_trader(h), / within 2 months\?/);
        yield* h.leave();
        yield* takes_job(h);
        assert.equal(job.amount, amount);
        assert.match(yield* sees_trader(h, true), / within 1 month\?/);
        yield* h.leave();
        move_to(job.target as PortId);
        has_cargo(job.subject, job.amount - 1);
        assert.match(yield* sees_trader(h), / for 1 missing lot( and pay you \d+)?\./);
        assert.ok(job_terms.now, "one lot is still a job");
        has_days(-1);
        const says = yield* sees_trader(h);
        assert.ok(says.includes("gold for 1 missing lot.") && !says.includes("I'll take the goods"), says);
    });
    for (const [days, brought, words] of [[5, 1, "Thank you! But you still need"], [-1, 1, "I'll take the goods, but"]] as const) {
        game(WITH_JOURNAL, function* (h) {
            yield* has_goods_loaded(h);
            move_to(job.target as PortId);
            has_cargo(0, 0, 1);
            has_cargo(job.subject, brought);
            has_days(days);
            assert.ok((yield* sees_trader(h, true)).includes(words));
            ended(days < 0 ? FAILED : DONE);
        });
    }
    game(OPTION, function* (h) {
        yield* has_goods_loaded(h);
        has_cargo(0, 0, 1);
        has_cargo(job.subject, 1);
        assert.ok((yield* asks_about_job(h, true)).says.includes("I'll have the goods taken off your ships."));
    });
});

/** So many lines a text needs if they are so long, wrapped between words. */
function lines_of(text: string, columns: number): number {
    let lines = 1, used = 0;
    for (const word of text.split(" ")) {
        const with_word = used + (used > 0 ? 1 : 0) + word.length;
        [lines, used] = with_word > columns ? [lines + 1, word.length] : [lines, with_word];
    }
    return lines;
}
test("the longest texts fit: five lines under the name of who speaks", () => {
    game([], function* () {
        const longest = (names: readonly string[]): string => names.toSorted((a, b) => b.length - a.length)[0]!;
        const ports = Array.from({ length: PORT_SUPPLY_FIRST }, (_, id) => port_name(id as PortId)), goods = longest(Array.from({ length: GOODS_COUNT }, (_, id) => goods_name(id)));
        const { transport_to_around: around, transport_question, transport_overdue, transport_give_up, transport_days, transport_last_day, transport_at_stake } = OUR_TEXTS, too_long: string[] = [];
        /** %s: a port, an ending, or goods; numbers as large as they can get. */
        const fits = (text: string, most: number, port: string, gold = 450_000): void => {
            const filled = text.replaceAll(/(?<=(day|lot))%s/g, "s").replaceAll("%s", port).replaceAll("%ld", `${gold}`).replaceAll("%d", "3000").replaceAll("%%", "%");
            if (lines_of(filled, 25) > most) {
                too_long.push(filled);
            }
        };
        for (const port of ports) {
            fits(`${around} 60@N 170@W.${transport_question}`, 5, port);
            fits(transport_overdue + transport_give_up, 5, port);
            fits(OUR_TEXTS.transport_not_loaded, 5, port);
            fits(OUR_TEXTS.transport_yours_now, 5, port);
        }
        fits(transport_days.replace("%d", "180") + transport_at_stake, 5, goods);
        fits(transport_last_day + transport_at_stake, 5, goods);
        for (const text of ["transport_more", "transport_payment", "transport_settle", "transport_settle_costs", "transport_late", "transport_taken_back", "transport_charge", "transport_from_account", "debt_rest_from_account"] as const) {
            fits(OUR_TEXTS[text], 5, goods, 1_000_000);
        }
        fits(OUR_TEXTS.transport_as_loan, 5, goods, 1_000_000);
        for (const left of ["a few hours", "180 days"]) {
            fits(`Are you going to give up? You've only got ${left} left, you know.${OUR_TEXTS.job_advance_at_stake}`, 5, goods, 200_000);
        }
        assert.deepEqual(too_long, []);
    });
});

// ------------------------------------------------------------ the room
test("room for goods: ships that have some of them or an empty place, and no ship that is too full", () => {
    game([], function* () {
        const second = supply_ptr(1), slot = ship_slot_ptr(1);
        has_empty_hold(500);
        slot.status = 0 as u8;
        assert.equal(room_for_goods(3 as GoodsId), 500);
        slot.status = ship_slot_ptr(0).status;
        slot.ship = 60 as ShipId;
        for (const set of ["water", "food", "lumber", "shot"] as const) {
            second[set] = 0 as u16;
        }
        ship_ptr(slot.ship).max_cargo = 300 as u16;
        for (let i = 0; i < CARGO_PLACES; i++) {
            second.set_cargo_goods(i, (10 + i) as GoodsId);
            second.set_cargo_qty(i, 20 as u16);
        }
        assert.deepEqual([room_for_goods(3 as GoodsId), room_for_goods(12 as GoodsId)], [500, 700], "five other kinds: no place, though there is room");
        second.set_cargo_goods(4, ID_NONE);
        assert.equal(room_for_goods(3 as GoodsId), 720, "what an empty place still says doesn't count");
        for (let i = 0; i < CARGO_PLACES; i++) {
            second.set_cargo_goods(4, 14 as GoodsId);
            const kept = second.cargo_goods(i);
            second.set_cargo_goods(i, ID_NONE);
            assert.equal(room_for_goods(3 as GoodsId), 720, `only place ${i} is empty`);
            second.set_cargo_goods(i, kept);
        }
        ship_ptr(slot.ship).max_cargo = 50 as u16;
        assert.equal(room_for_goods(3 as GoodsId), 500, "more on board than it can carry");
    });
});

test("too little room: the job waits until there is some; a little less: the head trader loads what fits, for less gold", () => {
    game(OPTION, function* (h) {
        has_fame(9000, 9);
        has_empty_hold(2000);
        yield* takes_job(h);
        const lots = job.amount, goods = job.subject as GoodsId, { payment } = job_terms.now!, other = (goods + 1) % GOODS_COUNT;
        has_empty_hold(39);
        has_cargo(other, 10);
        const full = yield* sees_trader(h, true);
        assert.match(full, /\|Head Trader\| You don't have any room to store cargo on your ship right now\. Come back once you've made room\./);
        assert.deepEqual([job.chapter, g.snr_shared.subsection, job.amount, on_board()], [Job.transport, 0, lots, 0]);
        has_empty_hold(39);
        has_cargo(other, 9);
        const little = yield* sees_trader(h, false);
        assert.match(little, new RegExp(`Will you transport 30 lots of .*\\|Head Trader\\| I have ${lots} lots, but there is no room for more on your ships\\. \\|Head Trader\\| I would pay you ${Math.max(5000, Math.floor(payment / 100 * 30 / lots) * 100)} gold\\.`));
        assert.ok(is_over(), "NO: he asks somebody else");
        yield* h.leave();

        has_empty_hold(2000);
        recent_jobs.forget(); // the same port once more
        yield* takes_job(h);
        has_empty_hold(657);
        has_cargo(goods, 100);
        const part = yield* sees_trader(h, true);
        assert.match(part, /Will you transport 550 lots of/);
        const { payment: less, transport } = job_terms.now!;
        assert.deepEqual([job.amount, on_board(), transport!.lots, less], [550, 650, 550, Math.floor(payment / 100 * 550 / lots) * 100]);
        assert.equal(g.snr_shared_vars(21 as u16), Math.min(less, 32_767));
        yield* h.leave();
        move_to(job.target as PortId);
        const { gold } = g;
        yield* sees_trader(h);
        assert.deepEqual([g.gold, goods_on_board(goods)], [gold + less, 100]);
    });
});

test("nothing gets lost while loading, with any number of ships, however full they are", () => {
    game(OPTION, function* (h) {
        has_fame(9000, 9);
        const { status } = ship_slot_ptr(0);
        has_empty_hold(40);
        for (let round = 0; round < 25; round++) {
            const random = dice((round * 7919) as u16);
            for (let slot = 1; slot < 10; slot++) {
                ship_slot_ptr(slot).status = random(4 as u16) === 0 ? 0 as u8 : status;
                ship_slot_ptr(slot).ship = (60 + slot) as ShipId;
                ship_ptr((60 + slot) as ShipId).max_cargo = random(400 as u16);
                const supply = supply_ptr(slot);
                supply.water = supply.food = supply.lumber = supply.shot = 0 as u16;
                for (let i = 0; i < CARGO_PLACES; i++) {
                    const goods = random(3 as u16) === 0 ? ID_NONE : random(GOODS_COUNT as u16);
                    supply.set_cargo_goods(i, goods as GoodsId);
                    supply.set_cargo_qty(i, random(90 as u16));
                }
            }
            yield* takes_job(h, true, round * 31);
            const goods = job.subject as GoodsId, before = goods_on_board(goods), room = room_for_goods(goods), wanted = job.amount;
            yield* sees_trader(h, true);
            assert.equal(job.amount, Math.min(wanted, Math.floor(room / 10) * 10));
            assert.equal(goods_on_board(goods) - before, job.amount, `round ${round}`);
            yield* asks_about_job(h, true);
            assert.ok(is_over());
            assert.equal(goods_on_board(goods), before, "given back");
        }
        for (let slot = 1; slot < 10; slot++) {
            ship_slot_ptr(slot).status = 0 as u8;
        }
    });
});

// ------------------------------------------------------------ parts, and what is missing
test("in two parts, the second one bought elsewhere: the whole payment and the fame", () => {
    game(WITH_JOURNAL, function* (h) {
        yield* has_goods_loaded(h);
        const goods = job.subject as GoodsId, lots = job.amount, { payment } = job_terms.now!, { gold } = g, reward = job.fame;
        move_to(job.target as PortId);
        has_cargo(goods, 300);
        has_days(12);
        const part = yield* sees_trader(h, false);
        assert.match(part, new RegExp(`\\|Head Trader\\| Thank you! But you still need ${lots - 300} more, and you've only got 12 days left\\. .*\\|Head Trader\\| Shall we settle it now\\? `));
        assert.deepEqual([job.chapter, job.amount, on_board(), g.gold, fame()], [Job.transport, lots - 300, 0, gold, 9000]);
        for (const [days, words] of [[1, "you've only got 1 day left"], [0, "you've only got a couple of hours left"]] as const) {
            has_days(days);
            has_cargo(goods, 1);
            assert.ok((yield* sees_trader(h, false)).includes(words));
        }
        assert.equal(job.amount, lots - 302);
        assert.match(yield* sees_trader(h, false), new RegExp(`\\|Head Trader\\| You didn't bring me ${goods_name(goods)} yet\\? `));
        has_cargo(goods, lots);
        assert.match(yield* sees_trader(h), /Thank you! Here's your payment\./);
        assert.deepEqual([g.gold, on_board(), fame()], [gold + payment, 302, 9000 + reward]);
        assert.ok(is_over());
        ended(DONE);
    });
});

test("settled: the part of the payment for what he has brought, less the price of what is missing, and no fame either way", () => {
    for (const [share, words] of [[0.9, /Shall we settle it now\? I'd take off (\d+) gold for (\d+) missing lots and pay you (\d+)\./], [0.02, /Shall we settle it now\? You would owe me (\d+) gold for (\d+) missing lots\./], [0, /Shall we settle it now\? You would owe me (\d+) gold for (\d+) missing lots\./]] as const) {
        game(WITH_JOURNAL, function* (h) {
            yield* has_goods_loaded(h);
            const goods = job.subject as GoodsId, lots = job.amount, { payment } = job_terms.now!, each = price(), brought = Math.floor(lots * share);
            const cost = (lots - brought) * each, rest = Math.floor(payment / 100 * brought / lots) * 100 - cost;
            g.gold = 900_000 as u32;
            move_to(job.target as PortId);
            has_cargo(goods, brought);
            const says = yield* sees_trader(h, false);
            assert.deepEqual(words.exec(says)?.slice(1).map(Number), rest >= 0 ? [cost, lots - brought, rest] : [-rest, lots - brought], says);
            assert.deepEqual([job.chapter, g.gold], [Job.transport, 900_000], "NO: he can still bring the rest");
            const settled = yield* sees_trader(h, true);
            assert.equal(settled.includes("Here's your payment"), rest >= 0);
            assert.ok(!settled.includes("The bank") && !settled.includes("You owe us"), "he carries enough, and knows how much it is");
            assert.deepEqual([g.gold, fame(), bank_balance()], [900_000 + rest, 9000, 0]);
            assert.ok(is_over());
            ended(brought > 0 ? DONE : GIVEN_UP);
        });
    }
});

test("no gold for the settlement: his account pays, and then the bank lends him the rest, up to a million", () => {
    for (const [gold, account, words] of [["all", 0, undefined], [1000, 800_000, /You don't have \d+ gold\? Then the bank will give us the rest from your account\./], [1000, 0, /The bank will lend you the rest\. You owe it (\d+) gold now, at 10% interest a month\./], [0, -999_000, /You owe it (\d+) gold now/]] as const) {
        game(OPTION, function* (h) {
            yield* has_goods_loaded(h);
            const cost = job.amount * price(), carried = gold === "all" ? cost : gold;
            assert.ok(cost > 1000 && cost <= 300_000 * 1.6);
            g.gold = carried as u32;
            set_bank_balance(account as s32);
            has_cargo(0, 0);
            move_to(job.target as PortId);
            const says = yield* sees_trader(h, true), balance = Math.max(-1_000_000, account - (cost - carried));
            assert.deepEqual([g.gold, bank_balance()], [0, balance]);
            if (words) {
                assert.match(says, words);
                assert.equal(words.exec(says)![1] ?? `${-balance}`, `${-balance}`);
            } else {
                assert.ok(!/bank/.test(says));
            }
            assert.ok(is_over());
        });
    }
});

test("too late: no payment, a fifth of the fame, the goods are handed over, and the missing ones charged", () => {
    for (const missing of [0, 100, "all"] as const) {
        game(WITH_JOURNAL, function* (h) {
            yield* has_goods_loaded(h);
            const goods = job.subject as GoodsId, lots = job.amount, less = missing === "all" ? lots : missing, cost = less * price();
            has_cargo(goods, lots - less);
            has_cargo(goods, 0, 1);
            g.gold = 900_000 as u32;
            has_days(-1);
            move_to(job.target as PortId);
            const says = yield* sees_trader(h, true);
            assert.match(says, /\|Head Trader\| I'm sorry but your deadline has already passed\./);
            assert.equal(says.includes("|Head Trader| I'll take the goods, but I can't pay you for them any more."), less < lots);
            assert.equal(says.includes(`|Head Trader| You owe us ${cost} gold for ${less} missing lots.`), less > 0);
            assert.ok(!says.includes("Thank you") && !says.includes("settle"));
            assert.deepEqual([g.gold, fame(), goods_on_board(goods)], [900_000 - cost, 7200, 0]);
            assert.ok(is_over());
            ended(FAILED);
        });
    }
});

// ------------------------------------------------------------ given up
test("given up in any Guild: the goods go back, the missing ones cost their price, and a tenth of the fame, after the deadline a fifth", () => {
    for (const [days, missing, reputation, how] of [[20, 0, 8100, GIVEN_UP], [2, 70, 8100, GIVEN_UP], [1, 1, 8100, GIVEN_UP], [1, 0, 8100, GIVEN_UP], [0, 0, 8100, GIVEN_UP], [0, 5, 8100, GIVEN_UP], [-1, 0, 7200, FAILED], [-1, 1, 7200, FAILED]] as const) {
        game(WITH_JOURNAL, function* (h) {
            yield* has_goods_loaded(h);
            const goods = job.subject as GoodsId, lots = job.amount, cost = missing * price(), name = port_name(job.target as PortId), what = goods_name(goods);
            g.gold = 900_000 as u32;
            has_cargo(goods, lots - missing);
            has_days(days);
            move_to(name === "Athens" ? port_called("Naples") : port_called("Athens"));
            const { asks, says: no } = yield* asks_about_job(h, false);
            assert.equal(asks.includes(`|Old Guild Worker| Haven't you transported ${what} to ${name} yet?`), days >= 0);
            const overdue = `|Old Guild Worker| The goods for ${name} are overdue. Nobody will pay you for them any more.`, left = days === 0 ? "a few hours" : `${days} day${days === 1 ? "" : "s"}`;
            const costs = `If you give up now, you have to pay ${cost} gold for ${missing} missing lot${missing === 1 ? "" : "s"}. Are you giving up?`;
            const question = missing === 0 ? days < 0 ? `${overdue} Do you want to give up?` : `|Old Guild Worker| You've only got ${left} left. Maybe it's too tough an assignment for you?`
                : `|Old Guild Worker| ${days < 0 ? "" : days === 0 ? "This is your last day. " : `You have ${left} left. `}${costs}`;
            assert.ok(asks.includes(question), asks);
            assert.deepEqual([asks.includes("have to pay"), asks.includes(overdue)], [missing > 0, days < 0]);
            assert.deepEqual([/\||on a mission/.test(no), job.chapter, on_board(), g.gold, fame()], [false, Job.transport, lots - missing, 900_000, 9000], "NO: nothing happens, and nobody says more");

            has_offers([9, 9, 9]);
            const { says } = yield* asks_about_job(h, true);
            assert.ok(says.includes("|Old Guild Worker| Oh well. I'll have the goods taken off your ships.") && !says.includes("You owe us"));
            assert.deepEqual([goods_on_board(goods), g.gold, fame()], [0, 900_000 - cost, reputation]);
            assert.ok(is_over());
            ended(how);
            assert.ok([0, 1, 2].every((i) => job.offer(i) < 5), "drawn for this Guild");
            yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
            assert.equal(h.items, 3, "there are jobs again");
        });
    }
});

test("given up after a part was delivered: it is neither paid nor charged; without gold and goods there is a loan", () => {
    game(OPTION, function* (h) {
        yield* has_goods_loaded(h);
        const goods = job.subject as GoodsId, lots = job.amount, cost = (lots - 400) * price();
        move_to(job.target as PortId);
        has_cargo(goods, 400);
        yield* sees_trader(h, false);
        g.gold = 0 as u32;
        const { says } = yield* asks_about_job(h, true);
        assert.ok(!says.includes("taken off your ships") && says.includes(`The bank will lend you the rest. You owe it ${cost} gold now`), says);
        assert.deepEqual([g.gold, bank_balance(), fame()], [0, -cost, 8100]);
        assert.ok(is_over());
    });
});

test("before the goods are on board giving up costs nothing", () => {
    game(WITH_JOURNAL, function* (h) {
        has_fame(9000, 9);
        yield* takes_job(h);
        const { gold } = g;
        for (const gives_up of [false, true]) {
            assert.match((yield* asks_about_job(h, gives_up)).asks, /\|Old Guild Worker\| The head trader in Istanbul is still waiting for you\. Do you want to give up\?/);
            assert.equal(is_over(), gives_up);
        }
        assert.deepEqual([g.gold, fame()], [gold, 9000]);
        ended(GIVEN_UP);
    });
});

test("up to a month after the deadline nothing changes, and later nothing happens at sea or in the street: the goods stay on board", () => {
    game(OPTION, function* (h) {
        yield* has_goods_loaded(h);
        const { target, subject } = job, lots = on_board(), { gold } = g, istanbul = g.cur_port, hears = listen();
        has_days(-30);
        move_to(port_called("Athens"));
        yield* sees_trader(h, true);
        assert.deepEqual([job.chapter, g.gold], [Job.transport, gold], "on the last day of the month only the Market of the target is waiting");
        has_days(-200);
        yield* h.leave();
        move_to(istanbul);
        yield* into(h, Building.church);
        yield* h.leave();
        yield* goes_to_sea(h);
        for (let i = 0; i < 6; i++) {
            yield* h.answer(undefined);
        }
        assert.doesNotMatch(hears(), /our goods|the job/);
        assert.deepEqual([job.chapter, job.target, job.subject, on_board()], [Job.transport, target, subject, lots]);
    });
    game(OPTION, function* (h) {
        yield* has_goods_loaded(h);
        const goods = job.subject as GoodsId;
        has_days(-30);
        move_to(job.target as PortId);
        assert.match(yield* sees_trader(h, true), /your deadline has already passed\..*I'll take the goods/);
        assert.deepEqual([is_over(), goods_on_board(goods)], [true, 0]);
    });
});

test("more than a month after the deadline any head trader charges the hero for all lots that never arrived, and he keeps what he has", () => {
    for (const where of ["target", "loaded here", "Lisbon"] as const) {
        // so many lots are still on board, 100 were delivered before; all his gold, his account
        for (const [kept, delivered, purse, account] of [["all", 0, 900_000, 0], [30, 0, 900_000, 0], [0, 0, 900_000, 0], [200, 100, 900_000, 0], ["all", 0, 1000, 800_000], [30, 0, 1000, 0], ["all", 0, 1000, -900_000]] as const) {
            game(WITH_JOURNAL, function* (h) {
                yield* has_goods_loaded(h);
                const goods = job.subject as GoodsId, target = job.target as PortId, lots = job.amount - delivered, cost = lots * price(), has = kept === "all" ? lots : kept;
                job.set({ amount: lots as u16 });
                has_cargo(goods, has);
                has_cargo(goods, 0, 1);
                [g.gold] = [purse as u32];
                set_bank_balance(account as s32);
                has_days(-31);
                if (where !== "loaded here") {
                    move_to(where === "target" ? target : port_called(where));
                }
                const says = yield* sees_trader(h), rest = cost - Math.min(cost, purse), balance = Math.max(-1_000_000, account - rest);
                assert.ok(says.includes(`|Head Trader| Our goods never arrived in ${port_name(target)}. They are yours now. You have to pay ${cost} gold for ${lots} lots.`), says);
                assert.equal(says.includes(`You don't have ${cost} gold? Then the bank will give us the rest from your account.`), rest > 0 && balance >= 0);
                assert.equal(says.includes(`The bank will lend you the rest. You owe it ${-balance} gold now`), rest > 0 && balance < 0);
                assert.doesNotMatch(says, /deadline|I'll take|settle|Thank you|You owe us/);
                assert.deepEqual([goods_on_board(goods), g.gold, bank_balance(), fame()], [has, purse - (cost - rest), balance, 7200]);
                assert.ok(is_over() && h.sees_menu(MenuOf.market), "and the Market is open");
                ended(FAILED);
                const again = yield* sees_trader(h);
                assert.doesNotMatch(again, /our goods/i, "only once");
            });
        }
    }
    game(OPTION, function* (h) { // one lot
        yield* has_goods_loaded(h);
        const cost = price();
        job.set({ amount: 1 as u16 });
        has_days(-31);
        assert.match(yield* sees_trader(h), new RegExp(`You have to pay ${cost} gold for 1 lot\\.`));
    });
    game(OPTION, function* (h) {
        yield* takes_job(h);
        has_days(-100);
        move_to(port_called("Lisbon"));
        yield* sees_trader(h, true);
        assert.deepEqual([job.chapter, are_loaded()], [Job.transport, false], "goods that aren't loaded yet have no deadline");
    });
});

test("more than a month late, he can still give up in a Guild: what is on board goes back, and only the rest is charged", () => {
    game(OPTION, function* (h) {
        yield* has_goods_loaded(h);
        const goods = job.subject as GoodsId, cost = 70 * price();
        has_cargo(goods, job.amount - 70);
        has_cargo(goods, 0, 1);
        g.gold = 900_000 as u32;
        has_days(-31);
        yield* asks_about_job(h, true);
        assert.deepEqual([is_over(), goods_on_board(goods), g.gold, fame()], [true, 0, 900_000 - cost, 7200]);
        assert.doesNotMatch(yield* sees_trader(h), /our goods/i);
    });
});

test("saved when it is far too late, also with the option switched off: the same end", () => {
    let cost = 0, lots = 0;
    const file = game(OPTION, function* (h) {
        yield* has_goods_loaded(h);
        [cost, lots] = [job.amount * price(), job.amount];
        g.gold = 1_000_000 as u32;
        has_days(-31);
        yield* save(h, 1);
    });
    for (const options of [OPTION, []] as const) {
        game(options, function* (h) {
            const goods = job.subject as GoodsId;
            move_to(port_called("Lisbon"));
            assert.match(yield* sees_trader(h), /They are yours now\./);
            assert.deepEqual([g.gold, goods_on_board(goods), is_over()], [1_000_000 - cost, lots, true]);
        }, { file, slot: 1 });
    }
});

// ------------------------------------------------------------ nothing comes from nothing
test("the price of a missing lot is at least what the Market here pays for it, at any price level", () => {
    game(OPTION, function* (h) {
        has_fame(9000, 9);
        for (const level of [100, 50, 0]) {
            has_empty_hold(2000);
            yield* takes_job(h);
            for (let category = 0; category < 10; category++) {
                g.cur_port_economy.set_price_index(category as u16, level as u8);
            }
            const usual = price();
            yield* sees_trader(h, true);
            assert.equal(price(), Math.max(usual, market_sell_price(job.subject as GoodsId)));
            yield* asks_about_job(h, true);
        }
    });
});

test("taken, all sold in the same Market, and given up or settled: the hero has no more gold than before", () => {
    for (const settles of [false, true]) {
        for (const seed of [4277, 1, 5, 9, 12]) {
            game(OPTION, function* (h) {
                has_fame(9000, 9);
                has_empty_hold(2000);
                g.gold = 100_000 as u32;
                for (let category = 0; category < 10; category++) {
                    g.cur_port_economy.set_price_index(category as u16, 100 as u8);
                }
                yield* takes_job(h, true, seed);
                yield* sees_trader(h, true);
                const goods = job.subject as GoodsId, lots = job.amount, sold = yield* sell(h, goods, 0 as u8);
                assert.equal(sold.amount, lots);
                assert.ok(g.gold > 100_000 && on_board() === 0);
                if (settles) {
                    yield* h.leave();
                    move_to(job.target as PortId);
                    yield* sees_trader(h, true);
                } else {
                    yield* asks_about_job(h, true);
                }
                assert.ok(is_over());
                assert.ok(g.gold + bank_balance() <= 100_000, `${g.gold} ${bank_balance()}`);
            });
        }
    }
});

test("taken and given up at once: his own goods of the same kind stay his, and nothing else is on board", () => {
    game(OPTION, function* (h) {
        has_fame(9000, 9);
        has_empty_hold(2000);
        yield* takes_job(h);
        const goods = job.subject as GoodsId, { gold } = g;
        has_cargo(goods, 77);
        yield* sees_trader(h, true);
        assert.equal(on_board(), 77 + job.amount);
        const { asks } = yield* asks_about_job(h, true);
        assert.ok(!asks.includes("have to pay"));
        assert.deepEqual([goods_on_board(goods), g.gold, bank_balance()], [77, gold, 0]);
    });
});

// ------------------------------------------------------------ saved games
test("saved before and after loading the goods, also with the option switched off: the same job goes on, and is paid once", () => {
    let expected = 0, lots = 0;
    const file = game(OPTION, function* (h) {
        has_fame(9000, 9);
        has_empty_hold(2000);
        yield* takes_job(h);
        yield* h.leave();
        yield* save(h, 1);
        yield* sees_trader(h, true);
        ({ payment: expected } = job_terms.now!);
        lots = job.amount;
        yield* h.leave();
        yield* save(h, 2);
        const istanbul = g.cur_port;
        move_to(job.target as PortId);
        has_cargo(job.subject, 100);
        yield* sees_trader(h, false);
        yield* h.leave();
        move_to(istanbul); // the town whose streets are loaded
        yield* save(h, 3);
    });
    for (const options of [OPTION, []] as const) {
        game(options, function* (h) {
            const { gold } = g;
            yield* sees_trader(h, true);
            assert.deepEqual([on_board(), job.amount, job_terms.now!.payment], [lots, lots, expected]);
            move_to(job.target as PortId);
            yield* sees_trader(h);
            assert.deepEqual([g.gold, job.chapter], [gold + expected, 0]);
        }, { file, slot: 1 });
        game(options, function* (h) {
            const { gold } = g, goods = job.subject as GoodsId;
            assert.equal(on_board(), lots, "loaded only once");
            move_to(job.target as PortId);
            yield* sees_trader(h);
            assert.deepEqual([g.gold, job.chapter, goods_on_board(goods)], [gold + expected, 0, 0]);
        }, { file, slot: 2 });
        game(options, function* (h) {
            const { gold } = g, goods = job.subject as GoodsId;
            assert.deepEqual([job.amount, job_terms.now!.transport!.lots, on_board()], [lots - 100, lots, 0]);
            move_to(job.target as PortId);
            has_cargo(goods, lots - 100);
            yield* sees_trader(h);
            assert.deepEqual([g.gold, job.chapter], [gold + expected, 0], "the whole payment");
        }, { file, slot: 3 });
    }
});

test("without our block the original goes on with it: the goods are delivered there, and paid here", () => {
    const file = game(OPTION, function* (h) {
        yield* has_goods_loaded(h);
        yield* save(h, 1);
    });
    game(OPTION, function* (h) {
        assert.equal(job_terms.now, undefined);
        const { gold } = g, istanbul = g.cur_port, goods = job.subject as GoodsId, expected = g.snr_shared_vars(21 as u16);
        const at_door = function* (): Script<string> {
            yield* h.leave();
            g.time_tick = NOON as u8;
            const hears = listen();
            yield* h.enter(Building.market);
            return hears();
        };
        move_to(job.target as PortId);
        assert.match(yield* at_door(), /Thank you! Go and collect your payment at the port of Istanbul\./);
        assert.deepEqual([goods_on_board(goods), g.gold], [0, gold]);
        move_to(istanbul);
        assert.match(yield* at_door(), /Thank you! Here's your payment\./);
        assert.deepEqual([g.gold, job.chapter], [gold + expected, 0]);
        assert.ok(expected > 0 && expected <= 32_767);
    }, { file: file.slice(0, file.lastIndexOf(0x7B)), slot: 1 });
});

test("a transport of the original goes on as it is after switching on", () => {
    game([], function* (h) {
        const istanbul = g.cur_port;
        has_empty_hold(500);
        yield* into_guild(h);
        has_offers([TRANSPORT, TRANSPORT, TRANSPORT]);
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        yield* h.answer({ item: 0 });
        yield* h.until(() => h.sees_yes_no);
        yield* h.say(true);
        assert.deepEqual([job.chapter, job_terms.now], [Job.transport, undefined]);
        setOption("guild_jobs", true);
        const hears = listen();
        yield* h.back_to(GUILD_MENU);
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        yield* h.until(() => h.sees_menu(GUILD_MENU));
        assert.match(hears(), /on a mission for someone/, "the Guild only reminds him");
        yield* h.leave();
        move_to(job.port as PortId);
        g.time_tick = NOON as u8;
        agree(true);
        assert.equal(yield* h.enter(Building.market), false, "the script sends him out");
        agree(false);
        assert.deepEqual([g.snr_shared.subsection, on_board()], [1, job.amount]);
        assert.ok(job.amount >= 50 && job.amount <= 140);
        has_days(-100);
        move_to(istanbul);
        yield* into(h, Building.church);
        yield* h.leave();
        assert.equal(job.chapter, Job.transport, "and it never ends by itself");
        setOption("guild_jobs", false);
    });
});

test("who waits: first the Market of the one port, then that of the other", () => {
    game([], function* () {
        const waits = (part: number, port: number, building: number): boolean => {
            g.snr_shared.subsection = part as u8;
            move_to(port as PortId);
            return is_waited_for({ kind: Job.transport, port: 5, about: 7, payment: 1 as s32 }, building as u8);
        };
        has_days(10);
        assert.deepEqual([waits(0, 5, Building.market), waits(0, 7, Building.market), waits(1, 5, Building.market), waits(1, 7, Building.market)], [true, false, false, true]);
        has_days(-31);
        assert.deepEqual([waits(0, 9, Building.market), waits(1, 9, Building.market), waits(1, 5, Building.market), waits(1, 7, Building.market), waits(1, 9, Building.guild)], [false, true, true, true, false], "after a month any");
        assert.ok(!waits(0, 5, Building.guild) && !waits(1, 7, Building.guild) && !waits(1, 7, Building.bank));
        g.snr_shared.subsection = 0 as u8;
    });
});

test("only a transport that looks right comes out of a file, and only for the job that the game has", () => {
    game(OPTION, function* (h) {
        yield* has_goods_loaded(h);
        const good = job_terms_in_file.save() as { transport: { goods: number; lots: number; price: number } }, { transport } = good;
        assert.deepEqual(good, { v: 1, ...job_terms.now });
        for (const bad of [{ ...good, about: PORT_SUPPLY_FIRST }, { ...good, transport: undefined }, { ...good, transport: 5 }, { ...good, transport: { ...transport, goods: GOODS_COUNT } }, { ...good, transport: { ...transport, lots: 10_001 } }, { ...good, transport: { ...transport, level: 6 } },
            { ...good, transport: { ...transport, price: 0x10000 } }, { ...good, payment: -1 }, { ...good, transport: { ...transport, lots: job.amount - 1 } }, { ...good, transport: { ...transport, goods: (transport.goods + 1) % GOODS_COUNT } }]) {
            job_terms.forget();
            job_terms_in_file.load(bad);
            assert.equal(job_terms.now, undefined, JSON.stringify(bad));
        }
        for (const fits of [{ ...good, transport: { ...transport, lots: 10_000, price: 0xFFFF } }, { ...good, transport: { goods: transport.goods, lots: transport.lots, price: transport.price } }, good]) {
            job_terms_in_file.load(fits);
            assert.deepEqual(job_terms_in_file.save(), fits);
        }
        const kept = job_terms.save();
        job_terms.forget();
        job_terms.restore(kept);
        assert.deepEqual(job_terms_in_file.save(), good, "a snapshot");
        job.set({ amount: 1 });
        assert.notEqual(job_terms.now, undefined);
        job.set({ amount: 0 });
        assert.equal(job_terms.now, undefined, "nothing is missing: this can't be such a job");
    });
});
