// The bars for values such as durability or hit points.
import { g } from "../../gen/globals.ts";
import { gfx_fill_rect, gfx_fill_rect_planes } from "../../kl/gfx/fill.ts";
import { gfx_draw_line, gfx_draw_rect } from "../../kl/gfx/line.ts";
import { idiv16, s16, shl16, u16 } from "../../x86/int.ts";

/** Colours for the filled part and for the rest of the bars drawn from now on. @addr 0000:923F */
export function gfx_set_bar_colors(fill: u16, rest: u16): void {
    g.bar_fill_color = fill;
    g.bar_rest_color = rest;
}

/** The colours of those bars at the start of the game. Also switches the inverted colours off (see g.pal_invert). @addr 0FC4:6127 */
export function ui_set_default_bar_colors(): void {
    g.pal_invert = 0;
    gfx_set_bar_colors(2, 1);
}

/** The two sizes: pixels inside of the frame for 0 to 100 percent, and the columns that are cleared for the frame. */
interface Size {
    readonly pixels: 50 | 100;
    readonly w_cols: u16;
}
const SHORT: Size = { pixels: 50, w_cols: 7 }, LONG: Size = { pixels: 100, w_cols: 13 };
const BAR_H = 8; // with the frame
const FRAME = 5, DARK = 0, LIGHT = 7; // colours

function draw_frame(x_col: s16, y: s16, { pixels, w_cols }: Size): void {
    gfx_fill_rect(u16(x_col + 1), u16(y), w_cols, BAR_H, FRAME);
    const left = s16(shl16(x_col, 3) + 4);
    const inner_left = s16(left + 5);
    const inner_right = s16(inner_left + pixels + 1);
    const right = s16(inner_right + 5);
    const [bottom, inner_top, inner_bottom] = [s16(y + BAR_H - 1), s16(y + 1), s16(y + BAR_H - 2)];
    gfx_fill_rect_planes(left, y, inner_left, bottom, FRAME);
    gfx_fill_rect_planes(inner_right, y, right, bottom, FRAME);
    gfx_draw_rect(left, y, right, bottom, DARK);
    gfx_draw_rect(inner_left, inner_top, inner_right, inner_bottom, DARK);
    gfx_draw_line(left, y, right, y, LIGHT);
    gfx_draw_line(left, y, left, bottom, LIGHT);
    gfx_draw_line(inner_left, inner_bottom, inner_right, inner_bottom, LIGHT);
    gfx_draw_line(inner_right, inner_top, inner_right, inner_bottom, LIGHT);
}

/** Fills the first `filled` pixels of a bar, and the rest in the other colour. */
function fill(x_col: s16, y: s16, filled: number, { pixels }: Size): void {
    const left = s16(shl16(x_col, 3) + 10);
    const [top, bottom] = [s16(y + 2), s16(y + 5)];
    if (filled !== 0) {
        gfx_fill_rect_planes(left, top, s16(left + filled - 1), bottom, g.bar_fill_color);
    }
    if (filled !== pixels) {
        gfx_fill_rect_planes(s16(left + filled), top, s16(left + pixels - 1), bottom, g.bar_rest_color);
    }
}

const within_bar = (percent: s16): number => Math.min(Math.max(percent, 0), 100); // not a table size

/** Draws the empty frame for gfx_fill_short_bar. It covers columns x_col to x_col + 8. @addr 0000:90DF */
export function gfx_draw_short_bar_frame(x_col: s16, y: s16): void {
    draw_frame(x_col, y, SHORT);
}

/**
 * Fills a short bar, a pixel for every 2 percent; x_col and y as for its frame. Less than 0 counts as 0, more than 100 as 100.
 * @addr 0000:91C0
 */
export function gfx_fill_short_bar(x_col: s16, y: s16, percent: s16): void {
    fill(x_col, y, idiv16(within_bar(percent), 2), SHORT);
}

/** Draws the empty frame for gfx_fill_long_bar. It covers columns x_col to x_col + 14. @addr 0000:8F89 */
export function gfx_draw_long_bar_frame(x_col: s16, y: s16): void {
    draw_frame(x_col, y, LONG);
}

/** Fills a long bar, a pixel for every percent; see gfx_fill_short_bar. @addr 0000:906A */
export function gfx_fill_long_bar(x_col: s16, y: s16, percent: s16): void {
    fill(x_col, y, within_bar(percent), LONG);
}
