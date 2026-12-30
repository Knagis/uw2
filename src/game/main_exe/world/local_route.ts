// The way around islands and capes in the part of the sea that is loaded: 72 x 72 cells around the hero (sea.md section 5; JohanLi's
// fleet-navigation.md). In a port g.tile_map holds the town, and the fleets in this part sail through the streets; option `fleets_in_streets`, and never with `livelier_seas`.
import { g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import type { Fleet, WorldPos } from "../../gen/types.ts";
import { int_abs, int_sign } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, imul16, irem16, mul16, s16, type s8, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { destination, type Place, position } from "./fleets.ts";

/** The world map has three parts, each 720 cells wide; one of them is loaded. */
export const PART_WIDTH = 720;
export const WORLD_WIDTH = 2160;
export const WORLD_HEIGHT = 1080;
/** The loaded piece of it, in cells. A fleet takes up 2 x 2 cells, so in column or row 70 it's at the edge. */
export const WINDOW = 72;
export const LAST_PLACE = WINDOW - 2;

const TILES_PER_ROW = 96; // g.tile_map
export const FIRST_LAND = 0x34; // tiles from here on can't be sailed on
/** The other cells beside the upper left one that a fleet covers, for steps of one row in g.tile_map. */
const CELLS_OF_FLEET: readonly u8[] = [0, 1, TILES_PER_ROW, TILES_PER_ROW + 1];
const DIRECTIONS = 8;

/** Where the loaded piece begins on the world map. */
export const window_left = (): s16 => s16(imul16(g.map_part, PART_WIDTH) + g.window_x);

/** Is this place in the loaded piece of the world map? */
export function is_loaded({ x, y }: Place): boolean {
    if ((opt.fleets_in_streets || opt.livelier_seas) && g.cur_port !== ID_NONE) {
        return false; // a town is loaded, and no part of the sea
    }
    return u16(x - window_left()) < WINDOW && u16(y - g.window_y) < WINDOW;
}

/** The same as a number: 1 or 0. @addr 1E5F:4D00 */
export const sea_in_loaded_window = (pos: WorldPos): s16 => (is_loaded(pos) ? 1 : 0);

/** 1 if a fleet can't be at this place in the loaded piece, because there is land in one of its 2 x 2 cells. @addr 2DFF:387C */
export function sea_block_blocked(x: s16, y: s16): s16 {
    const [map, seg] = [u16(g.tile_map), u16(g.tile_map >>> 16)];
    const at = u16(map + imul16(s16(y - g.window_y), TILES_PER_ROW) + irem16(x, PART_WIDTH) - g.window_x);
    return CELLS_OF_FLEET.some((cell) => ram.rd8(seg, at + cell) >= FIRST_LAND) ? 1 : 0;
}

/** Puts the cell beside (x, y) in this direction (see g.nav_steps) into g.nav_cell_x and _y. 0 if that isn't in the loaded piece. @addr 1E5F:5348 */
export function sea_route_neighbor_cell(x: u8, y: u8, dir: u8): s16 {
    const step = g.nav_steps(dir);
    g.nav_cell_x = u8(x + step.dx);
    g.nav_cell_y = u8(y + step.dy);
    return g.nav_cell_x < WINDOW && g.nav_cell_y < WINDOW ? 1 : 0;
}

// ------------------------------------------------------------ how far it is
const CELLS = WINDOW * WINDOW;
const UNKNOWN = 0x800, LAND = 0x801; // anything less is how far a cell is from the destination

/** The distances, row by row, are at the start of the memory block of the window stack; no window is open meanwhile that needs it. */
const distances = (): u16 => mem_get_seg(g.window_stack);

/** For each cell of the loaded piece UNKNOWN for water or LAND, into `field`. */
function maps_land(field: Uint16Array): void {
    const [map, seg] = [u16(g.tile_map), u16(g.tile_map >>> 16)], tiles = ram.readCopy((seg << 4) + map, WINDOW * TILES_PER_ROW);
    for (let row = 0; row < WINDOW; row++) {
        for (let column = 0; column < WINDOW; column++) {
            field[row * WINDOW + column] = tiles[row * TILES_PER_ROW + column]! >= FIRST_LAND ? LAND : UNKNOWN;
        }
    }
}
/** Fills the distances: UNKNOWN for water, LAND. @addr 1E5F:537C */
export function nav_flood_init_field(): void {
    const field = new Uint16Array(CELLS);
    maps_land(field);
    ram.write(distances() << 4, new Uint8Array(field.buffer));
}

/** The cells whose neighbours come next in `spread`, the nearest first; the original has a ring of so many places, which is never full. @unsaved only for one search */
const queue = new Uint16Array(CELLS + 1);
/** Nobody waits in this cell: the search goes on to the end. */
const NOWHERE = [255, 255] as const;

/**
 * The search of nav_local_flood, from the cell `first` on, until it comes to the cell `from_x`, `from_y`. `field`: the distances, and what is behind them in their segment. It's a copy, because the
 * search looks at thousands of cells, each of them many times. Also leaves the cell that it has looked at last in g.nav_cell_x and _y.
 */
function spread(field: Uint16Array, first: u16, [from_x, from_y]: readonly [number, number]): s16 {
    const across = new Int8Array(DIRECTIONS), down = new Int8Array(DIRECTIONS), costs = new Int8Array(DIRECTIONS);
    for (let dir = 0; dir < DIRECTIONS; dir++) {
        ({ dx: across[dir], dy: down[dir], cost: costs[dir] } = g.nav_steps(u8(dir)));
    }
    let length = 1;
    queue[0] = first;
    for (let head = 0; head < length; head++) {
        const cell = queue[head]! as u16, y = udiv16(cell, WINDOW), x = cell - mul16(y, WINDOW), here = field[cell]!;
        for (let dir = 0; dir < DIRECTIONS; dir++) {
            const next_x = x + across[dir]!, next_y = y + down[dir]!;
            if (next_x < 0 || next_x >= WINDOW || next_y < 0 || next_y >= WINDOW) {
                continue;
            }
            if (next_x === from_x && next_y === from_y) {
                [g.nav_cell_x, g.nav_cell_y] = [u8(next_x), u8(next_y)];
                return 1;
            }
            const next = next_y * WINDOW + next_x;
            // in the last row and column the original also looks at the wrong cells: the next row, or whatever is behind the distances
            if (field[next] !== UNKNOWN || field[next + 1] === LAND || field[next + WINDOW] === LAND || field[next + WINDOW + 1] === LAND) {
                continue;
            }
            const there = here + costs[dir]!;
            field[next] = there;
            let place = length++;
            while (field[queue[place - 1]!]! > there) {
                queue[place] = queue[place - 1]!;
                place--;
            }
            queue[place] = next;
        }
    }
    const last = queue[length - 1]! as u16, LAST = DIRECTIONS - 1;
    [g.nav_cell_x, g.nav_cell_y] = [u8(urem16(last, WINDOW) + across[LAST]!), u8(udiv16(last, WINDOW) + down[LAST]!)];
    return 0;
}

/** Column and row in the loaded piece, outside of it something else. */
const cell_in_window = (pos: WorldPos): readonly [u8, u8] => [u8(pos.x - window_left()), u8(pos.y - g.window_y)];
/** The number of this cell in the field of 72 x 72, or behind it. */
const number_of = ([column, row]: readonly [u8, u8]): u16 => u16(row * WINDOW + column);
/**
 * Works out how far the cells of the loaded piece are from `to` for a fleet, 2 for a step straight on and 3 for a diagonal one, the near ones first,
 * until it comes to `from`. Returns 1 if there is a way. The cell of `from` itself stays UNKNOWN.
 * @addr 1E5F:53F5
 */
export function nav_local_flood(to: WorldPos, from: WorldPos): s16 {
    const start = cell_in_window(from), [first, last] = [number_of(cell_in_window(to)), number_of(start)];
    const at = distances() << 4, words = Math.max(CELLS, first + 1, last + 1), field = new Uint16Array(ram.readCopy(at, 2 * (words + WINDOW + 1)).buffer);
    maps_land(field);
    let found: s16 = 0;
    if (field[first]! <= UNKNOWN) {
        field[first] = 0;
        found = 1;
        if (field[last] !== 0) {
            field[last] = UNKNOWN; // even if it's land
            found = spread(field, first, start);
        }
    }
    ram.write(at, new Uint8Array(field.buffer, 0, 2 * words));
    return found;
}
/** The same from `from` to all cells: how far they are, or at least UNKNOWN. Nothing in the game's memory changes but g.nav_cell_x and _y. */
function flood_around(from: WorldPos): Uint16Array {
    const field = new Uint16Array(CELLS + WINDOW + 1), here = number_of(cell_in_window(from));
    maps_land(field);
    field[here] = 0;
    spread(field, here, NOWHERE);
    return field;
}

/** How far it was from `from` to the place to which nav_local_flood has just found a way: 2 for a step straight on, 3 for a diagonal one. */
export function flooded_distance(from: WorldPos): u16 {
    const field = distances(), [x, y] = [s16(from.x - window_left()), s16(from.y - g.window_y)];
    const [STRAIGHT, DIAGONAL] = [2, 3];
    let nearest: u16 = UNKNOWN;
    for (let heading: u8 = 0; heading < DIRECTIONS; heading++) {
        const [dx, dy] = [g.heading_dx(heading), g.heading_dy(heading)], [column, row] = [s16(x + dx), s16(y + dy)];
        if (column >= 0 && column < WINDOW && row >= 0 && row < WINDOW) {
            const there = ram.rd16(field, mul16(2, u16(imul16(row, WINDOW) + column)));
            if (there < UNKNOWN) {
                nearest = Math.min(nearest, there + (dx === 0 || dy === 0 ? STRAIGHT : DIAGONAL)) as u16;
            }
        }
    }
    return nearest;
}

// ------------------------------------------------------------ the next stretch of the way
const LONGEST_WAY = 256; // cells

/** The number of a cell in the field of 72 x 72. */
const cell_at = (column: s16, row: s16): s16 => s16(imul16(row, WINDOW) + column);

/**
 * The way from `from` to the destination, backwards along the distances of nav_local_flood. The cells are those of cell_at; the first one isn't among
 * them.
 */
function find_way(from: readonly [s16, s16], destination_cell: s16): s16[] {
    const field = distances();
    const way: s16[] = [];
    let [x, y] = from;
    const distance = (column: s16, row: s16): u16 => ram.rd16(field, u16(2 * cell_at(column, row)));
    while (cell_at(x, y) !== destination_cell && way.length < LONGEST_WAY) {
        let [next_x, next_y, nearest] = [x, s16(y - 1), distance(x, y)]; // north, if none is nearer
        for (let dir = 0; dir < DIRECTIONS; dir++) {
            const step = g.nav_steps(dir);
            const [column, row] = [s16(x + step.dx), s16(y + step.dy)];
            if (column >= 0 && column < WINDOW && row >= 0 && row < WINDOW && distance(column, row) < nearest) {
                [next_x, next_y, nearest] = [column, row, distance(column, row)];
            }
        }
        [x, y] = [next_x, next_y];
        way.push(cell_at(x, y));
    }
    return way;
}

/**
 * Looks for the way from `from` to `to` through the loaded piece, and puts in place of `to` the point as far as the fleet can sail in one direction,
 * `may_turn`: and then in another one that differs by 45 degrees. Returns 0 if there is no way; then `to` stays. If the fleet is there already, `to`
 * becomes the upper left corner of the loaded piece, a mistake because of which fleets get stuck there. Option `waypoint_corner`.
 * @addr 1E5F:560D
 */
export function nav_local_waypoint(to: WorldPos, may_turn: s16, from: WorldPos): s16 {
    if (nav_local_flood(to, from) === 0) {
        return 0;
    }
    shortens(to, may_turn, from);
    return 1;
}
/** The same when nav_local_flood has just found the way between these two places. */
export function shortens(to: WorldPos, may_turn: s16, from: WorldPos): void {
    const [left, top] = [window_left(), g.window_y];
    const [start_x, start_y] = [s16(from.x - left), s16(from.y - top)];
    const end = cell_at(s16(to.x - left), s16(to.y - top));
    if (cell_at(start_x, start_y) === end) {
        if (!opt.waypoint_corner) {
            [to.x, to.y] = [u16(left), top];
        }
        return;
    }
    const way = find_way([start_x, start_y], end);
    let [x, y] = [irem16(way[0]!, WINDOW), idiv16(way[0]!, WINDOW)];
    let dir = g.nav_step_dir(u16(imul16(s16(y - start_y + 1), 3) + x - start_x + 1));
    let n = 1; // cells of the way behind the fleet
    /** Goes one cell in the direction `dir` if the way does, too. */
    const step = (): boolean => {
        const [next_x, next_y] = [s16(x + g.nav_dir_dx(dir)), s16(y + g.nav_dir_dy(dir))];
        if (n >= way.length || cell_at(next_x, next_y) !== way[n]) {
            return false;
        }
        [x, y] = [next_x, next_y];
        n++;
        return true;
    };

    while (step()) {
        // straight on
    }
    const was_straight = n > 1;
    if (may_turn !== 0 && n < way.length) {
        dir = u8((dir + 1) & 7);
        let turned = step();
        if (!turned) {
            dir = u8((dir - 2) & 7);
            turned = step();
        }
        while (turned && was_straight && step()) {
            // straight on in the new direction
        }
    }
    [to.x, to.y] = [u16(x + left), u16(y + top)];
}

/** Can a fleet sail from one place to the other on a straight line, as nav_heading_toward (sea/steering.ts) does it? Anything outside of the loaded piece counts as free. */
export function is_free(from: WorldPos, to: WorldPos): boolean {
    const [dx, dy] = [s16(to.x - from.x), s16(to.y - from.y)], [far_x, far_y] = [int_abs(dx), int_abs(dy)];
    const is_flat = far_y < far_x, [long, short] = is_flat ? [far_x, far_y] : [far_y, far_x];
    let [x, y] = [s16(from.x), s16(from.y)];
    let aside = s16(-idiv16(far_x, 2));
    for (let i = 0; i < long; i++) {
        aside = s16(aside + short);
        const goes_aside = aside >= 0;
        if (goes_aside) {
            aside = s16(aside - long);
        }
        x = is_flat || goes_aside ? s16(x + int_sign(dx)) : x;
        y = !is_flat || goes_aside ? s16(y + int_sign(dy)) : y;
        if (is_loaded({ x: u16(x), y: u16(y) }) && sea_block_blocked(x, y) !== 0) {
            return false;
        }
    }
    return true;
}

// ------------------------------------------------------------ beside a port
const BESIDE_PORT: readonly (readonly [s8, s8])[] = [
    [0, -2], [0, 2], [2, 0], [-2, 0], [-1, -2], [1, -2], [2, -1], [2, 1], [-1, 2], [1, 2], [-2, -1], [-2, 1],
];
export const PLACES_BESIDE_PORT = 12;

/** Puts the i-th place beside a port into `out`. Returns 1 if a fleet can be there. @addr 1E5F:58F0 */
export function nav_water_beside_port(i: s16, out: WorldPos, port: WorldPos): s16 {
    const [dx, dy] = BESIDE_PORT[i]!;
    [out.x, out.y] = [u16(port.x + dx), u16(port.y + dy)];
    return sea_in_loaded_window(out) !== 0 && sea_block_blocked(s16(out.x), s16(out.y)) === 0 ? 1 : 0;
}

/** Puts the first place beside the fleet's destination that it can reach into `out`. If there is none, that's the last one. @addr 1E5F:598E */
export function sea_find_sea_near_dest(out: WorldPos, fleet: Fleet): void {
    for (let i = 0; i < PLACES_BESIDE_PORT; i++) {
        if (nav_water_beside_port(i, out, destination(fleet)) !== 0 && nav_local_flood(out, position(fleet)) !== 0) {
            return;
        }
    }
}

/**
 * The same for options, and it tells whether there is such a place; if so, nav_local_flood has just found the way there. Places in the same water aren't tried one after the other: where one of them has no way to the
 * fleet, the others haven't, either.
 */
export function finds_sea_near_dest(out: WorldPos, fleet: Fleet): boolean {
    const here = position(fleet);
    let is_cut_off = false;
    for (let i = 0; i < PLACES_BESIDE_PORT; i++) {
        if (nav_water_beside_port(i, out, destination(fleet)) === 0 || (is_cut_off && ram.rd16(distances(), u16(2 * number_of(cell_in_window(out)))) < UNKNOWN)) {
            continue;
        }
        if (nav_local_flood(out, here) !== 0) {
            return true;
        }
        is_cut_off = true;
    }
    return false;
}

/** The ways of a fleet from where it is now to several places in the loaded piece, one after the other. The first one is looked for by itself; if that is too far, how far all of them are is worked out once. */
export class WaysFrom {
    readonly #here: WorldPos;
    #far: Uint16Array | undefined;
    #tried = 0;

    public constructor(here: WorldPos) {
        this.#here = here;
    }
    /** Is there a way to this place, where a fleet can be, at most so long? If so, nav_local_flood has just found it. */
    public leads_to(place: WorldPos, at_most: u16): boolean {
        const [column, row] = cell_in_window(place), is_at_edge = column >= LAST_CELL || row >= LAST_CELL; // there it isn't as far from here as it is to here, see `spread`
        if (this.#tried++ > 0 && !is_at_edge) {
            this.#far ??= flood_around(this.#here);
            if (this.#far[number_of([column, row])]! > at_most) {
                return false;
            }
        }
        return nav_local_flood(place, this.#here) !== 0 && flooded_distance(this.#here) <= at_most;
    }
}
const LAST_CELL = WINDOW - 1;
