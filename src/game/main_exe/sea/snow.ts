// Where snow lies on the land around the fleet: option `detailed_land` (decomp repo, docs/port/snow.md). It follows from the place and the date alone. The game knows nothing of it: tiles in
// memory stay as they are, and only what the view at sea shows is another picture (land_pictures.ts, sea_tiles.ts).
import { CLIMATE, CLIMATE_CELL, CLIMATE_COLUMNS, SEASON } from "../../gen/climate.ts";
import { g } from "../../gen/globals.ts";
import { MAP_WIDTH } from "../../kl/gfx/tile.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, imul16, mul16, s16, s8, sar16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { WINDOW, window_left } from "../world/local_route.ts";
import { from_base64 } from "./land_kinds.ts";

/** What lies on the land. Ice: land that never thaws. */
export const Snow = { none: 0, light: 1, full: 2, ice: 3 } as const;
export type Snow = (typeof Snow)[keyof typeof Snow];

/** What lies on grass: white specks, more and more of them, then all is white. Where there is ice, no grass is to be seen. */
export const GrassSnow = { none: 0, sparse: 1, half: 2, deep: 3 } as const;
export type GrassSnow = (typeof GrassSnow)[keyof typeof GrassSnow];

/** Temperatures are in sixteenths of a degree Celsius. */
const DEGREE = 16;
/** Below this, snow lies here and there; below the second one, everywhere. Where even the warmest day is colder than that, there is ice. */
const LIGHT: s16 = 24, FULL: s16 = -24;
/** Below these there is more snow on grass; it is white sooner than the trees, because hardly anything stands out of the snow. */
const HALF_ON_GRASS: s16 = 14, DEEP_ON_GRASS: s16 = 4;
/** Land beside mountains is colder by this, and a mountain by as much again. */
const MOUNTAIN_COLDER = 6 * DEGREE;
/** So far from a mountain it is colder, by how many of these tiles are mountains; most, if half of them are. */
const NEAR = 4, HALF_OF_THEM = 40;
/** Mountains among the tiles. */
const FIRST_MOUNTAIN = 0x34, LAST_MOUNTAIN = 0x3F;
/** Every place is a little colder or warmer than the chart says, up to 1.5 degrees: patches of so many tiles, and each tile for itself. So the edge of the snow isn't a line. */
const PATCH = 6, IN_PATCHES = 14, BY_ITSELF = 10;

/** @unsaved they never change */
let charts: { readonly climate: readonly u8[]; readonly season: readonly u8[] } | undefined;
const chart = (): NonNullable<typeof charts> => charts ??= { climate: from_base64(CLIMATE), season: from_base64(SEASON) };

/** The usual temperatures of a place. */
export interface Climate {
    readonly january: s16;
    readonly july: s16;
    /** This tile is warmer by so much. It makes the edge of the snow uneven, but not that of the ice, which stays all year. */
    readonly own?: s16;
    /** For the ice it is warmer by this much, too: so its edge has bays, though the temperature changes quickly there. */
    readonly bay?: s16;
}

/** What lies between two values, `part` of `whole` steps from the first to the second, times `whole`. */
const between = (first: s16, second: s16, part: u16, whole: u16): s16 => s16(imul16(first, whole - part) + imul16(second, part));

/** The climate of this tile of the world, between the four places around it that the chart has. */
export function climate_at(x: u16, y: u16): Climate {
    const [column, row] = [udiv16(x, CLIMATE_CELL), udiv16(y, CLIMATE_CELL)];
    const [right, down] = [urem16(x, CLIMATE_CELL), urem16(y, CLIMATE_CELL)];
    const next = urem16(u16(column + 1), CLIMATE_COLUMNS); // the world is round
    const { climate } = chart();
    const in_month = (month: 0 | 1): s16 => {
        const at = (r: u16, c: u16): s8 => s8(climate[2 * (mul16(r, CLIMATE_COLUMNS) + c) + month]!);
        const in_row = (r: u16): s16 => between(at(r, column), at(r, next), right, CLIMATE_CELL);
        return idiv16(between(in_row(row), in_row(u16(row + 1)), down, CLIMATE_CELL), 18); // half degrees * 12 * 12 are 18 times sixteenths
    };
    return { january: in_month(0), july: in_month(1) };
}

/** 0 to 255: belongs to this place and looks like chance, but is always the same. It isn't one of the game's random numbers. */
function scatter(x: u16, y: u16): u8 {
    let n = u16(mul16(x, 0x4E35) ^ (mul16(y, 0x6255) + 0x15A3));
    n = u16(mul16(n ^ (n >> 7), 0x9E3B));
    n = u16(mul16(n ^ (n >> 9), 0xC2B3));
    return u8(n >> 8);
}

/** By how much the patch around this place is warmer than the chart says. */
function patch_deviation(x: u16, y: u16): s16 {
    const [column, row, right, down] = [udiv16(x, PATCH), udiv16(y, PATCH), urem16(x, PATCH), urem16(y, PATCH)];
    const across = (r: u16): s16 => between(scatter(column, r), scatter(u16(column + 1), r), right, PATCH);
    const patch = udiv16(between(across(row), across(u16(row + 1)), down, PATCH), PATCH * PATCH);
    return sar16(imul16(patch - 128, IN_PATCHES), 7);
}

/** By how much this tile is warmer than the patch around it. The numbers are others than those of the patches. */
const own_deviation = (x: u16, y: u16): s16 => sar16(imul16(scatter(x, u16(y + 0x1000)) - 128, BY_ITSELF), 7);

/** How far this day is from January to July: 0 to 255. A leap day is like the day after it. */
export function season_on(month: u8, day: u8): u8 {
    let days: u16 = day;
    for (let i = 0; i < month; i++) {
        days = u16(days + g.days_per_month(i));
    }
    return chart().season[days] ?? 0;
}

const temperature = ({ january, july }: Climate, season: u8): s16 => s16(january + (imul16(july - january, season) >> 8));

/** What lies on land with this climate when the season is so far. */
export function snow_in(climate: Climate, season: u8): Snow {
    const { january, july, own = 0, bay = 0 } = climate;
    if (s16(january + bay) < FULL && s16(july + bay) < FULL) {
        return Snow.ice;
    }
    const now = s16(temperature(climate, season) + own);
    return now < FULL ? Snow.full : now < LIGHT ? Snow.light : Snow.none;
}
/** The same for grass. The snow is more even there: the own deviation of a tile counts half. */
export function snow_on_grass_in(climate: Climate, season: u8): GrassSnow {
    const now = s16(temperature(climate, season) + sar16(climate.own ?? 0, 1));
    return now < DEEP_ON_GRASS ? GrassSnow.deep : now < HALF_ON_GRASS ? GrassSnow.half : now < LIGHT ? GrassSnow.sparse : GrassSnow.none;
}

/** How many mountains there are around each tile of the window, up to `NEAR` tiles away, row by row. Beyond the edges there are none; the view never comes so near to them inside a part of the world. */
function mountains_near(is_mountain: readonly boolean[]): u8[] {
    const sums = (from: readonly number[], step: number, row_step: number): number[] => {
        const to: number[] = Array.from(from, () => 0);
        for (let line = 0; line < WINDOW; line++) {
            for (let i = 0; i < WINDOW; i++) {
                let sum = 0;
                for (let k = Math.max(i - NEAR, 0); k <= Math.min(i + NEAR, WINDOW - 1); k++) {
                    sum += from[line * row_step + k * step]!;
                }
                to[line * row_step + i * step] = sum;
            }
        }
        return to;
    };
    return sums(sums(is_mountain.map(Number), 1, WINDOW), WINDOW, 1).map(u8);
}

/** The climate of the land on every tile of the window that is loaded (g.tile_map), with the mountains near it and its own deviation. */
export function window_climates(): Climate[] {
    const map_seg = u16(g.tile_map >>> 16);
    const is_mountain = Array.from({ length: WINDOW * WINDOW }, (_, i) => {
        const tile = ram.rd8(map_seg, u16(u16(g.tile_map) + mul16(udiv16(i, WINDOW), MAP_WIDTH) + urem16(i, WINDOW)));
        return tile >= FIRST_MOUNTAIN && tile <= LAST_MOUNTAIN;
    });
    return mountains_near(is_mountain).map((near, i) => {
        const [x, y] = [u16(window_left() + urem16(i, WINDOW)), u16(g.window_y + udiv16(i, WINDOW))];
        const { january, july } = climate_at(x, y);
        const patch = patch_deviation(x, y), change = patch - udiv16(Math.min(near, HALF_OF_THEM) * MOUNTAIN_COLDER, HALF_OF_THEM);
        return { january: s16(january + change), july: s16(july + change), own: own_deviation(x, y), bay: patch };
    });
}

/**
 * The climate of the window, worked out once for each.
 * @unsaved it follows from the part of the world and the block at the window's corner
 */
let known: { readonly part: u8; readonly block: u16; readonly climates: readonly Climate[] } | undefined;

/** The climate up on a mountain that stands on this land. */
export const on_mountain = ({ january, july, ...rest }: Climate): Climate => ({ january: s16(january - MOUNTAIN_COLDER), july: s16(july - MOUNTAIN_COLDER), ...rest });

/** The climate of this tile of the loaded window; undefined beyond the window: the view stays inside it. */
function climate_in_window(row: number, column: number): Climate | undefined {
    if (row < 0 || column < 0 || row >= WINDOW || column >= WINDOW) {
        return undefined;
    }
    if (known?.part !== g.map_part || known.block !== g.window_block) {
        known = { part: g.map_part, block: g.window_block, climates: window_climates() };
    }
    return known.climates[row * WINDOW + column]!;
}
const today = (): u8 => season_on(g.date.month, g.date.day);

/** What lies today on this tile of the window if it is land, and on the mountain if one stands there. */
export function snow_at(row: number, column: number, up_on_mountain = false): Snow {
    const climate = climate_in_window(row, column);
    return climate ? snow_in(up_on_mountain ? on_mountain(climate) : climate, today()) : Snow.none;
}
/** What lies today on this tile of the window if it is grass. */
export function snow_on_grass_at(row: number, column: number): GrassSnow {
    const climate = climate_in_window(row, column);
    return climate ? snow_on_grass_in(climate, today()) : GrassSnow.none;
}
