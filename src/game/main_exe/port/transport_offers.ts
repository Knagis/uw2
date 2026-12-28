// The goods that the Guild wants to have taken to another port with the option `guild_jobs` (decomp repo, docs/port/guild_transport.md): which goods, how many, where to, and what the
// hero gets for it. Numbers only, as in job_offers.ts; what is said about them is in transports.ts.
import { g } from "../../gen/globals.ts";
import type { GoodsId, PortId } from "../../gen/ids.ts";
import { GOODS_COUNT } from "../../gen/limits.ts";
import { uint_max } from "../../kl/math.ts";
import { s32, u16 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { port_economy_ptr } from "../core/tables.ts";
import { affordable, dice, drawn_target, fame_for_load, fleet_room, months_there, percent_of_room, pieces_for, usual_price } from "./job_offers.ts";
import { base_price_in, CELLS_A_DAY } from "./sellers.ts";

/** Goods of this port that can be sent to another one. */
export interface Cargo {
    readonly goods: GoodsId;
    /** What each lot costs that gets lost: the usual price here or there, whichever is higher. */
    readonly price: u16;
}

/** The usual price of these goods in one of the two ports, whichever is higher. */
export function price_of_lost_lot(goods: GoodsId, from: PortId, to: PortId): u16 {
    const usual = (port: PortId): u16 => uint_max(base_price_in(port, goods) ?? 0, usual_price(goods, port_economy_ptr(port)));
    return uint_max(usual(from), usual(to));
}

/** What this port sells now and the target doesn't, if it fetches more there than it costs here. If there is no such thing, anything that this port sells. */
export function goods_for(target: PortId): readonly Cargo[] {
    const worth_it: Cargo[] = [], all: Cargo[] = [];
    for (let goods: GoodsId = 0; goods < GOODS_COUNT; goods++) {
        const here = base_price_in(g.cur_port, goods), there = base_price_in(target, goods), paid_there = usual_price(goods, port_economy_ptr(target));
        if (here === undefined) {
            continue;
        }
        const cargo = { goods, price: price_of_lost_lot(goods, g.cur_port, target) };
        all.push(cargo);
        if (there === undefined && paid_there > here) {
            worth_it.push(cargo);
        }
    }
    return worth_it.length > 0 ? worth_it : all;
}

/** For each level, from 1 on: gold for each lot and each day of the way there, and trade fame. */
const GOLD_A_DAY: readonly u16[] = [3, 5, 5, 5, 5], FAME: readonly u16[] = [100, 200, 350, 600, 1000];
const LEAST_PAYMENT: s32 = 5000;

/** So many of all lots, as a part of the payment for all; down to a round number. */
export const share_of = (payment: s32, part: u16, lots: u16): s32 => lmul(ldiv(lmul(ldiv(payment, 100), part), lots), 100);
/** The payment if the ships have only room for so many of the lots. */
export const payment_for_fewer = (payment: s32, fewer: u16, lots: u16): s32 => s32(Math.max(LEAST_PAYMENT, share_of(payment, fewer, lots)));

/** What the hero agrees to. */
export interface TransportTerms {
    readonly months: u16;
    readonly payment: s32;
    /** Trade fame. */
    readonly fame: u16;
}
/** Trade fame for so many lots, for a job of this level. */
export const fame_for_lots = (level: u16, lots: u16): u16 => fame_for_load(level, lots, FAME);
/** What so many lots bring on a way of this length, for a job of this level. `pieces`: how many there would be if the goods weren't so dear; the fame goes by them. */
export const transport_terms = (lots: u16, way: u16, level: u16, pieces = lots): TransportTerms => ({
    months: months_there(way),
    payment: s32(Math.max(LEAST_PAYMENT, lmul(ldiv(lmul(lmul(lots, way), GOLD_A_DAY[level - 1]!), 100 * CELLS_A_DAY), 100))),
    fame: fame_for_lots(level, pieces),
});

/** Goods to take to another port. */
export interface Transport extends TransportTerms, Cargo {
    readonly target: PortId;
    readonly lots: u16;
    /** The level for what it brings. */
    readonly level: u16;
}
/**
 * The transport that this line of the list stands for: to a port as a letter's, not to one of `others`; how many lots goes by the room of the fleet and the level, as for goods to buy. Undefined: there is
 * no other port, or nothing is sold here.
 */
export function drawn_transport(seed: u16, ways: readonly u16[], others: readonly PortId[]): Transport | undefined {
    const random = dice(seed), drawn = drawn_target(random, ways, others), cargoes = drawn ? goods_for(drawn.target) : [];
    if (!drawn || cargoes.length === 0) {
        return undefined;
    }
    const { target, paid } = drawn, cargo = cargoes[random(u16(cargoes.length))]!;
    const pieces = pieces_for(paid, percent_of_room(fleet_room().ships, random)), lots = affordable(pieces, cargo.price);
    return { target, ...cargo, lots, level: paid, ...transport_terms(lots, ways[target]!, paid, pieces) };
}
