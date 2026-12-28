// Option `transport_given_up` (decomp repo, docs/port/more_fixes.md): the goods of the original's Transport Goods that never arrive have to be paid.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import type { Hands } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, PortId } from "../src/game/gen/ids.ts";
import { CARGO_PLACES, ID_NONE } from "../src/game/gen/limits.ts";
import { fame_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import type { OptionId } from "../src/game/main_exe/options.ts";
import { bank_balance, set_bank_balance } from "../src/game/main_exe/port/bank.ts";
import { day_in_months, Job, job } from "../src/game/main_exe/port/job.ts";
import { goods_on_board } from "../src/game/main_exe/port/ships.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { price_of_lost_lot } from "../src/game/main_exe/port/transport_offers.ts";
import { paid_here } from "../src/game/main_exe/port/transports.ts";
import { s32, u16, u32, u8 } from "../src/game/x86/int.ts";
import { agree, game, listen, move_to, options_off, port_name } from "./bot_game.ts";
import { given_up, GUILD_MENU, has_offers, into_guild, JOB_ASSIGNMENT, NOON, too_late } from "./guild_game.ts";

afterEach(options_off);

const OFF: readonly OptionId[] = [], ON: readonly OptionId[] = ["transport_given_up"];
const YES = true, NO = false, FAME = 1000, GOLD = 200_000;
const GOES_ON = 1; // the part of the job after the goods have been loaded
const goods = (): GoodsId => u8(job.subject);
const fame = (): number => fame_ptr(g.hero_id).trade;
const is_over = (): boolean => job.chapter === 0;
/** What a lot costs in the port where he is. */
const price = (): number => Math.max(price_of_lost_lot(goods(), u8(job.port), u8(job.target)), paid_here(goods()));

/** Goes into the Market of this port and gives these answers. Returns what is said there; the hero is in the street then. */
function* market(h: Hands, port: PortId, ...answers: readonly boolean[]): Script<string> {
    yield* h.leave();
    move_to(port);
    g.time_tick = u8(NOON);
    agree(...answers, NO);
    const hears = listen();
    yield* h.enter(Building.market);
    const says = hears();
    agree(NO);
    yield* h.leave();
    return says;
}
/** Takes such a job in the Guild and gets the goods: they are on board, and nothing else. */
function* has_goods_loaded(h: Hands): Script {
    for (let i = 0; i < CARGO_PLACES; i++) {
        supply_ptr(0).set_cargo_goods(i, ID_NONE);
        supply_ptr(0).set_cargo_qty(i, u16(0));
    }
    ship_ptr(ship_slot_ptr(0).ship).max_cargo = u16(1000);
    yield* into_guild(h);
    has_offers([Job.transport - 1, Job.transport - 1, Job.transport - 1]);
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    yield* h.answer({ item: 0 });
    yield* h.until(() => h.sees_yes_no);
    yield* h.say(YES);
    yield* market(h, u8(job.port), YES);
    assert.deepEqual([job.chapter, g.snr_shared.subsection, goods_on_board(goods())], [Job.transport, GOES_ON, job.amount]);
    assert.ok(job.amount >= 50 && job.amount <= 140);
    fame_ptr(g.hero_id).trade = u16(FAME);
    g.gold = u32(GOLD);
}
const is_too_late = (): void => job.set({ deadline: u16(day_in_months(0) - 1) });

for (const [name, options] of [["off", OFF], ["on", ON]] as const) {
    test(`option transport_given_up ${name}: given up in either Market`, () => {
        for (const where of ["port", "target"] as const) {
            game(options, function* (h) {
                yield* has_goods_loaded(h);
                const lots = job.amount, port: PortId = u8(job[where]);
                if (where === "target") {
                    supply_ptr(0).set_cargo_qty(0, u16(0)); // all sold
                }
                assert.doesNotMatch(yield* market(h, port, NO), /have to pay/);
                assert.deepEqual([job.chapter, g.gold, fame()], [Job.transport, GOLD, FAME], "NO: it goes on");
                const kept = goods_on_board(goods());
                if (options === OFF) {
                    assert.doesNotMatch(yield* market(h, port, YES), /pay/);
                    assert.deepEqual([is_over(), g.gold, fame(), goods_on_board(goods())], [true, GOLD, given_up(FAME), kept], "for nothing");
                    return;
                }
                const cost = lots * price(), question = new RegExp(`If you give up now, you have to pay ${cost} gold for ${lots} missing lots. Are you giving up`);
                assert.match(yield* market(h, port, YES, NO), question);
                assert.deepEqual([job.chapter, g.snr_shared.subsection, job.amount, g.gold, fame()], [Job.transport, GOES_ON, lots, GOLD, FAME], "the second NO: it goes on, too");
                assert.match(yield* market(h, port, YES, YES), question);
                assert.deepEqual([is_over(), g.gold, fame(), goods_on_board(goods())], [true, GOLD - cost, given_up(FAME), kept], "they are his now");
            });
        }
    });

    test(`option transport_given_up ${name}: too late`, () => {
        for (const where of ["port", "target"] as const) {
            game(options, function* (h) {
                yield* has_goods_loaded(h);
                const lots = job.amount, port: PortId = u8(job[where]), target = port_name(u8(job.target));
                is_too_late();
                const says = yield* market(h, port);
                assert.match(says, /deadline/);
                const cost = options === OFF ? 0 : lots * price();
                assert.equal(says.includes(`Our goods never arrived in ${target}. They are yours now. You have to pay ${cost} gold for ${lots} lots.`), options === ON, says);
                // the script takes fame only in the port where the goods were to go
                assert.deepEqual([is_over(), g.gold, fame(), goods_on_board(goods())], [true, GOLD - cost, where === "target" ? too_late(FAME) : FAME, lots]);
            });
        }
    });

    test(`option transport_given_up ${name}: brought in time, all or a part`, () => {
        game(options, function* (h) {
            yield* has_goods_loaded(h);
            const lots = job.amount, port: PortId = u8(job.port), target: PortId = u8(job.target), payment = g.snr_shared_vars(21); // as the script counts it
            supply_ptr(0).set_cargo_qty(0, u16(30));
            assert.match(yield* market(h, target), new RegExp(`still need ${lots - 30} more`));
            assert.deepEqual([job.amount, g.gold], [lots - 30, GOLD]);
            if (options === ON) {
                assert.match(yield* market(h, target, YES, NO), new RegExp(`pay ${(lots - 30) * price()} gold for ${lots - 30} missing lots`), "only the rest");
            }
            supply_ptr(0).set_cargo_goods(0, goods());
            supply_ptr(0).set_cargo_qty(0, u16(lots - 30));
            assert.match(yield* market(h, target), /collect your payment/);
            assert.equal(is_over(), false);
            assert.match(yield* market(h, port), /Here's your payment/);
            assert.deepEqual([is_over(), g.gold], [true, GOLD + payment]);
        });
    });
}

test("option transport_given_up: without enough gold his account pays, and then the bank lends him the rest", () => {
    for (const [balance, says_so] of [[1_000_000, /from your account/], [0, /The bank will lend you the rest/]] as const) {
        game(ON, function* (h) {
            yield* has_goods_loaded(h);
            const cost = job.amount * price();
            g.gold = u32(100);
            set_bank_balance(s32(balance));
            is_too_late();
            assert.match(yield* market(h, u8(job.port)), says_so);
            assert.deepEqual([is_over(), g.gold, bank_balance()], [true, 0, balance - (cost - 100)]);
        });
    }
});

test("option transport_given_up: Buy Goods for the same Market, given up, costs nothing more", () => {
    game(ON, function* (h) {
        yield* has_goods_loaded(h);
        const port: PortId = u8(job.port);
        g.snr_shared.section = Job.buy_goods; // a job of another kind with the same numbers
        supply_ptr(0).set_cargo_qty(0, u16(0));
        const says = yield* market(h, port, YES);
        assert.doesNotMatch(says, /missing lot|have to pay/);
        assert.deepEqual([is_over(), g.gold], [true, GOLD]);
    });
});
