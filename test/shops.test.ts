// The buildings with a vendor: options, events, and their tables in a narrow font. Everything else is compared with the original (decomp repo,
// tools/port/tests/market.py, shops.py, shop_rules.py).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { ID_NONE, INVENTORY_SIZE, MATES_MOST, NATION_NONE, PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { ORIGINAL_FONT, set_text_font } from "../src/game/kl/text/font.ts";
import { PixelFont } from "../src/game/kl/text/pixel_font.ts";
import { type Happening, setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { plainText, textsShownBy } from "../src/game/machine/text_trace.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { fame_ptr, item_ptr, person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { opt, type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { bank_cmd_borrow, bank_cmd_deposit, bank_cmd_repay, bank_cmd_withdraw } from "../src/game/main_exe/port/bank.ts";
import { church_cmd_donate } from "../src/game/main_exe/port/church.ts";
import { port_is_capital } from "../src/game/main_exe/port/controller.ts";
import { fortune_cmd_career } from "../src/game/main_exe/port/fortune.ts";
import { item_shop_cmd_buy, item_shop_cmd_sell, item_shop_main } from "../src/game/main_exe/port/item_shop.ts";
import { market_buy_negotiate, market_buy_transaction } from "../src/game/main_exe/port/market_buy.ts";
import { market_buy_price } from "../src/game/main_exe/port/market_prices.ts";
import { market_cmd_sell_goods, market_draw_cargo_table } from "../src/game/main_exe/port/market_sell.ts";
import { market_cmd_invest, market_rate_show_category } from "../src/game/main_exe/port/market.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const [ENTER, ESC] = [0x1C0D, 0x011B] as const;
const typed = (text: string): number[] => [...text].map((c) => (c === "\r" ? ENTER : c.charCodeAt(0)));
const HERO = 3, BOOKKEEPER = 77;
const NEGOTIATION = 1;
const MOST = "?"; // a key of the number pad
const OPTIONS: OptionId[] = ["market_rate_specialty", "haggle_hero_skill", "bank_repay_extra_key", "item_shop_night_greeting", "fortune_duke_rank"];

/** The hero is in this port. */
function be_in(port: number): void {
    g.cur_port = port;
    g.cur_port_economy = port_economy_ptr(port);
    g.cur_port_display = port_ptr(port);
    g.cur_region_prices = region_prices_ptr(g.cur_port_economy.price_zone);
}
const port_named = (name: string): number => Array.from({ length: PORT_SUPPLY_FIRST }, (_, i) => i).find((i) => plainText(port_ptr(i).name) === name)!;

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = HERO;
    game_set_hero_record_ptrs();
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, ID_NONE);
    }
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        g.set_inventory(i, ID_NONE);
    }
    const ship = ship_slot_ptr(0); // an empty ship
    [ship.status, ship.ship] = [0x10, 0];
    ship_ptr(0).max_cargo = 500;
    for (let i = 0; i < 5; i++) {
        supply_ptr(0).set_cargo_goods(i, ID_NONE);
    }
    be_in(0);
    g.gold = 1_000_000;
});
afterEach(() => {
    OPTIONS.forEach((option) => setOption(option, false));
    setGameListener(undefined);
    set_text_font(ORIGINAL_FONT);
});

/** What is written while `run` runs and these keys are typed. */
function texts(keys: readonly number[], run: () => void): string[] {
    host.attach(new Player(keys));
    return textsShownBy(run).map(({ text }) => text);
}
const without_option = (option: OptionId, run: () => void): void => {
    assert.equal(opt[option], false);
    run();
    setOption(option, true);
};

test("option: Market Rate says what the specialty costs", () => {
    be_in(port_named("Banda"));
    const specialty = market_buy_price(9), coral = market_buy_price(3);
    assert.notEqual(specialty, coral);
    const nutmeg = (): string => texts([ENTER], () => market_rate_show_category(0)).find((_, i, all) => all[i - 1]?.trim() === "Nutmeg")!;
    without_option("market_rate_specialty", () => assert.equal(Number(nutmeg()), coral));
    assert.equal(Number(nutmeg()), specialty);
});

test("option: only the hero's own Negotiation counts", () => {
    g.set_mate_roster(0, BOOKKEEPER);
    [person_ptr(BOOKKEEPER).post, person_ptr(BOOKKEEPER).skills] = [Post.bookkeeper, NEGOTIATION];
    person_ptr(HERO).skills = 0;
    be_in(49); // its specialty is Gold
    const price = market_buy_price(9);
    const gold_spent = (): number => {
        g.gold = 1_000_000;
        // two offers that are too low; then, if he isn't refused, which ship and how much; else Esc
        texts([...typed("1\r"), ENTER, ...typed("1\r"), ENTER, ENTER, ENTER, ENTER, ...typed("1\r"), ESC, ESC, ESC], () => market_buy_negotiate(9, g.cur_port_economy.specialty));
        return 1_000_000 - g.gold;
    };
    without_option("haggle_hero_skill", () => {
        const spent = gold_spent();
        assert.ok(spent > 0 && spent < price, `${spent}`);
    });
    assert.equal(gold_spent(), 0);
});

test("option: one key after the last text of a debt that is paid back", () => {
    const keys_taken = (): number => {
        [g.bank_hundreds, g.bank_remainder] = [-5, 0];
        const player = new Player([ENTER, ...typed(`${MOST}\r`), ENTER, ENTER, ENTER, ENTER]);
        host.attach(player);
        bank_cmd_repay();
        assert.equal(g.bank_hundreds, 0);
        return player.taken;
    };
    let before = 0;
    without_option("bank_repay_extra_key", () => {
        before = keys_taken();
    });
    assert.equal(keys_taken(), before - 1);
});

test("option: the Item Shop tells about its secret item when it has one", () => {
    const tells = (tick: number): boolean => {
        g.time_tick = tick;
        return texts([ESC], item_shop_main)[0]!.startsWith("For a limited time");
    };
    const when = (): number[] => [5, 6, 8, 9, 11, 12, 17, 18, 30].filter(tells);
    without_option("item_shop_night_greeting", () => assert.deepEqual(when(), [12, 17]));
    assert.deepEqual(when(), [6, 8]);
});

test("option: no next rank for a Duke", () => {
    const fame = fame_ptr(HERO);
    const ranks = (title: number): number[] => {
        [fame.title, fame.trade, fame.piracy, fame.adventure] = [title, 1, 45_000, 2];
        return texts([ENTER, ENTER, ENTER], fortune_cmd_career).filter((text) => text.startsWith("Lastly")).map((text) => Number(text.replace(/\D/g, "")));
    };
    fame.piracy = 45_000;
    without_option("fortune_duke_rank", () => assert.deepEqual(ranks(9), [63_332 - 45_000]));
    assert.deepEqual(ranks(9), []);
    fame.piracy = 45_000;
    assert.deepEqual(ranks(8), []); // enough: a king will send for him
});

test("trade, investments, the bank, items and gifts are reported", () => {
    const heard: Happening[] = [];
    setGameListener(({ time, ...event }) => heard.push(event as Happening));
    const port = port_named("Copenhagen");
    be_in(port);
    assert.equal(port_is_capital(), 0);
    const economy = g.cur_port_economy;
    const own = g.hero.nation_flags & 7;
    const play = (text: string, run: () => void): void => {
        host.attach(new Player([...typed(text), ...Array<number>(9).fill(ESC)]));
        run();
    };

    play("\r30\r", () => market_buy_transaction(13, 20));
    play(`\r\r${MOST}\r`, market_cmd_sell_goods);
    assert.deepEqual(heard.splice(0).map((event) => (event.kind === "goodsBought" || event.kind === "goodsSold" ? [event.kind, event.port, event.ship, event.goods, event.amount] : event)),
        [["goodsBought", port, 0, 13, 30], ["goodsSold", port, 0, 13, 30]]);

    for (let nation = 0; nation < NATION_NONE; nation++) {
        economy.set_support(nation, nation === own ? 74 : nation === (own + 1) % 6 ? 26 : 0);
    }
    port_ptr(port).flags = NATION_NONE;
    [economy.commerce, economy.commerce_invest] = [100, 0];
    play("300\r\r", market_cmd_invest);
    assert.deepEqual(heard.splice(0), [{ kind: "invested", port, building: Building.market, gold: 300, support: 77 },
        { kind: "portChangedHands", port, from: NATION_NONE, to: own }]);

    g.hero.nation_flags = NATION_NONE;
    play("300\r\r", market_cmd_invest);
    assert.deepEqual(heard.splice(0), [{ kind: "invested", port, building: Building.market, gold: 300, support: 0 }]);

    [g.gold, g.bank_hundreds, g.bank_remainder] = [5000, 0, 0];
    play("\r1200\r\r\r", bank_cmd_deposit);
    play(`\r${MOST}\r\r\r`, bank_cmd_withdraw);
    play("\r250\r\r\r", bank_cmd_borrow);
    play("\r50\r\r\r\r\r", bank_cmd_repay);
    assert.deepEqual(heard.splice(0).map((event) => ("balance" in event ? [event.kind, event.gold, event.balance] : event)),
        [["goldDeposited", 1200, 1200], ["goldWithdrawn", 1200, 0], ["goldBorrowed", 250, -250], ["debtRepaid", 50, -200]]);

    const item = 16; // Leather Armor
    economy.set_shop_items(0, item);
    play("\r\r", item_shop_cmd_buy);
    play("\r\r", item_shop_cmd_sell);
    const price = 100 * item_ptr(item).price_div100;
    assert.deepEqual(heard.splice(0), [{ kind: "itemBought", port, item, price }, { kind: "itemSold", port, item, price: price / 2 }]);

    g.gold = 5000;
    play(`${MOST}\r\r`, church_cmd_donate);
    g.gold = 5000;
    play("20\r\r", church_cmd_donate);
    assert.deepEqual(heard.splice(0), [{ kind: "donated", port, gold: 5000, luckier: true }, { kind: "donated", port, gold: 20, luckier: false }]);
});

test("in a narrow font the columns of Market Rate stay where they are", () => {
    const places = (): [string, number][] => {
        host.attach(new Player([ENTER]));
        return textsShownBy(() => market_rate_show_category(2)).filter(({ y }) => y >= 168 + 40).map(({ text, x }) => [text.trim(), x]);
    };
    const original = places();
    assert.equal(original.length, 7 * 3); // name, what the market asks, what it pays
    set_text_font(new PixelFont((code) => (code >= 0x20 && code < 0x80 ? { width: 5, rows: new Array<number>(16).fill(0b11110) } : undefined)));
    assert.deepEqual(places(), original);
});
