// What the Guild offers with the option `guild_jobs` (decomp repo, docs/port/guild_goods.md): goods and letters, in debt_offers.ts debts, in transport_offers.ts goods to take somewhere and in pirate_offers.ts pirates, that go the farther the more
// trade fame or the higher a title the hero has, and the richer the port is. Everything is worked out from the game's tables when the player looks at the list of jobs, with random numbers of its own.
import { g } from "../../gen/globals.ts";
import type { GoodsId, PortId } from "../../gen/ids.ts";
import { FLEET_SHIPS, GOODS_COUNT, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import type { PortEconomy } from "../../gen/types.ts";
import { uint_max, uint_min } from "../../kl/math.ts";
import { DAYS_THERE, ECONOMY_A_LEVEL, FULL_FAME_FROM, ONE_OFFER_IN, STEPS } from "../../shared/rules.ts";
import { mul16, s16, s32, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { is_hidden } from "../core/hidden_ports.ts";
import { fame_ptr, port_economy_ptr, region_prices_ptr, ship_ptr, ship_slot_ptr } from "../core/tables.ts";
import { NO_WAY } from "../world/sea_distance.ts";
import { port_is_capital } from "./controller.ts";
import { base_price_in, CELLS_A_DAY, nearest_seller, type Seller } from "./sellers.ts";
import { is_ship } from "./ships.ts";

/** Ports 0 to 41 are in Europe, Africa and the Middle East, as far as the Mediterranean. */
export const EUROPEAN_PORTS = 42;

// ------------------------------------------------------------ random numbers
/** Gives a number from 0 to bound - 1. */
export type Dice = (bound: u16) => u16;
/**
 * The random numbers of one line of the Guild's list: from the same seed always the same, so the hero can ask again. By the rule of the stories (snr_random), but from the upper bits: with the
 * lower ones, the second number would be even or odd as the first one is.
 */
export function dice(seed: u16): Dice {
    let state = u32(s16(seed) << 8);
    return (bound) => {
        state = u32(lmul(state, 0x5D588B65) + 1);
        return urem16((state >>> 16) & 0x7FFF, bound);
    };
}

// ------------------------------------------------------------ levels
/** The levels of the jobs, 1 to 5. */
export const LEVELS = 5;

/** The level for so much fame. */
export const level_of_fame = (fame: u16): u16 => u16(STEPS.filter((step) => fame >= step.fame).length);
/** The hero's own level: by his trade fame, or by his title if that is more. */
export function hero_level(): u16 {
    const { trade, title } = fame_ptr(g.hero_id);
    return u16(STEPS.filter((step) => trade >= step.fame || title >= step.title).length);
}

/** The highest level of the jobs that this port can pay for; in a capital all. */
export const port_level = (): u16 => port_is_capital() !== 0 ? LEVELS : uint_min(LEVELS, u16(udiv16(g.cur_port_economy.commerce, ECONOMY_A_LEVEL) + 1));

/** The level for an offer: the hero's, as far as the port goes. One time in ten it is the next one up if the port allows it, one time in ten any lower one. `of_hero`: if it doesn't go by trade. */
export function drawn_level(random: Dice, of_hero = hero_level()): u16 {
    const most = port_level(), own = uint_min(of_hero, most), chance = random(ONE_OFFER_IN);
    if (chance === 0 && own < most) {
        return u16(own + 1);
    }
    return chance === 1 && own > 1 ? u16(random(u16(own - 1)) + 1) : own;
}

/** The nearest lower level for which there is something, or else the nearest higher one that the port allows. Undefined: there is none. */
export function level_with_something(level: u16, is_there: (level: u16) => boolean): u16 | undefined {
    for (let lower = level; lower > 0; lower--) {
        if (is_there(lower)) {
            return lower;
        }
    }
    for (let higher = level; higher <= port_level(); higher++) {
        if (is_there(higher)) {
            return higher;
        }
    }
    return undefined;
}

/** So far, in cells of the chart, the jobs of levels 1 to 4 go: half a day more, because days are rounded. */
const FARTHEST: readonly u16[] = DAYS_THERE.map((days) => u16(mul16(days, CELLS_A_DAY) + 5));
/** The level for a voyage of this length. */
export function level_of_way(way: u16): u16 {
    const at = FARTHEST.findIndex((farthest) => way < farthest);
    return u16(at === -1 ? LEVELS : at + 1);
}

// ------------------------------------------------------------ goods
/** What the head trader wants to have, and where the nearest port is that sells it. */
export interface Wanted {
    readonly goods: GoodsId;
    readonly seller: Seller;
    readonly level: u16;
}

/** Goods that cost so much or more are nothing for a beginner ... */
const DEAR = 100;
/** ... and not worth a job if they are sold less than six days away. */
const NOT_NEAR = 6 * CELLS_A_DAY;

/** The level of a job to fetch these goods. Undefined: nobody needs help with that. */
function level_of_goods({ port, way, price }: Seller): u16 | undefined {
    const level = level_of_way(way);
    if (price >= DEAR && way < NOT_NEAR) {
        return undefined;
    }
    const is_from_overseas = g.cur_port < EUROPEAN_PORTS && port >= EUROPEAN_PORTS;
    return uint_max(level, is_from_overseas && level > 1 ? 3 : price >= DEAR ? 2 : 1);
}

/** What the Market of a port, usually this one, pays for the goods when prices are as usual; for its own specialty only half. */
export function usual_price(goods: GoodsId, port: PortEconomy = g.cur_port_economy): u16 {
    return port.specialty === goods ? u16(port.specialty_price >> 1) : region_prices_ptr(port.price_zone).sell_base(goods);
}

/** Everything that this port doesn't sell now and that fetches more here than it costs in the nearest port that does, with the tax of a fifth. `ways`: see ways_to_ports. */
export function wanted_goods(ways: readonly u16[]): Wanted[] {
    const wanted: Wanted[] = [];
    for (let goods: GoodsId = 0; goods < GOODS_COUNT; goods++) {
        const seller = base_price_in(g.cur_port, goods) === undefined ? nearest_seller(goods, ways) : undefined;
        const level = seller && mul16(usual_price(goods), 10) > mul16(seller.price, 12) ? level_of_goods(seller) : undefined;
        if (seller && level !== undefined) {
            wanted.push({ goods, seller, level });
        }
    }
    return wanted;
}

/** What a job of each level is like, from level 1 on. */
interface Terms {
    /** Pieces at most. */
    readonly most: u16;
    /** Gold for each piece and each month of the voyage there and back, on top of the usual price. */
    readonly a_month: u16;
    /** Trade fame, for enough pieces: see fame_for_load. */
    readonly fame: u16;
}
const TERMS: readonly Terms[] = [
    { most: 300, a_month: 70, fame: 200 }, { most: 1000, a_month: 140, fame: 400 }, { most: 1500, a_month: 140, fame: 700 }, { most: 2500, a_month: 140, fame: 1200 }, { most: 3000, a_month: 140, fame: 2000 },
];
/** No head trader talks about fewer. */
export const LEAST_PIECES = 30;
const LEAST_REWARD: s32 = 10_000;
/** The goods cost about so much at most. */
const MOST_COST: s32 = 300_000;
/** So many ships can be filled with a port's specialty: each purchase raises its price, and after about four it is sold out. */
export const SHIPS_OF_SPECIALTY = 3;
/** Voyages there and back in one month go so far, in cells of the chart. The hero has twice the time that he needs. */
const MONTH_THERE_AND_BACK = 15 * CELLS_A_DAY, MONTH_OF_TIME = 75;

/** How many ships the hero's fleet has, and how much cargo they can carry together. */
export function fleet_room(): { readonly ships: u16; readonly room: u16 } {
    let ships: u16 = 0, room: u16 = 0;
    for (let slot: u8 = 0; slot < FLEET_SHIPS; slot++) {
        const ship = ship_slot_ptr(slot);
        if (is_ship(ship)) {
            ships++;
            room = u16(room + ship_ptr(ship.ship).max_cargo);
        }
    }
    return { ships, room };
}

/**
 * How many percent of the fleet's room a job fills: 30 to 70, and one time in five more, up to what it would be with one more ship of the average size. A fleet of ten ships can't have one more.
 */
export function percent_of_room(ships: u16, random: Dice): u16 {
    if (random(5) !== 0 || ships === 0) {
        return u16(random(41) + 30);
    }
    const all = ships >= FLEET_SHIPS ? 100 : udiv16(mul16(100, u16(ships + 1)), ships);
    return u16(random(u16(all - 70 + 1)) + 70);
}

export const down_to_ten = (n: s32): s32 => lmul(ldiv(n, 10), 10);
const between = (least: s32, n: s32, most: s32): s32 => s32(Math.max(least, Math.min(n, most)));
/** So many pieces are so many percent of the fleet's room, but not more than jobs of this level are about. */
export const pieces_for = (level: u16, percent: u16): u16 =>
    u16(between(LEAST_PIECES, down_to_ten(ldiv(lmul(fleet_room().room, percent), 100)), s32(TERMS[level - 1]!.most)));
/** So many of them if they cost so much. */
export const affordable = (pieces: u16, price: u16): u16 => u16(between(LEAST_PIECES, down_to_ten(ldiv(MOST_COST, price)), s32(pieces)));

/** Trade fame for so many pieces. `full`: for enough of them (FULL_FAME_FROM), by the level of the job. Fewer bring less, so that one small ship doesn't bring as much as a fleet, but never less than on level 1. */
export function fame_for_load(level: u16, pieces: u16, full: readonly u16[]): u16 {
    const most = full[level - 1]!, enough = FULL_FAME_FROM[level - 1]!;
    return pieces >= enough ? most : uint_max(full[0]!, udiv16(mul16(most, pieces), enough));
}
const FAME: readonly u16[] = TERMS.map(({ fame }) => fame);

/** A job to bring the head trader goods. */
export interface GoodsJob {
    readonly wanted: Wanted;
    readonly amount: u16;
    readonly months: u16;
    /** Gold for everything: what the goods cost here at the usual price, and what the head trader adds. */
    readonly payment: s32;
    readonly fame: u16;
}

/** The job for these goods with terms of this level, if so many percent of the fleet's room are to be filled. */
export function goods_job(wanted: Wanted, level: u16, percent: u16): GoodsJob {
    const { a_month } = TERMS[level - 1]!, { way, port, price } = wanted.seller, { ships, room } = fleet_room(), pieces = pieces_for(level, percent);
    const is_specialty = port_economy_ptr(port).specialty === wanted.goods;
    const obtainable: s32 = is_specialty && ships > SHIPS_OF_SPECIALTY ? ldiv(lmul(room, SHIPS_OF_SPECIALTY), ships) : s32(pieces);
    // where fewer can be had, the voyage is still as long: the reward and the fame stay those for all
    const amount = u16(between(LEAST_PIECES, down_to_ten(obtainable), s32(affordable(pieces, price))));
    const reward = lmul(ldiv(ldiv(lmul(lmul(pieces, a_month), way), MONTH_THERE_AND_BACK), 100), 100);
    return {
        wanted, amount, fame: fame_for_load(level, pieces, FAME),
        months: months_for_way(way, MONTH_OF_TIME),
        payment: s32(mul16(amount, usual_price(wanted.goods)) + Math.max(LEAST_REWARD, reward)),
    };
}

/** Any of the goods of this level; on the highest level half of the time one of the level below. `of_level`: those of a level, for this one at least one. */
export function drawn_goods(random: Dice, level: u16, of_level: (level: u16) => readonly Wanted[]): Wanted {
    const below = level === LEVELS && random(2) === 1 ? of_level(u16(LEVELS - 1)) : [];
    const goods = below.length > 0 ? below : of_level(level);
    return goods[random(u16(goods.length))]!;
}

/**
 * Those of a level. `to_avoid`: goods that it shouldn't be about, a list for each try; the next one counts if nothing else is left on a level.
 */
export const by_level = (all: readonly Wanted[], to_avoid: readonly (readonly GoodsId[])[]) => (level: u16): readonly Wanted[] => {
    const those = all.filter((wanted) => wanted.level === level);
    return to_avoid.map((some) => those.filter(({ goods }) => !some.includes(goods))).find((left) => left.length > 0) ?? [];
};

/**
 * The job to buy goods that this line of the list stands for. `to_avoid`: see by_level. Undefined: there is nothing (else) that anybody would want here.
 */
export function drawn_goods_job(seed: u16, ways: readonly u16[], to_avoid: readonly (readonly GoodsId[])[] = [[]]): GoodsJob | undefined {
    const random = dice(seed), of_level = by_level(wanted_goods(ways), to_avoid);
    const level = level_with_something(drawn_level(random), (one) => of_level(one).length > 0);
    if (level === undefined) {
        return undefined;
    }
    return goods_job(drawn_goods(random, level, of_level), level, percent_of_room(fleet_room().ships, random));
}

// ------------------------------------------------------------ where the hero is sent
/** The other ports, by the level of the way there: a list for each level that has some. None that the hero's story hides. */
export function ports_by_level(ways: readonly u16[]): (PortId[] | undefined)[] {
    const ports: PortId[][] = [];
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        const way = ways[port]!;
        if (port !== g.cur_port && way !== NO_WAY && !is_hidden(port)) {
            (ports[level_of_way(way)] ??= []).push(port);
        }
    }
    return ports;
}

/**
 * The level for an offer that sends the hero to one of these ports: `level` for the way there, `paid` for what it brings. They are only different where all ports are farther away than this one's
 * Economy allows (e.g. Panama): then it's the nearest level that has some, for the pay of the highest that it allows. Undefined: there is no port.
 */
export function drawn_level_there(random: Dice, ports: readonly (PortId[] | undefined)[]): { readonly level: u16; readonly paid: u16 } | undefined {
    const level = level_with_something(drawn_level(random), (one) => ports[one] !== undefined) ?? ports.findIndex((some) => some);
    return level === -1 ? undefined : { level: u16(level), paid: uint_min(u16(level), port_level()) };
}

/**
 * The port to which an offer sends the hero: any that is so far away as fits the level, but not one of `others`. `paid`: the level for what it brings, see drawn_level_there. Undefined: there is no
 * other port.
 */
export function drawn_target(random: Dice, ways: readonly u16[], others: readonly PortId[]): { readonly target: PortId; readonly paid: u16 } | undefined {
    const ports = ports_by_level(ways).map((some) => some?.filter((port) => !others.includes(port))).map((some) => (some?.length ? some : undefined));
    const drawn = drawn_level_there(random, ports);
    if (!drawn) {
        return undefined;
    }
    const targets = ports[drawn.level]!;
    return { target: targets[random(u16(targets.length))]!, paid: drawn.paid };
}

/** Gold for a way, down to a round number. */
export const gold_for_way = (way: u16, a_day: u16): s32 => lmul(ldiv(lmul(way, a_day), 100 * CELLS_A_DAY), 100);
/** Months for a way, if in one month he gets so far; at least one. */
export const months_for_way = (way: u16, a_month: u16): u16 => uint_max(1, udiv16(u16(way + a_month - 1), a_month));
/** Months for the way there, twice what it needs. */
export const months_there = (way: u16): u16 => months_for_way(way, MONTH_THERE_AND_BACK);

// ------------------------------------------------------------ letters
/** Months for the way there, twice what it needs; what the Guild of the target pays, and trade fame. */
interface LetterTerms {
    readonly months: u16;
    readonly payment: s32;
    readonly fame: u16;
}
/** A letter to the Guild of another port. */
export interface Letter extends LetterTerms {
    readonly target: PortId;
}

/** For each level, from 1 on: gold for each day of the way there, and trade fame. */
const GOLD_A_DAY: readonly u16[] = [250, 750, 1250, 3000, 4000], FAME_FOR_LETTER: readonly u16[] = [50, 100, 200, 300, 500];
const LEAST_FOR_LETTER: s32 = 700; // as much as every letter of the original

/** What a letter of this level brings that goes so far. */
export function letter_terms(way: u16, level: u16): LetterTerms {
    return { months: months_there(way), payment: s32(Math.max(LEAST_FOR_LETTER, gold_for_way(way, GOLD_A_DAY[level - 1]!))), fame: FAME_FOR_LETTER[level - 1]! };
}

/** The letter that this line of the list stands for: to any port so far away as fits the level, but not to one of `others`. Undefined: there is no other port. */
export function drawn_letter(seed: u16, ways: readonly u16[], others: readonly PortId[]): Letter | undefined {
    const drawn = drawn_target(dice(seed), ways, others);
    return drawn && { target: drawn.target, ...letter_terms(ways[drawn.target]!, drawn.paid) };
}
