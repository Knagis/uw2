// The trading bot's hands (scripts/bot): each action against the same thing typed by a player at the live game. See bot_check.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { active_ships, ship_in } from "../scripts/bot/fleet.ts";
import { make_start, START } from "../scripts/bot/make_start.ts";
import { run } from "../scripts/bot/milestone.ts";
import { buy, category_of, invest, look as look_at_market, sell } from "../scripts/bot/market.ts";
import { barrels, set_sail, supply } from "../scripts/bot/harbor.ts";
import { assign, dismiss, give_command, give_duty, hire_mate, holder_of, mates, Post, recruit, sleep, transfer, treat } from "../scripts/bot/crew.ts";
import { borrow, deposit, repay, withdraw } from "../scripts/bot/bank.ts";
import { type Audience, meet_ruler, tax_free_permit, title } from "../scripts/bot/palace.ts";
import { buy_used, collect, invest_in_yard, order, remodel, repair, sell_ship } from "../scripts/bot/shipyard.ts";
import { visit } from "../scripts/bot/visits.ts";
import { is_known, sail_to } from "../scripts/bot/sea.ts";
import { g } from "../src/game/gen/globals.ts";
import { ds } from "../src/game/machine/mem.ts";
import { plainText, setTextShown } from "../src/game/machine/text_trace.ts";
import { fame_ptr, fleet_ptr, nation_ptr, person_ptr, port_economy_ptr, port_ptr, ship_ptr, ship_slot_ptr, supply_ptr, used_ships_ptr } from "../src/game/main_exe/core/tables.ts";
import { Job, job, Mission } from "../src/game/main_exe/port/job.ts";
import { Order } from "../src/game/main_exe/world/fleets.ts";
import { Outcome } from "../src/game/main_exe/battle/units.ts";
import { IN_THE_PUB } from "../src/game/main_exe/port/pub_guests.ts";
import { List } from "../src/game/main_exe/ui/list.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import type { u16, u32, u8 } from "../src/game/x86/int.ts";
import { assert_same, by_bot, by_keys, saved_after, type Scene, SEED, type State } from "./bot_check.ts";
import { Keys } from "../scripts/bot/device.ts";
import { type Hands, MenuOf } from "../scripts/bot/hands.ts";
import type { How, Script } from "../scripts/bot/game.ts";

const CARPET = 37, ART = 36, WOOD = 45;
const ATHENS = 16;
const SALIM = 78;

const start = readFileSync(START);
/** Ali in Athens at 8 in the morning, with 20 sailors, 60,000 gold, 50 lots of Art and 10 of Wood. Athens isn't a capital. */
const athens = saved_after(start, function* (h) {
    yield* h.enter(Building.pub);
    yield* recruit(h, [{ slot: 0, sailors: 20 }]);
    yield* h.enter(Building.harbor);
    yield* supply(h, [{ slot: 0, water: 10, food: 10 }]);
    yield* set_sail(h);
    yield* sail_to(h, ATHENS);
}, () => {
    g.gold = 60_000 as u32;
    const hold = supply_ptr(0);
    hold.set_cargo_goods(0, ART);
    hold.set_cargo_qty(0, 50);
    hold.set_cargo_goods(1, WOOD);
    hold.set_cargo_qty(1, 10);
    g.time_tick = 24;
});

/** The bot goes into the building and does this; the player types `keys`, without Up for the door. Both are still inside then. */
function same_inside(saves: Uint8Array, building: number, script: (h: Hands) => Script<unknown>, keys: string, scene: Partial<Scene> = {}, except: readonly string[] = []): State {
    const all: Scene = { saves, building, ...scene };
    const bot = by_bot(all, function* (h) {
        assert.ok(yield* h.enter(building));
        yield* script(h);
    });
    assert_same(bot, by_keys(all, `up wait*2 ${keys}`), except);
    return bot;
}

test("the start: Ali has his ship, his friend and 4,500 gold; and it can be made again", () => {
    const look = (saves: Uint8Array): object => {
        let seen = {};
        by_bot({ saves }, function* () {
            const { place, ship, supply: hold } = ship_in(0);
            seen = {
                hero: g.hero_id, port: g.cur_port, gold: g.gold, ship: plainText(ship.name), type: ship.type, sailors: place.sailors, captain: hold.captain, ships: active_ships().length, mates: mates(),
                first_mate: holder_of(Post.first_mate), title: title(), can_auto_sail: (person_ptr(SALIM).skills & 0x10) !== 0,
            };
        });
        return seen;
    };
    const expected = { hero: 5, port: 2, gold: 4500, ship: "Savahni", type: 5, sailors: 0, captain: 5, ships: 1, mates: [SALIM], first_mate: SALIM, title: 0, can_auto_sail: true };
    assert.deepEqual(look(start), expected);
    assert.deepEqual(look(make_start().saves), expected);
});

test("the fixed loop Istanbul-Athens, a month", () => {
    const { months, ending } = run(1);
    assert.equal(ending, 0);
    assert.ok(months[0]!.gold > 15_000 && months[0]!.stops >= 5, JSON.stringify(months));
});

test("Market: what the bot sees is what the game's tables say", () => {
    const written: string[] = [];
    by_bot({ saves: start, building: Building.market }, function* (h) {
        yield* h.enter(Building.market);
        const { offers, levels, pays } = look_at_market();
        const name = (goods: number): string => plainText(g.goods_names(goods as 0));
        const table = function* (open: Script): Script<string[]> {
            written.length = 0;
            setTextShown(({ text }) => written.push(text.replace(/\s+/g, " ").trim()));
            yield* open;
            setTextShown(undefined);
            return [...written];
        };
        const for_sale = yield* table(h.choose(MenuOf.market, 0));
        assert.deepEqual(for_sale.filter((text) => /^[A-Z][A-Za-z ]* \d+$/.test(text)), offers.map(({ goods, price }) => `${name(goods)} ${price}`));
        yield* h.back_to(MenuOf.market);

        // Market Rate for the kind of goods that Carpets are: its level, and what the Market pays
        yield* h.choose(MenuOf.market, 3);
        const kind = category_of(CARPET);
        const rates = yield* table(h.choose_in_list(List.goods_category, kind) as Script<unknown> as Script);
        assert.ok(rates.some((text) => text.includes(String(levels[kind]))), rates.join(" | "));
        const of_kind = Array.from({ length: pays.length }, (_, goods) => goods).filter((goods) => category_of(goods as 0) === kind);
        for (const goods of of_kind) {
            const row = rates.indexOf(name(goods));
            assert.ok(row >= 0 && rates.slice(row + 1, row + 4).includes(String(pays[goods])), `${name(goods)} ${pays[goods]}: ${rates.join(" | ")}`);
        }
        assert.ok(of_kind.length >= 3);
    });
});

test("Market: haggles for Carpets", () => {
    // the price: No, 1 gold, three texts; then the ship and how many
    const { gold } = same_inside(start, Building.market, (h) => buy(h, CARPET, 0, 10), "enter enter down*4 enter enter right enter 1 enter enter enter enter enter 1 0 enter esc");
    assert.equal(gold, 4500 - 10 * 230, "243 less 5 %");
});

test("Market: buys Carpets for the asked price, as many as he can pay", () => {
    same_inside(start, Building.market, (h) => buy(h, CARPET, 0, Infinity, false), "enter enter down*4 enter enter enter enter up enter esc");
});

test("Market: sells a part, and all of something", () => {
    same_inside(athens, Building.market, function* (h) {
        yield* sell(h, ART, 0, 30);
        yield* sell(h, WOOD, 0);
    }, "down enter enter enter 3 0 enter esc esc down enter enter down enter up enter esc esc");
});

test("Market: invests", () => {
    same_inside(athens, Building.market, (h) => invest(h, 12_345), "down*2 enter 1 2 3 4 5 enter enter");
});

test("Harbor: loads and unloads supplies", () => {
    const setup = (): void => {
        const hold = supply_ptr(0);
        hold.set_cargo_qty(0, 20);
        [hold.water, hold.food] = [255 as u16, 80 as u16]; // tenths of a barrel
    };
    same_inside(athens, Building.harbor, (h) => supply(h, [{ slot: 0, water: 10, food: 15, lumber: 3 }]),
        "down enter right enter 7 enter right*2 enter 3 enter up enter enter 1 5 enter esc", { setup }); // the last row is the switch between Load and Unload
});

test("Harbor: a mate who wants to leave gets his raise", () => {
    const setup = (): void => {
        Object.assign(person_ptr(SALIM), { loyalty: 10 });
        person_ptr(SALIM).traits |= 3; // he asks every time
    };
    same_inside(athens, Building.harbor, function* () {}, "enter enter enter wait*2", { setup });
    assert.deepEqual([g.mate_roster(0), g.mate_wages(0)], [SALIM, 3], "2 before, in tens of gold");
});

test("Pub: recruits", () => {
    // two texts of the story first
    same_inside(start, Building.pub, (h) => recruit(h, [{ slot: 0, sailors: 15 }]), "enter enter wait enter enter enter enter enter 1 5 enter enter 1 5 enter enter esc");
});

test("Pub: dismisses", () => {
    same_inside(athens, Building.pub, (h) => dismiss(h, [{ slot: 0, sailors: 12 }]), "down enter enter 1 2 enter enter esc");
});

// ------------------------------------------------------------ the menu Crew, in the street
/** The same without a building: the player begins with F2. */
function same_in_street(saves: Uint8Array, script: (h: Hands) => Script<unknown>, keys: string): State {
    const scene: Scene = { saves };
    const bot = by_bot(scene, function* (h) {
        yield* script(h);
    });
    assert_same(bot, by_keys(scene, keys));
    return bot;
}

const [HASAN, OMAR] = [80, 81] as const; // two people without work

/** One more Latin rig for the fleet, with so many sailors, commanded by this new mate. */
function add_ship(slot: number, sailors: number, captain: number): void {
    const LATIN_RIG = 2, SHIP = 0x10, CAPTAIN = 2;
    Object.assign(ship_slot_ptr(slot as 1), { sailors, durability: 50, max_durability: 60, turn: 60, power: 55, guns: 0, ship: slot, status: SHIP });
    Object.assign(ship_ptr(slot as 1), { type: LATIN_RIG, flags: 0, max_guns: 0, max_sailors: 30, max_cargo: 170 });
    [..."Ship", String(slot + 1), "\0"].forEach((c, i) => ds.wr8(ship_ptr(slot as 1).name + i, c.charCodeAt(0)));
    const hold = supply_ptr(slot as 1);
    Object.assign(hold, { water: 100, food: 100, lumber: 0, shot: 0, helm: 50, lookout: 25, captain, morale: 90, figurehead: 0, load: 0 });
    for (let i = 0; i < 5; i++) {
        hold.set_cargo_goods(i, 0xFF);
        hold.set_cargo_qty(i, 0);
    }
    g.set_mate_roster(slot, captain as 1);
    g.set_mate_wages(slot, 3);
    Object.assign(person_ptr(captain as 1), { fleet: g.hero.fleet, port: 0xFF, post: CAPTAIN, loyalty: 80 });
}
/** Three ships: the hero's, with 20 sailors, and two more with 15 and 12, commanded by two mates. Salim is first mate. */
const fleet = saved_after(athens, function* () {}, () => {
    add_ship(1, 15, HASAN);
    add_ship(2, 12, OMAR);
});

test("Crew: what the sailors do", () => {
    // the cursor begins at the button with the number of the ship. On the first ship three percent less for the lookout and ten less for combat, on the third one five from the helm to the lookout
    same_in_street(fleet, (h) => assign(h, [{ slot: 0, helm: 60, lookout: 22 }, { slot: 2, helm: 45, lookout: 30 }]),
        "f2 down*3 enter wait enter down enter*3 down enter*10 esc down*2 enter up enter*5 esc esc esc");
});

test("Crew: sailors go to another ship", () => {
    same_in_street(fleet, (h) => transfer(h, [{ slot: 0, sailors: 14 }, { slot: 1, sailors: 15 }, { slot: 2, sailors: 18 }]), "f2 down*2 enter wait enter 1 4 enter down*2 enter 1 8 enter esc esc");
});

test("Crew: a mate gets a duty", () => {
    same_in_street(fleet, (h) => give_duty(h, SALIM, Post.bookkeeper), "f2 down enter wait down enter enter enter esc esc");
});

test("Crew: another captain", () => {
    same_in_street(fleet, (h) => give_command(h, 1, SALIM), "f2 enter wait down enter down enter esc esc");
});

// ------------------------------------------------------------ Shipyard
test("Shipyard: repairs two ships", () => {
    same_inside(fleet, Building.shipyard, (h) => repair(h), "down*2 enter down enter enter down*2 enter enter esc");
});

test("Shipyard: sells a ship with its crew", () => {
    same_inside(fleet, Building.shipyard, (h) => sell_ship(h, 1), "down*3 enter down enter enter enter enter enter esc");
});

test("Shipyard: sells the hero's ship, and he takes another one", () => {
    same_inside(fleet, Building.shipyard, (h) => sell_ship(h, 0, 2), "down*3 enter enter enter enter down enter enter enter enter esc");
});

const HANSA_COG = 1;
const cog_for_sale = (): void => {
    [HANSA_COG, 0xFF, 0xFF, 0xFF, 0xFF].forEach((type, i) => used_ships_ptr(0).set_types(i, type as 1));
};
test("Shipyard: buys a used ship, haggling", () => {
    // it costs 1,280 here; with Ali's Charm of 80 the lowest offer is 1,075
    const { gold } = same_inside(athens, Building.shipyard, (h) => buy_used(h, HANSA_COG, { name: "Yasmin" }),
        "down enter wait enter enter enter right enter wait 1 0 7 5 enter enter Yasmin enter", { setup: cog_for_sale });
    assert.equal(gold, 60_000 - 1_075);
});

test("Shipyard: the lowest offer is the lowest", () => {
    const gold = by_keys({ saves: athens, building: Building.shipyard, setup: cog_for_sale }, "up wait*2 down enter wait enter enter enter right enter wait 1 0 7 4 enter enter").gold;
    assert.equal(gold, 60_000, "1,074 isn't enough");
});

const CARAVEL = { type: 5, name: "Zahra", hull: 1, bunks: 25, guns: 5 } as const;
test("Shipyard: orders a new ship", () => {
    same_inside(athens, Building.shipyard, (h) => order(h, { ...CARAVEL, haggles: false }), "enter wait enter down*2 enter enter enter down enter enter enter wait Zahra enter enter 2 5 enter 5 enter enter enter");
});

test("Shipyard: collects the new ship", () => {
    const ordered = saved_after(athens, function* (h) {
        yield* h.enter(Building.shipyard);
        yield* order(h, CARAVEL);
    }, () => {
        g.cur_port_economy.build_days = 0;
        g.time_tick = 24;
    });
    same_inside(ordered, Building.shipyard, function* (h) {
        assert.equal(yield* collect(h), 1, "it's the second ship of the fleet");
    }, "enter wait enter enter");
    // without a mate he has to give his own ship for it
    same_inside(ordered, Building.shipyard, (h) => collect(h, 0), "enter wait enter enter enter enter enter enter enter", { setup: () => g.set_mate_roster(0, 0xFF) });
});

test("Shipyard: invests", () => {
    const { gold } = same_inside(athens, Building.shipyard, (h) => invest_in_yard(h, 12_345), "down*5 enter 1 2 3 4 5 enter enter");
    assert.equal(gold, 60_000 - 12_345);
});

const NAO = 8, NAO_IN_LIST = 4;
/** Option `earned_ships`: the shipwright keeps a Nao for a merchant of name. */
const beginner: Partial<Scene> = { options: ["earned_ships"] };
test("Shipyard: refuses a used ship, and he is back in the menu", () => {
    const { gold } = same_inside(athens, Building.shipyard, function* (h) {
        assert.equal(yield* buy_used(h, NAO, { name: "Yasmin" }), undefined);
        assert.ok(h.sees_menu(MenuOf.shipyard));
    }, "down enter wait enter enter enter enter esc", {
        ...beginner, setup: () => [NAO, 0xFF, 0xFF, 0xFF, 0xFF].forEach((type, i) => used_ships_ptr(0).set_types(i, type as 1)),
    });
    assert.equal(gold, 60_000);
});
test("Shipyard: refuses to build a ship, and he is back in the menu", () => {
    const { gold } = same_inside(athens, Building.shipyard, function* (h) {
        assert.equal(yield* order(h, { ...CARAVEL, type: NAO }), undefined);
        assert.ok(h.sees_menu(MenuOf.shipyard));
        assert.equal(g.cur_port_economy.build_days, 0xFF);
    }, `enter wait enter down*${NAO_IN_LIST} enter enter enter esc`, beginner);
    assert.equal(gold, 60_000);
});

test("Shipyard: remodels", () => {
    same_inside(athens, Building.shipyard, (h) => remodel(h, 0, 15, 0), "down*4 enter wait down*2 enter enter enter 1 5 enter 0 enter enter esc esc");
});

// ------------------------------------------------------------ Bank, Lodge
test("Bank: deposits, withdraws", () => {
    same_inside(athens, Building.bank, function* (h) {
        yield* deposit(h, 20_000);
        yield* withdraw(h, 5_000);
    }, "enter enter wait 2 0 0 0 0 enter enter enter wait down enter enter wait 5 0 0 0 enter enter enter");
});

test("Bank: borrows, repays", () => {
    same_inside(athens, Building.bank, function* (h) {
        yield* borrow(h, 800);
        yield* repay(h, 300);
    }, "down*2 enter enter wait 8 0 0 enter enter enter wait down*3 enter enter wait 3 0 0 enter enter enter enter enter");
});

/** What is compared of a visit that ends in the street: the turns of the other fleets take random numbers, and each look at the keyboard in the menus before has taken one. */
const essentials = ({ gold, port, day, tick }: State): object => ({ gold, port, day, tick });

test("Lodge: sleeps until 8:00 the next morning", () => {
    const setup = (): void => {
        g.time_tick = 64;
    };
    const scene: Scene = { saves: athens, building: Building.lodge, setup };
    const bot = by_bot(scene, function* (h) {
        yield* h.enter(Building.lodge);
        yield* sleep(h);
    });
    assert.deepEqual(essentials(bot), essentials(by_keys(scene, "up wait*2 enter wait*4")));
    assert.equal(bot.tick, 24);
});

test("Lodge: hires somebody", () => {
    const setup = (): void => {
        Object.assign(person_ptr(HASAN), { port: ATHENS, fleet: 0xFF, post: 0, sea_level: 1, battle_level: 0, loyalty: 20 });
        person_ptr(HASAN).traits &= ~IN_THE_PUB;
        Object.assign(g.hero, { sea_level: 10, battle_level: 10 });
    };
    const scene: Partial<Scene> = { setup };
    let mate: number | undefined;
    same_inside(athens, Building.lodge, function* (h) {
        mate = yield* hire_mate(h, (person) => person === HASAN);
    }, "down enter wait down enter enter wait down enter wait enter enter enter wait esc", scene, ["mate_wages"]); // up to 20 gold more by chance
    assert.equal(mate, HASAN);
});

test("Pub: hires somebody who likes the hero", () => {
    const setup = (): void => {
        Object.assign(person_ptr(HASAN), { port: ATHENS, fleet: 0xFF, post: 0, sea_level: 1, battle_level: 0, loyalty: 70 });
        person_ptr(HASAN).traits |= IN_THE_PUB;
        Object.assign(g.hero, { sea_level: 10, battle_level: 10 });
    };
    let mate: number | undefined;
    same_inside(athens, Building.pub, function* (h) {
        mate = yield* hire_mate(h, (person) => person === HASAN);
    }, "down*3 enter wait enter wait enter enter wait*2 down*2 enter wait enter enter enter wait esc", { setup }, ["mate_wages"]);
    assert.equal(mate, HASAN);
});

test("Pub: hires somebody after two drinks", () => {
    const setup = (): void => {
        Object.assign(person_ptr(HASAN), { port: ATHENS, fleet: 0xFF, post: 0, sea_level: 1, battle_level: 0, loyalty: 20 });
        person_ptr(HASAN).traits = (g.hero.traits ^ 1) & 3 | IN_THE_PUB; // another character, and a drink counts once: 6
        Object.assign(g.hero, { sea_level: 10, battle_level: 10 });
    };
    let mate: number | undefined;
    same_inside(athens, Building.pub, function* (h) {
        mate = yield* hire_mate(h, (person) => person === HASAN, true);
    }, "down*3 enter wait enter wait enter enter wait*2 enter wait enter wait enter wait enter wait enter wait down*2 enter wait enter enter enter wait esc", { setup }, ["mate_wages"]);
    assert.equal(mate, HASAN);
});

test("Pub: a round for everybody", () => {
    let paid = 0;
    same_inside(athens, Building.pub, function* (h) {
        paid = yield* treat(h, 30);
    }, "down*2 enter wait 3 0 enter wait enter wait enter wait enter wait", {});
    assert.ok(paid > 0);
});

test("a visit takes the time that the game draws at the door", () => {
    const scene: Scene = { saves: athens, building: Building.market };
    const bot = by_bot(scene, function* (h) {
        yield* h.enter(Building.market);
        yield* h.leave();
    });
    assert.deepEqual(essentials(bot), essentials(by_keys(scene, "up wait*2 esc wait")));
    assert.ok(bot.tick >= 26 && bot.tick <= 28);
});

test("a closed building", () => {
    const setup = (): void => {
        g.time_tick = 5;
    };
    const scene: Scene = { saves: athens, building: Building.market, setup };
    const bot = by_bot(scene, function* (h) {
        assert.equal(yield* h.enter(Building.market), false);
    });
    assert_same(bot, by_keys(scene, "up wait enter"));
});

// ------------------------------------------------------------ Palace
const ISTANBUL = 2;
/** Ali at home, after a voyage: before that his story doesn't let him into the Palace. */
const istanbul = saved_after(athens, function* (h) {
    yield* h.enter(Building.harbor);
    yield* supply(h, [{ slot: 0, water: 9, food: 9 }]);
    yield* set_sail(h);
    yield* sail_to(h, ISTANBUL);
}, () => {
    g.time_tick = 24;
});
/** He has made a name for himself as a trader, and the Harbor has told him that the Sultan is looking for him: for goods. */
function invited(): void {
    fame_ptr(g.hero_id).trade = 500 as u16;
    job.mission = (Mission.waits | Mission.invited) as 3;
    g.set_snr_shared_vars(30, Job.royal_trade as u16);
}

test("Palace: a mission from the Sultan", () => {
    let given: Audience | undefined;
    same_inside(istanbul, Building.palace, function* (h) {
        given = yield* meet_ruler(h, true);
    }, "enter enter wait enter enter enter enter enter wait", { setup: invited });
    assert.equal(given?.mission?.kind, Job.royal_trade);
});

test("Palace: the title when it's done", () => {
    const on_mission = saved_after(istanbul, function* (h) {
        invited();
        yield* h.enter(Building.palace);
        yield* meet_ruler(h, true);
    }, () => {
        const hold = supply_ptr(0);
        hold.set_cargo_goods(2, job.subject as 0);
        hold.set_cargo_qty(2, job.amount as 0 as u16);
        g.time_tick = 24;
    });
    let given: Audience | undefined;
    same_inside(on_mission, Building.palace, function* (h) {
        given = yield* meet_ruler(h, true);
    }, "enter enter wait enter enter wait");
    assert.deepEqual(given, { title: 1, mission: undefined });
});

test("Palace: the Tax Free Permit", () => {
    const setup = (): void => {
        fame_ptr(g.hero_id).title = 6;
    };
    same_inside(istanbul, Building.palace, tax_free_permit, "enter enter wait down*2 enter enter enter enter enter enter enter wait esc", { setup });
});

// ------------------------------------------------------------ at sea
/** Out of the Harbor with the supplies on board: Sail, YES. */
const DEPART = "up wait*2 enter wait enter";
/** The first mate asks whether to stop in this port. */
const asks_to_stop_in = (port: number) => (): boolean => g.cur_port === port && g.prev_port === 0xFF;

/** At sea off Athens, with supplies. */
const off_athens: Scene = { saves: athens, building: Building.harbor, setup: provisions };
/** Sails there from Athens; the player types `at_sea`. The states when they arrive, with the state of the random numbers. */
function same_voyage(port: number, script: (h: Hands) => Script<unknown>, at_sea: string): State {
    let opened: number | undefined;
    const player = by_keys(off_athens, { keys: DEPART, at_sea, until: () => {
        opened ??= g.cur_port === 0xFF && g.menu_count === 8 ? g.time_tick : undefined; // the menu Navigation
        return asks_to_stop_in(port)();
    } });
    const bot = by_bot(off_athens, function* (h) {
        yield* h.enter(Building.harbor);
        yield* set_sail(h);
        while (g.time_tick < opened!) { // the player needs a moment
            yield* h.answer(undefined);
        }
        yield* script(h);
    }, asks_to_stop_in(port));
    assert_same(bot, player);
    assert.equal(bot.rand, player.rand);
    return bot;
}
function provisions(): void {
    const hold = supply_ptr(0);
    hold.set_cargo_qty(0, 20);
    [hold.water, hold.food] = [250 as u16, 250 as u16];
}

test("Auto Sail from Athens to Istanbul: every step, every fleet and every random number is the same without waiting", () => {
    same_voyage(ISTANBUL, (h) => sail_to(h, ISTANBUL), "f4 enter down enter"); // the list begins with Seville, as it was seen last
});

test("steering to a port that he doesn't know: every step is the same as with the live game's clock and sound", () => {
    const CANDIA = 15;
    const voyage = (how: How): State => by_bot(off_athens, function* (h) {
        yield* h.enter(Building.harbor);
        yield* set_sail(h);
        assert.ok(!is_known(CANDIA));
        yield* sail_to(h, CANDIA);
    }, asks_to_stop_in(CANDIA), how);
    const [fast, live] = [voyage({}), voyage({ slowly: "at_once" })];
    assert_same(fast, live);
    assert.equal(fast.rand, live.rand);
});

test("a supply port: only the Harbor", () => {
    const BELGRADE = 103;
    by_bot(off_athens, function* (h) {
        yield* h.enter(Building.harbor);
        yield* set_sail(h);
        yield* sail_to(h, BELGRADE);
        assert.equal(yield* h.enter(Building.market), false);
        assert.equal(yield* visit(h, Building.lodge), false);
        assert.ok(yield* h.enter(Building.harbor));
        yield* supply(h, [{ slot: 0, water: 20, food: 20 }]);
        assert.deepEqual(barrels(0), { water: 20, food: 20, lumber: 0 });
        assert.ok(yield* set_sail(h));
    });
});

test("guards at the Harbor: he can't get past them by day, and waits until they go home", () => {
    const ITALY = 4, TURKEY = 2, BLOCKADE = 0x10;
    const out_of_istanbul: Scene = { saves: istanbul, building: Building.harbor, setup: () => {
        provisions();
        g.time_tick = 48; // so he arrives by day
        const port = port_ptr(ATHENS), italy = nation_ptr(ITALY);
        port.flags = ((port.flags & ~7) | ITALY) as u8;
        italy.set_diplomacy(TURKEY, (italy.diplomacy(TURKEY) | BLOCKADE) as u8);
        port_economy_ptr(ATHENS).set_support(ITALY, 90);
    } };
    by_bot(out_of_istanbul, function* (h) {
        yield* h.enter(Building.harbor);
        yield* set_sail(h);
        yield* sail_to(h, ATHENS);
        assert.ok(g.time_tick >= 12 && g.time_tick < 60, `by day: ${g.time_tick}`);
        const place = (): readonly number[] => [g.town_view_x + g.town_player_x, g.town_view_y + g.town_player_y];
        const before = place();
        for (const key of [Keys.down, Keys.left, Keys.down, Keys.right, Keys.down, Keys.right, Keys.down]) {
            yield* h.answer({ key });
            yield* h.until((now) => now.kind === "street");
        }
        assert.ok(place().every((at, i) => Math.abs(at - before[i]!) <= 1), "he can't walk away");
        assert.equal(yield* h.enter(Building.market), false);
        assert.ok(yield* visit(h, Building.market));
    });
});

// ------------------------------------------------------------ enemies
const PIRATES = 63;
/** Pirates are on the hero's tile and hunt him. */
function pirates_come(): void {
    const { x, y } = g.hero_fleet, fleet = fleet_ptr(PIRATES);
    Object.assign(fleet, { x, y, way_x: x, way_y: y, dest_x: x, dest_y: y, mission: Order.hunt, target: g.hero_id });
    fleet.flags |= 1;
}
/** A Baron, whom pirates care about, has set sail; at noon they are there. `luck`: with 100 he always gets away, with 0 never. */
function hunted(luck: 0 | 100): Scene {
    let met = false;
    return {
        ...off_athens,
        setup: () => {
            provisions();
            fame_ptr(g.hero_id).title = 3;
            Object.assign(g.hero, { luck, sea_level: luck === 100 ? 60 : 0 });
        },
        at_sea: () => {
            if (!met && g.time_tick === 36) {
                met = true;
                g.rand_state = SEED as u32;
                pirates_come();
            }
        },
    };
}
/** The first step at sea after a battle from which the hero has got away. */
function at_sea_again(): () => boolean {
    let fought = false;
    return () => {
        fought ||= g.battle_outcome === Outcome.hero_left && g.time_tick >= 36;
        return fought && g.cur_port === 0xFF;
    };
}

function* waits_at_sea(h: Hands): Script {
    yield* h.enter(Building.harbor);
    yield* set_sail(h);
    yield* h.until(() => false);
}

test("pirates attack: Flee", () => {
    const bot = by_bot(hunted(100), waits_at_sea, at_sea_again());
    assert_same(bot, by_keys(hunted(100), { keys: DEPART, at_sea: "", answers: { Fight: "down enter" }, until: at_sea_again() }));
});

test("pirates attack, and there is nowhere to run: the flagship sails to the edge of the map and leaves; all is the same as with the live game's clock and sound", () => {
    const [fast, live] = [by_bot(hunted(0), waits_at_sea, at_sea_again()), by_bot(hunted(0), waits_at_sea, at_sea_again(), { slowly: "at_once" })];
    assert_same(fast, live);
    assert.equal(fast.rand, live.rand);
    assert.ok(fast.tick > 37, "the battle has taken some time");
});
