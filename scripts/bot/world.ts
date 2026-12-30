// Where there is sea in the whole world, for ways to ports that the hero doesn't know: the guide's map. The game itself loads only the piece around the fleet, so the map is made once with the game's
// own functions and kept as a file.
//   node scripts/bot/world.ts        writes scripts/bot/start/sea.bin.gz
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { G, g } from "../../src/game/gen/globals.ts";
import type { PortId } from "../../src/game/gen/ids.ts";
import { ds, ram } from "../../src/game/machine/mem.ts";
import { port_ptr } from "../../src/game/main_exe/core/tables.ts";
import { BLOCK, PART_COLUMNS, PART_ROWS, worldmap_build_window, worldmap_load_part } from "../../src/game/main_exe/sea/world_map.ts";
import type { u16, u8 } from "../../src/game/x86/int.ts";
import { onlyArguments } from "../arguments.ts";
import { play, type Script } from "./game.ts";
import { Hands } from "./hands.ts";

export const WIDTH = 2160, HEIGHT = 1080;
const PARTS = 3, WINDOW_BLOCKS = 3;
const TILE_MAP_WIDTH = 96;
/** From this tile on a fleet can't go there. */
const FIRST_LAND = 0x34;
export const SEA = resolve(import.meta.dirname, "start/sea.bin.gz"), START = resolve(import.meta.dirname, "start/KOUKAI2.DAT");

/** One bit for each place where a fleet, which takes 2 x 2 tiles, can be. */
export function make_sea(): Uint8Array {
    const land = new Uint8Array(WIDTH * HEIGHT);
    const h = new Hands(function* () {});
    play(readFileSync(START), (function* (): Script {
        yield* h.load(); // the tables of the ports and villages are there only in a game
        for (let part = 0; part < PARTS; part++) {
            g.map_part = part as u8;
            worldmap_load_part();
            for (let row = 0; row < PART_ROWS; row++) {
                for (let column = 0; column < PART_COLUMNS; column++) {
                    // the coast at the edge of a window isn't exact, so each block is taken from the middle one if it can be
                    const [top, left] = [Math.min(Math.max(row - 1, 0), PART_ROWS - WINDOW_BLOCKS), Math.min(Math.max(column - 1, 0), PART_COLUMNS - WINDOW_BLOCKS)];
                    worldmap_build_window((top * PART_COLUMNS + left) as u16);
                    const [seg, off] = [(g.tile_map >>> 16) as u16, g.tile_map & 0xFFFF];
                    for (let y = 0; y < BLOCK; y++) {
                        for (let x = 0; x < BLOCK; x++) {
                            const tile = ram.rd8(seg, off + ((row - top) * BLOCK + y) * TILE_MAP_WIDTH + (column - left) * BLOCK + x);
                            land[(row * BLOCK + y) * WIDTH + (part * PART_COLUMNS + column) * BLOCK + x] = tile >= FIRST_LAND ? 1 : 0;
                        }
                    }
                }
            }
        }
    })());
    const sea = new Uint8Array(WIDTH * HEIGHT / 8);
    for (let y = 0; y < HEIGHT - 1; y++) {
        for (let x = 0; x < WIDTH; x++) {
            const right = (x + 1) % WIDTH, at = y * WIDTH;
            if (land[at + x]! + land[at + right]! + land[at + WIDTH + x]! + land[at + WIDTH + right]! === 0) {
                sea[(at + x) >> 3]! |= 1 << (x & 7);
            }
        }
    }
    return sea;
}

/** 1 for each place where a fleet can be, row by row. */
let places: Uint8Array | undefined;
function sea(): Uint8Array {
    if (!places) {
        const bits = gunzipSync(readFileSync(SEA));
        places = Uint8Array.from({ length: WIDTH * HEIGHT }, (_, at) => (bits[at >> 3]! >> (at & 7)) & 1);
    }
    return places;
}
/** Can a fleet be at this place? */
export const is_sea = (x: number, y: number): boolean => y >= 0 && y < HEIGHT && sea()[y * WIDTH + ((x + WIDTH) % WIDTH)] === 1;

/** How many steps it is from every place to a port, straight or diagonal, 0 beside it, where Port Call works; FAR: there is no way. */
export type Way = Uint16Array;
export const FAR = 0xFFFF;
const ways = new Map<PortId, Way>();
/** Each takes 5 MB. */
const KEPT_WAYS = 12;

/** `farthest`: look no farther. */
export function way_to_port(port: PortId, farthest = FAR): Way {
    const known = ways.get(port);
    if (known) {
        return known;
    }
    const { x, y } = port_ptr(port), steps = way_to(beside_port().map(([dx, dy]) => [x + dx, y + dy]), farthest);
    if (farthest === FAR) {
        if (ways.size >= KEPT_WAYS) {
            ways.delete(ways.keys().next().value!);
        }
        ways.set(port, steps);
    }
    return steps;
}

/** The same to the nearest of these places; 0 at them. */
export function way_to(places: readonly (readonly [x: number, y: number])[], farthest = FAR): Way {
    const steps = new Uint16Array(WIDTH * HEIGHT).fill(FAR), queue = new Uint32Array(WIDTH * HEIGHT);
    let end = 0;
    for (const [x, y] of places) {
        if (is_sea(x, y)) {
            const at = y * WIDTH + ((x + WIDTH) % WIDTH);
            steps[at] = 0;
            queue[end++] = at;
        }
    }
    const free = sea();
    for (let i = 0; i < end && steps[queue[i]!]! < farthest; i++) { // no fleet can be in the first and the last row
        const at = queue[i]!, column = at % WIDTH, row = at - column, n = steps[at]! + 1;
        for (const x of [column, column === WIDTH - 1 ? 0 : column + 1, column === 0 ? WIDTH - 1 : column - 1]) {
            for (let next = row - WIDTH + x; next <= row + WIDTH + x; next += WIDTH) {
                if (free[next] === 1 && steps[next] === FAR) {
                    steps[next] = n;
                    queue[end++] = next;
                }
            }
        }
    }
    return steps;
}

/** The places beside a port from which Port Call finds it, as dx, dy (g.port_adjacent_offsets: where the port is, seen from the fleet). */
function beside_port(): [dx: number, dy: number][] {
    return Array.from({ length: 12 }, (_, i) => [-ds.rds8(G.port_adjacent_offsets + 2 * i), -ds.rds8(G.port_adjacent_offsets + 2 * i + 1)]);
}

/** Steps by sea from one port to another; undefined: there is no way. */
export function distance(from: PortId, to: PortId): number | undefined {
    const way = way_to_port(to), { x, y } = port_ptr(from);
    const steps = beside_port().filter(([dx, dy]) => is_sea(x + dx, y + dy)).map(([dx, dy]) => way[(y + dy) * WIDTH + ((x + dx + WIDTH) % WIDTH)]!);
    const least = Math.min(...steps);
    return least < FAR ? least : undefined;
}

if (import.meta.main) {
    onlyArguments([]);
    const packed = gzipSync(make_sea(), { level: 9 });
    writeFileSync(SEA, packed);
    console.log(`${SEA}: ${packed.length} bytes`);
}
