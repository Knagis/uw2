// What the hero does in a Market. All of it goes through the Market's own menu, so its rules, prices and tables are used, never copied; the hero must be inside (Hands.enter).
import { g } from "../../src/game/gen/globals.ts";
import type { GoodsId, ShipSlotId } from "../../src/game/gen/ids.ts";
import { CARGO_PLACES, GOODS_COUNT, ID_NONE, PRICE_CATEGORIES } from "../../src/game/gen/limits.ts";
import { ship_ptr, ship_slot_ptr, supply_ptr } from "../../src/game/main_exe/core/tables.ts";
import { market_places } from "../../src/game/main_exe/port/market_buy.ts";
import { goods_at, market_buy_price, market_goods_category, market_sell_price } from "../../src/game/main_exe/port/market_prices.ts";
import { ship_cargo_used } from "../../src/game/main_exe/port/ships.ts";
import { List } from "../../src/game/main_exe/ui/list.ts";
import { Stuck } from "./device.ts";
import type { Script } from "./game.ts";
import { type Hands, MenuOf } from "./hands.ts";

const Command = { buy: 0, sell: 1, invest: 2 } as const;
/** The table of goods for sale has two columns. */
const COLUMNS = 2;

/** Something for sale, as the table of the Market shows it. */
export interface Offer {
    /** Which row and column of the table: 0, 1 in the first row, 2, 3 in the second. */
    readonly n: number;
    readonly goods: GoodsId;
    readonly price: number;
    /** The specialty of the port, below the others in another colour. */
    readonly is_specialty: boolean;
}

/** What a player sees in Buy Goods and Market Rate. */
export interface Look {
    readonly offers: readonly Offer[];
    /** The price level of each kind of goods as Market Rate says it, in percent: 50 to 150. */
    readonly levels: readonly number[];
    /** What the Market pays for each of the goods, by their number. */
    readonly pays: readonly number[];
}

/** Looks at the Market: what it sells and pays now. It takes no time beside that of the visit. */
export function look(): Look {
    const { places, regional } = market_places();
    return {
        offers: places.map((place, n) => ({ n, goods: goods_at(place), price: market_buy_price(place), is_specialty: n >= regional })),
        levels: Array.from({ length: PRICE_CATEGORIES }, (_, category) => g.cur_port_economy.price_index(category as 0) + 50),
        pays: Array.from({ length: GOODS_COUNT }, (_, goods) => market_sell_price(goods)),
    };
}
export const category_of = (goods: GoodsId): number => market_goods_category(goods);

/** Room for goods on a ship, if one of its five places is free; else 0. */
export function room_on(slot: ShipSlotId): number {
    const supply = supply_ptr(slot);
    const has_place = Array.from({ length: CARGO_PLACES }, (_, i) => supply.cargo_goods(i)).includes(ID_NONE);
    return has_place ? ship_ptr(ship_slot_ptr(slot).ship).max_cargo - ship_cargo_used(slot) : 0;
}

export interface Bought {
    readonly amount: number;
    /** What one of them cost after haggling. */
    readonly price: number;
}
const NOTHING: Bought = { amount: 0, price: 0 };

/**
 * Buys these goods for one ship: `amount`, or as much as it has room and the hero gold for. `haggles`: offers 1 first; then somebody with Negotiation or Accounting gets the lowest price at once.
 * If nobody can, the Market names a price and the hero offers more and more, as a player would, until it's accepted. Returns what was bought.
 */
export function* buy(h: Hands, goods: GoodsId, slot: ShipSlotId, amount = Infinity, haggles = true): Script<Bought> {
    const offer = look().offers.find((one) => one.goods === goods);
    if (!offer) {
        throw new Stuck(`this Market doesn't sell goods ${goods}`);
    }
    const used = ship_cargo_used(slot), gold = g.gold;
    yield* h.choose(MenuOf.market, Command.buy);
    if (h.sees_menu(MenuOf.market)) {
        return NOTHING; // no room or no gold at all
    }
    yield* h.choose_in_grid(offer.n, COLUMNS);
    if (h.sees_yes_no) { // else he is too poor for half the price
        yield* h.say(!haggles);
        const bids = [1, offer.price - 1, offer.price];
        while (h.sees_number && !h.sees_list(List.ship_room)) { // the price
            yield* h.enter_number(bids.length > 0 ? Math.max(bids.shift()!, 1) : offer.price);
        }
        yield* choose_ship_and_amount(h, slot, amount);
    }
    yield* h.back_to(MenuOf.market);
    const bought = ship_cargo_used(slot) - used;
    return bought > 0 ? { amount: bought, price: (gold - g.gold) / bought } : NOTHING;
}

function* choose_ship_and_amount(h: Hands, slot: ShipSlotId, amount: number): Script {
    if (!(yield* h.choose_in_list(List.ship_room, slot))) {
        throw new Stuck(`there is no ship ${slot}`);
    }
    if (h.sees_list(List.ship_room)) {
        return; // it's full
    }
    yield* h.enter_number(Math.min(amount, g.numpad_max));
}

export interface Sold {
    readonly amount: number;
    readonly price: number;
}

/** Sells these goods from one ship: `amount`, or all that it has; with option `market_purse` no more than the Market can pay for. If they are in two of its places, the first one is sold. */
export function* sell(h: Hands, goods: GoodsId, slot: ShipSlotId, amount = Infinity): Script<Sold> {
    const supply = supply_ptr(slot);
    const kinds = Array.from({ length: CARGO_PLACES }, (_, i) => supply.cargo_goods(i)).filter((kind) => kind < GOODS_COUNT);
    const row = kinds.indexOf(goods);
    if (row < 0) {
        return NOTHING;
    }
    const price = market_sell_price(goods), used = ship_cargo_used(slot);
    yield* h.choose(MenuOf.market, Command.sell);
    yield* h.choose_in_list(List.ship_below, slot);
    yield* h.choose_in_grid(row, 1);
    if (h.sees_number) { // else the Market has no gold left
        yield* h.enter_number(Math.min(amount, g.numpad_max));
    }
    yield* h.back_to(MenuOf.market);
    return { amount: used - ship_cargo_used(slot), price };
}

/** Invests so much in the Market, or as much as it takes this month. Returns how much: 0 in a capital, or when it has had enough. */
export function* invest(h: Hands, gold: number): Script<number> {
    const before = g.gold;
    yield* h.choose(MenuOf.market, Command.invest);
    if (h.sees_number) {
        yield* h.enter_number(Math.min(gold, g.numpad_max));
    }
    yield* h.back_to(MenuOf.market);
    return before - g.gold;
}

