// Option `buy_goods_advance`: what the head trader in the Market pays in advance for the Guild's job to buy goods. The original's part was seen in its own interpreter, 60 times
// for each rank band (decomp repo, docs/port/options.md).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, PortId } from "../src/game/gen/ids.ts";
import { LOG_SIZE } from "../src/game/gen/limits.ts";
import type { RegionPrices } from "../src/game/gen/types.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { host } from "../src/game/machine/host.ts";
import { ram } from "../src/game/machine/mem.ts";
import { textsShownBy } from "../src/game/machine/text_trace.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { port_economy_ptr, region_prices_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { Job, job, Var } from "../src/game/main_exe/port/job.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { snr_dispatch_shared } from "../src/game/main_exe/story/stories.ts";
import { ui_set_default_bar_colors } from "../src/game/main_exe/ui/bars.ts";
import type { u16 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

afterEach(() => setOption("buy_goods_advance", false));

const LISBON = 0, PORTS = 42, ENTER = 0x1C0D, PURSE = 5000, MOST_LOTS = 250;
/** By rank band: what the goods are to cost, and the first and the number of the goods from which one is drawn. */
const BANDS = [{ cost: 1000, first: 32, kinds: 6 }, { cost: 5000, first: 26, kinds: 6 }, { cost: 20_000, first: 0, kinds: 10 }] as const;

/** A new game with a ship that has room for everything, in this port's Market, whose head trader waits for the hero. */
function sent_to_market(port: number, band: number): void {
    startGame();
    host.attach(new Player([]));
    ui_set_default_bar_colors();
    newgame_init();
    g.options &= ~1; // no animations
    snr_open_files();
    ram.write(mem_get_seg(g.log_buffer_handle) << 4, new Uint8Array(LOG_SIZE).fill(0xFF));
    Object.assign(ship_slot_ptr(0), { sailors: 20, durability: 60, max_durability: 60, ship: 0, status: 0x10 });
    ship_ptr(0).max_cargo = 400;
    Object.assign(g.date, { year: 21, month: 4, day: 10 });
    g.gold = PURSE;
    g.cur_port = port;
    g.snr_shared.section = Job.buy_goods;
    g.snr_shared.subsection = 0;
    g.set_snr_shared_vars(Var.kind, Job.buy_goods);
    g.set_snr_shared_vars(Var.port, port as u16);
    g.set_snr_shared_vars(Var.overseas, band as u16); // in this section the rank band
}
/** Into the Market, with YES to every question. */
function sees_trader(): string {
    host.attach(new Player(Array<number>(60).fill(ENTER)));
    return textsShownBy(() => snr_dispatch_shared(g.cur_port, Building.market)).map(({ text }) => text).join(" ");
}
const advance = (): u16 => g.snr_shared_vars(Var.advance);
const payment = (): u16 => g.snr_shared_vars(Var.payment);

/** The head trader's offer, without the option and with it. `prepare`: before he is asked. */
function offers(port: number, band: number, prepare = (): void => undefined): { goods: number; lots: number; advance: number; payment: number }[] {
    return [false, true].map((option) => {
        sent_to_market(port, band);
        prepare();
        setOption("buy_goods_advance", option);
        const says = sees_trader();
        assert.ok(says.includes(`Your payment would be ${payment()} gold`), says);
        assert.equal(g.gold, PURSE + advance(), "he gets it at once");
        return { goods: job.subject, lots: job.amount, advance: advance(), payment: payment() };
    });
}
const prices_in = (port: number): RegionPrices => region_prices_ptr(port_economy_ptr(port as PortId).price_zone);

test("in every port and rank band: 10,000 in the original, with the option what the goods cost, at most 10,000", () => {
    for (let port = 0; port < PORTS; port++) {
        for (const [band, { cost, first, kinds }] of BANDS.entries()) {
            const seen = offers(port, band);
            const { goods, lots } = seen[0]!;
            assert.ok(goods >= first && goods < first + kinds);
            assert.equal(lots, Math.min(Math.floor(cost / prices_in(port).sell_base(goods as GoodsId)), MOST_LOTS));
            const right = Math.min(cost, 10_000);
            assert.deepEqual(seen, [{ goods, lots, advance: 10_000, payment: cost + 10_000 }, { goods, lots, advance: right, payment: cost + right }], `port ${port}, band ${band}`);
        }
    }
});

test("goods so cheap that 250 lots cost less than the job is about: he gives what those cost", () => {
    for (const [price, advances] of [[5, [1000, 1300, 1300]], [39, [1000, 5000, 9800]], [40, [1000, 5000, 10_000]], [41, [1000, 5000, 10_000]]] as const) {
        const got = BANDS.map(({ cost, first, kinds }, band) => {
            const [original, fixed] = offers(LISBON, band, () => {
                for (let goods = first as number; goods < first + kinds; goods++) {
                    prices_in(LISBON).set_sell_base(goods as GoodsId, price as u16);
                }
            });
            assert.deepEqual([original!.advance, original!.payment, fixed!.payment], [10_000, cost + 10_000, cost + fixed!.advance]);
            return fixed!.advance;
        });
        assert.deepEqual(got, advances, `${price} gold for a lot`);
    }
});

/** The hero has all the goods on board and brings them. Returns how much gold he has got in all. */
function brings_goods(): number {
    supply_ptr(0).set_cargo_goods(0, job.subject as GoodsId);
    supply_ptr(0).set_cargo_qty(0, job.amount as u16);
    assert.match(sees_trader(), /Here's the reward I promised/);
    assert.equal(job.chapter, Job.none);
    return g.gold - PURSE;
}

test("a whole job brings 21,000, 25,000 and 40,000 gold in the original, with the option 3,000, 15,000 and 40,000", () => {
    for (const [option, totals] of [[false, [21_000, 25_000, 40_000]], [true, [3000, 15_000, 40_000]]] as const) {
        const got = BANDS.map((_, band) => {
            sent_to_market(LISBON, band);
            setOption("buy_goods_advance", option);
            sees_trader();
            return brings_goods();
        });
        assert.deepEqual(got, totals);
    }
});

test("a job that the hero has agreed to keeps its terms when the option is switched", () => {
    for (const [before, total] of [[false, 21_000], [true, 3000]] as const) {
        sent_to_market(LISBON, 0);
        setOption("buy_goods_advance", before);
        sees_trader();
        setOption("buy_goods_advance", !before);
        assert.equal(brings_goods(), total);
    }
});
