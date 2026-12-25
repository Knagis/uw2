// The panels left and right of the town view (port.md section 2): date, time, fame and gold of the hero; name and economy of the port.
// Their titles are part of the background picture; only numbers and names are written.
import { G, g } from "../../gen/globals.ts";
import type { MarketRegionId } from "../../gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { text_columns, text_puts, text_set_pos, text_set_x } from "../../kl/text/console.ts";
import { ORIGINAL_FONT, text_font } from "../../kl/text/font.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { idiv16, mul16, s16, s32, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { ldiv, lrem } from "../../x86/longmath.ts";
import { message_columns, text_print_message } from "../core/messages.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { fame_ptr, port_economy_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";

const WHITE = 7;
const CHAR_A = 0x41;
const CHAR_P = 0x50;

/** Column in the middle of the right panel. */
const MIDDLE = 70;
const FIRST_REGION_NAME = 385; // message number

/**
 * Width of the region names in characters, as the original believes. It is one too small for North Africa, Ottoman Empire, Southeast Asia
 * and Far East, so these are a column too far to the right.
 */
const REGION_WIDTHS: readonly u8[] = [7, 15, 17, 11, 13, 11, 15, 13, 11, 11, 5, 13, 7];
const region_columns = (region: MarketRegionId): s16 =>
    s16(text_font === ORIGINAL_FONT ? REGION_WIDTHS[region]! : message_columns(u16(region + FIRST_REGION_NAME)));

/** Where a text of this width begins so that it is in the middle of the right panel. */
const centered = (columns: s16): s16 => s16(MIDDLE - idiv16(columns, 2));

/** The fame that matters in the hero's story: its name, and how much. */
function main_fame(): [u16, u16] {
    const fame = fame_ptr(g.hero_id);
    switch (g.hero_id) {
        case 1: // Catalina Erantzo
        case 2: // Otto Baynes
            return [G.str_piracy, fame.piracy];
        case 5: // Ali Vezas
            return [G.str_trade, fame.trade];
        default: // Joao Franco, Ernst von Bohr, Pietro Conti
            return [G.str_adventure, fame.adventure];
    }
}

/** Writes a value that the side panels show. */
function put(x_col: s16, y: s16, fmt: u16, ...values: number[]): void {
    text_set_pos(x_col, y);
    text_printf(fmt, ...values);
}

/** Average of the ten price levels in the current port. The game shows it plus 50, as a percentage. @addr 0FC4:B480 */
export function port_rate_average(): s16 {
    let sum: s16 = 0;
    for (let i = 0; i < 10; i++) {
        sum = s16(sum + g.cur_port_economy.price_index(i));
    }
    return idiv16(sum, 10);
}

/**
 * Writes everything that the panels left and right of the town view show. Also sets g.cur_port_economy; in a supply port, which has no
 * economy, that stays at the last port that has one. Option `clock_24h`: the time from 00:00 to 23:40.
 * @addr 0000:83DC
 */
export function port_draw_side_panels(): void {
    text_puts(G.str_panel_colors);
    put(1, 32, G.fmt_year, g.date.year + 1);
    put(1, 16, G.fmt_month_day, g.month_abbrev_ptrs(g.month), g.day + 1);
    const tick = g.time_tick; // 3 in an hour
    const hour = u8(urem16(udiv16(tick, 3) + 11, 12) + 1);
    const minute = u8(mul16(urem16(tick, 3), 20));
    if (opt.clock_24h) {
        text_set_pos(1, 144);
        text_print_ours("panel_clock", udiv16(tick, 3), minute);
    } else {
        put(1, 144, G.fmt_time, hour, minute, tick < 36 ? CHAR_A : CHAR_P);
    }

    g.text_left = 5;
    g.text_line_height = 40;
    g.text_right = 79;
    const [kind, amount] = main_fame();
    put(1, 256, G.fmt_fame_label, kind);
    put(5, 272, G.fmt_fame, amount);
    const gold = s32(g.gold);
    put(5, 320, G.fmt_gold_coins, u16(lrem(gold, 10000)));
    put(5, 360, G.fmt_gold_ingots, u16(ldiv(gold, 10000)));

    g.text_line_height = 16;
    g.text_left = 61;
    gfx_fill_rect(61, 24, 18, 16, WHITE);
    text_set_pos(61, 8);
    text_puts(G.str_panel_blank);
    const name = u16(port_ptr(g.cur_port).name);
    put(centered(s16(text_columns(name))), 8, G.fmt_port_name, name);
    g.text_y = u16(g.text_y + g.text_line_height);
    if (g.cur_port < PORT_SUPPLY_FIRST) {
        const port = port_economy_ptr(g.cur_port);
        text_set_x(centered(region_columns(port.price_zone)));
        text_print_message(u16(port.price_zone + FIRST_REGION_NAME));
        g.cur_port_economy = port;
        put(MIDDLE, 96, G.fmt_economy, port.commerce);
        put(MIDDLE, 128, G.fmt_economy_invest, port.commerce_invest);
        put(MIDDLE, 184, G.fmt_industry, port.industry);
        put(MIDDLE, 216, G.fmt_industry_invest, port.industry_invest);
        put(MIDDLE, 272, G.fmt_price_index, u8(port_rate_average()) + 50);
    } else {
        text_set_x(65);
        text_puts(G.str_supply_port);
    }
    g.text_line_height = 18;
}

/** Brings the panels up to date, e.g. after the player has paid for something. @addr 0000:8745 */
export function ui_refresh_panels(): void {
    mouse_hide();
    port_draw_side_panels();
    mouse_show();
}
