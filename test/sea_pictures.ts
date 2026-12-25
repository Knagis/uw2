// The view at sea and the maps on the screen, for tests of the option `detailed_land`.
import { createHash } from "node:crypto";
import { go_to, place, start_at_sea } from "../scripts/sea-view.ts";
import { g } from "../src/game/gen/globals.ts";
import { MAP_WIDTH, VIEW_TILES } from "../src/game/kl/gfx/tile.ts";
import { ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { GAME_Y, screen, SCREEN_W } from "../src/game/machine/vga.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { u16, type u8 } from "../src/game/x86/int.ts";

export const TILE = 16, VIEW_X = 96, VIEW_Y = GAME_Y + 8, CELLS = VIEW_TILES * VIEW_TILES;

/** The colours of a cell of the view, on the screen or in a copy of it. */
export const pixels_of = (pixels: Uint8Array, cell: number): number[] => Array.from({ length: TILE * TILE }, (_, i) =>
    pixels[(VIEW_Y + Math.floor(cell / VIEW_TILES) * TILE + (i >> 4)) * SCREEN_W + VIEW_X + cell % VIEW_TILES * TILE + (i & 15)]!);
/** The colours of the game's tile. */
export const colours_of = (tile: number): number[] => Array.from({ length: TILE * TILE }, (_, i) => [0, 1, 2, 3].reduce((colour, plane) =>
    colour | (((ram.rd8(u16(g.map_tiles >>> 16), u16(tile * 0x80 + plane * 0x20 + (i >> 3))) >> (7 - (i & 7))) & 1) << plane), 0));
/** The tile that is in this cell. */
export const tile_in = (cell: number): u8 => ram.rd8(u16(g.tile_map >>> 16), u16(u16(g.tile_map) + g.map_view_index + Math.floor(cell / VIEW_TILES) * MAP_WIDTH + cell % VIEW_TILES));
export const memory = (): string => createHash("md5").update(ram.readCopy(0, RAM_SIZE)).digest("hex");

/** Where two pictures of the screen differ: the cells of the view, and what is beside it. */
export function differences(before: Uint8Array, after: Uint8Array): { cells: number[]; outside: number } {
    const cells = new Set<number>();
    let outside = 0;
    for (let i = 0; i < before.length; i++) {
        if (before[i] !== after[i]) {
            const [column, row] = [Math.floor((i % SCREEN_W - VIEW_X) / TILE), Math.floor((Math.floor(i / SCREEN_W) - VIEW_Y) / TILE)];
            if (column >= 0 && column < VIEW_TILES && row >= 0 && row < VIEW_TILES) {
                cells.add(row * VIEW_TILES + column);
            } else {
                outside++;
            }
        }
    }
    return { cells: [...cells], outside };
}

/** The view there with the option off, then with it on: the pictures of the screen, and hashes of the whole memory. */
export function both(at: readonly [number, number], month: number, day: number): { off: Uint8Array; on: Uint8Array; memories: string[] } {
    const [off, on] = [false, true].map((is_on) => {
        start_at_sea();
        setOption("detailed_land", is_on);
        go_to(place(...at), month, day);
        return { picture: screen.readCopy(), memory: memory() };
    }) as [{ picture: Uint8Array; memory: string }, { picture: Uint8Array; memory: string }];
    return { off: off.picture, on: on.picture, memories: [off.memory, on.memory] };
}
