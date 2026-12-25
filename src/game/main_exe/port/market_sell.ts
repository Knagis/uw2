// The market: Sell Goods (port.md section 3.3). The hero chooses a ship, goods in it, and how much of them.
import { g } from "../../gen/globals.ts";
import type { GoodsId, ShipSlotId } from "../../gen/ids.ts";
import { CARGO_PLACES, GOODS_COUNT, ID_NONE, PRICE_CATEGORIES } from "../../gen/limits.ts";
import type { Supply } from "../../gen/types.ts";
import { uint_min } from "../../kl/math.ts";
import { text_set_pos } from "../../kl/text/console.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { mul16, s16, s32, u16, u32, u8 } from "../../x86/int.ts";
import { ldiv, lmul, uldiv } from "../../x86/longmath.ts";
import { bookkeeper_says } from "../core/crew.ts";
import { text_print_message } from "../core/messages.ts";
import { supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { set_hit_rect } from "../ui/menu.ts";
import { ask_number } from "../ui/number_pad.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { dialog_vendor_say, dialog_vendor_say_ours } from "../ui/talk.ts";
import { ui_draw_parchment } from "./building.ts";
import { level_paid, market_month, purse_left, set_level_paid } from "./market_month.ts";
import { market_goods_category, market_sell_price } from "./market_prices.ts";
import { fleet_count_active_ships } from "./ships.ts";
import { ui_refresh_panels } from "./side_panels.ts";

const NOTHING_TO_SELL = 21; // message

/** Lists the ships of the fleet that have goods on board; returns how many. @addr 1E5F:6B13 */
export function market_list_ships_with_goods(): u16 {
    const ships = fleet_count_active_ships();
    let n: u16 = 0;
    for (let i = 0; i < ships; i++) {
        const slot = u8(g.list_result(i));
        if (market_ship_has_goods(supply_ptr(slot))) {
            g.set_list_result(n++, slot);
        }
    }
    return n;
}

/** 1 if one of the ship's places for goods isn't empty. @addr 1E5F:6B80 */
export function market_ship_has_goods(supply: Supply): s16 {
    for (let i = 0; i < CARGO_PLACES; i++) {
        if (supply.cargo_goods(i) !== ID_NONE) {
            return 1;
        }
    }
    return 0;
}

/**
 * The table of the goods on a ship, with the price for which the market buys them. Returns the row that the player chooses, or CANCELLED;
 * g.list_result says for each row which of the ship's places it is.
 * @addr 1E5F:6BFC
 */
export function market_draw_cargo_table(supply: Supply): u8 {
    ui_draw_parchment();
    text_set_pos(20, 144);
    text_print_message(407);
    let rows: u8 = 0;
    for (let i = 0; i < CARGO_PLACES; i++) {
        const goods = supply.cargo_goods(i);
        if (goods < GOODS_COUNT) {
            const y = rows * 24 + 160;
            text_set_pos(20, y);
            text_print_message(408, g.goods_names(goods), supply.cargo_qty(i), market_sell_price(goods));
            set_hit_rect(rows, 160, y, 248, 16);
            g.set_list_result(rows++, i);
        }
    }
    set_hit_rect(rows, 104, 136, 368, 160);
    return ui_grid_picker(rows, 1, Grid.cancellable);
}

/**
 * The market buys `amount` of the goods in this place of the ship. Afterwards it pays less: for these goods by one percent for each `Economy +
 * 500` gold, at most 10, and for everything up to 3. These 3 come from the price after the first cut, and from the lowest 16 bits of the sum (option `market_rise_wrap`: all
 * of it). There is no upper limit for the hero's gold here. Option `market_two_levels`: only what the market pays goes down, not what it asks.
 */
function sell(slot: ShipSlotId, supply: Supply, place: u16, amount: s32): void {
    const port = g.cur_port_economy;
    const goods = supply.cargo_goods(place);
    const category = market_goods_category(goods);
    const lower = (kind: u16, by: u16): void => {
        const level = level_paid(port, kind);
        set_level_paid(port, kind, u8(level - uint_min(level, by)));
    };
    const price = u16(market_sell_price(goods));
    const paid = lmul(price, amount);
    g.gold = u32(g.gold + paid);
    supply.set_cargo_qty(place, u16(supply.cargo_qty(place) - amount));
    market_month.pays(port, category, paid);
    lower(category, uint_min(10, u16(ldiv(paid, u16(port.commerce + 500)))));
    const at_new_price = mul16(u16(market_sell_price(goods)), u16(amount));
    const counted = opt.market_rise_wrap ? at_new_price : u16(at_new_price);
    for (let kind: u16 = 0; kind < PRICE_CATEGORIES; kind++) {
        lower(kind, u16(Math.min(3, uldiv(counted, 1000))));
    }
    if (supply.cargo_qty(place) === 0) {
        supply.set_cargo_goods(place, ID_NONE);
    }
    if (amount > 0) {
        gameEvent?.({ kind: "goodsSold", port: g.cur_port, ship: slot, goods, amount, price });
    }
    ui_refresh_panels();
}

/** So many of these goods the market still takes: with option `market_purse` as many as it can pay for. */
function most_taken(goods: GoodsId): s32 {
    const price = market_sell_price(goods);
    return opt.market_purse && price > 0 ? ldiv(purse_left(g.cur_port_economy, market_goods_category(goods)), price) : 0x7FFFFFFF;
}

const HOW_MAY_I_HELP = 0; // message

/**
 * Sells what is on this ship, until the player presses Esc (false) or there is nothing left (true). Option `market_purse`: the number pad goes up to what the market can pay for. If that is less than
 * the ship has, the keeper says meanwhile how much gold he has left; if it isn't even enough for one piece, he says no.
 */
function sell_from_ship(slot: ShipSlotId): boolean {
    const supply = supply_ptr(slot);
    while (market_ship_has_goods(supply)) {
        const row = market_draw_cargo_table(supply);
        if (row === CANCELLED) {
            return false;
        }
        const place = u8(g.list_result(row));
        const most = most_taken(supply.cargo_goods(place));
        if (most === 0) {
            dialog_vendor_say_ours("market_purse_empty");
            ui_wait_key_caret();
            continue;
        }
        const on_board = s16(supply.cargo_qty(place)), is_limited = most < on_board;
        if (is_limited) {
            const category = market_goods_category(supply.cargo_goods(place));
            dialog_vendor_say_ours("market_purse_limit", purse_left(g.cur_port_economy, category), g.price_category_names(category));
        }
        const amount = ask_number(0, s32(Math.min(most, on_board)));
        if (is_limited) {
            dialog_vendor_say(HOW_MAY_I_HELP);
        }
        if (amount !== undefined) {
            sell(slot, supply, place, amount);
        }
    }
    return true;
}

/** Sell Goods. @addr 1E5F:6CD4 */
export function market_cmd_sell_goods(): void {
    if (fleet_count_active_ships() === 0) {
        return;
    }
    let told = false; // has a mate just said that there is nothing left?
    for (let ships; (ships = market_list_ships_with_goods()) !== 0; ) {
        const slot = choose_from_list(List.ship_below, ships);
        if (slot === undefined) {
            return;
        }
        told = sell_from_ship(u8(slot));
        if (told) {
            bookkeeper_says(NOTHING_TO_SELL);
        }
    }
    if (!told) {
        bookkeeper_says(NOTHING_TO_SELL);
    }
}
