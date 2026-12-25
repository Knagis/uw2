// END.EXE's own blitters for the closing narration: single planes of the screen to memory and back, a picture that appears through a pattern of bits,
// and one that slides to the left. x and w count bytes of a plane (8 pixels), y the game's rows. A picture in memory has its planes one after the other,
// 1 byte for 8 pixels.
import { vga_rect_addr, vga_reset_gc, vga_select_plane } from "../kl/gfx/registers.ts";
import { gfxTrace } from "../machine/gfx_trace.ts";
import { ram } from "../machine/mem.ts";
import { LOAD_SEG } from "../machine/mz.ts";
import { columnX, gameRow } from "../machine/vga.ts";
import { move_plane, poke_plane, read_plane, row_at, times } from "../open_exe/blit.ts";
import { mul16, u16, u8 } from "../x86/int.ts";

/** Bytes in a row of the screen. */
const ROW = 80;
/** These segments stand for a plane of the screen in gfx_put_plane_masked; any other one is memory. */
const PLANE_SEGS: readonly u16[] = [0xA800, 0xB000, 0xB800, 0xE000];
/** gfx_put_plane_masked's variables in the code segment: its bit pattern, and where it writes. */
const MASK = 0x5854, TARGET = 0x5856;

/** Read and write only this plane; 4 and more: nothing happens. Unlike MAIN's vga_select_plane_c, without vga_reset_gc. Returns 0. @addr END:0000:4891 */
export function vga_select_plane_c_end(plane: u16): u16 {
    if (plane < 4) {
        vga_select_plane(u8(plane));
    }
    return 0;
}

/**
 * Copies plane `plane` of a rectangle of the screen to seg:off, row after row; w is rounded down to an even number. No check of the rectangle.
 * @addr END:0000:2A02
 */
export function gfx_get_plane_end(x: u16, y: u16, w: u16, plane: u16, off: u16, seg: u16, h: u16): void {
    const words = w >> 1;
    vga_select_plane_c_end(plane);
    let to = off;
    for (let row = y, left = h; left !== 0; left = u16(left - 1), row = u16(row + 1)) {
        let at = row_at(x, row);
        for (let n = words; n !== 0; n--) {
            const low = read_plane(at), high = read_plane(u16(at + 1));
            ram.wr8(seg, to, low);
            ram.wr8(seg, u16(to + 1), high);
            at = u16(at + 2);
            to = u16(to + 2);
        }
    }
}

/** Planes 0, 1 and 2 of a rectangle of the screen to seg:0, one after the other. @addr END:0000:2A79 */
export function gfx_get_3planes_end(x: u16, y: u16, w: u16, seg: u16, h: u16): void {
    const size = u16(mul16(h, w));
    gfx_get_plane_end(x, y, w, 0, 0, seg, h);
    gfx_get_plane_end(x, y, w, 1, size, seg, h);
    gfx_get_plane_end(x, y, w, 2, u16(size * 2), seg, h);
}

/** A word of the chosen plane: its bits in `keep` stay, `bits` are added; as `and` and `or` with a word in the original, each reads both bytes first. */
function write_word(at: u16, keep: u16, bits: u16): void {
    for (const change of [(old: number): number => old & keep, (old: number): number => old | bits]) {
        const word = read_plane(at) | (read_plane(u16(at + 1)) << 8);
        const now = change(word);
        poke_plane(at, u8(now));
        poke_plane(u16(at + 1), u8(now >> 8));
    }
}

const rotate_right = (word: number, n: number): u16 => u16((word >>> (n & 15)) | (word << (16 - (n & 15))));

/**
 * One plane of a picture in memory (1 byte for 8 pixels, row after row) through a pattern of bits: of each word only the bits that are set in the pattern
 * are written. The pattern turns from row to row, by the number of rows left, so that calls one after the other draw the rest. With `mask` not 0 it only
 * sets the pattern and where the next calls write: `seg` A800h, B000h, B800h or E000h for planes 0 to 3, else memory, as plane 3.
 * @addr END:0000:5858
 */
export function gfx_put_plane_masked(x: u16, y: u16, w: u16, h: u16, seg: u16, off: u16, mask: u16): void {
    if (mask !== 0) {
        ram.wr16(LOAD_SEG, MASK, mask);
        ram.wr16(LOAD_SEG, TARGET, seg);
        return;
    }
    if (!vga_rect_addr(x, y, w, h)) {
        return;
    }
    const target = ram.rd16(LOAD_SEG, TARGET);
    const plane = PLANE_SEGS.indexOf(target);
    vga_select_plane(plane < 0 ? 3 : u8(plane));
    gfxTrace?.({ kind: "planeCopy", x: columnX(x), y: gameRow(y), w: columnX(w), h, planes: 1 << (plane < 0 ? 3 : plane), source: { seg, off } });
    const words = w >> 1;
    let from = off, row = row_at(x, y), left = h;
    do {
        const pattern = ram.rd16(LOAD_SEG, MASK);
        for (let n = times(words), at = row; n > 0; n--, at = u16(at + 2), from = u16(from + 2)) {
            const bits = ram.rd16(seg, from) & pattern;
            if (plane < 0) {
                ram.wr16(target, at, (ram.rd16(target, at) & ~pattern) | bits);
            } else {
                write_word(at, u16(~pattern), u16(bits));
            }
        }
        ram.wr16(LOAD_SEG, MASK, rotate_right(pattern, (left & 7) + 1));
        row = u16(row + ROW);
        left = u16(left - 1);
    } while (left !== 0);
    ram.wr16(LOAD_SEG, MASK, rotate_right(ram.rd16(LOAD_SEG, MASK), 5));
}

/** Planes 0 to 2 of a rectangle move one byte (8 pixels) to the left, and the byte right of it becomes 0. No check of the rectangle. @addr END:0000:5905 */
export function gfx_scroll_left_3planes(x: u16, y: u16, w: u16, h: u16): void {
    vga_reset_gc();
    gfxTrace?.({ kind: "planeCopy", x: columnX(x), y: gameRow(y), w: columnX(u16(w + 1)), h, planes: 7, source: undefined });
    let to = row_at(x, y);
    for (let left = times(h); left > 0; left--, to = u16(to + ROW)) {
        for (let plane: u8 = 0; plane < 3; plane++) {
            vga_select_plane(plane);
            let at = to;
            for (let n = times(w); n > 0; n--, at = u16(at + 1)) {
                move_plane(at, u16(at + 1));
            }
            poke_plane(at, 0);
        }
    }
}
