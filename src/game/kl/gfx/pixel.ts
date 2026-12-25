// Single pixels. Nothing is checked: x = 640 is the first pixel of the next row.
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { GAME_Y, screen, vga } from "../../machine/vga.ts";
import { type s16, u16 } from "../../x86/int.ts";
import { vga_reset_gc } from "./registers.ts";

/** @addr 0000:0AD1 */
export function gfx_put_pixel(x: s16, y: s16, color: s16): void {
    vga_reset_gc();
    const [column, line] = [u16(x), u16(y + GAME_Y)];
    gfxTrace?.({ kind: "fill", x: column, y: line, w: 1, h: 1, color: color & 15, planes: 15 });
    vga.planes = 15;
    screen.put(column, line, color & 15);
}

/** Drawing the same pixel again brings the old colour back. @addr 0000:0B33 */
export function gfx_xor_pixel(x: s16, y: s16, color: s16): void {
    vga_reset_gc();
    const [column, line] = [u16(x), u16(y + GAME_Y)];
    gfxTrace?.({ kind: "xorRect", x: column, y: line, w: 1, h: 1, color: color & 15 });
    vga.planes = 15;
    screen.put(column, line, screen.get(column, line) ^ (color & 15));
}

/** gfx_put_pixel as the plot function of a line. @addr 1E5F:3440 */
export function gfx_plot(x: s16, y: s16, color: s16): void {
    gfx_put_pixel(x, y, color);
}

/** gfx_xor_pixel as the plot function of a line. @addr 1E5F:344F */
export function gfx_plot_xor(x: s16, y: s16, color: s16): void {
    gfx_xor_pixel(x, y, color);
}
