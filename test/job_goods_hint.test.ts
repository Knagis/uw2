// Option `job_goods_hint` (decomp repo, docs/port/guild_goods.md): the keeper of a Market says where to buy what the hero has to bring somebody.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import type { Hands } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, PortId } from "../src/game/gen/ids.ts";
import { GOODS_COUNT, PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { port_economy_ptr, port_ptr, region_prices_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { Job } from "../src/game/main_exe/port/job.ts";
import { base_price_in, nearest_seller } from "../src/game/main_exe/port/sellers.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, goods_called, goods_name, listen, move_to, options_off, port_called, port_name } from "./bot_game.ts";

const KNOWN = 0x10, HIDDEN = 0x20, VISITED = 0x40; // port_t.flags
const LISBON: PortId = 0;
afterEach(options_off);

/** The hero has to bring 100 of these goods to somebody in Lisbon. */
function has_job(name: string, chapter: number = Job.buy_goods, part = 1): void {
    [g.snr_shared.section, g.snr_shared.subsection] = [chapter as u8, part as u8];
    for (const [variable, value] of [[6, chapter], [16, LISBON], [18, goods_called(name)], [19, 100]] as const) {
        g.set_snr_shared_vars(variable as u16, value as u16);
    }
}
/** What the keeper says when the hero comes in, before the panels are drawn again. */
function* greeting(h: Hands): Script<string> {
    const hears = listen();
    assert.ok(yield* h.enter(Building.market));
    const words = hears().replace(/.*How may I help you\?/, "").replace(/ 1522 .*/, "").trim();
    yield* h.leave();
    return words;
}
function flag(port: string, bit: number, on: boolean): void {
    const record = port_ptr(port_called(port));
    record.flags = (on ? record.flags | bit : record.flags & ~bit) as u8;
}
const hint = (script: (h: Hands) => Script): Uint8Array => game(["job_goods_hint"], script);

test("a port near by with the goods, if the hero has been there, or else only the part of the world", () => {
    hint(function* (h) {
        has_job("Silk Cloth");
        flag("Pisa", KNOWN | VISITED, true);
        assert.equal(yield* greeting(h), "Looking for Silk Cloth? You'll find some in Pisa.");
        flag("Pisa", VISITED, false);
        assert.equal(yield* greeting(h), "Looking for Silk Cloth? I've heard there is some in the Mediterranean.", "he has seen it, but he hasn't been there");
        flag("Pisa", KNOWN, false);
        assert.equal(yield* greeting(h), "Looking for Silk Cloth? I've heard there is some in the Mediterranean.");
        has_job("Carpet");
        assert.equal(yield* greeting(h), "Looking for Carpet? You can buy some right here.");
    });
});

test("a nearer port in which he hasn't been doesn't take the place of one that he knows", () => {
    hint(function* (h) {
        const all = Array.from({ length: PORT_SUPPLY_FIRST }, (_, port) => port as PortId), ways = ways_to_ports();
        const near_sellers = (goods: GoodsId): PortId[] => all.filter((port) => base_price_in(port, goods) !== undefined && ways[port]! <= 70).toSorted((a, b) => ways[a]! - ways[b]!);
        const goods = Array.from({ length: GOODS_COUNT }, (_, id) => id as GoodsId).find((id) => {
            const [first, second] = near_sellers(id);
            return first !== undefined && second !== undefined && first !== g.cur_port && ways[first]! < ways[second]!;
        })!;
        const sellers = near_sellers(goods), name = goods_name(goods);
        has_job(name);
        all.forEach((port) => flag(port_name(port), VISITED, false));
        flag(port_name(sellers[1]!), VISITED, true);
        assert.equal(yield* greeting(h), `Looking for ${name}? You'll find some in ${port_name(sellers[1]!)}.`);
        flag(port_name(sellers[0]!), VISITED, true);
        assert.equal(yield* greeting(h), `Looking for ${name}? You'll find some in ${port_name(sellers[0]!)}.`);
    });
});

test("farther than a week only the part of the world", () => {
    hint(function* (h) {
        for (const [goods, region] of [["Silk", "the Far East"], ["Ivory", "West Africa"], ["Iron Ore", "Northern Europe"], ["Pepper", "India"]] as const) {
            has_job(goods);
            assert.equal(yield* greeting(h), `Looking for ${goods}? I've heard there is some in ${region}.`);
        }
    });
});

test("the port itself up to 70 cells of the chart, seven days", () => {
    hint(function* (h) {
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            port_ptr(port).flags |= VISITED;
        }
        const lisbon = g.cur_port, found: { from: PortId; goods: GoodsId; seller: PortId; way: number }[] = [];
        for (let from: PortId = 0; from < 42; from++) {
            move_to(from);
            const ways = ways_to_ports();
            for (let goods: GoodsId = 0; goods < GOODS_COUNT; goods++) {
                const seller = nearest_seller(goods, ways);
                if (seller) {
                    found.push({ from, goods, seller: seller.port, way: seller.way });
                }
            }
        }
        move_to(lisbon);
        found.sort((a, b) => a.way - b.way);
        const last = found.findLast(({ way }) => way <= 70)!, first = found.find(({ way }) => way > 70)!;
        assert.deepEqual([last.way, first.way], [70, 71]);
        for (const [{ from, goods, seller }, names_port] of [[last, true], [first, false]] as const) {
            move_to(from);
            g.time_tick = 36 as u8;
            has_job(goods_name(goods));
            assert.equal((yield* greeting(h)).includes(` in ${port_name(seller)}`), names_port, `${port_name(from)}, ${goods_name(goods)}`);
        }
    });
});

test("only while he still needs some: after he has agreed, until enough is on board, and only for a job with goods", () => {
    hint(function* (h) {
        has_job("Pepper", Job.buy_goods, 0);
        assert.equal(yield* greeting(h), "", "the head trader hasn't asked him yet");
        has_job("Pepper", Job.letter);
        assert.equal(yield* greeting(h), "");
        has_job("Pepper");
        supply_ptr(0).set_cargo_goods(0, goods_called("Pepper") as GoodsId);
        supply_ptr(0).set_cargo_qty(0, 99 as u16);
        assert.match(yield* greeting(h), /India/);
        supply_ptr(0).set_cargo_qty(0, 100 as u16);
        assert.equal(yield* greeting(h), "");
    });
});

test("the ruler's goods, too", () => {
    hint(function* (h) {
        move_to(port_called("Athens")); // in the capital, where Ali's ruler is, the Market is closed meanwhile
        has_job("Pepper", Job.royal_trade, 1);
        assert.equal(yield* greeting(h), "", "he is still asking");
        has_job("Pepper", Job.royal_trade, 2);
        assert.match(yield* greeting(h), /Looking for Pepper\? I've heard there is some in India\./);
    });
});

test("without the option the keeper only greets", () => {
    game([], function* (h) {
        has_job("Pepper");
        assert.equal(yield* greeting(h), "");
    });
});

test("who sells goods: by the Economy of now, not a specialty that is sold out, and no port that the story hides", () => {
    game([], function* () {
        const silk_cloth = goods_called("Silk Cloth") as GoodsId, pisa = port_called("Pisa"), economy = port_economy_ptr(pisa);
        assert.equal(base_price_in(pisa, silk_cloth), economy.specialty_price);
        economy.commerce = (economy.specialty_need * 10 - 1) as u16;
        assert.equal(base_price_in(pisa, silk_cloth), undefined);
        economy.commerce = (economy.specialty_need * 10) as u16;
        const category = Array.from({ length: 10 }, (_, i) => i).find((i) => g.goods_category_bounds(i as u16) > silk_cloth)! as u16;
        economy.set_price_index(category, 90 as u8);
        assert.equal(base_price_in(pisa, silk_cloth), undefined);
        economy.set_price_index(category, 89 as u8);
        assert.equal(base_price_in(pisa, silk_cloth), economy.specialty_price);

        const clove = goods_called("Clove") as GoodsId, calicut = port_called("Calicut"), region = region_prices_ptr(port_economy_ptr(calicut).price_zone);
        const place = Array.from({ length: 9 }, (_, i) => i).find((i) => region.goods(i as u16) === clove)! as u16;
        const needed = region.commerce_need(place) * 10, { commerce } = port_economy_ptr(calicut);
        port_economy_ptr(calicut).commerce = (needed - 1) as u16;
        assert.equal(base_price_in(calicut, clove), undefined);
        port_economy_ptr(calicut).commerce = needed as u16;
        assert.equal(base_price_in(calicut, clove), region.buy_base(place));
        port_economy_ptr(calicut).commerce = commerce;
        const ways = ways_to_ports(), nearest = nearest_seller(clove, ways)!;
        assert.equal(port_name(nearest.port), "Calicut");
        flag("Calicut", HIDDEN, true);
        const next = nearest_seller(clove, ways)!;
        assert.ok(next.port !== calicut && next.way >= nearest.way);
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            assert.ok(port === calicut || port === next.port || base_price_in(port, clove) === undefined || ways[port]! >= next.way, port_name(port));
        }
        move_to(port_called("Goa"));
        assert.deepEqual(nearest_seller(clove, ways_to_ports()), { port: port_called("Goa"), way: 0, price: base_price_in(port_called("Goa"), clove) });
    });
});
