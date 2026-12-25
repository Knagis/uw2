// Where to sell goods: what somebody with Accounting says in Log of Goods (fleet_menu.ts) with option `bookkeeper_two_ports` or `market_purse` (decomp repo, docs/port/market_purse.md). The original names the
// port that pays most, wherever it is, and however much it can pay for.
import { g } from "../../gen/globals.ts";
import type { GoodsId, PortId } from "../../gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { imul16, s16, s32, u16, udiv16, urem16 } from "../../x86/int.ts";
import { ldiv, lrem } from "../../x86/longmath.ts";
import { calendar_days_in_month } from "../core/calendar.ts";
import { port_economy_ptr, port_ptr, region_prices_ptr } from "../core/tables.ts";
import { NO_WAY, ways_to_ports } from "../world/sea_distance.ts";
import { purse_left } from "./market_month.ts";
import { market_goods_category, price_paid_in } from "./market_prices.ts";

export const VISITED = 0x40; // port_t.flags

/** So many cells of the chart a loaded fleet makes in a day: 24 steps on the map of the world. */
const CELLS_A_DAY = 8;
/** Earnings so far away count half, twice as far a quarter, and so on: 40 days at sea. The cases by which it was chosen are in market_purse.md. */
const HALF_AWAY = 320, EIGHTH = HALF_AWAY >> 3;
/** What is left of 10,000 after each eighth of the way. */
const LEFT = [10_000, 9170, 8409, 7711, 7071, 6484, 5946, 5453, 5000] as const, WHOLE = 10_000;

export interface GoodPort {
    readonly port: PortId;
    /** So many of the goods its Market can pay for when he arrives, of those that he has. */
    readonly amount: s32;
}

/** What these earnings count if they are so far away. */
function worth(earnings: s32, way: u16): s32 {
    const eighths = udiv16(way, EIGHTH), n = eighths & 7;
    const step = s16(LEFT[n]! - LEFT[n + 1]!), left = s32(LEFT[n]! - ldiv(imul16(step, s16(urem16(way, EIGHTH))), EIGHTH));
    const value = earnings >> (eighths >> 3);
    return s32(s32(ldiv(value, WHOLE) * left) + ldiv(s32(lrem(value, WHOLE) * left), WHOLE));
}

/** Would he get there only in the next month, when all purses are full again? */
const is_next_month = (way: u16): boolean => u16(g.date.day + udiv16(way, CELLS_A_DAY)) >= calendar_days_in_month(); // the first day is 0

/** The two best ports for selling so many of these goods, the better one first, of all that the hero has visited: by what he would earn there, and how far it is by sea. Fewer if no other one pays for them. */
export function best_ports_for(goods: GoodsId, amount: s32): GoodPort[] {
    const ways = ways_to_ports(), category = market_goods_category(goods);
    const known: (GoodPort & { readonly value: s32 })[] = [];
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        const economy = port_economy_ptr(port), price = price_paid_in(economy, region_prices_ptr(economy.price_zone), goods);
        if (price > 0 && ways[port] !== NO_WAY && port_ptr(port).flags & VISITED) {
            const sold = s32(Math.min(amount, ldiv(purse_left(economy, category, is_next_month(ways[port]!)), price)));
            known.push({ port, amount: sold, value: worth(s32(sold * price), ways[port]!) });
        }
    }
    return known.filter(({ value }) => value > 0).toSorted((a, b) => b.value - a.value).slice(0, 2);
}
