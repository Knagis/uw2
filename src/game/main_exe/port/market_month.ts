// Rules for the Market that the original doesn't have, so what they remember is kept beside the game's memory. How much gold each Market still has for the hero's goods this month: option `market_purse`
// (decomp repo docs/port/market_purse.md), kept with a saved game behind the slots of KOUKAI2.DAT. And two experiments of the trading bot (trade_bot.md), which a
// saved game doesn't have: how much of its own goods is left, and a price level of its own for what it buys; after loading, both are as at the beginning of a month.
import type { GoodsId, PortId } from "../../gen/ids.ts";
import { GOODS_COUNT, PORT_SUPPLY_FIRST, PRICE_CATEGORIES } from "../../gen/limits.ts";
import type { PortEconomy } from "../../gen/types.ts";
import { is_object } from "../../shared/save_extras.ts";
import { s32, u16, type u8 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { port_economy_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";

export interface MarketSizes {
    /** Option `market_purse`: so much gold for each point of the Economy, every month ... */
    purse: number;
    /** ... and at most so much of it for goods of one category. */
    purse_one_kind: number;
    /** Option `market_stock`: so many pieces of each of its goods for each point of the Economy, every month ... */
    stock: number;
    /** ... or, unless this is 0, pieces that are worth so much gold for each point at the base price: many cheap ones, few dear ones. */
    stock_in_gold: number;
}
export const DEFAULT_SIZES: Readonly<MarketSizes> = { purse: 400, purse_one_kind: 200, stock: 1, stock_in_gold: 0 };
/** How large the purses and the stocks are. Only a run of the trading bot changes them. @unsaved like the options, for the whole run */
export const market_sizes: MarketSizes = { ...DEFAULT_SIZES };

interface Deals {
    /** Gold that the Market has paid to the hero this month, for each of the ten categories. */
    readonly paid: s32[];
    /** How much of each of the goods it has sold to him. */
    readonly sold: s32[];
}
const NOTHING: readonly s32[] = Array.from({ length: PRICE_CATEGORIES }, () => 0);
type ByPort<T> = readonly (readonly [u16, T])[];
interface MonthState {
    readonly deals: ByPort<Deals>;
    readonly levels: ByPort<readonly u8[]>;
}

/** What the Markets remember beside the game's memory. The ports go by the address of their economy. */
class MarketMonth {
    #deals = new Map<u16, Deals>();
    #levels = new Map<u16, u8[]>();

    #deals_in(port: PortEconomy): Deals {
        let deals = this.#deals.get(u16(port.p));
        if (!deals) {
            deals = { paid: Array.from({ length: PRICE_CATEGORIES }, () => 0), sold: Array.from({ length: GOODS_COUNT }, () => 0) };
            this.#deals.set(u16(port.p), deals);
        }
        return deals;
    }
    public paid(port: PortEconomy): readonly s32[] {
        return this.#deals.get(u16(port.p))?.paid ?? NOTHING;
    }
    public sold(port: PortEconomy): readonly s32[] {
        return this.#deals_in(port).sold;
    }
    /** The Market has paid so much for goods of this category. */
    public pays(port: PortEconomy, category: u16, gold: s32): void {
        const { paid } = this.#deals_in(port);
        paid[category] = s32(paid[category]! + gold);
    }
    public sells(port: PortEconomy, goods: GoodsId, amount: s32): void {
        const { sold } = this.#deals_in(port);
        sold[goods] = s32(sold[goods]! + amount);
    }
    /** A new month: all purses and stocks are full again. */
    public refill(): void {
        this.#deals.clear();
    }

    /** The port's levels for what it buys; undefined: they are still those for what it sells. */
    public levels(port: PortEconomy): readonly u8[] | undefined {
        return this.#levels.get(u16(port.p));
    }
    /** From now on the port has levels of its own for what it buys, if it hadn't. */
    public own_levels(port: PortEconomy): u8[] {
        let levels = this.#levels.get(u16(port.p));
        if (!levels) {
            levels = Array.from({ length: PRICE_CATEGORIES }, (_, category) => port.price_index(u16(category)));
            this.#levels.set(u16(port.p), levels);
        }
        return levels;
    }

    /** Another game, new or loaded. */
    public forget(): void {
        this.#deals.clear();
        this.#levels.clear();
    }
    public save(): MonthState {
        return structuredClone({ deals: [...this.#deals], levels: [...this.#levels] });
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: MonthState | undefined): void {
        const { deals, levels } = structuredClone(state) ?? { deals: [], levels: [] };
        this.#deals = new Map(deals);
        this.#levels = new Map(levels.map(([port, own]) => [port, [...own]]));
    }
}
export const market_month = new MarketMonth();

const FILE_VERSION = 1;
/** What the Markets have paid this month, for a saved game: `{ v: 1, paid: { "2": [0, 500, ...] } }`, by the number of the port, for each of the ten categories. */
export const market_purse_in_file = {
    save(): unknown {
        if (!opt.market_purse) {
            return undefined;
        }
        const paid: Record<string, readonly s32[]> = {};
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            const gold = market_month.paid(port_economy_ptr(port));
            if (gold.some((amount) => amount !== 0)) {
                paid[port] = gold;
            }
        }
        return Object.keys(paid).length > 0 ? { v: FILE_VERSION, paid } : undefined;
    },
    /** What doesn't look right is left out. */
    load(data: unknown): void {
        if (!is_object(data) || data.v !== FILE_VERSION || !is_object(data.paid)) {
            return;
        }
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            const gold = data.paid[port];
            for (let category = 0; category < PRICE_CATEGORIES && Array.isArray(gold); category++) {
                const amount: unknown = gold[category];
                if (typeof amount === "number" && amount > 0 && amount === s32(amount)) {
                    market_month.pays(port_economy_ptr(port), u16(category), s32(amount));
                }
            }
        }
    },
};

/** The most that a number of the game can be: no limit. */
const NO_LIMIT: s32 = 0x7FFFFFFF;

/**
 * So much gold the Market still has this month for goods of this category: `purse x Economy`, less what it has paid, and at most `purse_one_kind x Economy`, less what it has paid for such goods.
 * `next_month`: how much it will have then, when it is full again.
 */
export function purse_left(port: PortEconomy, category: u16, next_month = false): s32 {
    if (!opt.market_purse) {
        return NO_LIMIT;
    }
    const { purse, purse_one_kind } = market_sizes, paid = next_month ? NOTHING : market_month.paid(port);
    const all = s32(s32(purse * port.commerce) - paid.reduce<s32>((sum, gold) => s32(sum + gold), 0));
    const of_kind = s32(s32(purse_one_kind * port.commerce) - paid[category]!);
    return s32(Math.max(0, Math.min(all, of_kind)));
}

/** So many of these goods, which cost `base` at the base price, the Market still has this month. */
export function stock_left(port: PortEconomy, goods: GoodsId, base: u16): s32 {
    if (!opt.market_stock) {
        return NO_LIMIT;
    }
    const { stock, stock_in_gold } = market_sizes;
    const all = stock_in_gold > 0 && base > 0 ? ldiv(s32(stock_in_gold * port.commerce), base) : s32(stock * port.commerce);
    return s32(Math.max(0, all - market_month.sold(port)[goods]!));
}

/** The price level for what the Market buys: port_economy_t.price_index as for what it sells, or its own one with option `market_two_levels`. */
export const level_paid = (port: PortEconomy, category: u16): u8 => (opt.market_two_levels ? market_month.levels(port)?.[category] : undefined) ?? port.price_index(category);

/** Changes the level for what the Market sells; without option `market_two_levels` that is the one for what it buys, too. */
export function set_level_asked(port: PortEconomy, category: u16, level: u8): void {
    if (opt.market_two_levels) {
        market_month.own_levels(port); // the other one stays where it is
    }
    port.set_price_index(category, level);
}
/** Changes the level for what the Market buys; see set_level_asked. */
export function set_level_paid(port: PortEconomy, category: u16, level: u8): void {
    if (opt.market_two_levels) {
        market_month.own_levels(port)[category] = level;
    } else {
        port.set_price_index(category, level);
    }
}
