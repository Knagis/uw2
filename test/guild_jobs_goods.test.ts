// Option `guild_jobs` (decomp repo, docs/port/guild_goods.md): the Guild's jobs to fetch goods from far away.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, save } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, PortId, ShipTypeId } from "../src/game/gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { LogKind } from "../src/game/main_exe/core/journal.ts";
import { fame_ptr, port_economy_ptr, port_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { bank_balance, set_bank_balance } from "../src/game/main_exe/port/bank.ts";
import { day_in_months, Job, job } from "../src/game/main_exe/port/job.ts";
import {
    dice, drawn_goods_job, drawn_level, fleet_room, goods_job, hero_level, level_of_way, level_with_something, percent_of_room, port_level, usual_price, wanted_goods,
} from "../src/game/main_exe/port/job_offers.ts";
import { advance_of } from "../src/game/main_exe/port/job_talks.ts";
import { job_terms, job_terms_in_file } from "../src/game/main_exe/port/job_terms.ts";
import { base_price_in, nearest_seller } from "../src/game/main_exe/port/sellers.ts";
import { goods_on_board } from "../src/game/main_exe/port/ships.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import { FULL_FAME_FROM, SHIPS, STEPS } from "../src/game/shared/rules.ts";
import type { s32, u16, u32, u8 } from "../src/game/x86/int.ts";
import { agree, game, journal_entries, listen, goods_called, goods_name, move_to, options_off, port_called, port_name } from "./bot_game.ts";
import { fame_of, given_up, GUILD_MENU, has_fame, has_offers, into_guild, JOB_ASSIGNMENT, NOON, too_late, TOP } from "./guild_game.ts";

afterEach(options_off);
const OPTION = ["guild_jobs"] as const;
const BUY = 0x217, DONE = 20; // in the journal

const fame = (): number => fame_ptr(g.hero_id).trade;
/** The first ship can carry so much. */
function has_room(room: number): void {
    ship_ptr(ship_slot_ptr(0).ship).max_cargo = room as u16;
}
/** So many of the job's goods are on board, and nothing else in the first place of the hold. */
function has_goods(amount: number): void {
    supply_ptr(0).set_cargo_goods(0, job.subject as GoodsId);
    supply_ptr(0).set_cargo_qty(0, amount as u16);
}

/** In the Guild: asks about the job in this row, says YES and goes to the head trader in the Market, who is asked with YES or NO. Returns what both have said. */
function* takes_job(h: Hands, says_yes = true): Script<{ guild: string; trader: string }> {
    g.time_tick = NOON as u8;
    assert.ok(yield* h.enter(Building.guild));
    has_offers([1, 1, 1]);
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    const hears = listen();
    yield* h.answer({ item: 0 });
    const guild = hears();
    yield* h.say(true);
    assert.deepEqual([job.chapter, g.snr_shared.subsection, job.port], [Job.buy_goods, 0, g.cur_port]);
    yield* h.leave();
    hears();
    agree(says_yes);
    assert.ok(yield* h.enter(Building.market), "he can go in afterwards");
    agree(false);
    const trader = hears();
    yield* h.leave();
    return { guild, trader };
}
/** At the head trader's door. Returns what he says; the hero always gets in. */
function* sees_trader(h: Hands, gives_up = false): Script<string> {
    yield* h.leave();
    g.time_tick = NOON as u8;
    const hears = listen();
    agree(gives_up);
    assert.ok(yield* h.enter(Building.market));
    agree(false);
    const says = hears();
    yield* h.leave();
    return says;
}

// ------------------------------------------------------------ what is offered
test("the hero's level is that of his trade fame or of his title, the port's that of its Economy", () => {
    game(OPTION, function* () {
        const by_fame = STEPS.flatMap(({ fame: least }, i) => [[least, 0, i + 1], ...(i > 0 ? [[least - 1, 0, i]] : [])]), by_title = STEPS.flatMap(({ title }, i) => [[0, title, i + 1], ...(i > 0 ? [[0, title - 1, i]] : [])]);
        for (const [trade, title, level] of [...by_fame, ...by_title, [50_000, 0, 5], [0, 9, 5], [fame_of(4), STEPS[1]!.title, 4], [fame_of(2), STEPS[2]!.title, 3]] as [number, number, number][]) {
            has_fame(trade, title);
            assert.equal(hero_level(), level, `${trade} ${title}`);
        }
        assert.equal(port_level(), 5, "Istanbul is a capital");
        g.cur_port_economy.commerce = 100 as u16;
        assert.equal(port_level(), 5);
        move_to(port_called("Athens"));
        for (const [economy, level] of [[0, 1], [199, 1], [200, 2], [599, 3], [600, 4], [799, 4], [800, 5], [1000, 5]] as const) {
            g.cur_port_economy.commerce = economy as u16;
            assert.equal(port_level(), level, `${economy}`);
        }
    });
});

test("one offer in ten is of the next level if the port allows it, one in ten of a lower one", () => {
    game(OPTION, function* () {
        const drawn = (): number[] => {
            const counts = [0, 0, 0, 0, 0, 0];
            for (let seed = 0; seed < 20_000; seed++) {
                counts[drawn_level(dice(seed as u16))]!++;
            }
            return counts.map((n) => Math.round(n / 200));
        };
        has_fame(fame_of(3));
        assert.deepEqual(drawn(), [0, 5, 5, 80, 10, 0]);
        has_fame(0);
        assert.deepEqual(drawn(), [0, 90, 10, 0, 0, 0]);
        has_fame(TOP);
        assert.deepEqual(drawn().slice(5), [90]);
        move_to(port_called("Athens"));
        g.cur_port_economy.commerce = 500 as u16;
        assert.deepEqual(drawn(), [0, 5, 5, 90, 0, 0], "never above what the port allows");
        g.cur_port_economy.commerce = 100 as u16;
        assert.deepEqual(drawn(), [0, 100, 0, 0, 0, 0]);
    });
});

test("how far each level goes, and what counts where a level has nothing: the nearest lower one, then the nearest higher one that the port allows", () => {
    assert.deepEqual([0, 84, 85, 154, 155, 244, 245, 354, 355, 600].map((way) => level_of_way(way as u16)), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    game(OPTION, function* () {
        move_to(port_called("Athens"));
        g.cur_port_economy.commerce = 700 as u16; // level 4
        const with_only = (level: number, ...levels: number[]): number | undefined => level_with_something(level as u16, (one) => levels.includes(one));
        assert.deepEqual([with_only(3, 1, 2, 4), with_only(3, 1), with_only(2, 3, 4), with_only(1, 4), with_only(1, 5), with_only(1), with_only(2, 0)], [2, 1, 3, 4, undefined, undefined, undefined]);
    });
});

test("in every port: only goods that it doesn't sell and that are worth fetching, and terms that fit the fleet", () => {
    game(OPTION, function* () {
        has_room(1800);
        const without: string[] = [];
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            move_to(port);
            const ways = ways_to_ports(), all = wanted_goods(ways);
            for (const wanted of all) {
                const { goods, level, seller } = wanted, name = `${port_name(port)} ${goods} from ${port_name(seller.port)}`;
                assert.equal(base_price_in(port, goods), undefined, name);
                assert.equal(base_price_in(seller.port, goods), seller.price, name);
                assert.ok(usual_price(goods) > seller.price * 1.2, name);
                assert.ok(seller.way < 85 || level > 1, name);
                assert.ok(seller.price < 100 || (level > 1 && seller.way >= 60), name);
                const { amount, payment, months } = goods_job(wanted, level, 50 as u16);
                assert.ok(amount >= 30 && amount <= 900 && amount % 10 === 0, name);
                assert.ok(amount * seller.price <= 300_000 + 10 * seller.price, name);
                // twice the voyage there and back at 10 cells a day, in months of 30 days
                assert.ok(months * 30 >= 4 * seller.way / 10 && (months === 1 || (months - 1) * 30 < 4 * seller.way / 10), name);
                assert.ok(payment - amount * usual_price(goods) >= 10_000, name);
                assert.ok(payment > amount * seller.price * 1.2 + 10_000, `${name}: it pays`);
            }
            const has_some = drawn_goods_job(port, ways) !== undefined;
            assert.equal(has_some, all.some(({ level }) => level <= port_level()), port_name(port));
            if (!has_some) {
                without.push(port_name(port));
            }
        }
        assert.deepEqual(without, ["Panama", "Guatemala", "Rio de Janeiro", "Luanda"], "everything there comes from farther than their Economy allows");
    });
});

test("30 to 70 percent of the fleet's room, one time in five up to what one more ship would give", () => {
    const drawn = (ships: number, ...numbers: number[]): number[] => {
        const bounds: number[] = [];
        return [percent_of_room(ships as u16, (bound) => {
            bounds.push(bound);
            return numbers.shift() as u16;
        }), ...bounds];
    };
    assert.deepEqual([drawn(3, 1, 0), drawn(3, 4, 40), drawn(0, 0, 7)], [[30, 5, 41], [70, 5, 41], [37, 5, 41]]);
    assert.deepEqual([drawn(1, 0, 130), drawn(3, 0, 0), drawn(3, 0, 63), drawn(9, 0, 41), drawn(10, 0, 30)], [[200, 5, 131], [70, 5, 64], [133, 5, 64], [111, 5, 42], [100, 5, 31]]);
});

test("the fame goes by the pieces: all of it from half of an average ship of the level on, fewer bring less, but never less than on level 1", () => {
    game(OPTION, function* () {
        for (const [i, enough] of FULL_FAME_FROM.entries()) {
            const rooms = SHIPS.flatMap(({ trade }, type) => (trade === i + 1 ? [ship_type_ptr(type as ShipTypeId)] : [])).map(({ capacity, min_sailors }) => capacity - min_sailors);
            const half = rooms.reduce((sum, room) => sum + room, 0) / rooms.length / 2;
            assert.ok(i === 0 ? enough === 0 : Math.abs(enough - half) < 30, `level ${i + 1}: ${enough}, half a ship is ${half}`);
        }
        const wanted = { goods: 0, level: 5, seller: { port: port_called("Lisbon"), way: 150, price: 50 } } as const;
        const fames = (percent: number, price = 50): number[] => [1, 2, 3, 4, 5].map((level) => goods_job({ ...wanted, seller: { ...wanted.seller, price } }, level as u16, percent as u16).fame);
        has_room(100);
        assert.deepEqual(fames(50), [200, 200, 200, 200, 200], "50 pieces");
        has_room(420);
        assert.deepEqual(fames(50), [200, 400, 588, 720, 840], "210 pieces");
        assert.deepEqual(fames(30), [200, 240, 336, 411, 480], "120 pieces");
        has_room(1000);
        assert.deepEqual([fames(49), fames(50)], [[200, 400, 700, 1200, 1960], [200, 400, 700, 1200, 2000]], "490 and 500 pieces");
        assert.deepEqual([fames(50, 3000), goods_job({ ...wanted, seller: { ...wanted.seller, price: 3000 } }, 5, 50 as u16).amount], [fames(50), 100], "only fewer because they are so dear");
    });
});

test("how many pieces: a part of the fleet's room, sometimes with one more ship; dear goods and specialties fewer, for the same reward", () => {
    game(OPTION, function* () {
        has_room(1000);
        const ways = ways_to_ports(), room = { ships: 1, room: 1000 };
        assert.deepEqual(fleet_room(), room);
        has_fame(TOP);
        const parts = Array.from({ length: 3000 }, (_, seed) => drawn_goods_job(seed as u16, ways)!).filter(({ wanted }) => wanted.level > 2 && wanted.seller.price < 100).map(({ amount }) => amount);
        assert.ok(parts.every((amount) => amount >= 300 && amount <= 2000));
        const more = parts.filter((amount) => amount > 700).length / parts.length;
        assert.ok(more > 0.15 && more < 0.25, `${more}`);

        const next_down = Array.from({ length: 3000 }, (_, seed) => drawn_goods_job(seed as u16, ways)!.wanted.level).filter((level) => level >= 4);
        const half = next_down.filter((level) => level === 4).length / next_down.length;
        assert.ok(half > 0.45 && half < 0.55, `on the highest level half of the jobs are those of the one below: ${half}`);

        has_fame(fame_of(3));
        const higher = Array.from({ length: 1000 }, (_, seed) => drawn_goods_job(seed as u16, ways)!.wanted.level).filter((level) => level > 3).length;
        assert.ok(higher > 50 && higher < 150, `on the third level one in ten from the next one: ${higher}`);

        const wanted = { goods: 0, level: 5, seller: { port: port_called("Lisbon"), way: 150, price: 50 } } as const; // a month there and back
        const usual = usual_price(0), reward = ({ payment, amount }: { payment: number; amount: number }): number => payment - amount * usual;
        const plain = goods_job(wanted, 5, 50 as u16);
        assert.deepEqual([plain.amount, reward(plain), plain.months, plain.fame], [500, 70_000, 2, 2000]);
        assert.equal(reward(goods_job(wanted, 1, 30 as u16)), 21_000, "half as much for each piece");
        assert.equal(reward(goods_job({ ...wanted, seller: { ...wanted.seller, way: 20 } }, 1, 30 as u16)), 10_000, "never less");
        assert.deepEqual([1, 2, 3, 4, 5].map((level) => goods_job(wanted, level as u16, 30 as u16)).map((one) => [reward(one), one.fame]), [[21_000, 200], [42_000, 400], [42_000, 700], [42_000, 1028], [42_000, 1200]]);
        const dear = goods_job({ ...wanted, seller: { ...wanted.seller, price: 1000 } }, 5, 50 as u16);
        assert.deepEqual([dear.amount, reward(dear)], [300, 70_000]);
        has_room(20);
        assert.equal(goods_job(wanted, 5, 50 as u16).amount, 30);
        has_room(60_000);
        assert.deepEqual([1, 2, 3, 4, 5].map((level) => goods_job(wanted, level as u16, 50 as u16).amount), [300, 1000, 1500, 2500, 3000]);
    });
});

test("a specialty that is sold out after a few purchases: at most three ships full of it, for the reward of the full number", () => {
    game(OPTION, function* () {
        const { status } = ship_slot_ptr(0);
        for (let slot = 0; slot < 5; slot++) {
            Object.assign(ship_slot_ptr(slot as u8), { status, ship: slot });
            ship_ptr(slot as u8).max_cargo = 200 as u16;
        }
        assert.deepEqual(fleet_room(), { ships: 5, room: 1000 });
        const pisa = port_called("Pisa"), silk_cloth = goods_called("Silk Cloth") as GoodsId, seller = { port: pisa, way: 150, price: 170 };
        const [specialty, other] = [silk_cloth, 0 as GoodsId].map((goods) => goods_job({ goods, level: 4, seller }, 4, 90 as u16));
        assert.deepEqual([specialty!.amount, other!.amount], [600, 900]);
        assert.equal(specialty!.payment - 600 * usual_price(silk_cloth), other!.payment - 900 * usual_price(0));
        for (let slot = 5; slot < 10; slot++) {
            Object.assign(ship_slot_ptr(slot as u8), { status, ship: slot });
            ship_ptr(slot as u8).max_cargo = 200 as u16;
        }
        const ways = ways_to_ports(), amounts = Array.from({ length: 2000 }, (_, seed) => drawn_goods_job(seed as u16, ways)!.amount);
        assert.ok(Math.max(...amounts) <= 2000, "no fleet has more than ten ships");
        for (let slot = 5; slot < 10; slot++) {
            ship_slot_ptr(slot as u8).status = 0 as u8;
        }
        ship_slot_ptr(4).status = 0 as u8;
        ship_slot_ptr(3).status = 0 as u8;
        assert.equal(goods_job({ goods: silk_cloth, level: 4, seller }, 4, 90 as u16).amount, 540, "with three ships he can carry all that he gets there");

        move_to(pisa);
        g.cur_port_economy.commerce = 0 as u16;
        assert.equal(usual_price(silk_cloth), g.cur_port_economy.specialty_price >> 1, "its own specialty, when it can't make it");
    });
});

/** What a port may ask for, by level. */
function goods_by_level(port: string): string[] {
    move_to(port_called(port));
    const all = wanted_goods(ways_to_ports());
    return [1, 2, 3, 4, 5].map((level) => all.filter((one) => one.level === level).map(({ goods, seller }) => `${goods_name(goods)} ${port_name(seller.port)}`).join(", "));
}
test("what some ports ask for in the bot's saved game", () => {
    game(OPTION, function* () {
        assert.deepEqual(goods_by_level("Lisbon"), [
            "Sugar Madeira, Grain Nantes, Wool London, Wool Cloth Valencia, Wood Oslo", "Copper Ore Istanbul, Art Athens, Carpet Istanbul, Glassware Copenhagen",
            "Pimento Caracas, Tobacco Caracas, Cacao Timbuktu, Coral Santo Domingo, Amber Timbuktu, Ivory San Jorge, Tortoise Shell Caracas, Gold Timbuktu",
            "Clove Calicut, Cinnamon Ceylon, Pepper Calicut, Nutmeg Calicut, Ginger Goa, Tea Calicut, Musk Malindi", "Silk Zeiton, Pearl Hanoi",
        ]);
        assert.deepEqual(goods_by_level("Havana"), [
            "Grain Cartegena", "Sugar Madeira, Cheese Lisbon, Cotton Cloth Lisbon, Linen Cloth Lisbon, Arms Lisbon", "Amber Timbuktu",
            "Clove Calicut, Cinnamon Ceylon, Pepper Calicut, Nutmeg Calicut, Ginger Goa, Tea Calicut", "Silk Zeiton, Pearl Hanoi",
        ]);
        assert.deepEqual(goods_by_level("Calicut").slice(2), ["Amber Timbuktu", "Sugar Madeira, Wine Seville, Velvet Seville, Glassware Venice, Arms Seville", ""]);
    });
});

test("the same line of the list is the same job each time", () => {
    game(OPTION, function* () {
        has_fame(fame_of(4));
        const ways = ways_to_ports();
        assert.deepEqual(drawn_goods_job(77 as u16, ways), drawn_goods_job(77 as u16, ways));
    });
});

// ------------------------------------------------------------ from the offer to the end
test("the Guild only reminds him of goods to buy: giving up is a matter for the head trader", () => {
    game(OPTION, function* (h) {
        has_fame(TOP);
        has_room(1800);
        yield* takes_job(h);
        yield* h.leave();
        yield* into_guild(h);
        const hears = listen();
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        yield* h.until(() => h.sees_menu(GUILD_MENU));
        assert.match(hears(), /on a mission for someone/);
        assert.equal(job.chapter, Job.buy_goods);
    });
});

test("the job from the Guild's list to the reward: an advance, a part, the rest", () => {
    game([...OPTION, "journal_jobs"], function* (h) {
        has_fame(TOP);
        has_room(1800);
        const gold = g.gold, talk = yield* takes_job(h);
        assert.match(talk.guild, /\|Old Guild Worker\| The head trader at the port of Istanbul needs someone to buy some goods for him\. Will you go and talk to him\?/);
        const { subject, amount, months } = job, { payment, advance } = job_terms.now!, all = payment + advance!;
        assert.match(talk.trader, new RegExp(`Will you bring me ${amount} lots of .* within \\d+ months\\?.*\\|Head Trader\\| There is some in .*\\. Your payment would be ${all} gold\\. Please, do it for me\\.`));
        assert.match(talk.trader, /\|Head Trader\| Ok then, here's an advance\. Just don't let me down!/);
        assert.equal(g.gold, gold + advance!);
        assert.equal(advance, Math.floor(all / 1000) * 100, "a tenth");
        assert.equal(job.advance, Math.min(advance, 32_767), "what the DOS game would take back");
        assert.deepEqual([job.chapter, g.snr_shared.subsection, job.fame, job.deadline], [Job.buy_goods, 1, job.fame, day_in_months(job.months as u16)]);
        assert.equal(g.snr_shared_vars(21 as u16), Math.min(payment, 32_767), "what the DOS game would pay");
        const { way } = nearest_seller(subject as GoodsId, ways_to_ports())!;
        assert.ok(way > 0);

        assert.match(yield* sees_trader(h), new RegExp(`\\|Head Trader\\| Haven't you brought me ${amount} lots of .* yet\\? .*\\|Head Trader\\| Are you going to give up\\? You've only got \\d+ days left, you know\\.`));
        has_goods(100);
        const part = yield* sees_trader(h);
        assert.match(part, new RegExp(`Thanks! But unfortunately you've only got \\d+ days to get ${amount - 100} more\\.`));
        assert.deepEqual([job.amount, goods_on_board(subject as u8), g.gold, fame()], [amount - 100, 0, gold + advance!, TOP]);

        has_goods(amount + 50);
        const reward = job.fame, end = yield* sees_trader(h);
        assert.match(end, /\|Head Trader\| Thanks! Here's the reward I promised\./);
        assert.deepEqual([job.chapter, g.snr_shared.subsection, goods_on_board(subject as u8)], [0, 0, 150]);
        assert.deepEqual([g.gold, fame()], [gold + all, TOP + reward]);
        assert.equal(job_terms.now, undefined);
        assert.deepEqual(journal_entries().slice(-2), [[LogKind.job_goods, BUY, subject, months, amount], [LogKind.job_over, DONE, Job.buy_goods, 0, 0]]);
    });
});

test("refused by the hero: nothing happens, and the Guild has jobs again", () => {
    game(OPTION, function* (h) {
        const gold = g.gold, { trader } = yield* takes_job(h, false);
        assert.match(trader, /\|Head Trader\| Oh well, I guess I'll just have to ask someone else\./);
        assert.deepEqual([job.chapter, g.gold, job_terms.now], [0, gold, undefined]);
        yield* takes_job(h);
    });
});

test("a small payment: the advance is half of it", () => {
    game(OPTION, function* (h) {
        move_to(port_called("Athens"));
        g.cur_port_economy.commerce = 0 as u16;
        has_room(20);
        yield* takes_job(h);
        const { advance, payment } = job_terms.now!;
        assert.ok(advance! >= 5000 && advance! < 10_000 && advance! % 100 === 0, `${advance}`);
        assert.ok(payment >= advance! && payment < advance! + 200, `${payment}`);
        assert.equal(job.advance, advance);
    });
});

test("the advance is a tenth of the payment, at least 10,000, never more than half", () => {
    assert.deepEqual([10_000, 15_100, 19_900, 20_000, 99_900, 100_000, 101_000, 109_900, 327_600, 327_700, 1_234_500].map((payment) => advance_of(payment as s32)),
        [5000, 7500, 9900, 10_000, 10_000, 10_000, 10_100, 10_900, 32_700, 32_700, 123_400]);
    for (const level of [1, 2, 3, 4, 5]) {
        game(OPTION, function* (h) {
            has_fame(fame_of(level));
            has_room(1800);
            const { gold } = g;
            yield* takes_job(h);
            const { payment, advance } = job_terms.now!;
            assert.deepEqual([g.gold - gold, advance, job.advance], [advance, advance_of((payment + advance!) as s32), Math.min(advance!, 32_767)]);
        });
    }
});

/** The hero takes a large job, then has so much gold and so much in the bank. */
function* has_spent(h: Hands, gold: number, balance: number): Script<{ advance: number }> {
    has_fame(TOP);
    has_room(1800);
    yield* takes_job(h);
    const { advance } = job_terms.now!;
    assert.ok(advance! > 32_767);
    g.gold = gold as u32;
    set_bank_balance(balance as s32);
    return { advance: advance! };
}

test("given up or too late: the advance comes from the hero's gold, then from his account, and the rest is a loan", () => {
    for (const is_late of [false, true]) {
        /** `rest`: what the hero has afterwards, in his hands and in the bank, from the advance. */
        const ends = (gold: (advance: number) => number, balance: number, rest: (advance: number) => readonly [gold: number, balance: number], words: (advance: number) => string): Uint8Array => game(OPTION, function* (h) {
            const { advance } = yield* has_spent(h, 0, balance);
            g.gold = gold(advance) as u32;
            if (is_late) {
                job.set({ deadline: (day_in_months(0) - 1) as u16 });
            }
            const says = yield* sees_trader(h, true);
            assert.match(says, is_late ? /missed the deadline\. / : new RegExp(`Are you going to give up\\? You've only got \\d+ days left, you know\\. I would want my advance of ${advance} gold back\\. `));
            assert.ok(says.includes(`|Head Trader| ${words(advance)}`), says);
            assert.deepEqual([g.gold, bank_balance()], rest(advance));
            assert.deepEqual([job.chapter, fame(), job_terms.now], [0, (is_late ? too_late : given_up)(TOP), undefined]);
        });
        ends((advance) => advance + 5, 700, () => [5, 700], (advance) => `I must ask you for my advance, then. That's ${advance} gold.`);
        ends((advance) => advance, -700, () => [0, -700], (advance) => `I must ask you for my advance, then. That's ${advance} gold.`);
        ends(() => 100, 900_000, (advance) => [0, 900_100 - advance], (advance) => `You don't have my advance of ${advance} gold? Then the bank will give me the rest from your account.`);
        ends((advance) => advance - 1, 1, () => [0, 0], (advance) => `You don't have my advance of ${advance} gold? Then the bank will give me the rest from your account.`);
        ends(() => 100, 20_000, (advance) => [0, 20_100 - advance], (advance) => `The bank will lend you the rest of my advance. You owe it ${advance - 20_100} gold now, at 10% interest a month.`);
        ends(() => 0, -999_000, () => [0, -1_000_000], () => "The bank will lend you the rest of my advance. You owe it 1000000 gold now, at 10% interest a month.");
    }
});

test("a job from before the port kept the advance has its old terms: only who gives up pays it back, as far as he can", () => {
    for (const [gold, is_late, left] of [[12_000, false, 2000], [4000, false, 0], [12_000, true, 12_000]] as const) {
        game(OPTION, function* (h) {
            yield* has_spent(h, gold, 500);
            const { advance: _, ...old } = job_terms_in_file.save() as Record<string, unknown>;
            job.set({ advance: 10_000 });
            job_terms.forget();
            job_terms_in_file.load(old);
            assert.ok(job_terms.now && job_terms.now.advance === undefined);
            if (is_late) {
                job.set({ deadline: (day_in_months(0) - 1) as u16 });
            }
            const says = yield* sees_trader(h, true);
            assert.ok(is_late || says.includes("Are you going to give up?"));
            assert.doesNotMatch(says, /advance/, "the question is the original's");
            assert.deepEqual([job.chapter, g.gold, bank_balance()], [0, left, 500]);
        });
    }
    game(OPTION, function* (h) { // the Guild has sent the hero to the head trader, who hasn't seen him yet
        yield* takes_job(h, true);
        const { advance: _, ...old } = job_terms_in_file.save() as Record<string, unknown>, { gold } = g, { payment } = job_terms.now!;
        g.snr_shared.subsection = 0 as u8;
        job.set({ advance: 10_000 });
        job_terms.forget();
        job_terms_in_file.load(old);
        assert.ok((yield* sees_trader(h, true)).includes(`Your payment would be ${payment + 10_000} gold.`));
        assert.deepEqual([g.snr_shared.subsection, g.gold - gold], [1, 10_000]);
    });
});

test("given up: a tenth of the trade fame, and the advance goes back; too late: a fifth", () => {
    game(OPTION, function* (h) {
        has_fame(1234);
        const gold = g.gold;
        yield* takes_job(h);
        for (let i = 0; i < 4; i++) {
            g.set_snr_shared_flags(i as u16, 0xFF as u8);
        }
        const { advance } = job_terms.now!;
        assert.ok(advance! > 0 && (yield* sees_trader(h, true)).includes(`you know. I would want my advance of ${advance} gold back.`));
        assert.deepEqual([job.chapter, g.gold, fame()], [0, gold, 1100]); // 123 x 9 / 10 x 10
        assert.deepEqual([0, 1, 2, 3].map((i) => g.snr_shared_flags(i)), [0, 0, 0, 0], "as after the script's operation F1");
        yield* takes_job(h);
        for (const [days, left] of [[0, "a few hours"], [1, "1 day"], [2, "2 days"]] as const) {
            job.set({ deadline: (day_in_months(0) + days) as u16 });
            const asked = yield* sees_trader(h);
            assert.ok(asked.includes(`|Head Trader| Are you going to give up? You've only got ${left} left, you know. I would want my advance of ${job_terms.now!.advance} gold back.`), left);
            assert.equal(asked.split("give up?").length, 2, "asked once at every visit");
            has_goods(1);
            const { amount } = job;
            assert.ok((yield* sees_trader(h)).includes(`|Head Trader| Thanks! But unfortunately you've only got ${left} to get ${amount - 1} more.`), left);
        }
        job.set({ deadline: (day_in_months(0) - 1) as u16 });
        has_goods(2000);
        assert.match(yield* sees_trader(h), /\|Head Trader\| I'm sorry, but you missed the deadline\./);
        assert.deepEqual([job.chapter, g.gold, fame(), goods_on_board(job.subject as u8)], [0, gold, 880, 2000]);
    });
});

test("only the head trader of that port waits for the goods", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h);
        has_goods(job.amount);
        const istanbul = g.cur_port;
        move_to(port_called("Athens"));
        assert.doesNotMatch(yield* sees_trader(h), /Head Trader/);
        assert.equal(job.chapter, Job.buy_goods);
        move_to(istanbul);
        yield* sees_trader(h);
        assert.equal(job.chapter, 0);
    });
});

// ------------------------------------------------------------ saved games
test("saved and loaded, also with the option switched off: the head trader keeps his word", () => {
    let paid = 0, amount = 0, advance = 0;
    const file = game(OPTION, function* (h) {
        has_fame(TOP);
        has_room(1800);
        yield* takes_job(h);
        ({ amount } = job);
        paid = job_terms.now!.payment;
        advance = job_terms.now!.advance!;
        assert.ok(advance > 32_767);
        assert.ok(paid > 65_535);
        yield* save(h, 1);
    });
    const finish = (options: readonly ("guild_jobs" | "journal_jobs")[], start: Uint8Array): number => {
        let earned = 0;
        game(options, function* (h) {
            assert.equal(job.amount, amount);
            assert.ok(job_terms.now === undefined || job_terms.now.advance === advance);
            has_goods(amount);
            const { gold } = g;
            assert.match(yield* sees_trader(h), /Thanks! Here's the reward I promised\./);
            earned = g.gold - gold;
        }, { file: start, slot: 1 });
        return earned;
    };
    assert.equal(finish(OPTION, file), paid);
    assert.equal(finish([], file), paid);
    const slots_only = file.slice(0, file.lastIndexOf(0x7B)); // without our block, as from a program that doesn't know it
    assert.equal(finish(OPTION, slots_only), 32_767, "the script pays what its variables hold");
});

test("a job of the original goes on as it is after switching on", () => {
    game([], function* (h) {
        assert.ok(yield* h.enter(Building.guild));
        has_offers([1, 1, 1]);
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        yield* h.answer({ item: 0 });
        yield* h.say(true);
        assert.equal(job.chapter, Job.buy_goods);
        assert.equal(job_terms.now, undefined);
        assert.notEqual(job.port, g.cur_port);
        assert.ok(port_ptr(job.port as PortId).name && port_economy_ptr(job.port as PortId).commerce > 0);
    });
});

test("what is behind the slots counts only for the job that the game has, and only if it looks right", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h);
        const good = job_terms_in_file.save() as Record<string, unknown>, { payment } = job_terms.now!;
        assert.deepEqual(good, { v: 1, kind: Job.buy_goods, port: g.cur_port, about: job.subject, payment, advance: job_terms.now!.advance });
        const loads = (data: unknown): boolean => {
            job_terms.forget();
            job_terms_in_file.load(data);
            return job_terms.now !== undefined;
        };
        assert.ok(loads(good));
        assert.ok(loads({ ...good, payment: 600_000_000 }));
        assert.ok(loads({ ...good, advance: 600_000_000 }) && loads({ ...good, advance: 0 }));
        for (const wrong of [
            undefined, null, 5, [], {}, { ...good, v: 2 }, { ...good, payment: 600_000_001 }, { ...good, payment: -1 }, { ...good, payment: 1.5 }, { ...good, payment: "5" }, { ...good, payment: undefined },
            { ...good, advance: 600_000_001 }, { ...good, advance: -1 }, { ...good, advance: "5" }, { ...good, advance: null },
            { ...good, kind: Job.letter }, { ...good, kind: Job.debt }, { ...good, kind: Job.pirates }, { ...good, kind: Job.transport }, { ...good, port: 0 }, { ...good, port: 100 }, { ...good, about: 0 }, { ...good, about: 46 },
        ]) {
            assert.ok(!loads(wrong), JSON.stringify(wrong));
        }
        assert.equal(job_terms_in_file.save(), undefined);
        for (const variable of [6, 16, 18]) { // kind, port, goods: the script has another job now
            const before = g.snr_shared_vars(variable as u16);
            assert.ok(loads(good));
            g.set_snr_shared_vars(variable as u16, (before + 1) as u16);
            assert.equal(job_terms.now, undefined, `${variable}`);
            g.set_snr_shared_vars(variable as u16, before);
            assert.ok(job_terms.now);
        }
        g.snr_shared.section = 0 as u8; // his country has exiled him
        assert.equal(job_terms_in_file.save(), undefined);
    });
});
