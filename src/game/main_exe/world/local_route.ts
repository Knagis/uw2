// The way around islands and capes in the part of the sea that is loaded: 72 x 72 cells around the hero (sea.md section 5; JohanLi's
// fleet-navigation.md). In a port g.tile_map holds the town, and the fleets in this part sail through the streets; option `fleets_in_streets`.
import { g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import type { Fleet, WorldPos } from "../../gen/types.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, imul16, irem16, s16, type s8, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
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
    if (opt.fleets_in_streets && g.cur_port !== ID_NONE) {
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

/** Fills the distances: UNKNOWN for water, LAND. @addr 1E5F:537C */
export function nav_flood_init_field(): void {
    const field = distances();
    const [map, seg] = [u16(g.tile_map), u16(g.tile_map >>> 16)];
    for (let row = 0; row < WINDOW; row++) {
        for (let column = 0; column < WINDOW; column++) {
            const is_land = ram.rd8(seg, map + row * TILES_PER_ROW + column) >= FIRST_LAND;
            ram.wr16(field, 2 * (row * WINDOW + column), is_land ? LAND : UNKNOWN);
        }
    }
}

/** The eight neighbours of a cell, see g.nav_steps. */
const all_steps = (): { readonly dx: s8; readonly dy: s8; readonly cost: s8 }[] => Array.from({ length: DIRECTIONS }, (_, dir) => {
    const { dx, dy, cost } = g.nav_steps(u8(dir));
    return { dx, dy, cost };
});

/**
 * The search of nav_local_flood, from the cell `first` on. `field`: the distances, and what is behind them in their segment. It's a copy, because the
 * search looks at thousands of cells, each of them many times. Also leaves the cell that it has looked at last in g.nav_cell_x and _y.
 */
function spread(field: Uint16Array, first: u16, [from_x, from_y]: readonly [u8, u8]): s16 {
    const steps = all_steps();
    const WORDS = 0x7FFF; // in a segment, as a mask
    // the cells whose neighbours come next, the nearest first; the original has a ring of 72 x 72 places, which is never full
    const queue: u16[] = [first];
    for (let head = 0; head < queue.length; head++) {
        const cell = queue[head]!;
        const [x, y, here] = [urem16(cell, WINDOW), udiv16(cell, WINDOW), field[cell & WORDS]!];
        for (const { dx, dy, cost } of steps) {
            const [next_x, next_y] = [u8(x + dx), u8(y + dy)];
            if (next_x >= WINDOW || next_y >= WINDOW) {
                continue;
            }
            if (next_x === from_x && next_y === from_y) {
                [g.nav_cell_x, g.nav_cell_y] = [next_x, next_y];
                return 1;
            }
            const next = u16(next_y * WINDOW + next_x);
            // in the last row and column the original also looks at the wrong cells: the next row, or whatever is behind the distances
            if (field[next] !== UNKNOWN || field[next + 1] === LAND || field[next + WINDOW] === LAND || field[next + WINDOW + 1] === LAND) {
                continue;
            }
            const there = u16(here + cost);
            field[next] = there;
            let place = queue.length;
            while (field[queue[place - 1]! & WORDS]! > there) {
                queue[place] = queue[place - 1]!;
                place--;
            }
            queue[place] = next;
        }
    }
    const { dx, dy } = steps.at(-1)!;
    const last = queue.at(-1)!;
    [g.nav_cell_x, g.nav_cell_y] = [u8(urem16(last, WINDOW) + dx), u8(udiv16(last, WINDOW) + dy)];
    return 0;
}

const SEGMENT = 0x10000;

/**
 * Works out how far the cells of the loaded piece are from `to` for a fleet, 2 for a step straight on and 3 for a diagonal one, the near ones first,
 * until it comes to `from`. Returns 1 if there is a way. The cell of `from` itself stays UNKNOWN.
 * @addr 1E5F:53F5
 */
export function nav_local_flood(to: WorldPos, from: WorldPos): s16 {
    const cell_of = (pos: WorldPos): [u8, u8] => [u8(pos.x - window_left()), u8(pos.y - g.window_y)];
    const [start, end] = [cell_of(from), cell_of(to)];
    nav_flood_init_field();

    const at = distances() << 4;
    const field = new Uint16Array(ram.readCopy(at, SEGMENT).buffer);
    const [first, last] = [u16(end[1] * WINDOW + end[0]), u16(start[1] * WINDOW + start[0])];
    if (field[first]! > UNKNOWN) {
        return 0;
    }
    field[first] = 0;
    const is_there = field[last] === 0;
    let found: s16 = 1;
    if (!is_there) {
        field[last] = UNKNOWN; // even if it's land
        found = spread(field, first, start);
    }
    ram.write(at, new Uint8Array(field.buffer));
    return found;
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
    const [left, top] = [window_left(), g.window_y];
    const [start_x, start_y] = [s16(from.x - left), s16(from.y - top)];
    const end = cell_at(s16(to.x - left), s16(to.y - top));
    if (cell_at(start_x, start_y) === end) {
        if (!opt.waypoint_corner) {
            [to.x, to.y] = [u16(left), top];
        }
        return 1;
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
    return 1;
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
