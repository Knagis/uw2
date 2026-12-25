// The map of a battle before it begins: the sea and the coasts around the fleet that is attacked, and the wind (battle.md section 3). Afterwards only the ships on it change,
// see hexes.ts.
import { g } from "../../gen/globals.ts";
import type { HexDirectionId } from "../../gen/ids.ts";
import { BATTLE_COLUMNS, BATTLE_ROWS } from "../../gen/limits.ts";
import { rand_n } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { irem16, mul16, s16, u16, u32, u8, udiv16 } from "../../x86/int.ts";
import { tile_in_window } from "../sea/nearby.ts";
import { PART_WIDTH, WORLD_HEIGHT } from "../world/local_route.ts";
import { DIRECTIONS, hex_at, HexBit, turned } from "./hexes.ts";
import { DEFENDER } from "./units.ts";

// ------------------------------------------------------------ the pictures of the coast
/** What a hex is at first. Both kinds of water are the same to a ship. */
const COASTAL_WATER: u8 = 0, SEA: u8 = 1, LAND: u8 = HexBit.blocked | 4;

/** The hexes around one, by column and row, as if they were squares. Each has a bit in the shape of a coast, the first one 128. */
const AROUND = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]] as const;
/** The picture for each shape: which of the hexes around are sea. Land of any other shape looks like land in the middle of a country. */
const COASTS: ReadonlyMap<number, number> = new Map(([
    [5, [208, 212, 240, 244]], [6, [64, 96, 192, 224]], [7, [104, 105, 232, 233]], [8, [16, 20, 128, 144, 148]], [9, [8, 9, 32, 40, 41]], [10, [22, 23, 150, 151]],
    [11, [1, 2, 3, 4, 6, 7]], [12, [11, 15, 43, 47]],
] as const).flatMap(([picture, shapes]) => shapes.map((shape) => [shape, picture] as const)));

/** The number, or the nearest one from `least` to `most`. */
const within = (n: number, least: number, most: number): s16 => s16(Math.min(Math.max(n, least), most));
const is_land = (col: s16, row: s16): boolean => (g.battle_map(hex_at(col, row)) & HexBit.blocked) !== 0;

/** Gives all land its pictures. Beyond the edge of the map it goes on as at the edge. @addr 0000:E974 */
export function battle_map_coast_tiles(): void {
    for (let row = 0; row < BATTLE_ROWS; row++) {
        for (let col = 0; col < BATTLE_COLUMNS; col++) {
            if (!is_land(col, row)) {
                continue;
            }
            const is_sea = AROUND.map(([right, down]) => !is_land(within(col + right, 0, BATTLE_COLUMNS - 1), within(row + down, 0, BATTLE_ROWS - 1)));
            const picture = COASTS.get(is_sea.reduce((shape, sea) => 2 * shape + Number(sea), 0));
            if (picture !== undefined) {
                g.set_battle_map(hex_at(col, row), u8(HexBit.blocked | picture));
            }
        }
    }
}

// ------------------------------------------------------------ sea and land
/** The map shows 6 x 6 tiles of the world, each as 8 x 8 hexes; at the left and at the right edge there are two more columns. */
const TILES = 6, HEXES = 8, HEXES_SHIFT = 3, MARGIN = 2, LAST_COLUMN = BATTLE_COLUMNS - 1;
const FIRST_LAND = 0x34; // tiles of the world
/** So far the sea of a tile reaches into the land around it. */
const COAST = 4;

/** Which of the tiles around the defender's fleet are land, row by row. It is in the middle of them: two are to its left and above it, three to the right and below. */
function land_around(): boolean[] {
    const { fleet } = g.battle_sides(DEFENDER);
    const [left, top] = [s16(irem16(s16(fleet.x), PART_WIDTH) - g.window_x - 2), s16(irem16(s16(fleet.y), WORLD_HEIGHT) - g.window_y - 2)];
    const land: boolean[] = [];
    for (let row = 0; row < TILES; row++) {
        for (let column = 0; column < TILES; column++) {
            land.push(tile_in_window(s16(left + column), s16(top + row)) >= FIRST_LAND);
        }
    }
    return land;
}

function fill_tile(column: u8, row: u8, picture: u8): void {
    for (let y = 0; y < HEXES; y++) {
        for (let x = 0; x < HEXES; x++) {
            g.set_battle_map(hex_at(s16(HEXES * column + MARGIN + x), s16(HEXES * row + y)), picture);
        }
    }
}

/**
 * The sea of this tile and around it: up to 4 hexes of the land beside it are water too, some of them with another picture at random. Where that is, is asked for the hex two columns to the left; and in the last
 * two columns for the first tile of the next row, after the last row for none. The random numbers depend on it, so it isn't an option.
 */
function spread_sea(land: readonly boolean[], column: u8, row: u8): void {
    const from = (tile: number): s16 => within(HEXES * tile - COAST, 0, TILES * HEXES);
    const to = (tile: number): s16 => within(HEXES * tile + HEXES + COAST, 0, TILES * HEXES);
    for (let y = from(row); y < to(row); y++) {
        for (let x = s16(from(column) + MARGIN), end = s16(to(column) + MARGIN); x < end; x++) {
            const was_land = land[TILES * (y >> HEXES_SHIFT) + (x >> HEXES_SHIFT)] ?? false;
            g.set_battle_map(hex_at(x, y), was_land && rand_n(2) !== 0 ? COASTAL_WATER : SEA);
        }
    }
}

/** Makes g.battle_map from the map of the world around the defender's fleet. Land is only what is more than 4 hexes away from any sea there. @addr 0000:EBA2 */
export function battle_map_from_world(): void {
    const land = land_around();
    for (let row = 0; row < TILES; row++) {
        for (let column = 0; column < TILES; column++) {
            fill_tile(column, row, land[TILES * row + column]! ? LAND : SEA);
        }
    }
    for (let row = 0; row < TILES; row++) {
        for (let column = 0; column < TILES; column++) {
            if (!land[TILES * row + column]!) {
                spread_sea(land, column, row);
            }
        }
    }
    for (let row = 0; row < BATTLE_ROWS; row++) {
        for (let i = 0; i < MARGIN; i++) {
            g.set_battle_map(hex_at(i, row), g.battle_map(hex_at(MARGIN, row)));
            g.set_battle_map(hex_at(s16(LAST_COLUMN - i), row), g.battle_map(hex_at(LAST_COLUMN - MARGIN, row)));
        }
    }
    battle_map_coast_tiles();
}

// ------------------------------------------------------------ the wind
/** What a step costs a ship, by how many times 60 degrees it is from the direction in which the wind blows. */
const COSTS: readonly u8[] = [1, 2, 3, 4, 3, 2];

/** A wind of any strength from 1 to 8 and any direction, north and south-east twice as often as the others. @addr 0000:EDBF */
export function battle_roll_wind(): void {
    g.battle_wind_strength = u8(rand_n(8) + 1);
    const direction = udiv16(mul16(rand_n(8), 5), 7) as HexDirectionId;
    g.battle_wind_dir = direction;
    for (let steps = 0; steps < DIRECTIONS; steps++) {
        g.set_battle_wind_weight(turned(direction, u8(steps)), COSTS[steps]!);
    }
}

/** Bytes of a map of marks, see hexes.ts. */
const MAP_SIZE = BATTLE_COLUMNS * BATTLE_ROWS;

/** Makes the map of the battle around g.battle_sides(DEFENDER), and its wind. @addr 0000:EE27 */
export function battle_make_map(): void {
    const block = u32(mem_get_seg(g.duel_canvas) << 16);
    g.battle_mark_map = block;
    g.battle_exposure_map = u32(block + MAP_SIZE);
    g.battle_value_map = u32(block + 2 * MAP_SIZE);
    battle_map_from_world();
    battle_roll_wind();
}
