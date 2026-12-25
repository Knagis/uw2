// Pictures with one bit per pixel, drawn in one colour: characters, stencils, patterns.
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { ds, ram } from "../../machine/mem.ts";
import { columnX, fromBits, gameRow, Op, screen, vga } from "../../machine/vga.ts";
import { type s16, u16, type u8 } from "../../x86/int.ts";
import { C, CODE } from "./code_segment.ts";
import { vga_rect_addr } from "./registers.ts";

/**
 * Values for the VGA's function register: for the planes that are in the colour, and for the others (0: they stay as they
 * are).
 */
const FUNCTIONS: readonly (readonly [u8, u8])[] = [[0x10, 0x08], [0x18, 0], [0x08, 0], [0x10, 0]]; // paint, XOR, AND, OR

/** The operation in a value for the VGA's function register. */
const op_of = (register: u8): Op => ((register >> 3) & 3) as Op;

/**
 * Sets colour (low byte) and operation (high byte) of vga_write_byte_op: 0 paint, 1 XOR, 2 AND, 3 OR. With any other operation
 * nothing changes, not even the colour.
 * @addr 0000:01D6
 */
export function vga_set_draw_op(op_color: u16): void {
    const op = op_color >> 8;
    if (op > 3) {
        return;
    }
    const [inside, outside] = FUNCTIONS[op]!;
    ram.wr8(CODE, C.draw_op, op_color & 0xFF);
    ram.wr8(CODE, C.draw_op + 1, inside);
    ram.wr8(CODE, C.draw_op + 2, outside);
}

/**
 * Draws 8 pixels from 8 bits with the colour and operation of vga_set_draw_op. x and y as in machine/vga.ts. The original takes
 * the address in video memory instead.
 * @addr 0000:0186
 */
export function vga_write_byte_op(bits: u8, x: number, y: number): void {
    const color = ram.rd8(CODE, C.draw_op);
    const [inside, outside] = [ram.rd8(CODE, C.draw_op + 1), ram.rd8(CODE, C.draw_op + 2)];
    if (inside !== 0) {
        vga.op = op_of(inside);
        vga.planes = color & 15;
        screen.put8(x, y, fromBits(bits, 15));
    }
    if (outside !== 0) {
        vga.op = op_of(outside);
        vga.planes = ~color & 15;
        screen.put8(x, y, fromBits(bits, 0, 15));
    }
    vga.op = Op.copy;
}

/**
 * The common part of gfx_put_mono and gfx_put_mono_far. `op_color`: colour + 256 * operation, + 0x8000 to draw every row twice.
 * - 0: the 1 bits in the colour, the 0 bits black
 * - 4: only the 1 bits
 * - 1, 3: XOR, OR with the colour at the 1 bits
 * - 2: AND: takes the colour's bits away at the 0 bits
 * - others: draws like the last call, also in its colour
 *
 * Returns -1 if the rectangle isn't inside the screen, else 0.
 * @addr 0000:0572
 */
export function gfx_put_mono_core(x_col: u16, y: u16, w_cols: u16, h: u16, op_color: u16, seg: u16, off: u16): s16 {
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return -1;
    }
    const opaque = (op_color & 0x7F00) === 0;
    const copies = op_color & 0x8000 ? 2 : 1;
    if (!opaque) {
        const op = (op_color >> 8) & 0x7F;
        vga_set_draw_op(((op === 4 ? 0 : op) << 8) | (op_color & 0xFF));
    }

    if (gfxTrace) {
        const painted = ram.rd8(CODE, C.draw_op + 2) !== 0;
        gfxTrace({
            kind: "blit", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h: u16(h * copies), source: { seg, off }, format: "mono",
            op: opaque || painted ? Op.copy : op_of(ram.rd8(CODE, C.draw_op + 1)), masked: false, doubled: copies === 2,
            color: (opaque ? op_color : ram.rd8(CODE, C.draw_op)) & 15, background: opaque ? 0 : undefined,
        });
    }

    let from: u16 = off;
    let line = gameRow(y);
    for (let row = 0; row < h; row++) {
        for (let col = 0; col < w_cols; col++) {
            const bits = ram.rd8(seg, from);
            for (let i = 0; i < copies; i++) {
                const x = columnX(x_col) + columnX(col);
                if (opaque) {
                    vga.planes = 15;
                    screen.put8(x, line + i, fromBits(bits, op_color & 15));
                } else {
                    vga_write_byte_op(bits, x, line + i);
                }
            }
            from = u16(from + 1);
        }
        line += copies;
    }
    return 0;
}

/** A picture in DGROUP. See gfx_put_mono_core. @addr 0000:0636 */
export function gfx_put_mono(x_col: u16, y: u16, w_cols: u16, h: u16, op_color: u16, src: u16): s16 {
    return gfx_put_mono_core(x_col, y, w_cols, h, op_color, ds.number, src);
}

/** A picture anywhere in memory. See gfx_put_mono_core. @addr 0000:063E */
export function gfx_put_mono_far(x_col: u16, y: u16, w_cols: u16, h: u16, op_color: u16, seg: u16, off: u16): s16 {
    return gfx_put_mono_core(x_col, y, w_cols, h, op_color, seg, off);
}

/** Draws the 1 bits in the colour of the low byte and the 0 bits in that of the high byte. @addr 0000:0653 */
export function gfx_glyph_opaque(x_col: u16, y: u16, w_cols: u16, h: u16, colors: u16, src: u16): void {
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return;
    }
    const color: u8 = colors & 15;
    const background: u8 = (colors >> 8) & 15;
    gfxTrace?.({
        kind: "blit", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, source: { seg: ds.number, off: src }, format: "mono",
        op: Op.copy, masked: false, doubled: false, color, background,
    });
    vga.planes = 15;
    let from: u16 = src;
    for (let row = 0; row < h; row++) {
        for (let col = 0; col < w_cols; col++) {
            screen.put8(columnX(x_col) + columnX(col), gameRow(y) + row, fromBits(ds.rd8(from), color, background));
            from = u16(from + 1);
        }
    }
}
