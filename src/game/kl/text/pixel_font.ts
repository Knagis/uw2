// Fonts with characters of any width, for other languages (architecture.md 12.3, L3 and L4). The original has nothing like it, and
// there is no such font yet. The text functions work with both kinds; nothing here is used while the original font is.
import { traceAsOne } from "../../machine/gfx_trace.ts";
import { GAME_H, gameRow, Op, screen, SCREEN_W, vga } from "../../machine/vga.ts";
import { u16, type u8 } from "../../x86/int.ts";
import { vga_reset_gc } from "../gfx/registers.ts";
import { type Font, GLYPH_H, ORIGINAL_FONT, text_font, text_look, text_style } from "./font.ts";

/** A character's picture: 16 rows from the top, in each the leftmost pixel is the highest of `width` bits. */
export interface Glyph {
    readonly width: number;
    readonly rows: readonly number[];
}

/**
 * GAP + n is an empty piece of text, n = 0..7 pixels wide. printf fills up its fields with it when the padding characters don't fit
 * exactly. These codes have no effect in the original, so they mean this only while another font is set.
 */
export const GAP = 0x10;
export const MAX_GAP = 7;
export const is_gap = (c: u16): boolean => text_font !== ORIGINAL_FONT && c >= GAP && c <= GAP + MAX_GAP;

const EMPTY: readonly number[] = new Array<number>(GLYPH_H).fill(0);

export class PixelFont implements Font {
    readonly #glyph: (code: u16, bold: boolean) => Glyph | undefined;

    /** `glyph`: the picture of a character. Undefined: the font doesn't have it, so it takes no room. */
    public constructor(glyph: (code: u16, bold: boolean) => Glyph | undefined) {
        this.#glyph = (code, bold) => (is_gap(code) ? { width: code - GAP, rows: EMPTY } : glyph(code, bold));
    }

    public advance(code: u16): number {
        return this.#glyph(code, text_style().bold)?.width ?? 0;
    }

    public draw(x: number, y: u16, colors: u16, code: u16): void {
        const { bold, shadow } = text_style();
        const glyph = this.#glyph(code, bold);
        if (!glyph || x + glyph.width > SCREEN_W || y > GAME_H - GLYPH_H) {
            return;
        }
        const look = text_look(colors);
        const area = { x, y: gameRow(y), w: glyph.width + (shadow ? 1 : 0), h: GLYPH_H + (shadow ? 2 : 0) };
        traceAsOne(() => ({ kind: "glyph", ...area, code, ...look, bold, shadow }), () => {
            if (shadow) {
                put_pixels(x, y, { width: glyph.width, rows: EMPTY }, look);
                put_pixels(x + 1, u16(y + 2), glyph, { color: 0, background: undefined, op: Op.copy });
                put_pixels(x, y, glyph, { ...look, background: undefined, op: Op.copy });
            } else {
                put_pixels(x, y, glyph, look);
            }
        });
    }
}

/** Like gfx_put_mono and gfx_glyph_opaque, for one character at any pixel. With AND it's the 0 bits that take the colour away. */
function put_pixels(x: number, y: u16, { width, rows }: Glyph, { color, background, op }: ReturnType<typeof text_look>): void {
    vga_reset_gc();
    vga.planes = 15;
    vga.op = op;
    const [ones, zeros] = op === Op.and ? [undefined, ~color & 15] : [color, background];
    rows.forEach((row, i) => {
        for (let n = 0; n < width; n++) {
            const value = row & (1 << (width - 1 - n)) ? ones : zeros;
            if (value !== undefined && x + n < SCREEN_W && y + i < GAME_H) {
                screen.put(x + n, gameRow(y + i), value);
            }
        }
    });
    vga.op = Op.copy;
}
