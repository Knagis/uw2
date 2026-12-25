// Lines and outlines, one pixel wide, cut to the clip rectangle. Both ends are drawn.
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { int_abs, int_sign } from "../math.ts";
import { idiv16, s16, u16 } from "../../x86/int.ts";
import { gfx_clip_line } from "./clip.ts";
import { gfx_plot, gfx_plot_xor } from "./pixel.ts";

/** A plot function of kl/gfx/pixel.ts; a far pointer in the original. */
export type FarPlot = (x: s16, y: s16, color: s16) => void;

/** One pixel for every step along the longer direction `a`, from its smaller end; `b` follows with Bresenham's method. */
function walk(a1: s16, b1: s16, a2: s16, b2: s16, plot: (a: s16, b: s16) => void): void {
    if (a1 > a2) {
        [a1, b1, a2, b2] = [a2, b2, a1, b1];
    }
    const [long, short] = [s16(a2 - a1), int_abs(s16(b2 - b1))];
    const step = int_sign(s16(b2 - b1));
    let error = s16(-idiv16(long, 2));
    for (let [a, b] = [a1, b1]; a <= a2; a++) {
        plot(a, b);
        error = s16(error + short);
        if (error >= 0) {
            b = s16(b + step);
            error = s16(error - long);
        }
    }
}

/** A line that calls `plot` for each of its pixels. @addr 1E5F:345E */
export function gfx_draw_line_cb(x1: s16, y1: s16, x2: s16, y2: s16, color: s16, plot: FarPlot): void {
    withBuffer(8, (p: u16) => {
        const [px1, py1, px2, py2] = [p, u16(p + 2), u16(p + 4), u16(p + 6)];
        ds.wr16(px1, x1);
        ds.wr16(py1, y1);
        ds.wr16(px2, x2);
        ds.wr16(py2, y2);
        if (gfx_clip_line(py1, px2, px1, py2) !== 0) {
            return;
        }
        const [ax, ay, bx, by] = [ds.rds16(px1), ds.rds16(py1), ds.rds16(px2), ds.rds16(py2)];
        if (int_abs(s16(by - ay)) <= int_abs(s16(bx - ax))) {
            walk(ax, ay, bx, by, (x, y) => plot(x, y, color));
        } else {
            walk(ay, ax, by, bx, (y, x) => plot(x, y, color));
        }
    });
}

/** @addr 1E5F:370A */
export function gfx_draw_line(x1: s16, y1: s16, x2: s16, y2: s16, color: s16): void {
    gfx_draw_line_cb(x1, y1, x2, y2, color, gfx_plot);
}

/** Drawing the same line again removes it. @addr 1E5F:3861 */
export function gfx_xor_line(x1: s16, y1: s16, x2: s16, y2: s16, color: s16): void {
    gfx_draw_line_cb(x1, y1, x2, y2, color, gfx_plot_xor);
}

/** The outline of a rectangle. @addr 1E5F:38D4 */
export function gfx_draw_rect(x1: s16, y1: s16, x2: s16, y2: s16, color: s16): void {
    gfx_draw_line(x1, y1, x1, y2, color);
    gfx_draw_line(x1, y2, x2, y2, color);
    gfx_draw_line(x2, y1, x2, y2, color);
    gfx_draw_line(x1, y1, x2, y1, color);
}

/**
 * The outline of a rectangle by XOR; drawing it again removes it. The four corners never show: two lines meet there, and the
 * second one undoes the first.
 * @addr 1E5F:3924
 */
export function gfx_xor_rect_outline(x1: s16, y1: s16, x2: s16, y2: s16, color: s16): void {
    gfx_xor_line(x1, y1, x1, y2, color);
    gfx_xor_line(x1, y2, x2, y2, color);
    gfx_xor_line(x2, y1, x2, y2, color);
    gfx_xor_line(x1, y1, x2, y1, color);
}
