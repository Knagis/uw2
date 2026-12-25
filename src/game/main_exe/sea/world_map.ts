// Pieces of the world map as tiles: for the view at sea, the chart and treasure maps (sea.md section 9, formats.md).
//
// WORLDMAP.LZW has the world in three parts from west to east, each with 30 x 45 blocks. A block has 12 x 12 large tiles, and a large tile is
// 2 x 2 tiles: which quarters of it are land, or the number of a ready-made one (mountains, ports, villages). The game always builds a
// window of 3 x 3 blocks, 72 x 72 tiles, in the upper left corner of g_tile_map. It takes three steps: land and water; coasts with their
// 8 neighbours in mind; and what stands on them.
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId, PortId } from "../../gen/ids.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { MAP_WIDTH } from "../../kl/gfx/tile.ts";
import { ls11_decode_far } from "../../kl/ls11/ls11.ts";
import { assets } from "../../machine/assets.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { irem16, s16, shl16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { discovery_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { with_archive } from "../port/town.ts";

/** Blocks in one part of the world. */
export const PART_COLUMNS = 30, PART_ROWS = 45;
/** Tiles along the side of a block. */
export const BLOCK = 24;
/** The window: blocks, tiles and large tiles along its side. */
const WINDOW_BLOCKS = 3, WINDOW = WINDOW_BLOCKS * BLOCK;
/** In a large tile there are 2 x 2 tiles. */
const BLOCK_BIG = 12, WINDOW_BIG = WINDOW_BLOCKS * BLOCK_BIG;
const BIG_TILES_SIZE = WINDOW_BIG * WINDOW_BIG;

/** In the file, the offsets of the blocks come first. */
const BLOCKS_START = 2 * PART_COLUMNS * PART_ROWS;

/** A block begins with the number of a template + 0x78. If it isn't the template as it is, large tiles that replace some of it follow. */
const FIRST_TEMPLATE = 0x78, UNCHANGED = 0x80;
const TEMPLATE_SIZE = BLOCK_BIG * BLOCK_BIG;
const MASK_SIZE = 18; // one bit for each large tile

/** Large tiles below READY_MADE: the quarters that are land. Then these. */
const READY_MADE = 0x10;
const Big = { port: 0x10, village: 0x11, port_2: 0x12 } as const;

/** Tiles. From FIRST_SOLID on they aren't changed by the coasts, and ships can't go there. */
const WATER = 0, LAND = 0x41, DESERT = 0x59;
const FIRST_LAND = 0x29, FIRST_SOLID = 0x34;

/** Added to the coasts in the desert. */
const DESERT_COAST = 0x18;

/** Bits in the flags of ports and discoveries: the hero knows this port, has seen this village. */
const PORT_KNOWN = 0x10, VILLAGE_SEEN = 0x40;

/** Where the tile at this row and column of the window is in memory. */
const tile_at = (row: number, column: number): u16 => u16(u16(g.tile_map) + row * MAP_WIDTH + column);
const tile_seg = (): u16 => u16(g.tile_map >>> 16);

/** What is added to the tiles of the land for the climate: ice at the poles, the temperate zones, the tropics. `row`: block row of the map. */
function climate(row: s16): u8 {
    if (row === 0 || row === PART_ROWS - 1) {
        return 0x10;
    }
    return row < 14 || row > 30 ? 8 : 0; // not a table size
}

/** Loads the part of the world that g.map_part says. @addr 0000:81F1 */
export function worldmap_load_part(): void {
    with_archive(G.str_worldmap_lzw, (fd, dict) => ls11_decode_far(fd, u16(g.worldmap_part_buf >>> 16), 0, 0, g.map_part, dict));
}

/** Unpacks the block at far pointer seg:from. Its large tiles go to `big_tiles`. Returns where the next block begins. */
function unpack_block(seg: u16, from: u16, big_tiles: u16): u16 {
    const next = (): u8 => {
        const value = ram.rd8(seg, from);
        from = u16(from + 1);
        return value;
    };
    const head = next();
    const number = (head & ~UNCHANGED) - FIRST_TEMPLATE;
    if (number < 0) {
        return from; // there is none
    }
    const template = G.worldmap_templates + number * TEMPLATE_SIZE;
    const mask = Array.from({ length: MASK_SIZE }, () => (head & UNCHANGED ? 0 : next()));
    for (let row = 0; row < BLOCK_BIG; row++) {
        for (let column = 0; column < BLOCK_BIG; column++) {
            const i = row * BLOCK_BIG + column;
            const replaced = mask[i >> 3]! & (0x80 >> (i & 7));
            ds.wr8(u16(big_tiles + row * WINDOW_BIG + column), replaced ? next() : ds.rd8(template + i));
        }
    }
    return from;
}

/** The four tiles of a large one: top left, top right, bottom left, bottom right. */
const quarters = (big: u8): u8[] =>
    [0, 1, 2, 3].map((i) => ram.rd8(u16(g.bigtile_table >>> 16), u16(g.bigtile_table) + 4 * big + i));

/** Goes through the large tiles of the window, row by row. */
function for_each_big_tile(big_tiles: u16, visit: (big: u8, row: number, column: number) => void): void {
    for (let row = 0; row < WINDOW_BIG; row++) {
        for (let column = 0; column < WINDOW_BIG; column++) {
            visit(ds.rd8(big_tiles + row * WINDOW_BIG + column), row, column);
        }
    }
}

/** Writes the four tiles of a large tile of the window. */
function put_quarters(row: number, column: number, tiles: readonly u8[]): void {
    tiles.forEach((tile, i) => ram.wr8(tile_seg(), tile_at(2 * row + (i >> 1), 2 * column + (i & 1)), tile));
}

/**
 * First step: which tiles of the window are land and which are water. `block`: the block in its upper left corner, counted row by row.
 * `big_tiles` gets the large tiles, 36 x 36 bytes. @addr 1E5F:46BA
 */
export function worldmap_place_blocks(block: u16, big_tiles: u16): void {
    const [seg, off] = [u16(g.worldmap_part_buf >>> 16), u16(g.worldmap_part_buf)];
    for (let row = 0; row < WINDOW_BLOCKS; row++) {
        // the blocks in a row follow each other in the file too
        let from = u16(ram.rd16(seg, off + shl16(block + row * PART_COLUMNS, 1)) + off + BLOCKS_START);
        for (let column = 0; column < WINDOW_BLOCKS; column++) {
            from = unpack_block(seg, from, u16(big_tiles + BLOCK_BIG * (row * WINDOW_BIG + column)));
        }
    }
    assets.forget(tile_seg(), u16(g.tile_map), WINDOW * MAP_WIDTH);
    for_each_big_tile(big_tiles, (big, row, column) => {
        put_quarters(row, column, big < READY_MADE
            ? [8, 4, 2, 1].map((quarter) => (big & quarter ? LAND : WATER))
            : quarters(big).map((tile) => (tile < FIRST_SOLID ? WATER : tile)));
    });
}

const on_window = (n: number): number => Math.min(Math.max(n, 0), WINDOW - 1);

/** The neighbours of a tile: row, column. Each is one bit of the index in g_coast_table, the highest first. */
const NEIGHBOURS = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]] as const;
const SIDES = [[-1, 0], [0, -1], [0, 1], [1, 0]] as const;
/** In the index: the tile itself is water. */
const IS_WATER = 0x100;

/**
 * Second step: draws the coasts. What a tile becomes depends on which of its 8 neighbours are land (at the edge of the window the tile beside
 * it counts), on the climate, and whether one of the 4 at its sides is desert. `row`: block row of the upper edge. @addr 1E5F:3BD0
 */
export function worldmap_coast_pass(row: s16): void {
    const seg = tile_seg();
    const tile = (r: number, c: number): u8 => ram.rd8(seg, tile_at(r, c));
    const land = Array.from({ length: WINDOW }, (_, r) => Array.from({ length: WINDOW }, (_, c) => tile(r, c) >= FIRST_LAND));
    for (let r = 0; r < WINDOW; r++) {
        const here = climate(s16(row + udiv16(r, BLOCK)));
        for (let c = 0; c < WINDOW; c++) {
            if (tile(r, c) >= DESERT) {
                continue;
            }
            let index = land[r]![c] ? 0 : IS_WATER;
            NEIGHBOURS.forEach(([down, right], i) => {
                index |= land[on_window(r + down)]![on_window(c + right)] ? 0x80 >> i : 0;
            });
            const coast = ram.rd8(u16(g.coast_table >>> 16), u16(g.coast_table) + index);
            const desert = SIDES.some(([down, right]) => tile(on_window(r + down), on_window(c + right)) === DESERT);
            ram.wr8(seg, tile_at(r, c), coast === 0 ? WATER : u8(coast + (desert ? DESERT_COAST : here)));
        }
    }
}

/** Where ports and villages are: for x + y, one byte with the ID for each place with this sum modulo 255. */
const HASH_SIZE = 255, NEXT_PLACE = 19;
/** In g_position_hash: the ports, then the villages. */
const PORTS_HASH = 0, VILLAGES_HASH = 0x100;

/** @addr 1E5F:45F0 */
export function worldmap_coord_hash(x: s16, y: s16): u16 {
    return urem16(u16(x + y), HASH_SIZE);
}

/** Who is at this place? `is_there` looks whether it's really the one. -1: nobody. */
function find_place(table: u16, x: s16, y: s16, is_there: (id: u8) => boolean): s16 {
    for (let at = worldmap_coord_hash(x, y); ; at = u16(irem16(s16(at + NEXT_PLACE), HASH_SIZE))) {
        const id = ram.rd8(u16(g.position_hash >>> 16), u16(g.position_hash) + table + at);
        if (id === ID_NONE) {
            return -1;
        }
        if (is_there(id)) {
            return id;
        }
    }
}

/** The port at this tile of the world, or -1. @addr 1E5F:4606 */
export function worldmap_port_at(x: s16, y: s16): s16 {
    return find_place(PORTS_HASH, x, y, (id: PortId) => port_ptr(id).x === u16(x) && port_ptr(id).y === u16(y));
}

/** The village (or another place to discover) at this tile of the world, or -1. @addr 1E5F:465F */
export function worldmap_village_at(x: s16, y: s16): s16 {
    return find_place(VILLAGES_HASH, x, y, (id: DiscoveryId) => discovery_ptr(id).x === u16(x) && discovery_ptr(id).y === u16(y));
}

/** Is the tile on the left of this large tile desert? In the first column that is a byte outside of the window. */
const beside_desert = (row: number, column: number): boolean => ram.rd8(tile_seg(), tile_at(2 * row, 2 * column - 1)) === DESERT;

/**
 * Third step: what stands on the land. `choose` says which four tiles a ready-made large tile becomes, or undefined to leave what the coasts
 * made of it. `land`: the tile of the land in this climate, which changes every `climate_rows` rows of large tiles.
 */
function place_ready_made(
    block: u16, big_tiles: u16, climate_rows: number, choose: (big: u8, row: number, column: number, land: u8) => readonly u8[] | undefined,
): void {
    const first_row = udiv16(block, PART_COLUMNS);
    for_each_big_tile(big_tiles, (big, row, column) => {
        if (big >= READY_MADE) {
            const tiles = choose(big, row, column, u8(LAND + climate(s16(first_row + udiv16(row, climate_rows)))));
            if (tiles) {
                put_quarters(row, column, tiles);
            }
        }
    });
}

const all_four = (tile: u8): u8[] => [tile, tile, tile, tile];

/**
 * Builds the window for the view at sea and the chart: 3 x 3 blocks of the loaded part of the world, from this one on (counted row by row). Ports
 * that the hero doesn't know and villages that he hasn't seen look like the land around them. @addr 1E5F:4909
 */
export function worldmap_build_window(block: u16): void {
    withBuffer(BIG_TILES_SIZE, (big_tiles) => {
        worldmap_place_blocks(block, big_tiles);
        const first_row = udiv16(block, PART_COLUMNS);
        worldmap_coast_pass(s16(first_row));
        const left = u16(u16(g.map_part * PART_COLUMNS + urem16(block, PART_COLUMNS)) * BLOCK);
        const top = u16(first_row * BLOCK);
        place_ready_made(block, big_tiles, BLOCK_BIG, (big, row, column, land) => {
            const [x, y] = [s16(left + 2 * column), s16(top + 2 * row)];
            switch (big) {
                case Big.port:
                case Big.port_2:
                    return port_ptr(u8(worldmap_port_at(x, y))).flags & PORT_KNOWN ? undefined : all_four(land);
                case Big.village:
                    return discovery_ptr(u8(worldmap_village_at(x, y))).flags & VILLAGE_SEEN ? undefined
                        : all_four(beside_desert(row, column) ? DESERT : land);
                default:
                    return quarters(big);
            }
        });
    });
}

/**
 * The same for a treasure map: no port is shown, but every village, with the four tiles on which item_use_treasure_map draws its cross. So there
 * are several crosses if other villages are near. Where a port was, the land can have the wrong climate: the original looks for it after 24
 * rows of large tiles, as if they were small ones. Option `treasure_map_crosses`: only the village `treasure`, that of the map, has its cross, the others are
 * land; and the land has the climate of its own row, as in worldmap_build_window.
 * @addr 1E5F:4AB6
 */
export function worldmap_build_treasure_window(block: u16, treasure?: DiscoveryId): void {
    const fixed = opt.treasure_map_crosses;
    withBuffer(BIG_TILES_SIZE, (big_tiles) => {
        worldmap_place_blocks(block, big_tiles);
        const first_row = udiv16(block, PART_COLUMNS);
        worldmap_coast_pass(s16(first_row));
        const left = u16(u16(g.map_part * PART_COLUMNS + urem16(block, PART_COLUMNS)) * BLOCK);
        const top = u16(first_row * BLOCK);
        const is_other_village = (big: u8, row: number, column: number): boolean =>
            fixed && treasure !== undefined && big === Big.village && worldmap_village_at(s16(left + 2 * column), s16(top + 2 * row)) !== treasure;
        place_ready_made(block, big_tiles, fixed ? BLOCK_BIG : BLOCK, (big, row, column, land) =>
            (big === Big.port || big === Big.port_2 || is_other_village(big, row, column) ? all_four(beside_desert(row, column) ? DESERT : land) : quarters(big)));
    });
}
