// The trader (scripts/bot/trader): what he decides with made-up prices, his reckoning against the game's, and that a run is the same twice.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { before, test } from "node:test";
import { play, type Script } from "../scripts/bot/game.ts";
import { Hands } from "../scripts/bot/hands.ts";
import { handle_interrupts } from "../scripts/bot/interrupts.ts";
import { START } from "../scripts/bot/make_start.ts";
import { buy, invest, look, sell } from "../scripts/bot/market.ts";
import { type Guide, MARKETS, type PortFacts, read_guide, type ShipFacts } from "../scripts/bot/trader/guide.ts";
import { leg, type Legs, legs_for, unpleasant_days, with_experience } from "../scripts/bot/trader/legs.ts";
import { AHEAD, type Fleet, type Lot, Planner, type Situation } from "../scripts/bot/trader/plan.ts";
import { after_purchase, after_sale, asks, CATEGORIES, haggled, has_left, NORMAL, ORIGINAL, pays, ROW, Row, rules_now, SOLD_OUT, takes } from "../scripts/bot/trader/prices.ts";
import { Memory } from "../scripts/bot/trader/memory.ts";
import { run, settings_of } from "../scripts/bot/trader/run.ts";
import { type Limits, sizes_of } from "../scripts/bot/trader/settings.ts";
import { best_purchase, type Offer, room_of, type Vessel, worth_a_look } from "../scripts/bot/trader/ships.ts";
import { earned_until, type FameOffer, is_open, missing_fame, patron_gold, price_of_fame, ways_to, with_ships } from "../scripts/bot/trader/steps.ts";
import { fame_for, fame_of_port, gold_to_win_port, price_of_port, stake_for } from "../scripts/bot/trader/titles.ts";
import { invest_in_yard } from "../scripts/bot/shipyard.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, PortId, ShipSlotId } from "../src/game/gen/ids.ts";
import { fame_ptr, port_economy_ptr, port_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { setGameListener } from "../src/game/machine/game_events.ts";
import { DEFAULT_SIZES, level_paid, market_sizes, set_level_asked, set_level_paid } from "../src/game/main_exe/port/market_month.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { CONTROLLER, own_nation, own_support } from "../src/game/main_exe/port/controller.ts";
import { port_notes } from "../src/game/main_exe/port/port_notes.ts";
import { PATRON_GOLD, SHIPS, STEPS, SUPPORT_COSTS } from "../src/game/shared/rules.ts";
import type { u16, u32, u8 } from "../src/game/x86/int.ts";

const LISBON: PortId = 0, ISTANBUL: PortId = 2, GENOA: PortId = 8, CANDIA: PortId = 15, ATHENS: PortId = 16, SALONIKA: PortId = 17, HAVANA_SIDE: PortId = 48; // Santo Domingo
const CLOTH: GoodsId = 21, CARPET: GoodsId = 37, WINE: GoodsId = 15, SILVER: GoodsId = 32, COPPER_ORE: GoodsId = 33;
const FAST = Array.from({ length: 64 }, () => 20);

let guide: Guide;
before(() => {
    const h = new Hands(handle_interrupts);
    play(readFileSync(START), (function* (): Script {
        yield* h.load();
        guide = read_guide();
    })());
});

// ------------------------------------------------------------ made-up markets
interface Made {
    /** What it sells, for how much. */
    readonly sells?: readonly (readonly [GoodsId, number])[];
    /** What it pays; nothing for all others. */
    readonly pays?: readonly (readonly [GoodsId, number])[];
}
/** The guide of a world in which only these ports trade, and only with these goods. */
function made_up(markets: ReadonlyMap<PortId, Made>): Guide {
    return {
        ...guide, ports: guide.ports.map((port): PortFacts => {
            const { sells = [], pays: paid = [] } = markets.get(port.id) ?? {}, prices = port.pays.map(() => 0);
            for (const [goods, price] of paid) {
                prices[goods] = price;
            }
            return { ...port, wares: sells.map(([goods, base]) => ({ goods, category: guide.categories[goods]!, base, need: 0, is_specialty: false })), pays: prices };
        }),
    };
}
const ONE_SHIP: Fleet = { rooms: [100], crews: [8], speeds: FAST };
/** All Markets with ordinary prices. */
const ordinary = (): Float64Array => Float64Array.from({ length: MARKETS * ROW }, (_, i) => (i % ROW < Row.paid ? NORMAL : 0));
/** In Istanbul at 9 in the morning with 20,000 gold. */
function situation(markets: ReadonlyMap<PortId, Made>, changes: Partial<Situation> = {}): Situation {
    const fleet = changes.fleet ?? ONE_SHIP, legs = legs_for(fleet.speeds, true), none = Array.from({ length: MARKETS }, () => 0);
    return {
        guide: made_up(markets), here: ISTANBUL, legs, day: 3, tick: 27, gold: 20_000, hold: [], food: 0, fleet, markets: ordinary(), economies: none.map(() => 500),
        titles: none, permits: none, delays: none, errands: [], unpleasant: unpleasant_days(legs, new Map(), changes.simplicity ?? 1), simplicity: 1, forbidden: [], usual: undefined, trail: [], stop: 8, ...changes,
    };
}
const best = (markets: ReadonlyMap<PortId, Made>, changes?: Partial<Situation>) => new Planner(situation(markets, changes)).best()!;
/** A good loop: Cloth one way, Wine back. */
const LOOP = (there: PortId, factor = 2): [PortId, Made][] => [
    [ISTANBUL, { sells: [[CLOTH, 50]], pays: [[WINE, 50 * factor]] }], [there, { sells: [[WINE, 50]], pays: [[CLOTH, 50 * factor]] }],
];

test("he fills the ship for the port that pays, and comes back with something else", () => {
    const { to, way, trades } = best(new Map(LOOP(ATHENS)));
    assert.equal(to, ATHENS);
    assert.deepEqual(way.slice(0, 4), [ATHENS, ISTANBUL, ATHENS, ISTANBUL]);
    assert.deepEqual(trades.map(({ kind, goods }) => [kind, goods]), [["buy", CLOTH]]);
    assert.ok(trades[0]!.amount > 85 && trades[0]!.amount < 100, "room for water and food is left");
});

test("he sells what is on board first, or keeps it for a port that pays more", () => {
    const hold: Lot[] = [{ ship: 0, goods: WINE, amount: 80, from: ATHENS }];
    const sold = best(new Map(LOOP(ATHENS)), { hold }).trades;
    assert.deepEqual(sold.map(({ kind, goods }) => [kind, goods]), [["sell", WINE], ["buy", CLOTH]]);
    const elsewhere = new Map<PortId, Made>([[ISTANBUL, { pays: [[WINE, 20]] }], [ATHENS, { pays: [[WINE, 200]] }]]);
    const kept = best(elsewhere, { hold });
    assert.deepEqual([kept.to, kept.trades], [ATHENS, []]);
});

test("a near loop is taken unless a far one is clearly better, by how much he likes it simple", () => {
    const markets = (factor: number): Map<PortId, Made> => {
        const far = LOOP(LISBON, factor), near = LOOP(ATHENS);
        return new Map<PortId, Made>([
            [ISTANBUL, { sells: [[CLOTH, 50], [COPPER_ORE, 50]], pays: [[WINE, 100], [SILVER, 50 * factor]] }], [ATHENS, near[1]![1]],
            [LISBON, { sells: [[SILVER, 50]], pays: [[COPPER_ORE, (far[1]![1].pays![0]!)[1]]] }],
        ]);
    };
    const rich = { gold: 1_000_000 };
    assert.equal(best(markets(6), { simplicity: 1, ...rich }).way.filter((port) => port === LISBON).length, 0);
    assert.ok(best(markets(6), { simplicity: 0, ...rich }).way.includes(LISBON));
    assert.ok(best(markets(20), { simplicity: 1, ...rich }).way.includes(LISBON));
});

test("he leaves a loop when the prices there are spoiled, for a port that he only knows from the guide", () => {
    const markets = new Map<PortId, Made>([...LOOP(ATHENS), [CANDIA, { pays: [[CLOTH, 70]] }]]);
    const economies = Array.from({ length: MARKETS }, () => 30_000); // so rich that his trade hardly changes the prices
    assert.equal(best(markets, { economies }).to, ATHENS);
    const spoiled = ordinary();
    spoiled[ATHENS * ROW + guide.categories[CLOTH]!] = 0;
    spoiled[ATHENS * ROW + guide.categories[WINE]!] = 100;
    assert.equal(best(markets, { markets: spoiled, economies }).to, CANDIA);
});

test("forbidden pairs: neither sailed nor supplied over another port; forbidden loops aren't closed", () => {
    const markets = new Map<PortId, Made>([...LOOP(ATHENS, 3), [SALONIKA, {}], [GENOA, { pays: [[CLOTH, 70]] }]]);
    const { way } = best(markets, { forbidden: [[ATHENS, ISTANBUL]] });
    assert.ok(way.every((port, i) => i === 0 ? port !== ATHENS : !(port === ATHENS && way[i - 1] === ISTANBUL)));
    const hold: Lot[] = [{ ship: 0, goods: CLOTH, amount: 80, from: ISTANBUL }];
    const in_athens = best(markets, { here: ATHENS, hold, forbidden: [[ATHENS, ISTANBUL]] });
    assert.ok(!in_athens.trades.some(({ kind }) => kind === "sell"));

    const round = new Map<PortId, Made>([
        [ISTANBUL, { sells: [[CLOTH, 50]], pays: [[SILVER, 150]] }], [ATHENS, { sells: [[WINE, 50]], pays: [[CLOTH, 150]] }], [CANDIA, { sells: [[SILVER, 50]], pays: [[WINE, 150]] }],
    ]);
    const closes = (ports: readonly PortId[]): boolean => ports.some((_, i) => i >= 3 && ports[i] === ISTANBUL && ports[i - 1] === CANDIA && ports[i - 2] === ATHENS && ports[i - 3] === ISTANBUL);
    assert.ok(closes([ISTANBUL, ...best(round).way]));
    assert.ok(!closes([ISTANBUL, ...best(round, { forbidden: [[ISTANBUL, ATHENS, CANDIA]] }).way]));
});

test("several ships carry several kinds of goods, because each load lowers the price of its category", () => {
    const markets = new Map<PortId, Made>([[ISTANBUL, { sells: [[CLOTH, 50], [COPPER_ORE, 50], [WINE, 50]] }], [ATHENS, { pays: [[CLOTH, 80], [COPPER_ORE, 78], [WINE, 76]] }]]);
    const { trades } = best(markets, { gold: 1_000_000, fleet: { rooms: [500, 500, 500], crews: [20, 20, 20], speeds: FAST } });
    assert.equal(new Set(trades.map(({ goods }) => goods)).size, 3);
});

test("goods of one category both ways keep their price, so all ships carry them", () => {
    const markets = new Map<PortId, Made>([
        [ISTANBUL, { sells: [[CARPET, 200], [CLOTH, 50]], pays: [[36, 400]] }], [ATHENS, { sells: [[36, 200]], pays: [[CARPET, 400], [CLOTH, 60]] }],
    ]);
    const { trades } = best(markets, { gold: 2_000_000, fleet: { rooms: [500, 500, 500, 500], crews: [20, 20, 20, 20], speeds: FAST } });
    assert.ok(trades.every(({ goods }) => goods === CARPET));
});

test("money for food is left, and without any he goes only near", () => {
    const markets = new Map(LOOP(ATHENS)), poor = best(markets, { gold: 1000 });
    const spent = poor.trades.reduce((sum, { amount }) => sum + amount * haggled(asks(50, NORMAL, false), 0), 0);
    assert.ok(spent > 500 && spent < 950, `${spent}`);
    const broke = best(new Map<PortId, Made>([[LISBON, { pays: [[WINE, 900]] }], [ATHENS, { pays: [[WINE, 60]] }]]), { gold: 0, hold: [{ ship: 0, goods: WINE, amount: 5, from: CANDIA }] });
    assert.notEqual(broke.to, LISBON);
});

test("something to do elsewhere draws him there, the sooner the better", () => {
    const markets = new Map(LOOP(ATHENS)), errands = [{ ports: [CANDIA, SALONIKA], worth: 60_000, days: 120 }];
    assert.ok([CANDIA, SALONIKA].includes(best(markets, { errands }).to as 15 | 17));
    assert.equal(best(markets, { errands: [{ ...errands[0]!, worth: 100 }] }).to, ATHENS);
});

test("ports that he doesn't go to: closed ones; and guards cost time", () => {
    const markets = new Map<PortId, Made>([...LOOP(ATHENS), [CANDIA, { sells: [[WINE, 50]], pays: [[CLOTH, 95]] }]]);
    const delays = Array.from({ length: MARKETS }, () => 0);
    delays[ATHENS] = Infinity;
    assert.ok(!best(markets, { delays }).way.includes(ATHENS));
    delays[ATHENS] = 2 * 72;
    assert.equal(best(markets, { delays }).to, CANDIA);
});

// ------------------------------------------------------------ ways
test("the ways: long ones lead over ports, open sea and battles are unpleasant, experience changes a leg", () => {
    const legs: Legs = legs_for(FAST, true), days = (from: PortId, to: PortId): number => legs.days[leg(from, to)]!;
    assert.ok(days(ISTANBUL, ATHENS) > 1 && days(ISTANBUL, ATHENS) < 3);
    assert.equal(legs.first[leg(ISTANBUL, ATHENS)], ATHENS);
    assert.ok(legs.longest[leg(ISTANBUL, 70)]! < days(ISTANBUL, 70) / 2, "to the Indian Ocean he calls at ports on the way");
    const plain = unpleasant_days(legs, new Map(), 1), at = (days_of: Float64Array, from: PortId, to: PortId): number => days_of[from * MARKETS + to]!;
    assert.equal(at(plain, ISTANBUL, ATHENS), 0);
    assert.ok(at(plain, LISBON, HAVANA_SIDE) > 15);
    const waters = 4 * 30 + 4; // around Istanbul
    assert.equal(at(unpleasant_days(legs, new Map([[waters, 2]]), 1), ISTANBUL, ATHENS), 6);
    assert.equal(at(unpleasant_days(legs, new Map([[waters, 2]]), 0), ISTANBUL, ATHENS), 6, "danger isn't a matter of taste");
    const slower = with_experience(legs, new Map([[leg(ISTANBUL, ATHENS), 2]]));
    assert.equal(slower.days[leg(ISTANBUL, ATHENS)], 2 * days(ISTANBUL, ATHENS));
    assert.equal(slower.days[leg(ATHENS, ISTANBUL)], days(ATHENS, ISTANBUL));
});

// ------------------------------------------------------------ ships
const vessel = (room: number, slot?: ShipSlotId): Vessel => ({ room, crew: 10, speeds: FAST, ...(slot !== undefined && { slot }) });
const ship_named = (name: string): ShipFacts => guide.ships.find((ship) => ship.name === name)!;

test("where a rule limits the Markets he keeps away from storms, also from those on the way back", () => {
    const port = (name: string): PortId => guide.ports.find((one) => one.name === name)!.id, caracas = port("Caracas");
    const legs = legs_for(FAST, true), usual = unpleasant_days(legs, new Map(), 1), careful = unpleasant_days(legs, new Map(), 1, true), more = (from: PortId, to: PortId): number => careful[from * MARKETS + to]! - usual[from * MARKETS + to]!;
    assert.equal(legs.stormy[leg(LISBON, caracas)], 0);
    assert.ok(more(LISBON, caracas) > 30, `${more(LISBON, caracas)}`);
    assert.equal(more(LISBON, ISTANBUL), 0);
});

test("a ship is bought when it earns its price within the time, and he can still fill it", () => {
    const nao = ship_named("Nao"), over = { ahead: AHEAD, days: 120 };
    // each place earns 50 gold in the time that he looks ahead, if there is gold to fill it
    const worth = (a_place: number, vessels: readonly Vessel[], gold: number): number => gold + vessels.reduce((sum, { room }) => sum + room, 0) * a_place;
    const bought = (offer: Partial<Offer>, gold: number, a_place: number) =>
        best_purchase([{ ship: nao, cost: 25_000, ...offer }], [vessel(100)], gold, true, (then, left) => [worth(a_place, [vessel(100)], gold), worth(a_place, then, left)], over);
    const wanted = bought({}, 100_000, 50);
    assert.deepEqual([wanted?.ship.name, wanted?.instead_of], ["Nao", undefined]);
    assert.equal(wanted!.gain, room_of(nao) * 50 * 2 - 25_000);
    assert.equal(bought({}, 100_000, 20), undefined, "it doesn't pay");
    assert.equal(bought({}, 34_000, 50), undefined, "too dear for him");
    assert.equal(bought({ days: 100 }, 100_000, 50), undefined, "it takes too long to build");
});

test("of the ships on offer he thinks only about those that no other one beats", () => {
    const [nao, carrack, balsa] = ["Nao", "Carrack", "Balsa"].map(ship_named) as [ShipFacts, ShipFacts, ShipFacts];
    const offers = [{ ship: nao, cost: 25_000 }, { ship: nao, cost: 25_000 }, { ship: carrack, cost: 24_000 }, { ship: balsa, cost: 1_000 }];
    const names = worth_a_look(offers, 30_000).map(({ ship }) => ship.name);
    assert.ok(names.includes("Carrack") && names.includes("Balsa") && new Set(names).size === names.length);
    assert.deepEqual(worth_a_look(offers, 900), []);
});

test("fame for titles, and what a port costs", () => {
    assert.deepEqual([1, 2, 3].map(fame_for), [500, 2000, 4500]);
    assert.deepEqual([price_of_port(110, 0), price_of_port(640, 25), price_of_port(300, 80)], [8_250, 32_000, 0]);
});

test("a small purse: he sells a part, for the most of it, and takes the rest along", () => {
    const hold: Lot[] = [{ ship: 0, goods: WINE, amount: 80, from: ATHENS, cost: 50 }], markets = new Map(LOOP(ATHENS)), rules = { ...ORIGINAL, purse: 8 }; // 4,000 gold a month
    const { trades, unsold } = best(markets, { hold, rules }), sold = trades.filter(({ kind }) => kind === "sell").reduce((sum, { amount }) => sum + amount, 0);
    assert.ok(sold > 30 && sold <= 40, `${sold} of 80 for 100 gold each`);
    assert.ok(unsold > 3_500, `${unsold}`);
    assert.equal(best(markets, { hold, rules: { ...rules, purse: 100 } }).unsold, 0);
});

test("a stock: he buys no more of one kind than there is, and more kinds", () => {
    const markets = new Map<PortId, Made>([[ISTANBUL, { sells: [[CLOTH, 50], [WINE, 50]] }], [ATHENS, { pays: [[CLOTH, 100], [WINE, 90]] }]]);
    const bought = (stock: number) => best(markets, { rules: { ...ORIGINAL, stock } }).trades.map(({ goods, amount }) => [goods, amount]);
    const all = bought(2), half = bought(0.1); // 50 pieces
    assert.deepEqual([all.length, all[0]![0]], [1, CLOTH]);
    assert.deepEqual([half.length, half[0]], [2, [CLOTH, 50]]);
});

test("where a purse is soon empty he goes to more ports, and more ships are worth less to him", () => {
    const markets = new Map<PortId, Made>([ATHENS, CANDIA, SALONIKA, ISTANBUL].map((port) => [port, { sells: [[port === ISTANBUL || port === CANDIA ? CLOTH : WINE, 50]], pays: [[CLOTH, 100], [WINE, 100]] }]));
    const fleet = (ships: number): Fleet => ({ rooms: Array.from({ length: ships }, () => 300), crews: Array.from({ length: ships }, () => 10), speeds: FAST });
    const think = (ships: number, purse: number) => best(markets, { gold: 200_000, fleet: fleet(ships), rules: { ...ORIGINAL, purse } });
    const small = think(2, 40), big = think(2, 4000);
    assert.ok(new Set(small.way.slice(0, 6)).size > 2, small.way.join(" "));
    const more = (purse: number, two: number): number => think(6, purse).worth - two;
    assert.ok(more(40, small.worth) < more(4000, big.worth) / 5, "with a small purse four more ships bring almost nothing");
});

test("two levels: goods of one category both ways don't keep their price any more", () => {
    const markets = new Map<PortId, Made>([[ISTANBUL, { sells: [[CLOTH, 50]], pays: [[CLOTH + 1 as GoodsId, 100]] }], [ATHENS, { sells: [[CLOTH + 1 as GoodsId, 50]], pays: [[CLOTH, 100]] }]]);
    assert.equal(guide.categories[CLOTH], guide.categories[CLOTH + 1]);
    const worth = (two_levels: boolean): number => best(markets, { gold: 200_000, fleet: { rooms: [500, 500], crews: [10, 10], speeds: FAST }, rules: { ...ORIGINAL, two_levels } }).worth - 200_000;
    assert.ok(worth(true) < worth(false) * 0.7, `${worth(true)} and ${worth(false)}`);
});

test("settings as words", () => {
    const port = (name: string): PortId => guide.ports.find((one) => one.name === name)!.id;
    assert.deepEqual(settings_of(["seed=3", "simplicity=0.5", "invests=no", "titles=always", "options=market_rise_wrap", "forbidden=Istanbul-Athens,Lisbon-Seville-Ceuta", "limits=purse:200,one_kind:0.25", "jobs=600", "debts=no"], port), {
        seed: 3, simplicity: 0.5, invests: false, titles: "always", jobs: 600, debts: false, options: ["market_rise_wrap"], forbidden: [[2, 16], [0, 1, 26]], limits: { purse: 200, one_kind: 0.25 },
    });
    assert.throws(() => settings_of(["sed=3"], port));
    assert.throws(() => settings_of(["limits=purses:200"], port));
});

// ------------------------------------------------------------ against the game
/**
 * In Istanbul's Market: buys and sells, and compares each price, how much he can buy and sell, and all levels with what he reckons; also what he remembers of it. `can_run_out`: with these rules now and then
 * something is sold out, or the purse is empty.
 */
function reckons_like_the_game(options: readonly OptionId[], limits: Partial<Limits> = {}, can_run_out = false): void {
    for (const option of options) {
        setOption(option, true);
    }
    Object.assign(market_sizes, sizes_of(limits));
    const h = new Hands(handle_interrupts), memory = new Memory(guide);
    setGameListener((event) => {
        if (event.kind === "goodsSold") {
            memory.has_sold(event.port, event.goods, event.amount * event.price);
        } else if (event.kind === "goodsBought") {
            memory.has_bought(event.port, event.goods, event.amount);
        }
    });
    let compared = 0, ran_out = 0;
    try {
        play(readFileSync(START), (function* (): Script {
            yield* h.load();
            g.gold = 5_000_000 as u32;
            Object.assign(ship_slot_ptr(0), { sailors: 0 as u16 });
            const hold = supply_ptr(0), economy = 810, rules = rules_now(), pay_row = rules.two_levels ? Row.pays : Row.asks;
            yield* h.enter(Building.market);
            const facts = guide.ports[ISTANBUL]!, port = g.cur_port_economy;
            const levels = (row: ArrayLike<number>): number[] => Array.from({ length: CATEGORIES }, (_, i) => [row[i]!, row[pay_row + i]!]).flat();
            const of_game = (): number[] => Array.from({ length: CATEGORIES }, (_, i) => [port.price_index(i), level_paid(port, i)]).flat();
            for (const [round, level] of [50, 7, 88, 46].entries()) {
                for (let i = 0; i < CATEGORIES; i++) {
                    set_level_asked(port, i, (level + i) as u8);
                    set_level_paid(port, i, (rules.two_levels ? 90 - level + i : level + i) as u8);
                }
                memory.look(round);
                const row = memory.markets().slice(ISTANBUL * ROW, (ISTANBUL + 1) * ROW);
                assert.deepEqual(levels(row), of_game());
                for (const [n, { goods, category, base }] of facts.wares.entries()) {
                    const left = has_left(rules, row, n, base, economy), wanted = 60 - round * 7, asked = asks(base, row[category]!, false), offer = look().offers.find((one) => one.goods === goods);
                    if ((row[category]! >= SOLD_OUT && goods === CARPET) || left === 0) {
                        assert.equal(offer, undefined, guide.goods[goods]);
                        ran_out++;
                        continue;
                    }
                    const { amount, price } = yield* buy(h, goods, 0, wanted);
                    assert.equal(Math.round(price), haggled(asked, 0), guide.goods[goods]);
                    assert.equal(amount, Math.min(wanted, left), guide.goods[goods]);
                    after_purchase(rules, row, n, category, amount, Math.round(amount * price), economy);
                    assert.deepEqual(levels(row), of_game());
                    hold.set_cargo_qty(0, 900 as u16); // a big load
                    const paid = pays(facts.pays[goods]!, row[pay_row + category]!), most = takes(rules, row, category, paid, economy), sold = yield* sell(h, goods, 0);
                    assert.equal(sold.price, paid, guide.goods[goods]);
                    assert.equal(sold.amount, Math.min(900, most), guide.goods[goods]);
                    if (sold.amount > 0) {
                        after_sale(rules, row, category, facts.pays[goods]!, sold.amount, economy);
                    }
                    ran_out += sold.amount < 900 ? 1 : 0;
                    assert.deepEqual(levels(row), of_game(), `${guide.goods[goods]} at ${level}`);
                    assert.deepEqual([...memory.markets().slice(ISTANBUL * ROW + Row.paid, (ISTANBUL + 1) * ROW)], [...row.slice(Row.paid)], "what he remembers");
                    hold.set_cargo_goods(0, 0xFF as GoodsId); // the rest overboard
                    hold.set_cargo_qty(0, 0 as u16);
                    compared++;
                }
            }
        })());
    } finally {
        setGameListener(undefined);
        for (const option of options) {
            setOption(option, false);
        }
        Object.assign(market_sizes, DEFAULT_SIZES);
    }
    assert.ok(compared > (can_run_out ? 8 : 30), `${compared}`);
    assert.equal(ran_out > 3, can_run_out, `${ran_out} times too little`);
}
test("he reckons with prices as the game does", () => reckons_like_the_game([]));
test("he reckons as the game does with market_rise_wrap, too", () => reckons_like_the_game(["market_rise_wrap"]));
test("he reckons as the game does with a purse", () => {
    reckons_like_the_game(["market_purse"], { purse: 400, one_kind: 1 }, true);
    reckons_like_the_game(["market_purse"], { purse: 777, one_kind: 0.25 }, true);
});
test("he reckons as the game does with a stock, in pieces and in gold", () => {
    reckons_like_the_game(["market_stock"], { stock: 0.13 }, true);
    reckons_like_the_game(["market_stock"], { stock_in_gold: 7 }, true);
});
test("he reckons as the game does with two levels", () => reckons_like_the_game(["market_two_levels"]));
test("he reckons as the game does with a purse and a stock, and with a purse and two levels", () => {
    reckons_like_the_game(["market_purse", "market_stock"], { purse: 600, one_kind: 0.5, stock: 0.13 }, true);
    reckons_like_the_game(["market_purse", "market_two_levels"], { purse: 600, one_kind: 1 }, true);
});

// ------------------------------------------------------------ ships that have to be earned, dearer ports
/** Ali in this port, with these options on. */
function with_ali(options: readonly OptionId[], port: PortId, script: (h: Hands) => Script): void {
    options.forEach((option) => setOption(option, true));
    try {
        const h = new Hands(handle_interrupts);
        play(readFileSync(START), (function* (): Script {
            yield* h.load();
            port_notes.forget();
            g.cur_port = port as u8;
            g.cur_port_economy = port_economy_ptr(port);
            yield* script(h);
        })());
    } finally {
        port_notes.forget();
        options.forEach((option) => setOption(option, false));
    }
}
const type_of = (name: string): number => SHIPS.findIndex((ship) => ship.name === name);
const [NAO, CARRACK, GALEASS, BRIGANTINE, SLOOP, FRIGATE] = ["Nao", "Carrack", "Venetian Galeass", "Brigantine", "Sloop", "Frigate"].map(type_of) as [number, number, number, number, number, number];
const fame_of_step = (step: number): u16 => STEPS[step - 1]!.fame;

test("what is open to him: by fame, by his level, as a patron, by a title; without the option everything", () => {
    with_ali([], ATHENS, function* () {
        assert.ok([NAO, CARRACK, GALEASS, FRIGATE].every(is_open));
    });
    with_ali(["earned_ships"], ATHENS, function* () {
        const fame = fame_ptr(g.hero_id), open = (): boolean[] => [BRIGANTINE, NAO, CARRACK, GALEASS].map(is_open);
        assert.deepEqual(open(), [true, false, false, false]);
        assert.deepEqual([2, 3].map(missing_fame), [fame_of_step(2), fame_of_step(3)]);
        fame.trade = fame_of_step(2);
        assert.deepEqual(open(), [true, true, false, false]);
        assert.deepEqual([2, 3].map(missing_fame), [0, fame_of_step(3) - fame_of_step(2)]);
        assert.deepEqual([NAO, CARRACK, GALEASS].map((type) => patron_gold(type, ATHENS)), [undefined, PATRON_GOLD[1], undefined], "one step more, no other");
        port_notes.puts_gold(ATHENS, (PATRON_GOLD[1]! - 1) as u32);
        assert.deepEqual([patron_gold(CARRACK, ATHENS), patron_gold(CARRACK, SALONIKA), is_open(CARRACK)], [1, PATRON_GOLD[1], false]);
        port_notes.puts_gold(ATHENS, 1 as u32);
        assert.deepEqual([patron_gold(CARRACK, ATHENS), is_open(CARRACK)], [0, true]);
        port_notes.puts_gold(ATHENS, 50_000 as u32);
        assert.equal(patron_gold(CARRACK, ATHENS), 0, "more than he needs");
        fame.trade = 0 as u16;
        g.hero.sea_level = STEPS[2]!.level;
        assert.deepEqual([open(), missing_fame(3)], [[true, true, true, false], 0]);
        g.hero.sea_level = 1 as u8;
        port_notes.forget();
        fame.title = SHIPS[SLOOP]!.title;
        assert.deepEqual([SLOOP, NAO].map(is_open), [true, false]);
    });
});

test("the ways to a closed ship: fame alone, or the patron's gold and the fame for one step less", () => {
    const offers: FameOffer[] = [{ port: ATHENS, fame: 1000, gold: 50_000 }, { port: undefined, fame: 500, gold: 10_000 }, { port: undefined, fame: 500, gold: 10_000 }, { port: SALONIKA, fame: 200, gold: 16_000 }];
    assert.deepEqual(price_of_fame(0, offers), { gold: 0, places: 0 });
    assert.deepEqual(price_of_fame(1, offers), { gold: 10_000, places: 1 });
    assert.deepEqual(price_of_fame(1000, offers), { gold: 20_000, places: 1 }, "all debts are in one place");
    assert.deepEqual(price_of_fame(1001, offers), { gold: 70_000, places: 2 }, "the cheapest first");
    assert.equal(price_of_fame(2201, offers), undefined);
    with_ali(["earned_ships"], ATHENS, function* () {
        const ways = (type: number, some = offers) => ways_to(type, [ATHENS], some).map(({ patron, gold, fame, for_yard }) => ({ patron, gold, fame, for_yard }));
        assert.deepEqual(ways(NAO), [{ patron: undefined, gold: 10_000, fame: fame_of_step(2), for_yard: 0 }, { patron: ATHENS, gold: PATRON_GOLD[0]!, fame: 0, for_yard: PATRON_GOLD[0]! }]);
        assert.deepEqual(ways(CARRACK), [{ patron: ATHENS, gold: 10_000 + PATRON_GOLD[1]!, fame: fame_of_step(2), for_yard: PATRON_GOLD[1]! }], "there isn't fame enough for step 3 alone");
        assert.deepEqual(ways(GALEASS), []);
        port_notes.puts_gold(ATHENS, 7_000 as u32);
        assert.deepEqual([ways(NAO), ways(CARRACK)].map((some) => some.at(-1)!.for_yard), [PATRON_GOLD[0]! - 7_000, PATRON_GOLD[1]! - 7_000], "less what he has given already");
        port_notes.puts_gold(ATHENS, PATRON_GOLD[0]!);
        assert.deepEqual(ways(NAO).map(({ patron }) => patron), [undefined], "he is the patron already");
        port_notes.forget();
        assert.deepEqual(ways(NAO, []).map(({ patron }) => patron), [ATHENS]);
        assert.deepEqual(ways_to(NAO, [], []), []);
        fame_ptr(g.hero_id).trade = fame_of_step(3);
        const [way] = ways_to(GALEASS, [ATHENS], offers);
        assert.deepEqual([way!.gold, way!.days], [PATRON_GOLD[2], (Math.ceil(PATRON_GOLD[2]! / 50_000) - 1) * 30], "a Shipyard takes 50,000 a month");
        port_notes.puts_gold(ATHENS, 100_000 as u32);
        assert.equal(ways_to(GALEASS, [ATHENS], offers)[0]!.gold, PATRON_GOLD[2]! - 100_000);
    });
});

test("several new ships: one more for each captain, then in place of the smallest; and what they earn one after the other", () => {
    const nao = ship_named("Nao"), fleet = [vessel(500, 0 as ShipSlotId), vessel(100, 2 as ShipSlotId), vessel(200, 1 as ShipSlotId)], room = room_of(nao);
    const rooms = (n: number, adds: number) => {
        const after = with_ships(fleet, nao, n, adds);
        return [after.fleet.map((one) => one.room), after.n, after.sold];
    };
    assert.deepEqual(rooms(1, 0), [[500, room, 200], 1, [2]]);
    assert.deepEqual(rooms(4, 1), [[500, room, room, room], 3, [2, 1]], "not in place of the big one, nor of a new one");
    const nine = Array.from({ length: 9 }, () => vessel(500));
    assert.equal(with_ships(nine, nao, 3, 3).fleet.length, 10, "no more than ten");
    assert.equal(earned_until(120, 100, 2, 10, 20), 50 * 110 + 50 * 90);
    assert.equal(earned_until(120, 100, 1, 130, 20), 0, "too late");
});

test("what a port costs: twice as much with dearer ports, in the cheaper building first, and never more than a month's gold", () => {
    const at = (level: number, left = 50_000) => ({ level, left });
    assert.deepEqual(stake_for(25, at(640)), { market: 32_000, yard: 0 });
    assert.deepEqual(stake_for(25, at(640), at(500)), { market: 0, yard: 25_000 });
    assert.equal(stake_for(0, at(700)), undefined);
    assert.deepEqual(stake_for(0, at(700), at(1000)), { market: 71 * 700, yard: 4 * 1000 });
    assert.deepEqual(stake_for(80, at(700)), { market: 0, yard: 0 });
    setOption("dearer_ports", true);
    try {
        assert.equal(price_of_port(110, 0), 8_250 * SUPPORT_COSTS);
        assert.deepEqual(stake_for(25, at(640, 200_000)), { market: 32_000 * SUPPORT_COSTS, yard: 0 });
    } finally {
        setOption("dearer_ports", false);
    }
});

test("he pays what the game wants for a port, not a coin less; its fame counts once", () => {
    for (const options of [[], ["dearer_ports"], ["dearer_ports", "earned_ships"]] as const) {
        for (const less of [0, 1]) {
            with_ali(options, SALONIKA, function* (h) {
                g.gold = 300_000 as u32;
                const economy = port_economy_ptr(SALONIKA), fame = fame_ptr(g.hero_id), why = { title: 0, a_point: 1_000, points: 5_000, months: 4 };
                economy.commerce = 300 as u16;
                economy.industry = 170 as u16;
                const is_own = (): boolean => (port_ptr(SALONIKA).flags & CONTROLLER) === own_nation(), brings = fame_of_port(SALONIKA, 300, 170), { market, yard } = gold_to_win_port(0, why, true)!;
                assert.deepEqual([market, brings, is_own()], [0, 470, false]);
                assert.deepEqual(gold_to_win_port(0, why, false), { market: 75 * 300 * (options.length > 0 ? SUPPORT_COSTS : 1), yard: 0 });
                assert.equal(gold_to_win_port(0, { ...why, a_point: 2 * yard / 470 - 0.01 }, true), undefined, "it has to bring twice its price");
                assert.equal(gold_to_win_port(0, { ...why, points: 1 }, true), undefined, "more fame than he needs is worth nothing");
                yield* h.enter(Building.shipyard);
                yield* invest_in_yard(h, yard - less);
                assert.deepEqual([is_own(), fame.trade, own_support()], less ? [false, 0, 74] : [true, 470, 75]);
                assert.equal(fame_of_port(SALONIKA, 300, 170), less || options.length === 0 ? 470 : 0);
                assert.equal(gold_to_win_port(0, why, true) === undefined, !less, "it's his already");
                yield* h.enter(Building.market);
                yield* invest(h, 1_000);
            });
        }
    }
});

test("ships that have to be earned: in the first weeks he pays a debt or wins a port, then buys bigger ones, and none that is closed; and the stand-in for jobs brings fame at each month's end", () => {
    const options = ["market_purse", "earned_ships", "dearer_ports"] as const, step_of = (ship: string): number => SHIPS[type_of(ship.replace(" (new)", ""))]!.trade!;
    const beginning = { months: 2, titles: "never", options } as const, by_debt = run({ ...beginning, seed: 2 }), by_port = run({ ...beginning, seed: 1, debts: false, jobs: 40 });
    for (const { steps, purchases, wanted, months } of [by_debt, by_port]) {
        assert.deepEqual(steps.map(({ step, by }) => [step, by]), [[2, "fame"]]);
        assert.ok(wanted.some(({ way }) => way.startsWith("fame")), JSON.stringify(wanted));
        assert.ok(purchases.every(({ ship }) => step_of(ship) <= 2));
        assert.equal(months.length, 1);
    }
    assert.ok(by_debt.purchases.some(({ ship }) => step_of(ship) === 2), by_debt.purchases.map(({ ship }) => ship).join(", "));
    assert.ok(by_debt.fame_from.debts > 0 && by_debt.investments.every(({ why }) => why !== "fame"));
    assert.ok(by_port.fame_from.debts === 0 && by_port.investments.some(({ why }) => why === "fame"));
    assert.deepEqual([by_port.fame_from.jobs, by_port.months[0]!.fame], [40, 40]);
});

test("a run is the same twice with the same seed, and another one with another", () => {
    const once = (seed: number): string => {
        const { seconds: _seconds, thinking: _thinking, ...result } = run({ seed, months: 1 });
        return JSON.stringify(result);
    };
    const first = once(5);
    assert.equal(once(5), first);
    assert.notEqual(once(6), first);
});
