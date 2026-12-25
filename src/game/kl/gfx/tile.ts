// Tiles of 16 x 16 pixels, and the map view made of 24 x 24 of them (town, sea, charts). A tile has 128 bytes: plane 0 complete
// (2 bytes per row), then plane 1, 2 and 3.
import { type Address, gfxTrace, type MapCell } from "../../machine/gfx_trace.ts";
import { ram } from "../../machine/mem.ts";
import { columnX, fromPlanes, GAME_Y, gameRow, screen, vga } from "../../machine/vga.ts";
import { type s16, u16, u32, type u8, udiv16, urem16 } from "../../x86/int.ts";
import { C, CODE } from "./code_segment.ts";
import { vga_reset_gc } from "./registers.ts";

const TILE = 16; // pixels
const TILE_BYTES = 0x80;
const PLANE_BYTES = 0x20;

/** The map view on the screen, in pixels of the whole picture. */
const VIEW = { x: 96, y: 8 + GAME_Y, tiles: 24 } as const;
/** The map view shows this many rows of this many tiles. */
export const VIEW_TILES = VIEW.tiles;
/** Tiles in a row of the map in memory. */
export const MAP_WIDTH = 96;

/** Another picture for a cell of the map view in place of the tile whose number is there: a tile of the same set, or pixels of our own. Options draw land in other ways with it. */
export type CellPicture = {
    /** A number of its own for each picture, not 0. */
    readonly key: u32;
} & ({ readonly tile: u8 } | {
    /** 16 x 16 colours, row by row. */
    readonly pixels: Uint8Array;
});
/** Which picture a cell has, by its row and column in the view and its tile. Undefined: that of its tile. */
export type CellPictures = (row: number, column: number, tile: u8) => CellPicture | undefined;

/** The key of the picture that each cell of the map view shows, 0 for that of its tile. The original knows only the numbers of the tiles (C.tile_cache). */
class ShownPictures {
    readonly #keys = new Uint32Array(VIEW_TILES * VIEW_TILES);

    public get(cell: number): u32 {
        return this.#keys[cell] as u32;
    }
    public set(cell: number, key: u32): void {
        this.#keys[cell] = key;
    }
    /** All cells are drawn next, or show their tiles. */
    public clear(): void {
        this.#keys.fill(0);
    }

    public save(): Uint32Array {
        return this.#keys.slice();
    }
    public restore(keys: Uint32Array): void {
        this.#keys.set(keys);
    }
}
export const shown_pictures = new ShownPictures();

/** x and y count from the top left corner of the picture. `cell`, for the trace only: which place on a map this is. */
function put_tile(x: number, y: number, seg: u16, off: u16, cell?: MapCell): void {
    vga_reset_gc();
    gfxTrace?.({ kind: "tile", x, y, w: TILE, h: TILE, source: { seg, off }, size: TILE, ...(cell && { cell }) });
    vga.planes = 15;
    for (let row = 0; row < TILE; row++) {
        for (let half = 0; half < 2; half++) {
            const from = off + row * 2 + half;
            screen.put8(x + half * 8, y + row, fromPlanes(
                ram.rd8(seg, from), ram.rd8(seg, from + PLANE_BYTES), ram.rd8(seg, from + 2 * PLANE_BYTES), ram.rd8(seg, from + 3 * PLANE_BYTES),
            ));
        }
    }
}

/** Copies a tile in memory. @addr 0000:173C */
export function gfx_tile16_copy(src_off: u16, src_seg: u16, dst_off: u16, dst_seg: u16): void {
    gfxTrace?.({
        kind: "tile", x: 0, y: 0, w: TILE, h: TILE, source: { seg: src_seg, off: src_off }, size: TILE, target: { seg: dst_seg, off: dst_off },
    });
    for (let i = 0; i < TILE_BYTES; i++) {
        ram.wr8(dst_seg, dst_off + i, ram.rd8(src_seg, src_off + i));
    }
}

/**
 * Draws a tile onto another one in memory. The mask follows the tile at src + 0x80, one word per row: 1 bits keep what is there, 0
 * bits are cleared first. The tile's own bits are then added everywhere.
 * @addr 0000:1795
 */
export function gfx_tile16_masked(src_off: u16, src_seg: u16, dst_off: u16, dst_seg: u16): void {
    gfxTrace?.({
        kind: "tile", x: 0, y: 0, w: TILE, h: TILE, source: { seg: src_seg, off: src_off }, size: TILE, masked: true,
        target: { seg: dst_seg, off: dst_off },
    });
    for (let i = 0; i < TILE_BYTES; i++) {
        const mask = ram.rd8(src_seg, src_off + TILE_BYTES + (i & (PLANE_BYTES - 1))); // the same one for every plane
        const [below, tile] = [ram.rd8(dst_seg, dst_off + i), ram.rd8(src_seg, src_off + i)];
        ram.wr8(dst_seg, dst_off + i, (below & mask) | tile);
    }
}

/**
 * Draws one tile on the screen. x counts columns of 8 pixels; nothing is checked. `cell`, for the trace only: which place on a map
 * this is.
 * @addr 0000:2111
 */
export function gfx_tile16_put_far(x_col: u16, y: s16, src_off: u16, src_seg: u16, cell?: MapCell): void {
    put_tile(columnX(x_col), gameRow(y), src_seg, src_off, cell);
}

/** Draws a tile of `size` x `size` colours that aren't in the game's memory: an option has made them. x and y count pixels of the whole picture. `source`: the tile in whose place they are. */
export function put_pixels(x: number, y: number, size: 8 | 16, pixels: Uint8Array, source: Address, cell?: MapCell): void {
    vga_reset_gc();
    gfxTrace?.({ kind: "tile", x, y, w: size, h: size, source, size, pixels, ...(cell && { cell }) });
    vga.planes = 15;
    for (let from = 0; from < pixels.length; from += 8) { // eight at once, four bits each: that is much faster
        let colors = 0;
        for (let i = 0; i < 8; i++) {
            colors = colors << 4 | pixels[from + i]!;
        }
        screen.put8(x + (from & (size - 1)), y + (from >> (size === TILE ? 4 : 3)), u32(colors));
    }
}

/**
 * Draws the map view from a map of tile numbers (one byte each, rows of 96) and a set of tiles. A cell is drawn only if its
 * number differs from the one drawn there last. After gfx_tilemap_invalidate that is 0xFF, so tile 0xFF is not drawn then: what was on
 * the screen stays. The fourth argument has no effect. `picture_at`, for options: other pictures for some cells; the memory is the same with it.
 * @addr 0000:1F7C
 */
export function gfx_tilemap_draw_cached(map_seg: u16, map_index: u16, tiles_seg: u16, _unused: u8, picture_at?: CellPictures): void {
    for (let row = 0; row < VIEW.tiles; row++) {
        for (let col = 0; col < VIEW.tiles; col++) {
            const at = u16(map_index + row * MAP_WIDTH + col);
            const tile = ram.rd8(map_seg, at);
            const last = C.tile_cache + row * VIEW.tiles + col;
            const picture = picture_at?.(row, col, tile), key = picture?.key ?? 0;
            if (tile !== ram.rd8(CODE, last) || key !== shown_pictures.get(row * VIEW.tiles + col)) {
                ram.wr8(CODE, last, tile);
                shown_pictures.set(row * VIEW.tiles + col, key);
                const cell = gfxTrace && { column: urem16(at, MAP_WIDTH), row: udiv16(at, MAP_WIDTH), tile };
                const [x, y] = [VIEW.x + col * TILE, VIEW.y + row * TILE];
                if (picture && "pixels" in picture) {
                    put_pixels(x, y, TILE, picture.pixels, { seg: tiles_seg, off: u16(tile * TILE_BYTES) }, cell);
                } else {
                    put_tile(x, y, tiles_seg, u16((picture?.tile ?? tile) * TILE_BYTES), cell);
                }
            }
        }
    }
}

/** The next gfx_tilemap_draw_cached draws every cell (except those with tile 0xFF). @addr 0000:20D3 */
export function gfx_tilemap_invalidate(): void {
    for (let i = 0; i < 2 * VIEW.tiles * VIEW.tiles; i++) {
        ram.wr8(CODE, C.tile_cache + i, 0xFF);
    }
    shown_pictures.clear();
}

/**
 * The next gfx_tilemap_draw_cached draws the cell at row * 24 + column and its neighbours to the right and below.
 * @addr 0000:20E9
 */
export function gfx_tilemap_invalidate_cell(cell: u16): void {
    for (const table of [0, VIEW.tiles * VIEW.tiles]) {
        ram.wr16(CODE, C.tile_cache + table + cell, 0xFFFF);
        ram.wr16(CODE, C.tile_cache + table + cell + VIEW.tiles, 0xFFFF);
    }
}

/**
 * Wipes the map view to black in 16 steps. Each step clears one more pixel of every 16: in even rows from the middle to the left, in
 * odd rows to the right. There is no pause between the steps; it shows on the original only because video memory is slow.
 * @addr 0000:2230
 */
export function gfx_sea_view_wipe(): void {
    vga_reset_gc();
    vga.planes = 15;
    const size = VIEW.tiles * TILE;
    for (let step = 0; step < 16; step++) {
        gfxTrace?.({ kind: "fill", x: VIEW.x, y: VIEW.y, w: size, h: size, color: 0, planes: 15, wipeStep: step });
        for (let y = 0; y < size; y++) {
            for (let x = step ^ (y & 1 ? 8 : 7); x < size; x += 16) {
                screen.put(VIEW.x + x, VIEW.y + y, 0);
            }
        }
    }
}

/** Called before the map view is drawn. @addr 0000:4E50 */
export function util_nop(): void {
    // empty in the original
}

/** Called after the map view was drawn. @addr 0000:4E51 */
export function util_nop_2(_phase: u16): void {
    // empty in the original
}
