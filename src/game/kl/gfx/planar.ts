// Pictures with 16 or 8 colours between memory and the screen. x and w count columns of 8 pixels; y = 0 is the game's first row.
// A row of a picture has, for every column, one byte per plane.
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { ds, ram } from "../../machine/mem.ts";
import { columnX, fromPlanes, gameRow, Op, screen, vga } from "../../machine/vga.ts";
import { type s16, u16 } from "../../x86/int.ts";
import { vga_rect_addr, vga_reset_gc } from "./registers.ts";

/** What the `mode` numbers of these functions do. */
const OPS = [Op.copy, Op.xor, Op.and, Op.or, Op.copy] as const;
/** The mode that leaves out colour 0. */
const MASKED = 4;

/**
 * All put functions. `bytes`: per 8 pixels. `method`: the mode without its flag for doubled rows. `report`: the kind of
 * trace operation. `reset`: OPEN.EXE's and END.EXE's copies don't call vga_reset_gc first.
 */
function put(
    bytes: 3 | 4, x_col: u16, y: u16, w_cols: u16, h: u16, method: u16, doubled: boolean, seg: u16, off: u16, report: "blit" | "copyRect" = "blit", reset = true,
): s16 {
    if (reset) {
        vga_reset_gc();
    }
    if (!vga_rect_addr(x_col, y, w_cols, h) || method > MASKED) {
        return -1;
    }
    const masked = method === MASKED;
    vga.op = OPS[method]!;
    vga.chosen = masked ? 8 : 3;
    vga.planes = bytes === 3 && !masked ? 7 : 15;
    const copies = doubled ? 2 : 1;

    if (gfxTrace) {
        const area = { x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h: u16(h * copies) };
        const source = { seg, off };
        gfxTrace(report === "copyRect"
            ? { kind: "copyRect", ...area, direction: "restore", memory: source, format: "planar" }
            : { kind: "blit", ...area, source, format: bytes === 3 ? "planar3" : "planar", op: vga.op, masked, doubled });
    }

    let from: u16 = off;
    let line = gameRow(y);
    for (let row = 0; row < h; row++) {
        for (let col = 0; col < w_cols; col++) {
            const plane0 = ram.rd8(seg, from);
            const plane1 = ram.rd8(seg, from + 1);
            const plane2 = ram.rd8(seg, from + 2);
            const plane3 = bytes === 4 ? ram.rd8(seg, from + 3) : 0;
            if (masked) {
                vga.bitMask = plane0 | plane1 | plane2 | plane3;
            }
            const colors = fromPlanes(plane0, plane1, plane2, plane3);
            if (method !== 0) {
                vga.latch = screen.read8(columnX(x_col) + columnX(col), line);
            }
            for (let i = 0; i < copies; i++) {
                screen.put8(columnX(x_col) + columnX(col), line + i, colors);
            }
            from = u16(from + bytes);
        }
        line += copies;
    }
    return 0;
}

/**
 * The common part of the gfx_put_planar functions. `mode` says how the picture meets what is on the screen: 0 replace, 1 XOR,
 * 2 AND, 3 OR, 4 replace but colour 0 is transparent. 0x8000 = replace and draw every row twice; then only h, not the 2h rows
 * drawn, is checked. Returns -1 and draws nothing if the rectangle isn't inside the screen, else 0.
 * @addr 0000:02A7
 */
export function gfx_put_planar_core(x_col: u16, y: u16, w_cols: u16, h: u16, mode: u16, seg: u16, off: u16): s16 {
    return put(4, x_col, y, w_cols, h, mode & 0x7FFF, mode === 0x8000, seg, off);
}

/** OPEN.EXE's copy of gfx_put_planar_core, which doesn't reset the graphics card first; only a rectangle inside the screen does that. @addr OPEN:0000:02A7 */
export function gfx_put_planar_core_open(x_col: u16, y: u16, w_cols: u16, h: u16, mode: u16, seg: u16, off: u16): s16 {
    return put(4, x_col, y, w_cols, h, mode & 0x7FFF, mode === 0x8000, seg, off, "blit", false);
}

/** gfx_put_planar_far of OPEN.EXE, with its gfx_put_planar_core_open. @addr OPEN:0000:03CE */
export function gfx_put_planar_far_open(x_col: u16, y: u16, w_cols: u16, h: u16, mode: u16, off: u16, seg: u16): s16 {
    return gfx_put_planar_core_open(x_col, y, w_cols, h, mode, seg, off);
}

/** A picture in DGROUP. See gfx_put_planar_core. @addr 0000:03CA */
export function gfx_put_planar(x_col: u16, y: u16, w_cols: u16, h: u16, mode: u16, src: u16): s16 {
    return gfx_put_planar_core(x_col, y, w_cols, h, mode, ds.number, src);
}

/** A picture anywhere in memory. See gfx_put_planar_core. @addr 0000:03D2 */
export function gfx_put_planar_far(x_col: u16, y: u16, w_cols: u16, h: u16, mode: u16, off: u16, seg: u16): s16 {
    return gfx_put_planar_core(x_col, y, w_cols, h, mode, seg, off);
}

/** Puts back a piece of the screen that gfx_get_planar_far saved. @addr 0000:042F */
export function gfx_put_planar_seg(x_col: u16, y: u16, w_cols: u16, h: u16, seg: u16, off: u16): s16 {
    return put(4, x_col, y, w_cols, h, 0, false, seg, off, "copyRect");
}

/** END.EXE's gfx_put_planar_seg, with OPEN's planar core, which doesn't reset the graphics card first. @addr END:0000:3EED */
export function gfx_put_planar_seg_end(x_col: u16, y: u16, w_cols: u16, h: u16, seg: u16, off: u16): s16 {
    return put(4, x_col, y, w_cols, h, 0, false, seg, off, "copyRect", false);
}

/**
 * Saves a piece of the screen, 4 bytes for every 8 pixels. Returns -1 if the rectangle isn't inside the screen.
 * @addr 0000:09EF
 */
export function gfx_get_planar_far(x_col: u16, y: u16, w_cols: u16, h: u16, seg: u16, off: u16): s16 {
    if (!vga_rect_addr(x_col, y, w_cols, h)) {
        return -1;
    }
    gfxTrace?.({
        kind: "copyRect", x: columnX(x_col), y: gameRow(y), w: columnX(w_cols), h, direction: "save", memory: { seg, off }, format: "planar",
    });
    let to: u16 = off;
    for (let row = 0; row < h; row++) {
        for (let col = 0; col < w_cols; col++) {
            for (let plane = 0; plane < 4; plane++) {
                ram.wr8(seg, to, screen.readPlane(columnX(x_col) + columnX(col), gameRow(y) + row, plane));
                to = u16(to + 1);
            }
        }
    }
    return 0;
}

/**
 * Like gfx_put_planar_core for pictures with colours 0..7, 3 bytes for every 8 pixels (portraits). Bit 3 of the colours on the
 * screen stays as it is; only mode 4 clears it where it draws. Bit 14 of the mode is ignored.
 * @addr 0000:044D
 */
export function gfx_put_3plane_core(x_col: u16, y: u16, w_cols: u16, h: u16, mode: u16, seg: u16, off: u16): s16 {
    return put(3, x_col, y, w_cols, h, mode & 0x3FFF, (mode & 0xBFFF) === 0x8000, seg, off);
}

/** See gfx_put_3plane_core; always mode 0. @addr 0000:055E */
export function gfx_put_3plane_seg(x_col: u16, y: u16, w_cols: u16, h: u16, seg: u16, off: u16): s16 {
    return gfx_put_3plane_core(x_col, y, w_cols, h, 0, seg, off);
}

/** END.EXE's copy of gfx_put_3plane_core, which doesn't reset the graphics card first. @addr END:0000:3F0B */
export function gfx_put_3plane_core_end(x_col: u16, y: u16, w_cols: u16, h: u16, mode: u16, seg: u16, off: u16): s16 {
    return put(3, x_col, y, w_cols, h, mode & 0x3FFF, (mode & 0xBFFF) === 0x8000, seg, off, "blit", false);
}

/** See gfx_put_3plane_core_end; always mode 0. @addr END:0000:4018 */
export function gfx_put_3plane_seg_end(x_col: u16, y: u16, w_cols: u16, h: u16, seg: u16, off: u16): s16 {
    return gfx_put_3plane_core_end(x_col, y, w_cols, h, 0, seg, off);
}
