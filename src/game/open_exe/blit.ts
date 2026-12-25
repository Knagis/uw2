// OPEN.EXE's own blitters: they write single planes of the screen, so that a picture can appear plane by plane, through a dither, or move. x and w
// count columns of 8 pixels, y the game's rows. Pictures in memory are planar: 4 bytes for 8 pixels, one for each plane.
import { gfxTrace } from "../machine/gfx_trace.ts";
import { ram } from "../machine/mem.ts";
import { LOAD_SEG } from "../machine/mz.ts";
import { columnX, GAME_Y, gameRow, screen, SCREEN_W, vga } from "../machine/vga.ts";
import { vga_rect_addr, vga_select_plane } from "../kl/gfx/registers.ts";
import { mul16, shl16, u16, u8, udiv16, urem16 } from "../x86/int.ts";
import { op_poll_skip, op_wait_skippable, timer_add } from "./input.ts";

/** These segments stand for a plane of the screen in gfx_put_plane and gfx_put_plane_dither; any other one is memory. */
const PLANE_SEGS: readonly u16[] = [0xA800, 0xB000, 0xB800, 0xE000];
/**
 * Variables in the code segment: gfx_text_panel_step's dither, gfx_put_plane_dither's target and dither, gfx_pan_left_3planes's place in its picture and
 * the start of its row.
 */
const PANEL_DITHER = 0x273C, DITHER_TARGET = 0x2808, DITHER = 0x280A, PAN_ROW = 0x2B22, PAN_AT = 0x2B24;
/** Bytes in a row of the screen. */
const ROW = 80;

/**
 * Writes byte `at` of the chosen plane (or of memory, see PLANE_SEGS): `keep` says which of its bits stay. As the original does it with `and` and `or`, the
 * card reads the byte twice, and keeps the 8 pixels of the second time. Without `keep` it is a `movsb` from memory, which reads nothing.
 */
function write(target: u16, at: u16, byte: u8, keep?: u8): void {
    if (!PLANE_SEGS.includes(target)) {
        ram.wr8(target, at, keep === undefined ? byte : (ram.rd8(target, at) & keep) | byte);
        return;
    }
    const x = at_x(at), y = at_y(at);
    if (keep === undefined) {
        screen.writeByte(x, y, byte, vga.latch);
        return;
    }
    vga.latch = screen.read8(x, y);
    screen.writeByte(x, y, screen.readPlane(x, y, vga.readPlane) & keep, vga.latch);
    vga.latch = screen.read8(x, y);
    screen.writeByte(x, y, screen.readPlane(x, y, vga.readPlane) | byte, vga.latch);
}

/** Chooses the plane that `target` stands for. */
function choose(target: u16): void {
    const plane = PLANE_SEGS.indexOf(target);
    if (plane >= 0) {
        vga_select_plane(u8(plane));
    }
}

const rotate_right = (byte: number, n: number): u8 => (((byte >> n) | (byte << (8 - n))) & 0xFF) as u8;

/**
 * One step of a text panel (part 15) appearing over the picture: of the planar picture at seg:off, the pixels that aren't black replace the screen's,
 * and of these only those in the dither. The dither turns and thickens as in gfx_put_plane_dither, so that eight calls draw all of it. With `setup` not 0
 * it only sets the dither (its low byte).
 * @addr OPEN:0000:273D
 */
export function gfx_text_panel_step(x_col: u16, y: u16, w_cols: u16, h: u16, off: u16, seg: u16, setup: u16): void {
    if (setup !== 0) {
        ram.wr8(LOAD_SEG, PANEL_DITHER, setup & 0xFF);
        return;
    }
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return;
    }
    gfxTrace?.({ kind: "planeCopy", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, planes: 15, source: { seg, off }, dither: ram.rd8(LOAD_SEG, PANEL_DITHER) });
    let from = off, row = row_at(x_col, y);
    for (let left = h; left > 0; left--, row = u16(row + ROW)) {
        const dither = ram.rd8(LOAD_SEG, PANEL_DITHER);
        for (let plane: u8 = 0; plane < 4; plane++) {
            vga_select_plane(plane);
            for (let col = 0, at = row, at_from = from; col < w_cols; col++, at = u16(at + 1), at_from = u16(at_from + 4)) {
                const shown = ram.rd8(seg, at_from) | ram.rd8(seg, u16(at_from + 1)) | ram.rd8(seg, u16(at_from + 2)) | ram.rd8(seg, u16(at_from + 3));
                write(PLANE_SEGS[plane]!, at, ram.rd8(seg, u16(at_from + plane)) & dither, u8(~(dither & shown)));
            }
        }
        from = u16(from + shl16(w_cols, 2));
        ram.wr8(LOAD_SEG, PANEL_DITHER, rotate_right(dither, (left & 3) + 1));
    }
    const dither = ram.rd8(LOAD_SEG, PANEL_DITHER);
    ram.wr8(LOAD_SEG, PANEL_DITHER, dither | rotate_right(dither, 5));
}

/**
 * One plane of a planar picture (the byte at `off`, then every 4th) through a dither: only the bits that are set in it are written. The dither turns
 * from row to row, and at the end it gets more bits, so that four calls fill the plane. With `setup` not 0 it only sets the dither (its low byte) and
 * the plane (`seg`: A800h, B000h, B800h or E000h for planes 0 to 3, else a segment of memory) for the next calls.
 * @addr OPEN:0000:280B
 */
export function gfx_put_plane_dither(x_col: u16, y: u16, w_cols: u16, h: u16, off: u16, seg: u16, setup: u16): void {
    if (setup !== 0) {
        ram.wr8(LOAD_SEG, DITHER, setup & 0xFF);
        ram.wr16(LOAD_SEG, DITHER_TARGET, seg);
        return;
    }
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return;
    }
    const target = ram.rd16(LOAD_SEG, DITHER_TARGET);
    choose(target);
    gfxTrace?.({ kind: "planeCopy", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, planes: 1 << Math.max(0, PLANE_SEGS.indexOf(target)), source: { seg, off }, dither: ram.rd8(LOAD_SEG, DITHER) });
    let from = off, row = row_at(x_col, y);
    for (let left = h; left > 0; left--, row = u16(row + ROW)) {
        const dither = ram.rd8(LOAD_SEG, DITHER);
        for (let col: u16 = 0; col < w_cols; col++) {
            write(target, u16(row + col), ram.rd8(seg, from) & dither, u8(~dither));
            from = u16(from + 4);
        }
        ram.wr8(LOAD_SEG, DITHER, rotate_right(dither, (left & 3) + 1));
    }
    const dither = ram.rd8(LOAD_SEG, DITHER);
    ram.wr8(LOAD_SEG, DITHER, dither | rotate_right(dither, 5));
}

/** One plane of a planar picture, the byte at `off` and every 4th, all of it; `target` as for gfx_put_plane_dither. @addr OPEN:0000:28BB */
export function gfx_put_plane(x_col: u16, y: u16, w_cols: u16, h: u16, off: u16, seg: u16, target: u16): void {
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return;
    }
    choose(target);
    gfxTrace?.({ kind: "planeCopy", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, planes: 1 << Math.max(0, PLANE_SEGS.indexOf(target)), source: { seg, off } });
    let from = off, row = row_at(x_col, y);
    for (let left = h; left > 0; left--, row = u16(row + ROW)) {
        for (let col: u16 = 0; col < w_cols; col++) {
            write(target, u16(row + col), ram.rd8(seg, from));
            from = u16(from + 4);
        }
    }
}

/**
 * Saves a piece of the screen to seg:off, 4 bytes for 8 pixels, as gfx_put_planar draws them; plane by plane, so the graphics card has read them.
 * @addr OPEN:0000:29C6
 */
export function gfx_get_planes(x_col: u16, y: u16, w_cols: u16, h: u16, off: u16, seg: u16): void {
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return;
    }
    gfxTrace?.({ kind: "copyRect", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, direction: "save", memory: { seg, off }, format: "planar" });
    let to = off, row = row_at(x_col, y);
    for (let left = h; left > 0; left--, row = u16(row + ROW)) {
        for (let col = 0, at = row; col < w_cols; col++, at = u16(at + 1)) {
            for (let plane: u8 = 0; plane < 4; plane++) {
                vga_select_plane(plane);
                ram.wr8(seg, to, read_plane(at));
                to = u16(to + 1);
            }
        }
    }
}

/** Planes 0 to 2 of a rectangle become 0; plane 3 stays. @addr OPEN:0000:2A26 */
export function gfx_clear_3planes(x_col: u16, y: u16, w_cols: u16, h: u16): void {
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return;
    }
    gfxTrace?.({ kind: "fill", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, color: 0, planes: 7 });
    for (let left = h, row = row_at(x_col, y); left > 0; left--, row = u16(row + ROW)) {
        for (let col = 0, at = row; col < w_cols; col++, at = u16(at + 1)) {
            for (let plane: u8 = 0; plane < 3; plane++) {
                vga_select_plane(plane);
                poke_plane(at, 0);
            }
        }
    }
}

/** Plane 3 of a rectangle becomes 0. @addr OPEN:0000:2A77 */
export function gfx_clear_plane3(x_col: u16, y: u16, w_cols: u16, h: u16): void {
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return;
    }
    gfxTrace?.({ kind: "fill", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, color: 0, planes: 8 });
    vga_select_plane(3);
    for (let left = h, row = row_at(x_col, y); left > 0; left--, row = u16(row + ROW)) {
        for (let col = 0, at = row; col < w_cols; col++, at = u16(at + 1)) {
            poke_plane(at, 0);
        }
    }
}

/** The screen's memory as the processor sees it: byte `at` of a plane is 8 pixels, 80 in a row. */
export const at_x = (at: u16): number => columnX(urem16(at, ROW));
export const at_y = (at: u16): number => udiv16(at, ROW);
/** Where the game's row y begins, in 16 bits. */
export const row_at = (x_col: u16, y: u16): u16 => u16(x_col + mul16(u16(y + GAME_Y), ROW));

/** Writes a byte to the chosen plane with the graphics card as it is; nothing was read, so the card keeps the 8 pixels that it read last. */
export function poke_plane(at: u16, byte: u8): void {
    screen.writeByte(at_x(at), at_y(at), byte, vga.latch);
}

/** Reads a byte of the chosen plane; that loads the graphics card with the 8 pixels there. */
export function read_plane(at: u16): u8 {
    vga.latch = screen.read8(at_x(at), at_y(at));
    return screen.readPlane(at_x(at), at_y(at), vga.readPlane);
}

/** Moves a byte of the chosen plane, as `movsb` from and to the screen does: reading it loads the card with the 8 pixels there. */
export function move_plane(to: u16, from: u16): void {
    vga.latch = screen.read8(at_x(from), at_y(from));
    screen.writeByte(at_x(to), at_y(to), screen.readPlane(at_x(from), at_y(from), vga.readPlane), vga.latch);
}

/** `loop` and `dec; jne` count 0 as 65536. */
export const times = (n: u16): number => (n === 0 ? 0x10000 : n);

/**
 * Planes 0 to 2 of a planar texture, from `off` on; after its row before `end` it begins again at 0. Called with the next row as `off` each time, the
 * water of "Uncharted Waters" flows. Without a check of the rectangle, and the graphics card draws as the last function left it.
 * @addr OPEN:0000:2AB4
 */
export function gfx_texture_to_3planes(x_col: u16, y: u16, w_cols: u16, h: u16, off: u16, end: u16, seg: u16): void {
    gfxTrace?.({ kind: "planeCopy", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, planes: 7, source: { seg, off } });
    let to = row_at(x_col, y), from_row = off;
    for (let row = times(h); row > 0; row--) {
        for (let plane: u8 = 0; plane < 3; plane++) {
            vga_select_plane(plane);
            for (let col = 0, at = to, from = from_row + plane; col < times(w_cols); col++, at = u16(at + 1), from = u16(from + 4)) {
                poke_plane(at, ram.rd8(seg, from));
            }
        }
        from_row = u16(from_row + shl16(w_cols, 2));
        to = u16(to + ROW);
        if (end <= from_row) {
            from_row = 0;
        }
    }
}

/**
 * Moves planes 0 to 2 of an area one column (8 pixels) to the left. If `seg` isn't 0, the new last column comes from there: 3 bytes for each row, the
 * first row's at `off`, the next ones `step` bytes further each. Without a check of the rectangle, and the graphics card draws as the last function
 * left it. A width of 1 moves 64 KB of each plane.
 * @addr OPEN:0000:2B26
 */
export function gfx_pan_left_3planes(x_col: u16, y: u16, w_cols: u16, h: u16, off: u16, seg: u16, step: u16): void {
    if (w_cols === 1) { // all of the card's memory: 819 rows and 128 pixels
        gfxTrace?.({ kind: "planeCopy", x: 0, y: 0, w: SCREEN_W, h: 819, planes: 7, source: undefined });
        gfxTrace?.({ kind: "planeCopy", x: 0, y: 819, w: 128, h: 1, planes: 7, source: undefined });
    } else {
        gfxTrace?.({ kind: "planeCopy", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, planes: 7, source: undefined });
    }
    if (seg !== 0) {
        ram.wr16(LOAD_SEG, PAN_ROW, off);
        ram.wr16(LOAD_SEG, PAN_AT, off);
    }
    let to = row_at(x_col, y);
    for (let row = times(h); row > 0; row--) {
        for (let plane: u8 = 0; plane < 3; plane++) {
            vga_select_plane(plane);
            let at = to;
            for (let n = times(u16(w_cols - 1)); n > 0; n--, at = u16(at + 1)) {
                move_plane(at, u16(at + 1));
            }
            if (seg !== 0) {
                const from = ram.rd16(LOAD_SEG, PAN_AT);
                poke_plane(at, ram.rd8(seg, from));
                ram.wr16(LOAD_SEG, PAN_AT, u16(from + 1));
            }
        }
        if (seg !== 0) {
            const next = u16(ram.rd16(LOAD_SEG, PAN_ROW) + step);
            ram.wr16(LOAD_SEG, PAN_ROW, next);
            ram.wr16(LOAD_SEG, PAN_AT, next);
        }
        to = u16(to + ROW);
    }
}

/** The dither that the planes and text panels begin with: one pixel of 8. */
export const FIRST_DITHER = 0x8080;

/**
 * A planar picture appears plane by plane: planes 0, 1 and 2 each in four steps of a dither, a tick apart, then the whole plane; plane 3 comes with
 * plane 2. Keys: see op_wait_skippable.
 * @addr OPEN:0000:5063
 */
export function op_blit_dissolve(x_col: u16, y: u16, w_cols: u16, seg: u16, h: u16): void {
    gfx_put_plane_dither(0, 0, 0, 0, 0, PLANE_SEGS[0]!, FIRST_DITHER);
    for (let plane = 0; plane < 3; plane++) {
        if (plane > 0) {
            gfx_put_plane_dither(0, 0, 0, 0, 0, PLANE_SEGS[plane]!, FIRST_DITHER);
            op_poll_skip();
        }
        for (let i = 0; i < 4; i++) {
            gfx_put_plane_dither(x_col, y, w_cols, h, plane, seg, 0);
            op_wait_skippable(1);
        }
        timer_add(plane < 2 ? 1 : 2);
        gfx_put_plane(x_col, y, w_cols, h, plane, seg, PLANE_SEGS[plane]!);
    }
    gfx_put_plane(x_col, y, w_cols, h, 3, seg, PLANE_SEGS[3]!);
    op_poll_skip();
}
