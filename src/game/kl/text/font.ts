// The font and how a character is drawn (formats.md, Font and text rendering). All texts are drawn through `text_font`. It is the
// original font, 8 x 16 pixels for every character, unless the host sets another one (architecture.md 12.3, L3).
import { G, g } from "../../gen/globals.ts";
import { traceAsOne } from "../../machine/gfx_trace.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { columnX, GAME_H, gameRow, Op } from "../../machine/vga.ts";
import { shl16, u16, u8 } from "../../x86/int.ts";
import { gfx_glyph_opaque, gfx_put_mono } from "../gfx/mono.ts";
import { vga_rect_addr } from "../gfx/registers.ts";
import { mem_move } from "../str.ts";

/** Rows of a character, in every font. */
export const GLYPH_H = 16;

export interface Font {
    /** Pixels from this character's left edge to the next character's. */
    advance(code: u16): number;
    /**
     * Draws a character in the style of g.text_style. x: pixels from the left edge of the screen. y: the game's row. colors: see
     * text_draw_glyph.
     */
    draw(x: number, y: u16, colors: u16, code: u16): void;
}

/**
 * The original's font. Every byte of a text counts as 8 pixels, also one that draws nothing. Only codes of two-byte characters
 * (from 0x200 on) have 16.
 */
export const ORIGINAL_FONT: Font = {
    advance: (code) => (code < 0x200 ? 8 : 16),
    draw: (x, y, colors, code) => text_draw_glyph(u16(x >> 3), y, colors, code),
};

/** The current font. @unsaved a setting of the host, not of the game */
export let text_font = ORIGINAL_FONT;

/** For the host and for tests. Game code never calls it. */
export function set_text_font(font: Font): void {
    text_font = font;
}

/** What g.text_style means. Styles other than 1, 4 and 5 are plain. */
export function text_style(): { bold: boolean; shadow: boolean } {
    return { bold: g.text_style === 1 || g.text_style === 5, shadow: g.text_style === 4 || g.text_style === 5 };
}

/** Drawing operation of gfx_put_mono that leaves the background alone. */
const TRANSPARENT = 4;
const OPS: readonly Op[] = [Op.copy, Op.xor, Op.and, Op.or, Op.copy];

/** What the `colors` of text_draw_glyph do: to the pixels of the character, and to those around it (undefined: nothing). */
export function text_look(colors: u16): { color: u8; background: u8 | undefined; op: Op } {
    const color = colors & 15;
    if (g.con_bg !== 0) {
        return { color, background: (colors >> 8) & 15, op: Op.copy };
    }
    const op = (colors | g.text_draw_op) >> 8;
    return { color, background: op === 0 ? 0 : undefined, op: OPS[op] ?? Op.copy };
}

/**
 * Copies the picture of a character (0x20..0x7F) to dst: 16 bytes, one per row. For any other code dst stays as it is.
 * @addr 0000:44FB
 */
export function font_get_ascii_glyph(code: u16, dst: u16): void {
    if (code >= 0x20 && code <= 0x7F) {
        mem_move(u16(G.font_8x16 + shl16(code, 4)), dst, GLYPH_H);
    }
}

/** Makes a picture bold: one pixel wider to the left. @addr 0000:4522 */
export function font_embolden(rows: u16): void {
    for (let i = 0; i < GLYPH_H; i++) {
        const row = ds.rd8(rows + i);
        ds.wr8(rows + i, row | u8(row << 1));
    }
}

/**
 * Makes the picture of the shadow, 18 rows: the character 2 rows lower and 1 pixel to the right. The function was made for characters 16
 * pixels wide: what leaves an even row on the right comes in again on the left of the next row.
 * @addr 0000:453D
 */
export function text_glyph_shift_right(src: u16, dst: u16): void {
    ds.wr16(dst, 0);
    for (let i = 0; i < GLYPH_H; i += 2) {
        const [left, right] = [ds.rd8(src + i), ds.rd8(src + i + 1)];
        ds.wr8(dst + i + 2, left >> 1);
        ds.wr8(dst + i + 3, ((left & 1) << 7) | (right >> 1));
    }
}

const SHADOW_H = GLYPH_H + 1; // the last of the 18 rows isn't drawn

/** Draws rows of 8 pixels with the colours of text_draw_glyph. */
function put_rows(x_col: u16, y: u16, h: u16, colors: u16, rows: u16): void {
    if (g.con_bg === 0) {
        gfx_put_mono(x_col, y, 1, h, colors, rows);
    } else {
        gfx_glyph_opaque(x_col, y, 1, h, colors, rows);
    }
}

/**
 * Draws a character of the original font, in the style of g.text_style. `colors`: the colour, + 256 * background colour if g.con_bg isn't
 * 0, else + 256 * drawing operation (see gfx_put_mono_core). A character that the font doesn't have looks like the one drawn
 * before, because that is still in the buffer on the stack.
 * @addr 0000:457E
 */
export function text_draw_glyph(x_col: u16, y: u16, colors: u16, code: u16): void {
    draw_glyph(x_col, y, colors, code, font_embolden);
}

/** text_draw_glyph, and END.EXE's copy of it, which makes characters bold in its own way (`end_bold`, see the Glyph of the trace). */
export function draw_glyph(x_col: u16, y: u16, colors: u16, code: u16, embolden: (rows: u16) => void, end_bold = false): void {
    if (g.con_bg === 0) {
        colors |= g.text_draw_op;
    }
    const { bold, shadow } = text_style();
    const draw = (): void => withBuffer(GLYPH_H, (rows: u16) => {
        font_get_ascii_glyph(code, rows);
        if (bold) {
            embolden(rows);
        }
        if (!shadow) {
            put_rows(x_col, y, GLYPH_H, colors, rows);
            return;
        }
        withBuffer(GLYPH_H + 2, (shifted: u16) => {
            text_glyph_shift_right(rows, shifted);
            put_rows(x_col, y, SHADOW_H, colors & 0xFF00, shifted);
        });
        gfx_put_mono(x_col, y, 1, GLYPH_H, (TRANSPARENT << 8) | (colors & 0xFF), rows);
    });
    if (!vga_rect_addr(x_col, y, 1, GLYPH_H)) {
        draw(); // nothing to see, but the buffer gets its content
        return;
    }
    const h = shadow && y <= GAME_H - SHADOW_H ? SHADOW_H : GLYPH_H;
    traceAsOne(() => ({ kind: "glyph", x: columnX(x_col), y: gameRow(y), w: 8, h, code, ...text_look(colors), bold, shadow, ...(end_bold && bold ? { endBold: true } : {}) }), draw);
}
