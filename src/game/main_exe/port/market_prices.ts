// What the goods cost in the market of the current port (port.md section 3.1). It sells up to nine kinds of goods of its region, in the places 0
// to 8, and the port's specialty, in the place behind them. Each of the ten kinds of goods has its own price level in every port, which goes up
// when the hero buys and down when he sells.
import { g } from "../../gen/globals.ts";
import type { GoodsId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE, MARKET_PLACES, NATION_NONE, PRICE_CATEGORIES } from "../../gen/limits.ts";
import type { PortEconomy, RegionPrices } from "../../gen/types.ts";
import { imul16, mul16, type s16, type s32, u16, type u8, udiv16 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { opt } from "../options.ts";
import { CONTROLLER } from "./controller.ts";
import { level_paid } from "./market_month.ts";

const TAX_FREE_PERMIT = 35; // item: that of nation 0; the others follow
/** The shown price level is this much higher than port_economy_t.price_index: 50 is 100 %. */
export const PRICE_LEVEL_BASE = 50;

/** Which of the ten kinds of goods this is: 0 spices ... 9 others. The price level goes by it. @addr 1E5F:62A4 */
export function market_goods_category(goods: u8): u16 {
    for (let category: u16 = 0; category < PRICE_CATEGORIES; category++) {
        if (g.goods_category_bounds(category) > goods) {
            return category;
        }
    }
    return 0;
}

/** 1 if the hero has the Tax Free Permit of the nation that the port belongs to. It saves him 20 % when he buys. @addr 1E5F:62C7 */
export function market_has_tax_permit(): s16 {
    const nation = g.cur_port_display.flags & CONTROLLER;
    if (nation < NATION_NONE) {
        for (let i = 0; i < INVENTORY_SIZE; i++) {
            if (g.inventory(i) === TAX_FREE_PERMIT + nation) {
                return 1;
            }
        }
    }
    return 0;
}

/** The place belongs to goods of the region; otherwise it means the specialty. */
const is_regional = (place: u8): boolean => place < MARKET_PLACES && g.cur_region_prices.goods(place) !== ID_NONE;

/** What is sold in this place of the market. */
export const goods_at = (place: u8): GoodsId => is_regional(place) ? g.cur_region_prices.goods(place) : g.cur_port_economy.specialty;

/** The base price of what is sold in this place. */
export const base_at = (place: u8): u16 => is_regional(place) ? g.cur_region_prices.buy_base(place) : g.cur_port_economy.specialty_price;

/** A base price at this level. `percent`: 100, or 200 for half the price. */
const at_level = (level: u8, base: u16, percent: s16): s32 => ldiv(imul16(level + PRICE_LEVEL_BASE, base), percent);

/**
 * What the market asks for the goods in this place; from the first free place on it's the specialty:
 * `level % of the base price`, and 20 % tax without the permit (see market_has_tax_permit).
 * @addr 1E5F:62F3
 */
export function market_buy_price(place: u8): u16 {
    const price = u16(at_level(g.cur_port_economy.price_index(market_goods_category(goods_at(place))), base_at(place), 100));
    return udiv16(u16(mul16(price, market_has_tax_permit() ? 10 : 12)), 10);
}

/** What the market of any port pays for goods: `level % of the base price`; for its own specialty only half. `region`: that of the port. */
export function price_paid_in(port: PortEconomy, region: RegionPrices, goods: GoodsId): s32 {
    const level = level_paid(port, market_goods_category(goods));
    return goods === port.specialty ? at_level(level, port.specialty_price, 200) : at_level(level, region.sell_base(goods), 100);
}

/** What the market pays for goods, see price_paid_in. @addr 1E5F:6B9A */
export function market_sell_price(goods: GoodsId): s32 {
    return price_paid_in(g.cur_port_economy, g.cur_region_prices, goods);
}

/**
 * What the market asks for these goods, for Market Rate; 0 if they aren't among those of its region. Also says the price if the port's Economy
 * is too low to sell them.
 * @addr 1E5F:70E7
 */
export function market_rate_asking_price(goods: GoodsId): u16 {
    for (let place = 0; place < MARKET_PLACES; place++) {
        if (g.cur_region_prices.goods(place) === goods) {
            return market_buy_price(place);
        }
    }
    return 0;
}

/**
 * What Market Rate says that the specialty costs. The original takes the goods' number for a place in the market: below 9 (spices, Tobacco, Tea,
 * Coffee) that can be something else (option market_rate_specialty).
 */
export const shown_specialty_price = (goods: GoodsId): u16 => market_buy_price(opt.market_rate_specialty ? MARKET_PLACES : goods);
