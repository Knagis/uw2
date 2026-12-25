// The clip rectangle of the line functions and of gfx_fill_rect_planes: they draw only inside it.
import { g } from "../../gen/globals.ts";
import { ds } from "../../machine/mem.ts";
import { GAME_H, SCREEN_W } from "../../machine/vga.ts";
import { imul16, s16, u16 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";

/**
 * Both corners are inside; they may come in any order. Returns -1 and changes nothing if one isn't on the game's 640 x 400
 * pixels, else 0.
 * @addr 1E5F:3218
 */
export function gfx_set_clip_rect(x0: s16, y0: s16, x1: s16, y1: s16): s16 {
    const [left, right] = x0 < x1 ? [x0, x1] : [x1, x0];
    const [top, bottom] = y0 < y1 ? [y0, y1] : [y1, y0];
    if (left < 0 || right >= SCREEN_W || top < 0 || bottom >= GAME_H) {
        return -1;
    }
    g.clip_x0 = left;
    g.clip_y0 = top;
    g.clip_x1 = right;
    g.clip_y1 = bottom;
    return 0;
}

/** A line from (a1, b1) to (a2, b2): `a` is the direction that is clipped, x or y. */
interface Line {
    a1: s16;
    b1: s16;
    a2: s16;
    b2: s16;
}

/** Orders the ends by `a` and cuts the line to lo..hi. False if it lies outside. */
function clip_axis(line: Line, lo: s16, hi: s16): boolean {
    if (line.a2 < line.a1) {
        [line.a1, line.b1, line.a2, line.b2] = [line.a2, line.b2, line.a1, line.b1];
    }
    if (line.a2 < lo || line.a1 > hi) {
        return false;
    }
    if (line.a1 < lo) {
        line.b1 = s16(line.b1 + ldiv(imul16(line.b2 - line.b1, lo - line.a1), s16(line.a2 - line.a1)));
        line.a1 = lo;
    }
    if (line.a2 > hi) {
        line.b2 = s16(line.b2 + ldiv(imul16(line.b2 - line.b1, hi - line.a2), s16(line.a2 - line.a1)));
        line.a2 = hi;
    }
    return true;
}

/**
 * Cuts the line from (x1, y1) to (x2, y2) to the clip rectangle. The four pointers are in an odd order. The ends may be swapped,
 * also if the result is 1 = nothing to draw.
 * @addr 1E5F:32C8
 */
export function gfx_clip_line(y1: u16, x2: u16, x1: u16, y2: u16): s16 {
    const byX: Line = { a1: ds.rds16(x1), b1: ds.rds16(y1), a2: ds.rds16(x2), b2: ds.rds16(y2) };
    let visible = clip_axis(byX, g.clip_x0, g.clip_x1);
    const byY: Line = { a1: byX.b1, b1: byX.a1, a2: byX.b2, b2: byX.a2 };
    visible = visible && clip_axis(byY, g.clip_y0, g.clip_y1);

    ds.wr16(x1, byY.b1);
    ds.wr16(y1, byY.a1);
    ds.wr16(x2, byY.b2);
    ds.wr16(y2, byY.a2);
    return visible && byY.b1 >= 0 && byY.b2 < SCREEN_W && byY.a1 >= 0 && byY.a2 < GAME_H ? 0 : 1;
}

/**
 * Orders the corners of the rectangle (x1, y1) to (x2, y2) and moves them into the clip rectangle. The four pointers are in an odd
 * order. Returns 1 if the rectangle lies completely outside.
 * @addr 1E5F:399A
 */
export function gfx_clip_rect(y1: u16, x2: u16, x1: u16, y2: u16): s16 {
    const [xa, xb, ya, yb] = [ds.rds16(x1), ds.rds16(x2), ds.rds16(y1), ds.rds16(y2)];
    let [left, right] = xa > xb ? [xb, xa] : [xa, xb];
    let [top, bottom] = yb < ya ? [yb, ya] : [ya, yb];
    left = left < g.clip_x0 ? g.clip_x0 : left;
    top = top < g.clip_y0 ? g.clip_y0 : top;
    right = right > g.clip_x1 ? g.clip_x1 : right;
    bottom = bottom > g.clip_y1 ? g.clip_y1 : bottom;
    ds.wr16(x1, left);
    ds.wr16(y1, top);
    ds.wr16(x2, right);
    ds.wr16(y2, bottom);
    return left > g.clip_x1 || right < g.clip_x0 || top > g.clip_y1 || bottom < g.clip_y0 ? 1 : 0;
}
