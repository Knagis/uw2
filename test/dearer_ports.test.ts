// Option `dearer_ports` (decomp repo, docs/port/earned_ships.md, 2): the support for the hero's nation costs SUPPORT_COSTS times as much, and each port brings its trade fame only once.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf, save } from "../scripts/bot/hands.ts";
import { invest as invest_in_market } from "../scripts/bot/market.ts";
import { g } from "../src/game/gen/globals.ts";
import type { NationId, PortId } from "../src/game/gen/ids.ts";
import { fame_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { own_nation, port_nation, port_refresh_controller, shift_support } from "../src/game/main_exe/port/controller.ts";
import { port_notes } from "../src/game/main_exe/port/port_notes.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { SUPPORT_COSTS } from "../src/game/shared/rules.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import type { u16, u32, u8 } from "../src/game/x86/int.ts";
import { game, move_to, options_off, port_called } from "./bot_game.ts";
import { into } from "./guild_game.ts";

afterEach(options_off);
const OPTION = ["dearer_ports"] as const, FILE = 319_591;
const PORTUGAL: NationId = 0, SPAIN: NationId = 1, NOBODY: NationId = 6;
const INVEST = 5; // in the Shipyard's menu

const trade = (): number => fame_ptr(g.hero_id).trade;
/** What Portugal, Spain, ... have in this port, in percent. */
const support = (): number[] => [0, 1, 2, 3, 4, 5].map((nation) => g.cur_port_economy.support(nation));
function has_support(...percent: readonly number[]): void {
    [0, 1, 2, 3, 4, 5].forEach((nation) => g.cur_port_economy.set_support(nation, (percent[nation] ?? 0) as u8));
}
/** In a port with this Economy and Industry in which Spain has everybody. */
function in_spanish_port(name: string, economy = 300, industry = 600): void {
    move_to(port_called(name));
    [g.cur_port_economy.commerce, g.cur_port_economy.industry] = [economy as u16, industry as u16];
    [g.cur_port_economy.commerce_invest, g.cur_port_economy.industry_invest] = [0 as u16, 0 as u16];
    has_support(0, 100);
    port_refresh_controller();
    assert.equal(port_nation(), SPAIN);
}
const serves = (nation: NationId): void => {
    g.hero.nation_flags = (g.hero.nation_flags & 0xF0 | nation) as u8;
};
/** The hero's gold makes this port his nation's, or, if he is a pirate, nobody's. */
function wins(): void {
    shift_support(50_000 as u16, 100 as u16);
    port_refresh_controller();
    assert.equal(port_nation(), own_nation());
}

function* invest_in_shipyard(h: Hands, gold: number): Script<number> {
    const before = g.gold;
    yield* h.choose(MenuOf.shipyard, INVEST);
    if (h.sees_number) {
        yield* h.enter_number(gold);
    }
    yield* h.back_to(MenuOf.shipyard);
    return before - g.gold;
}

/** The percent that so much gold wins with the option in a port with this Economy or Industry. */
const wins_percent = (gold: number, level: number): number => Math.floor(gold / (level * SUPPORT_COSTS));

test("1 % of support for SUPPORT_COSTS times the Economy or the Industry in gold, rounded down; the others lose as much", () => {
    const one = 500 * SUPPORT_COSTS;
    for (const [option, amount, level, gain] of [
        [false, 1000, 500, 2], [true, one - 1, 500, 0], [true, one, 500, 1], [true, 2 * one - 1, 500, 1], [true, 50_000, 500, wins_percent(50_000, 500)], [false, 50_000, 500, 100], [true, 50_000, 1000, wins_percent(50_000, 1000)],
        [true, 50_000, 100, 100],
    ] as const) {
        game(option ? OPTION : [], function* () {
            in_spanish_port("Athens");
            has_support(0, 60, 0, 40);
            const own = own_nation(), before = support();
            shift_support(amount as u16, level as u16);
            const now = support();
            assert.equal(now[own], Math.min(100, gain), `${amount} at ${level}`);
            assert.equal(now.reduce((sum, one) => sum + one), before.reduce((sum, one) => sum + one));
        });
    }
});

test("a pirate takes away as much, and nobody gets it", () => {
    for (const [option, left] of [[false, 40], [true, 100 - wins_percent(6000, 100)]] as const) {
        game(option ? OPTION : [], function* () {
            in_spanish_port("Athens");
            serves(NOBODY);
            shift_support(6000 as u16, 100 as u16);
            assert.deepEqual(support(), [0, left, 0, 0, 0, 0]);
        });
    }
});

test("in the Market by its Economy, in the Shipyard by its Industry; both grow as before, and the most is still 50,000 a month", () => {
    const played = (option: boolean): object[] => {
        const all: object[] = [];
        game(option ? OPTION : [], function* (h) {
            g.gold = 200_000 as u32;
            yield* into(h, Building.market);
            in_spanish_port("Athens");
            const own = own_nation(), port = g.cur_port_economy;
            const note = (paid: number): void => void all.push([paid, port.support(own), port.commerce_invest, port.industry_invest]);
            note(yield* invest_in_market(h, 9000));
            yield* into(h, Building.shipyard);
            note(yield* invest_in_shipyard(h, 9000));
            note(yield* invest_in_shipyard(h, 41_000));
            note(yield* invest_in_shipyard(h, 1));
        });
        return all;
    };
    assert.deepEqual(played(false), [[9000, 30, 9000, 0], [9000, 45, 9000, 9000], [41_000, 100, 9000, 50_000], [0, 100, 9000, 50_000]]);
    const [first, second, third] = [wins_percent(9000, 300), wins_percent(9000, 600), wins_percent(41_000, 600)], all = Math.min(100, first + second + third);
    assert.deepEqual(played(true), [[9000, first, 9000, 0], [9000, first + second, 9000, 9000], [41_000, all, 9000, 50_000], [0, all, 9000, 50_000]]);
});

test("a port brings its trade fame once, also when it's lost and won again, and for another nation; the friendship grows each time", () => {
    for (const option of [true, false]) {
        game(option ? OPTION : [], function* () {
            const again = option ? 0 : 900, friends = (): number => fame_ptr(g.hero_id).nation_fame(own_nation());
            const fame: number[] = [], likes: number[] = [];
            const note = (win: () => void): void => {
                const [before, friendship] = [trade(), friends()];
                win();
                fame.push(trade() - before);
                likes.push(friends() - friendship);
            };
            in_spanish_port("Athens");
            note(wins);
            in_spanish_port("Athens");
            note(wins);
            in_spanish_port("Naples", 200, 300);
            note(wins);
            in_spanish_port("Athens");
            serves(PORTUGAL);
            note(wins);
            in_spanish_port("Athens");
            serves(NOBODY); // no nation gets it, which counts for a pirate in the original, too
            const before = trade();
            wins();
            assert.equal(trade() - before, again);
            assert.deepEqual([fame, likes], [[900, again, 500, again], [5, 5, 5, 5]]);
        });
    }
});

test("a port that is his nation's already brings nothing, and may still do so later; 50,000 is the most", () => {
    game(OPTION, function* () {
        in_spanish_port("Athens");
        has_support();
        g.cur_port_economy.set_support(own_nation(), 80 as u8);
        port_ptr(g.cur_port).flags = (port_ptr(g.cur_port).flags & ~7 | own_nation()) as u8;
        const before = trade();
        shift_support(3000 as u16, 100 as u16);
        port_refresh_controller();
        assert.equal(trade(), before);
        in_spanish_port("Athens");
        fame_ptr(g.hero_id).trade = 49_500 as u16;
        wins();
        assert.equal(trade(), 50_000);
    });
});

// ------------------------------------------------------------ saved games
const A = "Athens", N = "Naples";
/** Has this port brought its fame already? */
function is_won(name: string): boolean {
    const port = port_called(name);
    return port_notes.save().won.includes(port);
}
/** In slot 3: a game in which Athens has brought its fame. */
const won_and_saved = (): Uint8Array => game(OPTION, function* (h) {
    in_spanish_port(A);
    wins();
    yield* save(h, 2);
});

test("a saved game keeps which ports have paid; the slots are the original's, and with the option off nothing of ours is in the file", () => {
    const file = won_and_saved(), port = port_called_in(file, A);
    assert.deepEqual(readExtras(file.subarray(FILE))![3]!.dearer_ports, { v: 1, won: [port] });
    const without = game([], function* (h) {
        in_spanish_port(A);
        wins();
        yield* save(h, 2);
    });
    assert.equal(without.length, FILE);
    assert.equal(game(OPTION, (h) => save(h, 2)).length, FILE, "nothing won, nothing to keep");

    game(OPTION, function* () {
        assert.deepEqual([is_won(A), is_won(N)], [true, false]);
        in_spanish_port(A);
        const before = trade();
        wins();
        assert.equal(trade(), before);
    }, { file, slot: 2 });
    game(OPTION, function* () {
        assert.equal(is_won(A), false, "the game in slot 1 is from before");
    }, { file });
});
/** The port's number, by a game in this file. */
function port_called_in(file: Uint8Array, name: string): PortId {
    let port: PortId = 0;
    game([], function* () {
        port = port_called(name);
    }, { file });
    return port;
}

test("switched off for a while: what was won before still counts; a game saved meanwhile has forgotten it", () => {
    const file = won_and_saved(), later = game([], function* (h) {
        assert.equal(is_won(A), true);
        in_spanish_port(A);
        const before = trade();
        wins();
        assert.equal(trade() - before, 900, "off: as in the original");
        setOption("dearer_ports", true);
        in_spanish_port(A);
        wins();
        assert.equal(trade() - before, 900);
        setOption("dearer_ports", false);
        yield* save(h, 4);
    }, { file, slot: 2 });
    game(OPTION, function* () {
        assert.equal(is_won(A), false);
    }, { file: later, slot: 4 });
});

test("a wrong block is left out", () => {
    const file = won_and_saved(), slots = file.subarray(0, FILE), extras = readExtras(file.subarray(FILE))!, port = port_called_in(file, A);
    for (const [nonsense, is_there] of [[{ v: 1, won: [port, 100, -1, "2", 1.5, null] }, true], [null, false], [[port], false], [{ v: 2, won: [port] }, false], [{ v: 1 }, false], [{ v: 1, won: port }, false]] as const) {
        game(OPTION, function* () {
            assert.deepEqual(port_notes.save().won, is_there ? [port] : [], JSON.stringify(nonsense));
        }, { file: Uint8Array.from([...slots, ...writeExtras({ 3: { ...extras[3]!, dearer_ports: nonsense } })]), slot: 2 });
    }
});
