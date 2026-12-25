// The market (port.md section 3): its menu, Invest and Market Rate. Buy Goods is in market_buy.ts, Sell Goods in market_sell.ts, the prices in
// market_prices.ts.
import { G, g } from "../../gen/globals.ts";
import type { GoodsId } from "../../gen/ids.ts";
import { PRICE_CATEGORIES } from "../../gen/limits.ts";
import { uint_min } from "../../kl/math.ts";
import { text_puts, text_set_pos, text_set_x } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { s16, s32, u16, u32, u8 } from "../../x86/int.ts";
import { bookkeeper_says } from "../core/crew.ts";
import { fill_list } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { fame_ptr, port_ptr, region_prices_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { List, ListFlag, NOTHING_CHOSEN, ui_list_window } from "../ui/list.ts";
import { ask_number } from "../ui/number_pad.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_adds_ours, dialog_vendor_say, vendor_says } from "../ui/talk.ts";
import { building_command, building_restore_screen, draw_long_parchment, is_greeted, ui_draw_parchment, with_menu } from "./building.ts";
import { own_support, port_is_capital, port_refresh_controller, shift_support } from "./controller.ts";
import { purse_left } from "./market_month.ts";
import { market_rate_asking_price, market_sell_price, PRICE_LEVEL_BASE, shown_specialty_price } from "./market_prices.ts";
import { says_where_job_goods_are } from "./sellers.ts";
import { fleet_count_active_ships } from "./ships.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import { Building } from "./town.ts";

const MENU = 6; // in MENU.DAT
const BUY_AND_SELL = 3; // bits of g.menu_disabled_mask
const WELL_KNOWN = 1000; // trade fame: the market knows the hero's name

// ------------------------------------------------------------ Invest
const MOST_INVESTED = 50_000; // in a month

/** See shift_support; in the market the port's Economy decides how much gold is a percent. @addr 1E5F:6EB5 */
export function market_invest_support(amount: u16): void {
    shift_support(amount, g.cur_port_economy.commerce);
}

/** Invest: raises the port's Economy at the end of the month, and at once the support for the hero's nation. @addr 1E5F:6FD7 */
export function market_cmd_invest(): void {
    const capital = port_is_capital();
    if (capital) {
        vendor_says(2, port_ptr(g.cur_port).name, g.nation_names(capital & 0xF));
        return;
    }
    const port = g.cur_port_economy;
    if (port.commerce_invest >= MOST_INVESTED) {
        vendor_says(7);
        return;
    }
    dialog_vendor_say(8);
    const gold = u16(Math.min(s32(g.gold), MOST_INVESTED));
    if (gold === 0) {
        bookkeeper_says(28);
        return;
    }
    const amount = u16(ask_number(0, s32(uint_min(gold, u16(MOST_INVESTED - port.commerce_invest)))) ?? 0);
    if (amount === 0) {
        vendor_says(13);
        return;
    }
    vendor_says(amount < 500 ? 14 : amount < 10_000 ? 15 : 16);
    port.commerce_invest = u16(port.commerce_invest + amount);
    g.gold = u32(g.gold - amount);
    market_invest_support(amount);
    gameEvent?.({ kind: "invested", port: g.cur_port, building: Building.market, gold: amount, support: own_support() });
    port_refresh_controller();
    ui_refresh_panels();
}

// ------------------------------------------------------------ Market Rate
/** The texts of the table stand three times in the program: for a table on one page, and for the first and the second of two. */
interface RateTexts {
    readonly name: u16;
    readonly asks: u16;
    readonly specialty: u16;
    readonly not_sold: u16;
    readonly pays: u16;
}
const ONE_PAGE: RateTexts = { name: G.fmt_rate_goods, asks: G.fmt_rate_asks, specialty: G.fmt_rate_specialty, not_sold: G.str_rate_not_sold, pays: G.fmt_rate_pays };
const PAGE_1: RateTexts = { name: G.fmt_rate_goods_1, asks: G.fmt_rate_asks_1, specialty: G.fmt_rate_specialty_1, not_sold: G.str_rate_not_sold_1, pays: G.fmt_rate_pays_1 };
const PAGE_2: RateTexts = { name: G.fmt_rate_goods_2, asks: G.fmt_rate_asks_2, specialty: G.fmt_rate_specialty_2, not_sold: G.str_rate_not_sold_2, pays: G.fmt_rate_pays_2 };
const PAGE_ROWS = 5, ROW = 24;

/** A row of the table: what the goods are called, what they cost here, and what the market pays for them. */
function rate_row(goods: GoodsId, row: number, texts: RateTexts): void {
    text_set_pos(20, 144);
    text_print_message(379); // the line above the table, again for each row
    text_set_pos(20, s16(row * ROW + 168));
    text_printf(texts.name, g.goods_names(goods));
    text_set_x(36);
    const price = market_rate_asking_price(goods);
    if (price !== 0) {
        text_printf(texts.asks, price);
    } else if (goods === g.cur_port_economy.specialty) {
        text_printf(texts.specialty, shown_specialty_price(goods));
    } else {
        text_puts(texts.not_sold);
    }
    text_set_x(48);
    text_printf(texts.pays, market_sell_price(goods));
}

/**
 * Market Rate for one kind of goods: the price level, and a table with all its goods; from six on, it takes two pages. Option `market_rate_one_page`: one longer page. Option `market_purse`: the keeper also
 * says how much gold he has left for such goods.
 * @addr 1E5F:7111
 */
export function market_rate_show_category(category: s16): void {
    dialog_vendor_say(151, g.price_category_names(u16(category)), g.cur_port_economy.price_index(u16(category)) + PRICE_LEVEL_BASE);
    if (opt.market_purse) {
        const left = purse_left(g.cur_port_economy, u16(category));
        dialog_vendor_adds_ours(left > 0 ? "market_purse_left" : "market_purse_none", left);
    }
    const first = category === 0 ? 0 : g.goods_category_bounds(u16(category - 1));
    const count = g.goods_category_bounds(u16(category)) - first;
    const show = (from: number, to: number, texts: RateTexts): void => {
        for (let i = from; i < to; i++) {
            rate_row(u8(first + i), i - from, texts);
        }
    };
    if (opt.market_rate_one_page) {
        draw_long_parchment(u16(Math.max(0, count - PAGE_ROWS) * ROW));
        show(0, count, ONE_PAGE);
        return;
    }
    ui_draw_parchment();
    if (count <= PAGE_ROWS) {
        show(0, count, ONE_PAGE);
        return;
    }
    show(0, PAGE_ROWS, PAGE_1);
    ui_wait_key_caret();
    ui_draw_parchment();
    show(PAGE_ROWS, count, PAGE_2);
}

/** Market Rate. @addr 1E5F:73B5 */
export function market_cmd_market_rate(): void {
    const count = fill_list(Array(PRICE_CATEGORIES).keys());
    for (let category; (category = ui_list_window(List.goods_category | ListFlag.close, count)) !== NOTHING_CHOSEN; ) {
        market_rate_show_category(category);
    }
}

// ------------------------------------------------------------ the building
/** The market, from the greeting until the player presses Esc in its menu. Option `job_goods_hint`: after the greeting the keeper says where the goods are sold that the hero has to bring somebody. @addr 1E5F:73E1 */
export function market_main(): void {
    g.cur_port_display = port_ptr(g.cur_port);
    g.cur_region_prices = region_prices_ptr(g.cur_port_economy.price_zone);
    if (is_greeted()) {
        const is_known = fame_ptr(g.hero_id).trade >= WELL_KNOWN;
        dialog_vendor_say(is_known ? 1 : 0, g.hero.given_name, g.hero.family_name);
        if (opt.job_goods_hint) {
            says_where_job_goods_are();
        }
    }
    with_menu(MENU, (items) => {
        for (;;) {
            if (fleet_count_active_ships() === 0) {
                g.menu_disabled_mask |= BUY_AND_SELL;
            }
            if (building_command(4, items, (item) => g.market_cmds(item)) === CANCELLED) {
                return;
            }
            building_restore_screen();
        }
    });
}
