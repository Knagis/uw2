// The whole world as the game builds it, for scripts and tests: window after window.
import { g } from "../src/game/gen/globals.ts";
import { PORTS } from "../src/game/gen/limits.ts";
import { MAP_WIDTH } from "../src/game/kl/gfx/tile.ts";
import { ram } from "../src/game/machine/mem.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { port_ptr } from "../src/game/main_exe/core/tables.ts";
import { BLOCK, PART_COLUMNS, PART_ROWS, worldmap_build_window, worldmap_load_part } from "../src/game/main_exe/sea/world_map.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { startGame } from "../test/game-state.ts";

const PARTS = 3, WINDOW_BLOCKS = 3;
export const WIDTH = PARTS * PART_COLUMNS * BLOCK, HEIGHT = PART_ROWS * BLOCK, WINDOW = WINDOW_BLOCKS * BLOCK;

/** A new game in which all ports are known. */
function start(): void {
    startGame();
    newgame_init();
    for (let port = 0; port < PORTS.count; port++) {
        port_ptr(port as u8).flags |= 0x10;
    }
}

/** Goes through all tiles of the world while the window with them is loaded. `loaded` is called for each window, then `visit` for its tiles: `at` counts the world's row by row. */
export function for_each_tile(visit: (at: number, tile: u8, in_window: number) => void, loaded?: () => void, begin = start): void {
    begin();
    // The coasts at the edge of a window aren't exact, and the climate there doesn't know of mountains beyond it. So windows follow each other in steps of two blocks, and each gives the
    // two blocks in its middle.
    const windows = (blocks: number): { block: number; from: number; to: number }[] => Array.from({ length: Math.ceil((blocks - 1) / 2) }, (_, i) => ({
        block: Math.min(2 * i, blocks - WINDOW_BLOCKS), from: i === 0 ? 0 : (2 * i + 0.5) * BLOCK, to: 2 * i + 3 >= blocks ? blocks * BLOCK : (2 * i + 2.5) * BLOCK,
    }));
    for (let part = 0; part < PARTS; part++) {
        g.map_part = part as u8;
        worldmap_load_part();
        for (const row of windows(PART_ROWS)) {
            for (const column of windows(PART_COLUMNS)) {
                g.window_block = (row.block * PART_COLUMNS + column.block) as u16;
                worldmap_build_window(g.window_block);
                [g.window_x, g.window_y] = [(column.block * BLOCK) as u16, (row.block * BLOCK) as u16];
                loaded?.();
                for (let y = row.from; y < row.to; y++) {
                    for (let x = column.from; x < column.to; x++) {
                        const [down, right] = [y - g.window_y, x - g.window_x];
                        visit(y * WIDTH + part * PART_COLUMNS * BLOCK + x, ram.rd8((g.tile_map >>> 16) as u16, (g.tile_map & 0xFFFF) + down * MAP_WIDTH + right), down * WINDOW + right);
                    }
                }
            }
        }
    }
}
