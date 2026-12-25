// The experiments for the Market (options market_purse, market_stock, market_two_levels; decomp repo, docs/port/trade_bot.md): what a player can do in Istanbul's Market with them, and what the month's end
// does. That nothing changes without them is what the comparison tests prove.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { play, type Script } from "../scripts/bot/game.ts";
import { Hands, MenuOf } from "../scripts/bot/hands.ts";
import { handle_interrupts } from "../scripts/bot/interrupts.ts";
import { START } from "../scripts/bot/make_start.ts";
import { buy, category_of, look, sell } from "../scripts/bot/market.ts";
import { type Limits, sizes_of } from "../scripts/bot/trader/settings.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, PortId } from "../src/game/gen/ids.ts";
import { game_init_runtime_state } from "../src/game/main_exe/core/newgame.ts";
import { fleet_ptr, port_economy_ptr, port_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { DEFAULT_SIZES, level_paid, market_month, market_sizes, purse_left } from "../src/game/main_exe/port/market_month.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { npc_home_turnaround } from "../src/game/main_exe/world/in_port.ts";
import { port_controller_rate_boost, port_monthly_economy } from "../src/game/main_exe/world/ports.ts";
import { setTextShown, textShown } from "../src/game/machine/text_trace.ts";
import type { u16, u32, u8 } from "../src/game/x86/int.ts";

const ISTANBUL: PortId = 2;
const OPTIONS: readonly OptionId[] = ["market_purse", "market_stock", "market_two_levels"];
afterEach(() => {
    OPTIONS.forEach((option) => setOption(option, false));
    Object.assign(market_sizes, DEFAULT_SIZES);
});

/** In Istanbul's Market, rich, with a big ship; Economy 100, all levels ordinary. */
function in_the_market(options: readonly OptionId[], limits: Partial<Limits>, script: (h: Hands) => Script): void {
    options.forEach((option) => setOption(option, true));
    Object.assign(market_sizes, sizes_of(limits));
    const h = new Hands(handle_interrupts);
    let is_done = false;
    play(readFileSync(START), (function* (): Script {
        yield* h.load();
        g.gold = 1_000_000 as u32;
        ship_ptr(ship_slot_ptr(0).ship).max_cargo = 5000 as u16;
        const economy = port_economy_ptr(ISTANBUL);
        economy.commerce = 100 as u16;
        for (let category = 0; category < 10; category++) {
            economy.set_price_index(category as u16, 50 as u8);
        }
        yield* h.enter(Building.market);
        yield* script(h);
        is_done = true;
    })());
    assert.ok(is_done);
}
const load = (place: number, goods: GoodsId, amount: number): void => {
    supply_ptr(0).set_cargo_goods(place as u16, goods);
    supply_ptr(0).set_cargo_qty(place as u16, amount as u16);
};
const asked_levels = (): number[] => Array.from({ length: 10 }, (_, category) => g.cur_port_economy.price_index(category as u16));
const paid_levels = (): number[] => Array.from({ length: 10 }, (_, category) => level_paid(g.cur_port_economy, category as u16));

/** All that is said from now on. */
function hears(): string[] {
    const heard: string[] = [], before = textShown;
    setTextShown((shown) => {
        heard.push(shown.text);
        before?.(shown);
    });
    return heard;
}

const SILK: GoodsId = 22, WINE: GoodsId = 15, IRON: GoodsId = 34;

test("the purse: the number pad goes up to what the Market can pay for, then the keeper says no; one category gets only its part", () => {
    in_the_market(["market_purse"], { purse: 200, one_kind: 0.25 }, function* (h) {
        load(0, SILK, 900);
        load(1, WINE, 900);
        const { pays } = look(), gold = g.gold, first = yield* sell(h, SILK, 0);
        assert.equal(first.amount, Math.floor(5000 / pays[SILK]!), "a quarter of 200 x 100");
        assert.equal(g.gold - gold, first.amount * pays[SILK]!);
        const left = 5000 - first.amount * pays[SILK]!, more = Math.floor(left / look().pays[SILK]!); // it pays less now
        assert.equal((yield* sell(h, SILK, 0)).amount, more);
        const heard = hears();
        assert.equal((yield* sell(h, SILK, 0)).amount, 0);
        assert.ok(heard.join(" ").includes("no gold left"), heard.join(" "));
        assert.ok(h.sees_menu(MenuOf.market));
        assert.ok((yield* sell(h, WINE, 0)).amount > 0, "another category");
        const before = g.gold;
        yield* buy(h, look().offers[0]!.goods, 0, 10);
        assert.ok(g.gold < before);
        assert.ok(purse_left(g.cur_port_economy, category_of(SILK) as u16) < look().pays[SILK]!, "what the hero buys doesn't fill it");
    });
});

test("the purse without a limit for one kind; the month's end fills it by the new Economy, and so does another game", () => {
    in_the_market(["market_purse"], { purse: 50, one_kind: 1 }, function* (h) {
        load(0, SILK, 900);
        const { pays } = look();
        assert.equal((yield* sell(h, SILK, 0)).amount, Math.floor(5000 / pays[SILK]!));
        yield* h.leave();
        const economy = port_economy_ptr(ISTANBUL), kind = category_of(SILK) as u16;
        assert.ok(purse_left(economy, kind) < 200);
        economy.commerce_invest = 3000 as u16;
        const state = market_month.save();
        port_monthly_economy();
        assert.equal(purse_left(economy, kind), 50 * 110);
        market_month.restore(state);
        assert.ok(purse_left(economy, kind) < 700);
        game_init_runtime_state();
        assert.equal(purse_left(economy, kind), 50 * 110);
    });
});

test("the stock: in pieces, or worth so much gold; what is sold out isn't in the table, until the next month", () => {
    in_the_market(["market_stock"], { stock: 0.5 }, function* (h) {
        const all = look().offers.length;
        for (const { goods } of look().offers.slice(0, 2)) {
            assert.equal((yield* buy(h, goods, 0, 20)).amount, 20);
            assert.equal((yield* buy(h, goods, 0)).amount, 30);
            assert.ok(!look().offers.some((offer) => offer.goods === goods));
        }
        assert.equal(look().offers.length, all - 2);
        const { goods } = look().offers[0]!;
        load(4, goods, 5);
        yield* sell(h, goods, 0, 5);
        assert.equal((yield* buy(h, goods, 0)).amount, 50, "what the hero sells doesn't fill it");
        port_monthly_economy();
        assert.equal(look().offers.length, all);
    });
    in_the_market(["market_stock"], { stock_in_gold: 20 }, function* (h) {
        for (const { goods, price } of look().offers.slice(0, 4)) {
            const base = price / 1.2, { amount } = yield* buy(h, goods, 0); // 20 % tax
            assert.ok(Math.abs(amount * base / 2000 - 1) < 0.1, `${amount} for ${price}`);
            break;
        }
    });
});

test("everything sold out: the keeper says so, and the menu is there again", () => {
    in_the_market(["market_stock"], { stock: 0.01 }, function* (h) {
        for (const { goods } of look().offers) {
            load(0, IRON, 0);
            supply_ptr(0).set_cargo_goods(0 as u16, 0xFF as GoodsId);
            assert.equal((yield* buy(h, goods, 0)).amount, 1);
        }
        assert.equal(look().offers.length, 0);
        const heard = hears();
        yield* h.choose(MenuOf.market, 0);
        yield* h.back_to(MenuOf.market);
        assert.ok(heard.join(" ").includes("Everything is sold out"), heard.join(" "));
    });
});

test("two levels: a purchase raises only what the Market asks, a sale lowers only what it pays, and the month's end moves both without another random number", () => {
    const after_month = (options: readonly OptionId[]): { asked: number[]; paid: number[]; random: number } => {
        let result = { asked: [] as number[], paid: [] as number[], random: 0 };
        in_the_market(options, {}, function* (h) {
            load(0, SILK, 900);
            const paid = paid_levels();
            yield* buy(h, look().offers[0]!.goods, 0, 200);
            if (options.length > 0) {
                assert.deepEqual(paid_levels(), paid);
                assert.notDeepEqual(asked_levels(), paid);
                const asked = asked_levels();
                yield* sell(h, SILK, 0);
                assert.deepEqual(asked_levels(), asked);
                assert.ok(paid_levels()[category_of(SILK)]! < 45);
            }
            const [asked, sold] = [asked_levels(), paid_levels()];
            g.rand_state = 77 as u32;
            port_monthly_economy();
            asked_levels().forEach((level, i) => assert.ok(level === asked[i]! + (asked[i]! <= 50 ? 1 : -1) * Math.abs(level - asked[i]!) && level !== asked[i]));
            paid_levels().forEach((level, i) => assert.equal(Math.abs(level - sold[i]!), Math.abs(asked_levels()[i]! - asked[i]!), "by the same number"));
            result = { asked: asked_levels(), paid: paid_levels(), random: g.rand_state };
        });
        return result;
    };
    const one = after_month([]), two = after_month(["market_two_levels"]);
    assert.deepEqual(one.asked, one.paid);
    assert.deepEqual([two.asked, two.random], [one.asked, one.random]);
});

test("two levels: they are kept in a snapshot and forgotten in another game; a colony that has grown up raises both, a merchant fleet at home lowers what is paid", () => {
    in_the_market(["market_two_levels"], {}, function* (h) {
        load(0, SILK, 900);
        yield* sell(h, SILK, 0);
        yield* h.leave();
        const economy = port_economy_ptr(ISTANBUL), kind = category_of(SILK) as u16, low = level_paid(economy, kind), state = market_month.save();
        assert.deepEqual([low < 45, economy.price_index(kind)], [true, 50]);
        port_controller_rate_boost(port_ptr(ISTANBUL), economy);
        const rise = economy.price_index(kind) - 50, risen = level_paid(economy, kind) - low;
        assert.deepEqual([rise >= 10 && rise <= 14, risen], [true, rise]);
        market_month.restore(state);
        assert.equal(level_paid(economy, kind), low);

        const asked = economy.price_index(kind), fleet = fleet_ptr(10);
        g.port_fleet = fleet;
        Object.assign(fleet, { days: 0, target: ISTANBUL, cargo_goods: SILK });
        npc_home_turnaround();
        assert.equal(economy.price_index(kind), asked);
        assert.ok(low - level_paid(economy, kind) >= 2 && low - level_paid(economy, kind) <= 4);

        game_init_runtime_state();
        assert.equal(level_paid(economy, kind), economy.price_index(kind));
    });
});
