// The line with the date at sea (sea.md). Each part is written only when it changes.
import { G, g } from "../../gen/globals.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { s16, u16 } from "../../x86/int.ts";
import { ui_window_close } from "../ui/window.ts";

/** g.cur_port at sea. */
const AT_SEA = 0xFF;
const Y = 16;

/** Writes value + 1, in the colours of the panel. @addr 0000:6EA6 */
export function sea_panel_print_num(x_col: s16, value: u16): void {
    if (g.cur_port === AT_SEA) {
        g.text_right = 79;
        text_set_pos(x_col, Y);
        text_printf(G.fmt_sea_date, u16(value + 1));
    }
}

/** @addr 0000:6ED3 */
export function sea_draw_year(): void {
    if (g.cur_port === AT_SEA) {
        sea_panel_print_num(69, g.date.year + 1500);
    }
}

/** "May." @addr 0000:6EEC */
export function sea_panel_draw_month(): void {
    if (g.cur_port === AT_SEA) {
        text_set_pos(62, Y);
        text_printf(G.fmt_sea_month, g.month_abbrev_ptrs(g.month));
    }
}

/** @addr 0000:6F16 */
export function sea_draw_day(): void {
    if (g.cur_port === AT_SEA) {
        sea_panel_print_num(66, g.day);
    }
}

/** Closes the last window, but only if the game was started without the title menu. That never happens, so this does nothing. @addr 0000:94ED */
export function sea_close_window_if_open(): void {
    if (g.title_enabled === 0) {
        mouse_hide();
        ui_window_close();
        mouse_show();
    }
}
