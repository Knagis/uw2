// Option `market_purse` (decomp repo, docs/port/market_purse.md): what the Market's keeper says about his gold, and what a saved game keeps of it behind the slots of KOUKAI2.DAT. That
// the original leaves alone what is there: tools/port/tests/saving.py, `longer`. How much a Market pays: market_month.test.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { type How, play, savesNow, type Script } from "../scripts/bot/game.ts";
import { Hands, MenuOf, save } from "../scripts/bot/hands.ts";
import { handle_interrupts } from "../scripts/bot/interrupts.ts";
import { START } from "../scripts/bot/make_start.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, PortId } from "../src/game/gen/ids.ts";
import { SAVE_HEADER_SIZE, SAVE_SLOT_SIZE } from "../src/game/gen/limits.ts";
import { host } from "../src/game/machine/host.ts";
import { setTextShown, textShown } from "../src/game/machine/text_trace.ts";
import { save_automatically } from "../src/game/main_exe/core/auto_save.ts";
import { port_economy_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { market_month, purse_left } from "../src/game/main_exe/port/market_month.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { hasSaveFileSize, readSaveFile } from "../src/game/shared/save_file.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import type { s32, u16 } from "../src/game/x86/int.ts";
import { describeSaves } from "../src/shell/saves.ts";
import { withSaveFile } from "../src/shell/files.ts";

const ISTANBUL: PortId = 2, LISBON: PortId = 0, IVORY: GoodsId = 28, WINE: GoodsId = 15;
const FOOD = 2, GEM = 5, MARKET_RATE = 3, SELL = 1, FILE = 319_591;
const start = (): Uint8Array => new Uint8Array(readFileSync(START));

afterEach(() => {
    setOption("market_purse", false);
    setOption("auto_save", false);
});

/** Plays from the saved game in this slot; `option`: whether the purse is on; `how`: see play. Returns KOUKAI2.DAT as it is afterwards. */
function game(option: boolean, file: Uint8Array, script: (h: Hands) => Script, slot = 0, how: How = {}): Uint8Array {
    setOption("market_purse", option);
    const h = new Hands(handle_interrupts);
    let is_done = false;
    play(file, (function* (): Script {
        yield* h.load(slot);
        yield* script(h);
        is_done = true;
    })(), how);
    assert.ok(is_done);
    return savesNow().slice();
}
const pays = (port: PortId, category: number, gold: number): void => market_month.pays(port_economy_ptr(port), category as u16, gold as s32);
const left = (port: PortId, category: number): number => purse_left(port_economy_ptr(port), category as u16);
const full = (port: PortId): number => 200 * port_economy_ptr(port).commerce;
const slot_of = (file: Uint8Array, slot: number): Uint8Array => file.subarray(SAVE_HEADER_SIZE + slot * SAVE_SLOT_SIZE).subarray(0, SAVE_SLOT_SIZE);

/** In slot 3: a game in which Istanbul has paid 5000 for gems and Lisbon 70 for food. */
function sold_and_saved(): Uint8Array {
    return game(true, start(), function* (h) {
        pays(ISTANBUL, GEM, 5000);
        pays(LISBON, FOOD, 70);
        yield* save(h, 2);
    });
}

// ------------------------------------------------------------ saved games
test("a saved game keeps what the Markets have paid; the ten slots are the original's to the last byte", () => {
    const with_purse = sold_and_saved();
    const without = game(false, start(), function* (h) {
        pays(ISTANBUL, GEM, 5000);
        yield* save(h, 2);
    });
    assert.equal(without.length, FILE, "nothing of ours with the option off");
    assert.ok(with_purse.length > FILE);
    assert.deepEqual(with_purse.subarray(0, FILE), without);

    game(true, with_purse, function* () {
        assert.deepEqual([left(ISTANBUL, GEM), left(LISBON, FOOD), left(LISBON, GEM)], [full(ISTANBUL) - 5000, full(LISBON) - 70, full(LISBON)]);
    }, 2);
    game(true, with_purse, function* () {
        assert.equal(left(ISTANBUL, GEM), full(ISTANBUL), "another slot");
    });
});

test("a game that is loaded with the option off still knows it when it's switched on", () => {
    game(false, sold_and_saved(), function* () {
        setOption("market_purse", true);
        assert.equal(left(ISTANBUL, GEM), full(ISTANBUL) - 5000);
    }, 2);
});

test("with nothing sold there is nothing to keep, and the file stays as long as it was", () => {
    assert.equal(game(true, start(), (h) => save(h, 2)).length, FILE);
});

test("a slot that has been written without the option since then has full purses; the others keep theirs", () => {
    const both = game(true, sold_and_saved(), function* (h) {
        pays(ISTANBUL, FOOD, 9);
        yield* save(h, 4);
    }, 2);
    assert.deepEqual(Object.keys(readExtras(both.subarray(FILE))!), ["3", "5"]);
    const later = game(false, both, function* (h) {
        g.gold = 1 as typeof g.gold;
        yield* save(h, 2);
    }, 4);
    assert.deepEqual(later.subarray(FILE), both.subarray(FILE), "with the option off nobody touches the block, as in DOS");
    game(true, later, function* () {
        assert.equal(left(ISTANBUL, GEM), full(ISTANBUL));
    }, 2);
    const last = game(true, later, function* (h) {
        assert.deepEqual([left(ISTANBUL, GEM), left(ISTANBUL, FOOD)], [full(ISTANBUL) - 5000, full(ISTANBUL) - 9]);
        yield* save(h, 6);
    }, 4);
    assert.deepEqual(Object.keys(readExtras(last.subarray(FILE))!), ["5", "7"], "what doesn't count any more goes with the next one");
});

test("an automatic save keeps it, too", () => {
    const file = game(true, start(), function* () {
        setOption("auto_save", true);
        pays(ISTANBUL, GEM, 5000);
        host.setSaveDue(true);
        save_automatically();
    }, 0, { slowly: "at_once" }); // the live game, which knows when a save is due
    assert.deepEqual(Object.keys(readExtras(file.subarray(FILE))!), ["9"]);
    game(true, file, function* () {
        assert.equal(left(ISTANBUL, GEM), full(ISTANBUL) - 5000);
    }, 8);
});

test("the page takes such a file, and refuses one with something else behind the slots", () => {
    const file = sold_and_saved();
    assert.equal((readSaveFile(file) as readonly unknown[]).length, 2);
    assert.match(describeSaves(file), /^2 saved games \(1: Ali in Istanbul, .*; 3: Ali in Istanbul, /);
    assert.equal(withSaveFile([], file)[0]![1], file);
    const [ours, theirs, short] = [new Uint8Array(FILE + 9), new Uint8Array(FILE + 9), new Uint8Array(FILE - 1)];
    ours.set(new TextEncoder().encode("UW2-PORT "), FILE);
    assert.deepEqual([ours, theirs, short].map(hasSaveFileSize), [true, false, false]);
    assert.equal(readSaveFile(theirs), "has 319600 bytes instead of 319591");
});

test("a damaged block, one of a later version, and nonsense in it", () => {
    const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
    assert.deepEqual(readExtras(new Uint8Array(0)), {});
    assert.deepEqual(readExtras(encode("UW2-PORT 1\n{\"3\":{\"slot\":")), {});
    assert.deepEqual(readExtras(encode("UW2-PORT 1\n[1,2]")), {});
    assert.deepEqual(readExtras(encode("UW2-PORT 1\n{\"3\":5,\"4\":{\"slot\":\"1\"},\"5\":{\"slot\":7}}")), { 5: { slot: 7 } });
    assert.equal(readExtras(encode("UW2-PORT 2\n{}")), undefined);
    assert.equal(writeExtras({}).length, 0);

    const file = sold_and_saved(), slots = file.subarray(0, FILE), extras = readExtras(file.subarray(FILE))!;
    const with_block = (block: Uint8Array): Uint8Array => Uint8Array.from([...slots, ...block]);
    const with_purses = (market_purse: unknown): Uint8Array => with_block(writeExtras({ 3: { ...extras[3]!, market_purse } }));
    for (const nonsense of [null, 7, [], {}, { v: 2, paid: { 2: [0, 0, 0, 0, 0, 9] } }, { v: 1 }, { v: 1, paid: 3 }, { v: 1, paid: { 2: 5, 200: [1], x: [1] } }, { v: 1, paid: { 2: [0, 0, 0, 0, 0, "9"] } },
        { v: 1, paid: { 2: [0, 0, 0, 0, 0, -9] } }, { v: 1, paid: { 2: [0, 0, 0, 0, 0, 1.5] } }, { v: 1, paid: { 2: [0, 0, 0, 0, 0, 1e12] } }]) {
        game(true, with_purses(nonsense), function* () {
            assert.equal(left(ISTANBUL, GEM), full(ISTANBUL), JSON.stringify(nonsense));
        }, 2);
    }
    const later = encode("UW2-PORT 2\nsomething");
    const now = game(true, with_block(later), function* (h) {
        assert.equal(left(ISTANBUL, GEM), full(ISTANBUL));
        pays(ISTANBUL, GEM, 1);
        yield* save(h, 3);
    });
    assert.deepEqual(now.subarray(FILE), later, "a later version of the port knows better");
    assert.ok(slot_of(now, 3).some((byte) => byte !== 0), "the game is saved all the same");
});

// ------------------------------------------------------------ what the keeper says
/** All that is said from now on, until the next look at it. */
function listen(): () => string {
    let heard: string[] = [];
    const before = textShown;
    setTextShown((shown) => {
        heard.push(shown.text);
        before?.(shown);
    });
    return () => {
        const all = heard.join(" ").replaceAll("\n", " ");
        heard = [];
        return all;
    };
}

test("Market Rate says how much gold is left for such goods, and with the option off what the original says", () => {
    const market_rate = (option: boolean): readonly string[] => {
        const said: string[] = [];
        game(option, start(), function* (h) {
            port_economy_ptr(ISTANBUL).commerce = 1000 as u16;
            pays(ISTANBUL, GEM, 200_000);
            pays(ISTANBUL, FOOD, 150_001);
            yield* h.enter(Building.market);
            const hears = listen();
            yield* h.choose(MenuOf.market, MARKET_RATE);
            for (const item of [0, FOOD, GEM]) {
                hears();
                yield* h.answer({ item });
                said.push(hears().replace(/ Goods .*/, "").trim());
            }
            yield* h.back_to(MenuOf.market);
        });
        return said;
    };
    const original = market_rate(false);
    assert.deepEqual(original.map((text) => text.replace(/\d+%/, "N%")), ["Spice", "Food", "Gem"].map((kind) => `The Price Index of ${kind} Items is N%.`));
    assert.deepEqual(market_rate(true), [
        `${original[0]} I still have 49999 gold pieces for them this month.`, // of 400,000 in all
        `${original[1]} I still have 49999 gold pieces for them this month.`,
        `${original[2]} I have no gold left for them this month.`,
    ]);
});

test("Sell Goods: when the pad doesn't go up to all that the ship has, the keeper says why, only as long as it's open", () => {
    game(true, start(), function* (h) {
        port_economy_ptr(ISTANBUL).commerce = 100 as u16;
        for (const [place, goods, amount] of [[0, IVORY, 900], [1, WINE, 5]] as const) {
            supply_ptr(0).set_cargo_goods(place, goods);
            supply_ptr(0).set_cargo_qty(place, amount);
        }
        yield* h.enter(Building.market);
        const hears = listen();
        yield* h.choose(MenuOf.market, SELL);
        yield* h.answer({ item: 0 });
        hears();
        yield* h.answer({ item: 1 }); // wine: there is gold enough
        assert.equal(g.numpad_max, 5);
        assert.doesNotMatch(hears(), /gold/);
        yield* h.enter_number(0);
        hears();
        yield* h.answer({ item: 0 });
        assert.match(hears(), /I only have 20000 gold pieces left for Gem Items this month\./);
        assert.ok(g.numpad_max > 0 && g.numpad_max < 900);
        yield* h.enter_number(g.numpad_max);
        assert.match(hears(), /How may I help you\?/);
        yield* h.answer({ item: 0 });
        assert.match(hears(), /I have no gold left for that\. Come back next month\./);
        yield* h.back_to(MenuOf.market);
    });
});
