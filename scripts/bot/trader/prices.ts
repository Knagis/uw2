// How the trader reckons with prices: the rules of the Market (port.md section 3) as a player of a guide knows them, for any port and any price levels, not only for the one where he is. In his own port
// the numbers are exact, which test/trader.test.ts compares with the game's functions. A level is the game's number, 0 to 100; 50 means 100 % of the base price.
//
// Also the rules that are tried out (options of the kind "experiment"): a purse, a stock, two price levels. What he knows of a Market then is a row of numbers, see `Row`.
import { opt } from "../../../src/game/main_exe/options.ts";
import { market_sizes } from "../../../src/game/main_exe/port/market_month.ts";

export const CATEGORIES = 10;
export const NORMAL = 50;
/** The specialty is sold out from this level on. */
export const SOLD_OUT = 90;

/** What the Market asks for goods with this base price. */
export const asks = (base: number, level: number, has_permit: boolean): number => Math.floor(Math.floor((level + 50) * base / 100) * (has_permit ? 10 : 12) / 10);
/** The lowest price with Negotiation; `title`: the hero's if the port belongs to his nation, else 0. For cheap goods the Market doesn't haggle down to it. */
export const haggled = (price: number, title: number): number => {
    const lowest = Math.floor(price * (19 - title) / 20), accepted = price - Math.floor((price - lowest) / 2);
    return accepted - lowest <= 1 ? accepted : lowest;
};
/** What the Market pays. */
export const pays = (base: number, level: number): number => Math.floor((level + 50) * base / 100);

const low_word = (value: number): number => (opt.market_rise_wrap ? value : value % 0x10000);

/** After a purchase for `spent` gold: the level of these goods goes up most, the other ones a little. A category that doesn't exist: only the other ones. */
export function raise(levels: Float64Array, category: number, spent: number, economy: number): void {
    const counted = low_word(spent);
    if (category < CATEGORIES) {
        levels[category] = Math.min(100, levels[category]! + Math.min(10, Math.floor(counted / (economy + 500))));
    }
    const all = Math.min(3, Math.floor(counted / 1000));
    for (let i = 0; i < CATEGORIES; i++) {
        levels[i] = Math.min(100, levels[i]! + all);
    }
}

/** After a sale of `amount` with this base price. `first`: where the ten levels for what the Market buys begin. */
export function lower(levels: Float64Array, category: number, base: number, amount: number, economy: number, first = 0): void {
    const own = first + category;
    levels[own] = Math.max(0, levels[own]! - Math.min(10, Math.floor(pays(base, levels[own]!) * amount / (economy + 500))));
    const all = Math.min(3, Math.floor(low_word(pays(base, levels[own]!) * amount) / 1000));
    for (let i = first; i < first + CATEGORIES; i++) {
        levels[i] = Math.max(0, levels[i]! - all);
    }
}

/** A level goes back by 1 to 5 at each month's end, 3 on average; near 50 it goes up and down. */
const BACK_IN_A_MONTH = 3;
export const drifted = (level: number, months: number): number => {
    const back = BACK_IN_A_MONTH * months;
    return level > NORMAL ? Math.max(NORMAL, level - back) : Math.min(NORMAL, level + back);
};

// ------------------------------------------------------------ the rules that are tried out
export interface Rules {
    /** Gold a month for each point of the Economy, and the part of it for one category; Infinity: no limit. */
    readonly purse: number;
    readonly one_kind: number;
    /** Pieces a month for each point, or pieces worth so much gold at the base price; Infinity and 0: no limit. */
    readonly stock: number;
    readonly stock_in_gold: number;
    readonly two_levels: boolean;
}
export const ORIGINAL: Rules = { purse: Infinity, one_kind: 1, stock: Infinity, stock_in_gold: 0, two_levels: false };
export const is_limited = ({ purse, stock, two_levels }: Rules): boolean => purse !== Infinity || stock !== Infinity || two_levels;
/** Those of the game that runs now. */
export const rules_now = (): Rules => ({
    purse: opt.market_purse ? market_sizes.purse : Infinity, one_kind: market_sizes.purse_one_kind / market_sizes.purse,
    stock: opt.market_stock ? market_sizes.stock : Infinity, stock_in_gold: opt.market_stock ? market_sizes.stock_in_gold : 0, two_levels: opt.market_two_levels,
});

/**
 * Where the numbers of a Market are in its row: ten price levels for what it sells, ten for what it buys (only with `two_levels`, else the first ten are both), the gold that it has paid him this month,
 * for each category and in all, and how many of each of its goods he has bought, in the order of PortFacts.wares.
 */
export const Row = { asks: 0, pays: 10, paid: 20, paid_in_all: 30, bought: 31 } as const;
export const ROW = 41;

export const purse_of = (rules: Rules, economy: number): number => Math.trunc(rules.purse * economy);
export const stock_of = (rules: Rules, base: number, economy: number): number => Math.trunc(rules.stock_in_gold > 0 && base > 0 ? rules.stock_in_gold * economy / base : rules.stock * economy);

/** So many pieces the Market can still pay for this month at this price. */
export function takes(rules: Rules, row: Float64Array, category: number, price: number, economy: number): number {
    if (rules.purse === Infinity || price <= 0) {
        return Infinity;
    }
    const purse = purse_of(rules, economy);
    return Math.max(0, Math.floor(Math.min(purse - row[Row.paid_in_all]!, Math.trunc(purse * rules.one_kind) - row[Row.paid + category]!) / price));
}
/** So many pieces of its n-th goods the Market still has this month. */
export const has_left = (rules: Rules, row: Float64Array, n: number, base: number, economy: number): number =>
    (rules.stock === Infinity ? Infinity : Math.max(0, stock_of(rules, base, economy) - row[Row.bought + n]!));

/** After a sale: the levels, and the purse. */
export function after_sale(rules: Rules, row: Float64Array, category: number, base: number, amount: number, economy: number): void {
    const first = rules.two_levels ? Row.pays : Row.asks, paid = pays(base, row[first + category]!) * amount;
    row[Row.paid + category]! += paid;
    row[Row.paid_in_all]! += paid;
    lower(row, category, base, amount, economy, first);
}
/** After a purchase of `amount` of its n-th goods for `spent` gold. */
export function after_purchase(rules: Rules, row: Float64Array, n: number, category: number, amount: number, spent: number, economy: number): void {
    row[Row.bought + n]! += amount;
    raise(row, category, spent, economy);
}
