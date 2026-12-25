// Where to go next and what to load for it. The trader tries out ways of many legs in his head: at each stop he sells what is on board or keeps it, loads what brings most in the next port, and the price
// levels change as the rules of the Market say. The way that brings most within the next weeks wins; he only takes its first leg, and thinks again in the next port.
//
// Time counts double or more on legs that are long, far from any port, or dangerous (legs.ts), as much as he likes simple routes. So the same numbers decide about everything: a good loop near by, a far
// one that is clearly better, a port that he knows only from the guide, and leaving a loop when it has become poor.
import type { GoodsId, PortId } from "../../../src/game/gen/ids.ts";
import { CARGO_PLACES } from "../../../src/game/gen/limits.ts";
import { type Guide, MARKETS } from "./guide.ts";
import { leg, type Legs } from "./legs.ts";
import { after_purchase, after_sale, asks, CATEGORIES, drifted, haggled, has_left, is_limited, lower, ORIGINAL, pays, purse_of, raise, ROW, Row, type Rules, SOLD_OUT, stock_of, takes } from "./prices.ts";

/** Steps of 20 minutes. */
export const DAY = 72;
const OPENS = 12, WAKES = 24, CLOSES = 60;
const MONTH = 30.4;
/** What food costs a sailor and day, about. */
const FOOD = 2;
/** For a look at the time after: so many ports count as worth going to next, and those of so many of the best loops, wherever they are. */
const NEAR = 10, BEST_LOOPS = 5;
/** No category. */
const NOTHING = 255;
/** A barrel of food, dear; so much gold he keeps for them when he buys goods. */
const BARREL = 22;
/** Nobody likes to sail with empty ships: so many days more, times the preference for simple routes. */
const EMPTY = 0.5;
const ONLY_GAIN = [0] as const;
/** So many days he gets through somehow. */
const SHORT_OF_FOOD = 3;
/** A purse with less than this part left isn't worth a detour. */
const NEARLY_EMPTY = 0.15;
/** What a gold piece of a purse is worth: he tries these, see #worth_of_purse. */
const PURSE_WORTHS = [0, 0.3, 0.5, 0.65, 0.8, 0.9] as const;
/** From the ports worth trying in general, before he looks at which purses are empty. */
const TRIES_BEFORE = 30;
/** A place on a ship isn't worth the trouble for less than this. */
const FEW = 5;
/** With purses, stocks or two levels he can do much with a place on a ship, so he doesn't fill it for less gain than this. */
const WORTH_A_PLACE = 100;

/** Somebody who can't pay for full loads yet earns more with everything that he earns: his gains are reckoned for so many sizes of his purse, each so many times the one before. */
const MOST_PURSES = 6, PURSE_STEP = 2.5;
/** About what a place on a ship is filled with at most, in gold. */
const DEAR = 350;

/** So much better, as a part of the gain, another way must be than the one that he took last time. */
const HABIT = 0.05;
/** How much worse a price gets, as a part of the base price, for each ship that has carried goods of the category before. */
const WEAR = 0.12;

/** How far he thinks ahead, in days. */
export const AHEAD = 60;
/** How thoroughly he thinks. */
interface Care {
    /** Ways that he follows at the same time: the best ones of each half day, at most so many in the same port. */
    readonly width: number;
    readonly in_one_port: number;
    /** How many ports he tries from each. */
    readonly tries: number;
    /** So many pairs of ports he tries out as loops. */
    readonly loops: number;
}
const CAREFULLY: Care = { width: 6, in_one_port: 2, tries: 9, loops: 60 }, QUICKLY: Care = { width: 3, in_one_port: 2, tries: 6, loops: 30 };
/** The same with purses, stocks or two levels: no loop is good for long, but many ports are good once. With two levels still more of them: nothing that he does brings a price back. */
const MANY_PORTS: Care = { width: 12, in_one_port: 1, tries: 12, loops: 0 }, MORE_PORTS: Care = { width: 20, in_one_port: 1, tries: 14, loops: 0 };
const MANY_QUICKLY: Care = { width: 5, in_one_port: 1, tries: 6, loops: 0 };
const STEP = 0.5;
const HALF_DAYS = 2 * AHEAD;

export interface Lot {
    /** Which ship of `Fleet.rooms`. */
    readonly ship: number;
    readonly goods: GoodsId;
    readonly amount: number;
    /** Where it was bought. */
    readonly from: PortId;
    /** For how much, each. */
    readonly cost?: number;
}

/** The hero's ships, for planning. */
export interface Fleet {
    /** Room for goods, water and food on each ship. */
    readonly rooms: readonly number[];
    readonly crews: readonly number[];
    /** Half knots with each strength of the wind, 0 to 7, at each of 8 angles to it: those of the slowest ship. */
    readonly speeds: readonly number[];
}

/** It's worth so much gold to come to one of these ports once; the later within `days`, the less. */
export interface Errand {
    readonly ports: readonly PortId[];
    readonly worth: number;
    readonly days: number;
}

/** What he knows when he decides. The arrays have a place for each Market. */
export interface Situation {
    readonly guide: Guide;
    readonly here: PortId;
    /** The ways between the ports for this fleet and season. */
    readonly legs: Legs;
    /** Day of the month, from 0 on, and step of the day. */
    readonly day: number;
    readonly tick: number;
    readonly gold: number;
    readonly hold: readonly Lot[];
    /** Barrels of food on board. */
    readonly food: number;
    readonly fleet: Fleet;
    /** What he expects of each Market now: a row of numbers for each, see `Row`. */
    readonly markets: Float64Array;
    /** The Market's rules that are tried out. */
    readonly rules?: Rules;
    /** So many days this month has. */
    readonly month_days?: number;
    readonly economies: ArrayLike<number>;
    /** The title that counts when he haggles there. */
    readonly titles: ArrayLike<number>;
    /** 1: he has the Tax Free Permit there. */
    readonly permits: ArrayLike<number>;
    /** Steps of 20 minutes that he will lose there, e.g. because of guards; Infinity: he doesn't go there. */
    readonly delays: ArrayLike<number>;
    /** What else there is to do, beside the trade. */
    readonly errands: readonly Errand[];
    /** Days that each way seems longer than it is, see unpleasant_days. */
    readonly unpleasant: Float64Array;
    /** How much he likes simple routes: Settings.simplicity. */
    readonly simplicity: number;
    /** Pairs and loops that he must not sail. */
    readonly forbidden: readonly (readonly PortId[])[];
    /** Where he sailed from here last time; he likes to do it again. */
    readonly usual: PortId | undefined;
    /** The ports before this one, the last one first. */
    readonly trail: readonly PortId[];
    /** How long a stop takes, in steps of 20 minutes. */
    readonly stop: number;
}

export interface Trade {
    readonly kind: "sell" | "buy";
    readonly ship: number;
    readonly goods: GoodsId;
    readonly amount: number;
}
export interface Plan {
    readonly to: PortId;
    /** What he does in the Market for it, in this order. */
    readonly trades: readonly Trade[];
    /** What he expects of the Market here when he has done that, see `Row`. */
    readonly row: readonly number[];
    /** What he would have sold here as well if the Market had had the gold for it: its price. */
    readonly unsold: number;
    /** The whole way that he has in mind. */
    readonly way: readonly PortId[];
    /** Gold and goods at the end of it, about. */
    readonly worth: number;
    /** What it brings for each day, unpleasant ones counted as more. */
    readonly per_day: number;
}

type Offer = Guide["ports"][number]["wares"][number] & {
    /** Its place in PortFacts.wares. */
    readonly n: number;
};

/** What he has changed in a Market on the way that he thinks of. */
interface Change {
    readonly port: PortId;
    readonly row: Float64Array;
    readonly month: number;
    readonly before: Change | undefined;
}
interface Node {
    readonly port: PortId;
    /** Steps of 20 minutes from now until he stands in the Market. */
    readonly clock: number;
    /** Days, with the unpleasant ones. */
    readonly cost: number;
    readonly gold: number;
    readonly hold: readonly Lot[];
    /** Gold, and what the goods will bring here. */
    readonly worth: number;
    readonly changes: Change | undefined;
    readonly before: Node | undefined;
    readonly trades: readonly Trade[];
    /** A bit for each errand done. */
    readonly errands: number;
    /** What they are worth. */
    readonly bonus: number;
    /** He had no gold for the food on the way here. */
    readonly starves: boolean;
    /** See Plan.unsold. */
    readonly unsold: number;
}

/** All stops until there, without the first one, where he is now. */
function way_to(end: Node): Node[] {
    const way: Node[] = [];
    for (let node = end; node.before; node = node.before) {
        way.unshift(node);
    }
    return way;
}

/** Barrels of water, and as many of food, for one ship and so many days at sea; against the wind it can take twice as long. */
export const barrels_for = (crew: number, days: number): number => Math.ceil((crew + 1) / 10 * (days * 1.5 + 2.5));

export class Planner {
    readonly #now: Situation;
    readonly #care: Care;
    /** Days from port to port with the stop, and with what he minds. */
    readonly #costs = new Float64Array(MARKETS * MARKETS).fill(Infinity);
    readonly #offers: readonly (readonly Offer[])[];
    /** What each port pays for all goods, at a level of 100 %. */
    readonly #pays: readonly (readonly number[])[];
    readonly #banned = new Uint8Array(MARKETS * MARKETS);
    readonly #loops: readonly (readonly PortId[])[];
    /** The sizes of his purse, see MOST_PURSES; the first one is what he has now. */
    readonly #purses: readonly number[];
    /** About what a full load from one port to another one brings now, with each purse. */
    readonly #gains: readonly Float64Array[] | undefined;
    /** What the rest of the time brings from each port on, for each half day that is left; also with each purse. */
    readonly #later: readonly Float64Array[];
    /**
     * The category of most that he would carry from port to port, NOTHING if nothing pays. It matters for the way back: whoever sells Art where he buys Carpet, ship after ship, finds the same prices for
     * each of them, because both are of one category and the sale lowers the level that the purchase raises.
     */
    readonly #carries = new Uint8Array(MARKETS * MARKETS).fill(NOTHING);
    /** The ports that bring most for the time that they cost, from each port. */
    readonly #near: readonly Int32Array[][];
    readonly #tries = new Map<number, readonly PortId[]>();
    readonly #rules: Rules;
    /** Something is tried out: purses, stocks or two levels. Then one port alone can't keep him busy, and he loads for those after it, too. */
    readonly #is_limited: boolean;
    /** Where the levels for what a Market buys are in its row. */
    readonly #pay_row: number;
    /** So many numbers of a row matter. */
    readonly #size: number;
    // for one trade: the rows of the port where he is, and of the next one
    readonly #here = new Float64Array(ROW);
    readonly #there = new Float64Array(ROW);

    /** `quickly`: only to compare, e.g. what two fleets would earn. */
    public constructor(now: Situation, quickly = false) {
        this.#now = now;
        const { guide, fleet, forbidden, economies } = now;
        this.#rules = now.rules ?? ORIGINAL;
        const { two_levels } = this.#rules;
        this.#is_limited = is_limited(this.#rules);
        this.#care = !this.#is_limited ? quickly ? QUICKLY : CAREFULLY : quickly ? MANY_QUICKLY : two_levels ? MORE_PORTS : MANY_PORTS;
        this.#pay_row = two_levels ? Row.pays : Row.asks;
        this.#size = this.#is_limited ? ROW : CATEGORIES;
        this.#offers = guide.ports.map(({ id, wares }) => wares.map((ware, n) => ({ ...ware, n })).filter(({ need }) => need <= economies[id]!));
        this.#pays = guide.ports.map(({ pays: prices }) => prices);
        for (const pair of forbidden.filter((ports) => ports.length === 2)) {
            this.#banned[pair[0]! * MARKETS + pair[1]!] = this.#banned[pair[1]! * MARKETS + pair[0]!] = 1;
        }
        this.#loops = forbidden.filter((ports) => ports.length > 2);
        this.#reckon_costs();
        const purses = [Math.max(this.#worth_now(), 100)], enough = fleet.rooms.reduce((sum, room) => sum + room, 0) * DEAR;
        while (purses.length < MOST_PURSES && purses.at(-1)! < enough) {
            purses.push(purses.at(-1)! * PURSE_STEP);
        }
        this.#purses = purses;
        // where the Markets are limited no loop lasts, so none is tried out
        const loops = this.#is_limited ? new Float64Array(MARKETS * MARKETS) : this.#loop_gains(purses.at(-1)!);
        this.#gains = purses.map((purse) => {
            const gains = this.#gains_with(purse, true);
            if (this.#is_limited) {
                return gains;
            }
            const most = this.#gains_with(purse, false);
            return gains.map((gain, i) => Math.max(gain, Math.min(most[i]!, loops[i]!)));
        });
        this.#near = this.#gains.map((gains) => this.#best_of(gains, loops));
        this.#later = purses.map(() => new Float64Array((HALF_DAYS + 1) * MARKETS));
        this.#reckon_later();
    }

    /** Days at sea from port to port. */
    #days(from: number, to: number): number {
        return this.#now.legs.days[leg(from, to)]!;
    }
    /** The longest stretch of the way without a port, in days. */
    #days_without_port(from: number, to: number): number {
        return this.#now.legs.longest[leg(from, to)]!;
    }

    #reckon_costs(): void {
        const { unpleasant, stop, delays } = this.#now;
        // whoever comes at night waits until 8:00: a third of the days, and a third of a day on average
        const always = stop / DAY + 1 / 9;
        for (let from = 0; from < MARKETS; from++) {
            for (let to = 0; to < MARKETS; to++) {
                const i = from * MARKETS + to;
                if (from !== to && delays[to] !== Infinity && this.#banned[i] === 0) {
                    this.#costs[i] = this.#days(from, to) + always + delays[to]! / DAY + unpleasant[i]!;
                }
            }
        }
    }

    /** What the food for so many days at sea costs, besides what is on board. */
    #reserve(days: number, on_board = 0): number {
        return Math.max(0, this.#now.fleet.crews.reduce((sum, crew) => sum + barrels_for(crew, days), 0) - on_board) * BARREL;
    }

    /**
     * What one load of all ships brings, a little rough. `wears`: the more ships carry goods of the same category, the less for each; without it each ship gets the price of the first, which is the most
     * that is possible.
     */
    #gains_with(gold: number, wears: boolean): Float64Array {
        const { fleet, markets, titles, permits, economies } = this.#now, gains = new Float64Array(MARKETS * MARKETS), rules = this.#rules, pay_row = this.#pay_row;
        const rooms = fleet.rooms, taken = new Float64Array(CATEGORIES), carried = new Float64Array(CATEGORIES), has_purse = rules.purse !== Infinity, has_stock = rules.stock !== Infinity;
        const paid_for = new Float64Array(CATEGORIES), loaded = new Float64Array(CATEGORIES + 1);
        for (let from = 0; from < MARKETS; from++) {
            const at_from = from * ROW, economy = economies[from]!;
            const offers = this.#offers[from]!.filter(({ category, is_specialty }) => !is_specialty || markets[at_from + category]! < SOLD_OUT);
            const prices = offers.map(({ category, base }) => haggled(asks(base, markets[at_from + category]!, permits[from] === 1), titles[from]!));
            const stocks = has_stock ? offers.map(({ base }) => stock_of(rules, base, economy)) : [];
            for (let to = 0; to < MARKETS; to++) {
                const cost = this.#costs[from * MARKETS + to]!;
                if (cost > AHEAD) {
                    continue;
                }
                const needed = this.#days_without_port(from, to), prices_there = this.#pays[to]!, there = to * ROW + pay_row, begins_with = gold - this.#reserve(this.#days(from, to));
                const purse = has_purse ? purse_of(rules, economies[to]!) : Infinity, of_kind = purse * rules.one_kind;
                let gains_most = 0, most = NOTHING;
                // with a purse that doesn't last for all ships he prefers what costs little for its price
                for (const worth of has_purse ? PURSE_WORTHS : ONLY_GAIN) {
                    taken.fill(0);
                    carried.fill(0);
                    if (this.#is_limited) {
                        paid_for.fill(0);
                        loaded.fill(0);
                    }
                    let cash = begins_with, gain = 0, left = purse, main = NOTHING;
                    for (let ship = 0; ship < rooms.length; ship++) {
                        const room = rooms[ship]! - 2 * barrels_for(fleet.crews[ship]!, needed);
                        let best = 0, chosen = -1, paid = 0, amount_best = 0, gain_best = 0;
                        for (let i = 0; i < offers.length; i++) {
                            const { goods, category, base } = offers[i]!, n = taken[category]!, price = prices[i]! + n * base * WEAR;
                            const brings = pays(prices_there[goods]!, markets[there + category]!) - n * prices_there[goods]! * WEAR, each = brings - price;
                            let amount = Math.min(room, cash / Math.max(price, 1));
                            if (has_purse) {
                                amount = Math.min(amount, Math.min(left, of_kind - paid_for[category]!) / Math.max(brings, 1));
                            }
                            if (has_stock) {
                                amount = Math.min(amount, stocks[i]! - loaded[i]!);
                            }
                            const value = (each - worth * brings) * amount;
                            if (value > best) {
                                [best, chosen, paid, amount_best, gain_best] = [value, i, amount * price, amount, each * amount];
                            }
                        }
                        if (chosen < 0) {
                            break;
                        }
                        gain += gain_best;
                        cash -= paid;
                        const { category } = offers[chosen]!;
                        carried[category]! += gain_best;
                        main = main === NOTHING || carried[category]! > carried[main]! ? category : main;
                        if (wears) { // small sales move the prices less
                            taken[category]! += Math.min(1, (paid + gain_best) / (10 * (economies[to]! + 500)));
                        }
                        loaded[chosen]! += amount_best;
                        paid_for[category]! += paid + gain_best;
                        left -= paid + gain_best;
                    }
                    if (gain > gains_most || worth === 0) {
                        [gains_most, most] = [gain, main];
                    }
                    if (left > purse * NEARLY_EMPTY) {
                        break; // it lasts
                    }
                }
                gains[from * MARKETS + to] = gains_most;
                if (this.#in_loop[from * MARKETS + to] === 0) {
                    this.#carries[from * MARKETS + to] = most;
                }
            }
        }
        return gains;
    }

    /** What the most promising pairs of ports bring when he goes to and fro between them, tried out with all changes of the prices. For all others 0. */
    #loop_gains(gold: number): Float64Array {
        const costs = this.#costs, most = this.#gains_with(gold, false), gains = new Float64Array(MARKETS * MARKETS);
        const pairs: { a: PortId; b: PortId; value: number }[] = [];
        for (let a = 0; a < MARKETS; a++) {
            for (let b = 0; b < a; b++) {
                const cost = costs[a * MARKETS + b]! + costs[b * MARKETS + a]!;
                if (cost < AHEAD) {
                    pairs.push({ a: a as PortId, b: b as PortId, value: (most[a * MARKETS + b]! + most[b * MARKETS + a]!) / cost * this.#time_left(a, b) });
                }
            }
        }
        for (const { a, b } of pairs.sort((x, y) => y.value - x.value).slice(0, this.#care.loops)) {
            let node: Node = { port: a, clock: 0, cost: 0, gold, hold: [], worth: gold, changes: undefined, before: undefined, trades: [], errands: 0, bonus: 0, starves: false, unsold: 0 };
            for (const [to, is_steady] of [[b, false], [a, false], [b, true], [a, true]] as const) { // the first round only fills the ships
                const next = this.#go(node, to), i = node.port * MARKETS + to;
                if (is_steady) {
                    gains[i] = Math.max(0, next.worth - node.worth);
                }
                const carried = new Float64Array(CATEGORIES);
                for (const { goods, amount } of next.hold) {
                    carried[this.#now.guide.categories[goods]!]! += amount * this.#pays[to]![goods]!;
                }
                const category = carried.indexOf(Math.max(...carried));
                this.#carries[i] = carried[category]! > 0 ? category : NOTHING;
                this.#in_loop[i] = 1;
                node = next;
            }
        }
        return gains;
    }
    /** 1: `#carries` comes from trying it out. */
    readonly #in_loop = new Uint8Array(MARKETS * MARKETS);

    /** How many of the days ahead are left when he has come to one of two ports. */
    #time_left(a: number, b: number): number {
        const { here } = this.#now, cost = (to: number): number => (to === here ? 0 : this.#costs[here * MARKETS + to]!);
        return Math.max(0, AHEAD - Math.min(cost(a), cost(b)));
    }

    /** From each port: those that bring most a day, and those of the best loops, wherever they are. */
    #best_of(gains: Float64Array, loops: Float64Array): Int32Array[] {
        const costs = this.#costs;
        const a_day = (i: number, j: number): number => (loops[i * MARKETS + j]! + loops[j * MARKETS + i]!) / (costs[i * MARKETS + j]! + costs[j * MARKETS + i]!) * this.#time_left(i, j);
        const pairs = Array.from({ length: MARKETS * MARKETS }, (_, i) => [Math.floor(i / MARKETS), i % MARKETS] as const).filter(([i, j]) => i < j && loops[i * MARKETS + j]! > 0);
        const aims = new Set(pairs.sort((x, y) => a_day(...y) - a_day(...x)).slice(0, BEST_LOOPS).flat());
        return Array.from({ length: MARKETS }, (_, from) => {
            const row = from * MARKETS, value = (to: number): number => gains[row + to]! / costs[row + to]!;
            const near = Array.from({ length: MARKETS }, (_x, to) => to).filter((to) => costs[row + to]! <= AHEAD);
            return Int32Array.from(near.sort((a, b) => value(b) - value(a)).filter((to, i) => i < NEAR || aims.has(to)));
        });
    }

    /** Backwards in time: the best that can still come. */
    #reckon_later(): void {
        const costs = this.#costs, purses = this.#purses, last = purses.length - 1;
        for (let left = 1; left <= HALF_DAYS; left++) {
            for (let purse = 0; purse <= last; purse++) {
                const later = this.#later[purse]!, gains = this.#gains![purse]!, near = this.#near[purse]!, has = purses[purse]!;
                for (let from = 0; from < MARKETS; from++) {
                    let best = later[(left - 1) * MARKETS + from]!;
                    for (const to of near[from]!) {
                        const i = from * MARKETS + to, takes = Math.max(1, Math.round(2 * costs[i]!)), gain = gains[i]!;
                        let value = gain * left / takes;
                        if (takes <= left) {
                            const at = (left - takes) * MARKETS + to;
                            value = gain + (purse === last ? later[at]! : this.#later_with(has + gain, at, purse));
                        }
                        if (value > best) {
                            best = value;
                        }
                    }
                    later[left * MARKETS + from] = best;
                }
            }
        }
    }
    /** Between the purses in proportion. `at`: place in #later; `purse`: he has at least that one. */
    #later_with(gold: number, at: number, purse = 0): number {
        const purses = this.#purses, last = purses.length - 1;
        let i = purse;
        while (i < last && purses[i + 1]! <= gold) {
            i++;
        }
        const less = this.#later[i]![at]!;
        if (i === last) {
            return less;
        }
        return less + (this.#later[i + 1]![at]! - less) * Math.max(0, gold - purses[i]!) / (purses[i + 1]! - purses[i]!);
    }

    #later_from(port: PortId, cost: number, gold: number): number {
        const left = Math.round(2 * (AHEAD - cost));
        return left > 0 ? this.#later_with(gold, left * MARKETS + port) : 0;
    }

    /** The ports worth trying from here with so much gold, the most promising first. */
    #ports_from(port: PortId, gold: number, node?: Node): readonly PortId[] {
        let purse = 0;
        while (purse < this.#purses.length - 1 && this.#purses[purse + 1]! <= gold * 1.5) {
            purse++;
        }
        const key = purse * MARKETS + port, known = this.#tries.get(key);
        if (known) {
            return node ? this.#with_purses(node, known, purse) : known;
        }
        const gains = this.#gains![purse]!, has = this.#purses[purse]!;
        const value = (to: number): number => gains[port * MARKETS + to]! + this.#later_from(to as PortId, AHEAD / 2 + this.#costs[port * MARKETS + to]!, has + gains[port * MARKETS + to]!);
        const all = Array.from({ length: MARKETS }, (_, to) => to as PortId).filter((to) => this.#costs[port * MARKETS + to]! <= AHEAD).map((to) => [to, value(to)] as const);
        const best = all.sort((a, b) => b[1] - a[1]).slice(0, node ? TRIES_BEFORE : this.#care.tries).map(([to]) => to);
        this.#tries.set(key, best);
        return node ? this.#with_purses(node, best, purse) : best;
    }
    /** Of these ports the ones that are best when he comes to them on this way: he may have emptied some of their purses this month. `purse`: how much gold he has, see #purses. */
    #with_purses(node: Node, ports: readonly PortId[], purse: number): readonly PortId[] {
        const gains = this.#gains![purse]!, has = this.#purses[purse]!, row = node.port * MARKETS;
        const value = (to: PortId): number => {
            const cost = this.#costs[row + to]!, gain = gains[row + to]! * this.#purse_left(node, to, node.clock + cost * DAY);
            return gain + this.#later_from(to, AHEAD / 2 + cost, has + gain);
        };
        return ports.map((to) => [to, value(to)] as const).sort((a, b) => b[1] - a[1]).slice(0, this.#care.tries).map(([to]) => to);
    }
    /** Which part of a port's purse is left when he comes there then on this way. */
    #purse_left(node: Node, port: PortId, clock: number): number {
        if (this.#rules.purse === Infinity) {
            return 1;
        }
        const month = this.#month(clock), purse = Math.max(1, purse_of(this.#rules, this.#now.economies[port]!));
        for (let change = node.changes; change; change = change.before) {
            if (change.port === port) {
                return change.month === month ? Math.max(0, 1 - change.row[Row.paid_in_all]! / purse) : 1;
            }
        }
        return month === 0 ? Math.max(0, 1 - this.#now.markets[port * ROW + Row.paid_in_all]! / purse) : 1;
    }

    /** Would he close a forbidden loop when he goes there? */
    #closes_loop(node: Node, to: PortId): boolean {
        if (this.#loops.length === 0) {
            return false;
        }
        const ports: PortId[] = [to];
        for (let one: Node | undefined = node; one; one = one.before) {
            ports.push(one.port);
        }
        ports.push(...this.#now.trail);
        return this.#loops.some((loop) => {
            const start = loop.indexOf(to), n = loop.length;
            return start >= 0 && ports[n] === to && [1, -1].some((way) => loop.every((_, i) => ports[i] === loop[(start + way * i + n * i) % n]));
        });
    }

    /** The category of what he will probably load in a port when he comes from `before`: for the way back if that's among the good ones, else for the best way. */
    #exports(port: PortId, before: PortId): number {
        const back = this.#carries[port * MARKETS + before]!, gains = this.#gains?.at(-1);
        if (!gains) {
            return back; // a loop is being tried out
        }
        const value = (to: number): number => gains[port * MARKETS + to]! / this.#costs[port * MARKETS + to]!, best = this.#near.at(-1)![port]![0] ?? before;
        return value(before) > 0.6 * value(best) ? back : this.#carries[port * MARKETS + best]!;
    }

    /** How many months' ends come until then. */
    #month(clock: number): number {
        const { day, tick, month_days } = this.#now, days = day + (tick + clock) / DAY;
        if (!this.#is_limited || month_days === undefined) {
            return Math.floor(days / MONTH);
        }
        return days < month_days ? 0 : 1 + Math.floor((days - month_days) / MONTH); // when a purse is full again he knows to the day
    }

    /** What he expects of a port then: `into` is its row. */
    #row_at(node: Node, port: PortId, clock: number, into: Float64Array): void {
        const month = this.#month(clock);
        let row = this.#now.markets, first = port * ROW, months = month;
        for (let change = node.changes; change; change = change.before) {
            if (change.port === port) {
                [row, first, months] = [change.row, 0, month - change.month];
                break;
            }
        }
        for (let i = 0; i < this.#pay_row + CATEGORIES; i++) {
            into[i] = drifted(row[first + i]!, months);
        }
        for (let i: number = Row.paid; i < this.#size; i++) {
            into[i] = months > 0 ? 0 : row[first + i]!; // purse and stock are full again
        }
    }

    /**
     * What a gold piece of a purse is worth to him when he fills the ships for this port: 0 if it lasts for all that he can carry. If it doesn't, the best goods aren't those that bring most on each place
     * of a ship, but those that cost least for what they bring. Between the two he finds out by trying: he fills the ships roughly for each of these worths.
     */
    #worth_of_purse(offers: readonly Offer[], room: number, gold: number, { from, to, permit, title }: { readonly from: PortId; readonly to: PortId; readonly permit: boolean; readonly title: number }): number {
        const rules = this.#rules, here = this.#here, there = this.#there, { economies } = this.#now, purse = purse_of(rules, economies[to]!);
        const goods = offers.map((offer) => {
            const brings = pays(this.#pays[to]![offer.goods]!, there[this.#pay_row + offer.category]!), price = haggled(asks(offer.base, here[offer.category]!, permit), title);
            const most = Math.min(has_left(rules, here, offer.n, offer.base, economies[from]!), takes(rules, there, offer.category, brings, economies[to]!));
            return { brings, price, most };
        }).filter(({ brings, price, most }) => brings > price && most >= 1);
        let best = 0, best_gain = 0;
        for (const worth of PURSE_WORTHS) {
            let [places, cash, left, gain] = [room, gold, purse - there[Row.paid_in_all]!, 0];
            for (const { brings, price, most } of goods.sort((a, b) => b.brings * (1 - worth) - b.price - a.brings * (1 - worth) + a.price)) {
                if (brings * (1 - worth) <= price) {
                    break;
                }
                const amount = Math.max(0, Math.min(most, places, cash / Math.max(1, price), left / brings));
                places -= amount;
                cash -= amount * price;
                left -= amount * brings;
                gain += amount * (brings - price);
            }
            if (gain > best_gain) {
                [best, best_gain] = [worth, gain];
            }
            if (left > purse * NEARLY_EMPTY) {
                break;
            }
        }
        return best;
    }

    /** He trades here for the next port and sails there. */
    #go(node: Node, to: PortId): Node {
        const { guide, fleet, simplicity, unpleasant, economies, titles, permits, stop, delays, forbidden } = this.#now, rules = this.#rules, limited = this.#is_limited, pay_row = this.#pay_row;
        const { port: from } = node, here = this.#here, there = this.#there;
        const days = this.#days(from, to);
        let arrives = node.clock + stop + days * DAY + delays[to]!;
        const tick = (this.#now.tick + arrives) % DAY;
        arrives += tick >= CLOSES ? DAY - tick + WAKES : tick < OPENS ? WAKES - tick : 0;
        this.#row_at(node, from, node.clock, here);
        this.#row_at(node, to, arrives, there);

        const offers = this.#offers[from]!, title = titles[from]!, permit = permits[from] === 1, economy = economies[from]!, economy_there = economies[to]!;
        const pays_here = this.#pays[from]!, pays_there = this.#pays[to]!, categories = guide.categories;
        const needed = this.#days_without_port(from, to), reserve = this.#reserve(days, node.before ? 0 : this.#now.food), exports = this.#exports(to, from);
        const trades: Trade[] = [], hold: Lot[] = [];
        let { gold } = node, expected = 0, unsold = 0;
        const rooms = fleet.rooms.map((room, ship) => room - 2 * barrels_for(fleet.crews[ship]!, needed)), places = rooms.map(() => CARGO_PLACES);
        /** `cost`: what they were bought for; so much is what he can't sell in the next port worth to him until he has sold it. */
        const load = (ship: number, goods: GoodsId, amount: number, bought_in: PortId, cost: number): void => {
            const same = limited && forbidden.length === 0 ? hold.findIndex((lot) => lot.ship === ship && lot.goods === goods) : -1;
            if (same < 0) {
                hold.push({ ship, goods, amount, from: bought_in, cost });
                places[ship]!--;
            } else { // into the same place
                const { amount: had, cost: before = 0 } = hold[same]!;
                hold[same] = { ship, goods, amount: had + amount, from: bought_in, cost: (had * before + amount * cost) / (had + amount) };
            }
            const category = categories[goods]!, base = pays_there[goods]!, price = pays(base, there[pay_row + category]!);
            const sold = !limited ? amount : Math.min(amount, takes(rules, there, category, price, economy_there));
            expected += sold * price + (amount - sold) * cost;
            if (sold > 0) {
                after_sale(rules, there, category, base, sold, economy_there);
                if (!rules.two_levels) {
                    raise(there, exports, sold * base, economy_there); // he loads something there again
                }
            }
            rooms[ship]! -= amount;
        };
        /** Prices here are about so many times level and base price. */
        const dearer = (permit ? 1 : 1.2) * (19 - title) / 2000;
        // the best goods for a ship now: what they bring
        let chosen: Offer | undefined, price = 0, amount = 0, purse_worth = 0;
        const choose = (ship: number): number => {
            let best = 0;
            chosen = undefined;
            for (const offer of offers) {
                const { goods, category, base } = offer, paid = pays(pays_there[goods]!, there[pay_row + category]!);
                if (paid < (here[category]! + 50) * base * dearer - 3 || (offer.is_specialty && here[category]! >= SOLD_OUT)) {
                    continue; // without looking at it more closely
                }
                const asked = haggled(asks(base, here[category]!, permit), title), brings = paid * (1 - purse_worth) - asked;
                let most = asked > 0 ? Math.floor(Math.min(rooms[ship]!, (gold - reserve) / asked)) : rooms[ship]!;
                if (limited) {
                    most = Math.min(most, has_left(rules, here, offer.n, base, economy), takes(rules, there, category, paid, economy_there));
                }
                if (brings * most > best) {
                    [best, chosen, price, amount] = [brings * most, offer, asked, most];
                }
            }
            return best;
        };
        const sell = (ship: number): void => {
            const on_board = node.hold.filter((lot) => lot.ship === ship);
            const best = on_board.length > 0 ? choose(ship) / Math.max(rooms[ship]!, 1) : 0;
            for (const lot of on_board) {
                const category = categories[lot.goods]!;
                const now = this.#banned[lot.from * MARKETS + from] === 1 ? -1 : pays(pays_here[lot.goods]!, here[category]!);
                const then = this.#banned[lot.from * MARKETS + to] === 1 ? 0 : pays(pays_there[lot.goods]!, there[category]!);
                if (now < 0 || (then - now > best && lot.amount <= rooms[ship]! && gold >= reserve)) {
                    load(ship, lot.goods, lot.amount, lot.from, 0);
                } else {
                    gold += now * lot.amount;
                    lower(here, category, pays_here[lot.goods]!, lot.amount, economy);
                    trades.push({ kind: "sell", ship, goods: lot.goods, amount: lot.amount });
                }
            }
        };
        /**
         * The same with purses, stocks or two levels: as much as the Market can pay for, and first what gains most from being sold here and not elsewhere, for each gold piece of its purse. That is also what
         * takes much room and is worth little. The rest stays on board.
         */
        const sell_some = (): void => {
            const now_and_then = ({ goods, from: bought_in }: Lot): readonly [number, number] => {
                const category = categories[goods]!, is_banned = (port: PortId): boolean => this.#banned[bought_in * MARKETS + port] === 1;
                return [is_banned(from) ? -1 : pays(pays_here[goods]!, here[pay_row + category]!), is_banned(to) ? 0 : pays(pays_there[goods]!, there[pay_row + category]!)];
            };
            const best = rooms.map((room, ship) => (node.hold.length > 0 ? choose(ship) / Math.max(room, 1) : 0));
            const lots = node.hold.map((lot) => {
                const [now, then] = now_and_then(lot);
                return { lot, better: (now - then + best[lot.ship]!) / Math.max(now, 1) };
            }).sort((a, b) => b.better - a.better);
            for (const { lot } of lots) {
                const { ship, goods, amount: all, cost = 0 } = lot, category = categories[goods]!, [now, then] = now_and_then(lot), for_room = best[ship]!;
                let sold = 0;
                if (now >= 0 && !(then - now > for_room && all <= rooms[ship]! && gold >= reserve)) {
                    sold = Math.min(all, takes(rules, here, category, now, economy));
                    unsold += (all - sold) * now;
                }
                if (sold > 0) {
                    gold += now * sold;
                    after_sale(rules, here, category, pays_here[goods]!, sold, economy);
                    trades.push({ kind: "sell", ship, goods, amount: sold });
                }
                if (sold < all) {
                    load(ship, goods, all - sold, lot.from, cost);
                }
            }
        };
        const least = limited ? WORTH_A_PLACE : 0;
        const fill = (ship: number): void => {
            while (places[ship]! > 0 && rooms[ship]! >= FEW && choose(ship) > least && amount >= 1) {
                const { goods, category, n } = chosen!;
                gold -= price * amount;
                after_purchase(rules, here, n, category, amount, price * amount, economy);
                trades.push({ kind: "buy", ship, goods, amount });
                load(ship, goods, amount, from, price);
            }
            gold -= FOOD * fleet.crews[ship]! * days;
        };
        // all sales first: they make the purchases cheaper
        if (limited) {
            if (rules.purse !== Infinity) {
                purse_worth = this.#worth_of_purse(offers, rooms.reduce((sum, room) => sum + room, 0), gold - reserve, { from, to, permit, title });
            }
            sell_some();
        } else {
            for (let ship = 0; ship < rooms.length; ship++) {
                sell(ship);
            }
        }
        for (let ship = 0; ship < rooms.length; ship++) {
            fill(ship);
        }
        let { errands, bonus } = node;
        const cost = node.cost + (arrives - node.clock) / DAY + unpleasant[from * MARKETS + to]! + (hold.length === 0 ? simplicity * EMPTY : 0);
        for (const [i, { ports, worth, days: within }] of this.#now.errands.entries()) {
            if (ports.includes(to) && (errands & (1 << i)) === 0) {
                errands |= 1 << i;
                bonus += worth * Math.max(0, 1 - cost / within);
            }
        }
        const starves = gold < reserve / 2 && days > SHORT_OF_FOOD;
        const changes: Change = { port: from, row: here.slice(0, this.#size), month: this.#month(node.clock), before: node.changes };
        return {
            port: to, clock: arrives, cost, gold, hold, worth: gold + expected + bonus, changes, before: node, trades,
            errands, bonus, starves, unsold,
        };
    }

    /** What is on board, sold here; what the Market has no gold for, at its cost. */
    #worth_now(): number {
        const { guide, here, gold, hold, markets, economies } = this.#now, now = markets.slice(here * ROW, (here + 1) * ROW), base = this.#pays[here]!, economy = economies[here]!;
        return hold.reduce((sum, { goods, amount, cost = 0 }) => {
            const category = guide.categories[goods]!, price = pays(base[goods]!, now[this.#pay_row + category]!), sold = Math.min(amount, takes(this.#rules, now, category, price, economy));
            after_sale(this.#rules, now, category, base[goods]!, sold, economy);
            return sum + price * sold + (amount - sold) * cost;
        }, gold);
    }

    #start(): Node {
        const { here, gold, hold } = this.#now;
        return { port: here, clock: 0, cost: 0, gold, hold, worth: this.#worth_now(), changes: undefined, before: undefined, trades: [], errands: 0, bonus: 0, starves: false, unsold: 0 };
    }

    /** So many of the best ways that he has found, after `best`. */
    public ways(n: number): PortId[][] {
        return this.#ends.sort((a, b) => b.value - a.value).slice(0, n).map(({ node }) => way_to(node).map(({ port }) => port));
    }
    /** Where the ways ended that he has tried out. */
    readonly #ends: { readonly node: Node; readonly value: number }[] = [];

    /** Gold and goods at the end if he goes this way. If it's shorter than the time ahead, he earns as much a day in the rest of it. */
    public along(way: readonly PortId[]): number {
        const start = this.#start();
        let node = start;
        for (const to of way) {
            const next = this.#costs[node.port * MARKETS + to]! === Infinity ? undefined : this.#go(node, to);
            if (!next || next.starves) {
                return -Infinity;
            }
            if (next.cost >= AHEAD) {
                return node.worth + (next.worth - node.worth) * (AHEAD - node.cost) / (next.cost - node.cost);
            }
            node = next;
        }
        return node === start ? start.worth : start.worth + (node.worth - start.worth) * AHEAD / node.cost;
    }

    /** The best way from here. Undefined: there is nowhere to go. */
    public best(): Plan | undefined {
        const start = this.#start(), { worth } = start;
        const waiting: Node[][] = Array.from({ length: AHEAD / STEP }, () => []);
        waiting[0]!.push(start);
        let best: Node | undefined, most = -Infinity, best_value = -Infinity;
        const first_leg = (node: Node): PortId => {
            let first = node;
            while (first.before && first.before !== start) {
                first = first.before;
            }
            return first.port;
        };
        const go = (node: Node, to: PortId, bucket: number): void => {
            const cost = this.#costs[node.port * MARKETS + to]!;
            if (cost === Infinity || this.#closes_loop(node, to)) {
                return;
            }
            const next = this.#go(node, to);
            if (next.starves) {
                return;
            }
            if (next.cost < AHEAD) {
                waiting[Math.max(Math.floor(next.cost / STEP), bucket + 1)]?.push(next); // never into the one that is being worked at
                return;
            }
            // only the part of the last leg that is within the time counts
            const value = node.worth + (next.worth - node.worth) * (AHEAD - node.cost) / (next.cost - node.cost);
            // the same way as last time, unless another one is clearly better
            const more = Math.max(0, value - worth) * HABIT;
            const liked = value + more > best_value && first_leg(next) === this.#now.usual ? value + more : value;
            if (liked > best_value) {
                [best, most, best_value] = [next, value, liked];
            }
            if (this.#is_limited) {
                this.#ends.push({ node: next, value });
            }
        };
        for (const [bucket, nodes] of waiting.entries()) {
            const ranked = nodes.map((node) => ({ node, value: node.worth + this.#later_from(node.port, node.cost, node.worth) })).sort((a, b) => b.value - a.value);
            const in_port = new Map<PortId, number>();
            let followed = 0;
            for (const { node } of ranked) {
                const n = in_port.get(node.port) ?? 0;
                if (followed === this.#care.width || n === this.#care.in_one_port) {
                    continue;
                }
                in_port.set(node.port, n + 1);
                followed++;
                if (node === start) {
                    for (let to = 0; to < MARKETS; to++) {
                        go(node, to as PortId, bucket);
                    }
                    continue;
                }
                const tries = this.#ports_from(node.port, node.worth, this.#rules.purse === Infinity ? undefined : node), back = node.before!.port;
                for (const to of tries) {
                    go(node, to, bucket);
                }
                if (!tries.includes(back)) {
                    go(node, back, bucket);
                }
                for (const [i, { ports }] of this.#now.errands.entries()) {
                    for (const to of (node.errands & (1 << i)) === 0 ? ports : []) {
                        if (to !== node.port && !tries.includes(to) && to !== back) {
                            go(node, to, bucket);
                        }
                    }
                }
            }
        }
        if (!best) {
            return undefined;
        }
        const way = way_to(best);
        return { to: way[0]!.port, trades: way[0]!.trades, row: [...way[0]!.changes!.row], unsold: way[0]!.unsold, way: way.map(({ port }) => port), worth: most, per_day: (most - worth) / AHEAD };
    }
}
