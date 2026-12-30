// Ways over the chart of the seas (gen/sea_cells.ts), cell by cell, for the course of Auto Sail (sea/pilot.ts). Not the original's. A cell is 3 x 3 tiles; here it goes by its number, row by row.
import type { PortId } from "../../gen/ids.ts";
import { POOLS } from "../../gen/port_legs.ts";
import { CELL, CELL_COLUMNS, CELL_ROWS, NO_LINKS, PLACES } from "../../gen/sea_cells.ts";
import { idiv16, imul16, mul16, s16, s32, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";
import { ldiv, lrem } from "../../x86/longmath.ts";
import type { Place } from "./fleets.ts";
import { cell_of, cells_beside, chart_from, number_of, sea_cells } from "./sea_distance.ts";

/** The number of a cell. */
export type Cell = s32;
/** One cell after the other, without the one where it begins. */
export type SeaWay = readonly Cell[];
/** No way, or farther than anybody looks. */
export const UNREACHED: u16 = 0xFFFF;
/** So far everybody can look. */
const ANYWHERE: u16 = 0xFFFE;

const CELLS = s32(mul16(CELL_COLUMNS, CELL_ROWS));
/** 0 to 7, north first and clockwise, as everywhere. */
const HEADINGS = 8;
const DX = [0, 1, 1, 1, 0, -1, -1, -1] as const, DY = [-1, -1, 0, 1, 1, 1, 0, -1] as const;
const EAST = 2, LINK_HEADINGS = 4; // see NO_LINKS
const opposite = (heading: number): u8 => u8((heading + 4) & 7);

export const cell_at = ({ x, y }: Place): Cell => number_of(cell_of(s16(x), s16(y)));
export const column_of = (cell: Cell): s16 => s16(lrem(cell, CELL_COLUMNS));
export const row_of = (cell: Cell): s16 => s16(ldiv(cell, CELL_COLUMNS));
/** The cell beside this one, whatever is there. The world is round. */
function beside(cell: Cell, heading: number): Cell {
    const column = column_of(cell), dx = DX[heading]!;
    const around = dx < 0 && column === 0 ? CELL_COLUMNS : dx > 0 && column === CELL_COLUMNS - 1 ? -CELL_COLUMNS : 0;
    return s32(cell + DY[heading]! * CELL_COLUMNS + dx + around);
}

/** How much more the number of the next cell in each direction is. Not in the first and the last column. */
const STEPS: readonly number[] = DX.map((dx, heading) => DY[heading]! * CELL_COLUMNS + dx);
const LAST_COLUMN = CELL_COLUMNS - 1, LAST_ROW = CELL_ROWS - 1;

/** The links over the whole sea, for all searches in it. @unsaved they never change */
let sea_links: Uint8Array | undefined;
/** For each cell one bit for each heading: a fleet can go there from here, if both cells are `open` (1, not 0) and nothing is between them. Four cells at a time. */
function links_between(open: Uint8Array): Uint8Array {
    const links = new Uint8Array(CELLS), FOUR = 4, BESIDE = 2 * CELL_COLUMNS, with_land = new Uint8Array(CELLS + 2 * BESIDE);
    with_land.set(open, BESIDE); // above the first row and below the last one
    const all = new DataView(links.buffer), here = new DataView(with_land.buffer, BESIDE), beside_it = STEPS.map((step) => new DataView(with_land.buffer, BESIDE + step));
    beside_it.forEach((there, heading) => {
        for (let cell = 0; cell < CELLS; cell += FOUR) {
            all.setUint32(cell, all.getUint32(cell) | (here.getUint32(cell) & there.getUint32(cell)) << heading);
        }
    });
    for (let row = 0; row < CELL_ROWS; row++) {
        for (const column of [0, LAST_COLUMN]) {
            const cell = s32(imul16(s16(row), CELL_COLUMNS) + column);
            links[cell] = 0;
            for (let heading = 0; heading < HEADINGS; heading++) {
                const there = row + DY[heading]!;
                if (there >= 0 && there < CELL_ROWS) {
                    links[cell]! |= (open[cell]! & open[beside(cell, heading)]!) << heading;
                }
            }
        }
    }
    let link: s32 = 0;
    for (const more of NO_LINKS) {
        link = s32(link + more);
        const cell: Cell = s32(link >> 2), heading = EAST + (link & (LINK_HEADINGS - 1));
        links[cell]! &= ~(1 << heading);
        links[beside(cell, heading)]! &= ~(1 << opposite(heading));
    }
    return links;
}

/** So many cells from land a fleet still sails along the coast. */
const NEAR_COAST = 4;
/** 1 for each cell near land, an island is enough. @unsaved it never changes */
let coasts: Uint8Array | undefined;
export function near_coast(): Uint8Array {
    if (!coasts) {
        const sea = sea_cells(), all = coasts = new Uint8Array(CELLS);
        for (let row = 0; row < CELL_ROWS; row++) {
            const first_cell = mul16(row, CELL_COLUMNS), cells = sea.subarray(first_cell, u32(first_cell + CELL_COLUMNS)), [first_row, last_row] = [Math.max(row - NEAR_COAST, 0), Math.min(row + NEAR_COAST, LAST_ROW)];
            for (let first = cells.indexOf(0); first !== -1; ) {
                const next = cells.indexOf(1, first), end = next === -1 ? CELL_COLUMNS : next, [from, to] = [first - NEAR_COAST, end + NEAR_COAST]; // land, and so much on both sides
                for (let there = first_row; there <= last_row; there++) {
                    const begin = there * CELL_COLUMNS;
                    all.fill(1, begin + Math.max(from, 0), begin + Math.min(to, CELL_COLUMNS));
                    if (from < 0) {
                        all.fill(1, begin + CELL_COLUMNS + from, begin + CELL_COLUMNS);
                    }
                    if (to > CELL_COLUMNS) {
                        all.fill(1, begin, begin + to - CELL_COLUMNS);
                    }
                }
                first = next === -1 ? -1 : cells.indexOf(0, next);
            }
        }
    }
    return coasts;
}

/** The cells that are so many steps away, over land and sea. 0: only this one. */
export function cells_around(cell: Cell, far: number): Cell[] {
    let around = new Set([cell]);
    for (let step = 0; step < far; step++) {
        const farther = new Set(around);
        for (const here of around) {
            for (let heading = 0; heading < HEADINGS; heading++) {
                const row = s16(row_of(here) + DY[heading]!);
                if (row >= 0 && row < CELL_ROWS) {
                    farther.add(beside(here, heading));
                }
            }
        }
        if (step === far - 1) {
            return [...farther].filter((there) => !around.has(there));
        }
        around = farther;
    }
    return [...around];
}

/** The cells in which a fleet can lie beside this port. */
export const cells_of_port = (port: PortId): Cell[] => [...new Set(cells_beside(port).map(number_of))];

/**
 * Work that can wait: each `yield` is a piece of it, about a quarter of a millisecond on a fast computer. The computer's fleets get a piece of their plans done in each step of the time (sea/fleet_plans.ts). It must not
 * depend on anything that changes meanwhile.
 */
export type InPieces<T> = Generator<void, T, void>;
/** All of it now. */
export function at_once<T>(work: InPieces<T>): T {
    for (;;) {
        const { done, value } = work.next();
        if (done) {
            return value;
        }
    }
}
/** So many cells are a piece, where one of a search towards a goal counts as several of one for the distances. */
const PIECE = 10000, TOWARDS = 2, CHEAPEST = 3;

/** What steps cost, for SeaWays.cheapest. */
export interface Costs {
    /** Each cell belongs to one of these kinds, */
    readonly kinds: Uint8Array | Uint16Array;
    /** and this is what a step in each direction costs from there, at least LEAST_COST and at most MOST_COST: 8 numbers for each kind. */
    readonly steps: Uint16Array;
    /** Turning costs so much more. */
    readonly turning: u16;
    /** From these cells he doesn't go on. */
    readonly is_closed?: (cell: Cell) => boolean;
}

/** How far a cell is from this one as if there were no land. */
function straight_to(end: Cell): (cell: number) => number {
    const end_column = column_of(end), end_row = row_of(end);
    return (cell) => {
        const row = ldiv(cell, CELL_COLUMNS), aside = Math.abs(cell - row * CELL_COLUMNS - end_column);
        return Math.max(aside > HALF ? CELL_COLUMNS - aside : aside, Math.abs(row - end_row));
    };
}

/** How far it is over the cells that are open, straight or diagonal. One search at a time: the next one takes the place of the last one. */
export class SeaWays {
    /** 1: he may sail there. */
    readonly #open: Uint8Array;
    readonly #links: Uint8Array;
    /** How far each cell is, + FIRST x the number of the search that has come to it. So nothing has to be cleared between two of them. */
    readonly #found = new Uint32Array(CELLS);
    #searches = 0;
    /** The cells to which `distances` has come, the near ones first. */
    #queue: Int32Array | undefined;
    /** For `cheapest`: what the best way to each cell costs x CAME + the direction of its last step. */
    #costs: Uint32Array | undefined;
    readonly #is_quick: boolean;
    /** What has been done of the next piece, see PIECE. */
    #done = 0;

    /**
     * `closed`: for each cell of the chart 1 where he may not sail, though it's sea; without it he may sail everywhere. `are_pools`: these cells are beside no others of the sea. `is_quick`: `cheapest` takes a third of the
     * time, but of ways that cost nearly the same it takes any.
     */
    public constructor(closed?: Uint8Array, { are_pools = false, is_quick = false }: { readonly are_pools?: boolean; readonly is_quick?: boolean } = {}) {
        this.#is_quick = is_quick;
        this.#open = sea_cells();
        if (closed) {
            this.#open = this.#open.slice();
            for (let cell = closed.indexOf(1); cell !== -1; ) {
                const next = closed.indexOf(0, cell), end = next === -1 ? CELLS : next;
                this.#open.fill(0, cell, end);
                cell = closed.indexOf(1, end);
            }
        }
        this.#links = closed && !are_pools ? links_between(this.#open) : sea_links ??= links_between(sea_cells());
    }
    public is_open(cell: Cell): boolean {
        return this.#open[cell] === 1;
    }
    /** The cell beside this one, or undefined if he can't sail there. */
    #to(cell: Cell, heading: number): Cell | undefined {
        return (this.#links[cell]! & (1 << heading)) !== 0 ? beside(cell, heading) : undefined;
    }

    /** Somebody else begins: his pieces don't depend on what was before. `cells`: so much he has already done. */
    public begins(cells: number): void {
        this.#done = cells;
    }
    /** So many cells more, or other work that takes as long; is it another piece? */
    public is_piece(cells: number): boolean {
        this.#done += cells;
        if (this.#done < PIECE) {
            return false;
        }
        this.#done = 0;
        return true;
    }

    /** Returns what a cell has in #found from now on if it is 0 cells away. */
    #begins_search(): u32 {
        if (this.#searches === MOST_SEARCHES) {
            this.#found.fill(0);
            this.#searches = 0;
        }
        return u32(++this.#searches * FIRST);
    }
    /** As the last search has found it. */
    #distance(cell: Cell): u16 {
        const far = this.#found[cell]! - this.#searches * FIRST;
        return far < 0 ? UNREACHED : u16(far);
    }
    /** How far each cell is from the nearest of these, at most `farthest` cells; UNREACHED: farther. It can be asked until the next search for distances or a shortest way. */
    public *distances(from: readonly Cell[], farthest: u16): InPieces<(cell: Cell) => u16> {
        const found = this.#found, queue = this.#queue ??= new Int32Array(CELLS), open = this.#open, links = this.#links, zero = this.#begins_search(), last = zero + farthest;
        let count = 0;
        for (const cell of from) {
            if (open[cell] === 1) {
                found[cell] = zero;
                queue[count++] = cell;
            }
        }
        for (let n = 0; n < count; n++) {
            if (this.is_piece(1)) {
                yield;
            }
            const cell = queue[n]! as Cell, next = found[cell]! + 1;
            if (next > last) {
                break;
            }
            const is_edge = is_at_edge(cell), ways = links[cell]!;
            for (let heading = 0; heading < HEADINGS; heading++) {
                if ((ways & (1 << heading)) !== 0) {
                    const there = is_edge ? beside(cell, heading) : cell + STEPS[heading]!;
                    if (found[there]! < zero) {
                        found[there] = next;
                        queue[count++] = there;
                    }
                }
            }
        }
        return (cell) => this.#distance(cell);
    }
    /**
     * The same up to the cell `end`, but only for the cells over which a shortest way there can lead: first those over which it's shortest if there is no more land, then those over which it's one cell longer, and so on.
     */
    *#spreads_to(end: Cell, from: readonly Cell[], farthest: u16): InPieces<void> {
        const found = this.#found, open = this.#open, links = this.#links, zero = this.#begins_search(), left_from = straight_to(end);
        const waiting: number[][] = []; // by how long the whole way is then
        const waits = (cell: number, far: number): void => {
            const all = far + left_from(cell);
            if (all <= farthest) {
                found[cell] = zero + far;
                (waiting[all] ??= []).push(cell);
            }
        };
        for (const cell of from) {
            if (open[cell] === 1) {
                waits(cell, 0);
            }
        }
        for (let all = 0; all < waiting.length && found[end] !== zero + all - 1; all++) {
            const cells = waiting[all] ?? [];
            for (let n = 0; n < cells.length; n++) {
                if (this.is_piece(TOWARDS)) {
                    yield;
                }
                const cell = cells[n]! as Cell, far = found[cell]! - zero;
                if (far + left_from(cell) !== all) {
                    continue; // there was a shorter way to it
                }
                const is_edge = is_at_edge(cell), ways = links[cell]!;
                for (let heading = 0; heading < HEADINGS; heading++) {
                    if ((ways & (1 << heading)) !== 0) {
                        const there = is_edge ? beside(cell, heading) : cell + STEPS[heading]!, before = found[there]!;
                        if (before < zero || before > zero + far + 1) {
                            waits(there, far + 1);
                        }
                    }
                }
            }
        }
    }

    /** From this cell to where the distances are 0, turning as seldom as can be. */
    #downhill(from: Cell): Cell[] {
        const way: Cell[] = [];
        let heading = 0;
        for (let cell = from, left = this.#distance(from); left > 0; left--) {
            const nearer = (n: number): Cell | undefined => {
                const there = this.#to(cell, n);
                return there !== undefined && this.#distance(there) === u16(left - 1) ? there : undefined;
            };
            for (let turns = 0; nearer(heading) === undefined; turns++) {
                heading = (heading + ((turns & 1) === 0 ? turns + 1 : HEADINGS - turns - 1)) & (HEADINGS - 1); // one to the right, one to the left, two to the right ...
            }
            cell = nearer(heading)!;
            way.push(cell);
        }
        return way;
    }
    /** The shortest way from this cell to one of those, at most `farthest` cells. Undefined: there is none. */
    public *shortest(from: Cell, to: readonly Cell[], farthest: u16 = ANYWHERE): InPieces<Cell[] | undefined> {
        if (!this.is_open(from)) {
            return undefined;
        }
        yield* this.#spreads_to(from, to, farthest);
        return this.#distance(from) === UNREACHED ? undefined : this.#downhill(from);
    }

    /** The cheapest way from this cell to one of those. As the search only remembers the best way to each cell, a way with fewer turns can exist. */
    public *cheapest(from: Cell, to: readonly Cell[], costs: Costs): InPieces<Cell[] | undefined> {
        if (!this.is_open(from) || to.length === 0) {
            return undefined;
        }
        const quick = yield* this.#searches_cheapest(from, to, costs, true, NEVER);
        if (this.#is_quick || !quick) {
            return quick?.way;
        }
        const SLACK_BITS = 5; // the two searches count the turns a bit differently
        return (yield* this.#searches_cheapest(from, to, costs, false, u32(quick.cost + (quick.cost >>> SLACK_BITS))))?.way;
    }
    /**
     * Without `is_quick` it looks at the cells in the order of what the best way to them costs, and of those that cost the same first at the one with the lowest number: so it's always the same way. With it, first where the
     * way is cheapest if from there on each step costs as little as any does anywhere: that's less than half as many cells. `at_most`: it doesn't look at those over which the way has to cost more.
     */
    *#searches_cheapest(from: Cell, to: readonly Cell[], { kinds, steps, turning, is_closed }: Costs, is_quick: boolean, at_most: u32): InPieces<{ readonly way: Cell[]; readonly cost: u32 } | undefined> {
        const wanted = new Set(to), links = this.#links, costs = (this.#costs ??= new Uint32Array(CELLS)).fill(NEVER), queue = is_quick ? new Buckets() : new Queue();
        const goal = to[0]!, [goal_column, goal_row] = [column_of(goal), row_of(goal)], around = Math.max(...to.map(straight_to(goal))), least = steps.reduce((one, other) => Math.min(one, other));
        /** What it costs from here to the goal at least. */
        const still = (column: number, row: number): number => {
            const aside = Math.abs(column - goal_column);
            return least * Math.max(Math.max(aside > HALF ? CELL_COLUMNS - aside : aside, Math.abs(row - goal_row)) - around, 0);
        };
        costs[from] = HEADINGS;
        queue.push(is_quick ? u32(still(column_of(from), row_of(from))) : 0, from);
        while (queue.length > 0) {
            if (this.is_piece(CHEAPEST)) {
                yield;
            }
            const waited = queue.cost, cell = queue.pop(), last = costs[cell]! & (CAME - 1), before = costs[cell]! >>> CAME_BITS, row = row_of(cell), column = s16(cell - imul16(row, CELL_COLUMNS));
            if (waited > before + (is_quick ? still(column, row) : 0)) {
                continue; // there was a cheaper one
            }
            if (wanted.has(cell)) {
                const way: Cell[] = [];
                for (let at = cell; at !== from; at = beside(at, opposite(costs[at]! & (CAME - 1)))) {
                    way.push(at);
                }
                return { way: way.reverse(), cost: u32(before) };
            }
            if (is_closed?.(cell)) {
                continue;
            }
            const is_edge = column === 0 || column === LAST_COLUMN, kind = kinds[cell]! * HEADINGS, ways = links[cell]!;
            for (let heading = 0; heading < HEADINGS; heading++) {
                if ((ways & (1 << heading)) === 0) {
                    continue;
                }
                const there = is_edge ? beside(cell, heading) : s32(cell + STEPS[heading]!);
                const now = before + steps[kind + heading]! + (last === HEADINGS || last === heading ? 0 : turning);
                if (now < costs[there]! >>> CAME_BITS) {
                    const all = now + still(is_edge ? column_of(there) : s16(column + DX[heading]!), s16(row + DY[heading]!));
                    if (all <= at_most) {
                        costs[there] = now << CAME_BITS | heading;
                        queue.push(u32(is_quick ? all : now), there);
                    }
                }
            }
        }
        return undefined;
    }
}
/** What no way costs. */
const NEVER: u32 = u32(0xFFFFFFFF);
const FIRST = 0x10000, MOST_SEARCHES = 0xFFFF;
const CAME_BITS = 4, CAME = 1 << CAME_BITS; // HEADINGS: he begins there
const HALF = CELL_COLUMNS >> 1;
const is_at_edge = (cell: Cell): boolean => {
    const column = column_of(cell);
    return column === 0 || column === LAST_COLUMN;
};

/** For searches that somebody needs at once, while a captain may be in the middle of his plan. @unsaved it never changes but for the last search */
let at_hand: SeaWays | undefined;
const sea_at_hand = (): SeaWays => at_hand ??= new SeaWays();
/** The shortest way from one cell to one of those over the whole sea, if it's at most `farthest` cells, all of it at once: only for places that are near each other. Undefined: there is none. */
export const short_way = (from: Cell, to: readonly Cell[], farthest: u16): Cell[] | undefined => (to.includes(from) ? [] : at_once(sea_at_hand().shortest(from, to, farthest)));

/** Cells that wait for their turn, the cheapest first, and of those the one with the lowest number: a heap. */
class Queue {
    #costs = new Uint32Array(4096);
    #cells = new Int32Array(4096);
    #length = 0;

    public get length(): number {
        return this.#length;
    }
    /** Of the first one. */
    public get cost(): u32 {
        return this.#costs[0]! as u32;
    }
    public push(cost: u32, cell: Cell): void {
        if (this.#length === this.#cells.length) {
            const [old_costs, old_cells] = [this.#costs, this.#cells];
            [this.#costs, this.#cells] = [new Uint32Array(2 * this.#length), new Int32Array(2 * this.#length)];
            this.#costs.set(old_costs);
            this.#cells.set(old_cells);
        }
        const costs = this.#costs, cells = this.#cells;
        let at = this.#length++;
        while (at > 0) {
            const up = (at - 1) >> 1;
            if (costs[up]! < cost || (costs[up] === cost && cells[up]! <= cell)) {
                break;
            }
            costs[at] = costs[up]!;
            cells[at] = cells[up]!;
            at = up;
        }
        costs[at] = cost;
        cells[at] = cell;
    }
    /** Takes the first one out. */
    public pop(): Cell {
        const costs = this.#costs, cells = this.#cells, first = cells[0]! as Cell, length = --this.#length;
        const cost = costs[length]!, cell = cells[length]!; // the last one looks for a new place, from the top
        let at = 0;
        for (let down = 1; down < length; down = 2 * at + 1) {
            const other = down + 1;
            if (other < length && (costs[other]! < costs[down]! || (costs[other] === costs[down] && cells[other]! < cells[down]!))) {
                down = other;
            }
            if (costs[down]! > cost || (costs[down] === cost && cells[down]! >= cell)) {
                break;
            }
            costs[at] = costs[down]!;
            cells[at] = cells[down]!;
            at = down;
        }
        costs[at] = cost;
        cells[at] = cell;
        return first;
    }
}

/** So much each step has to cost at least and at most, with a turn. */
export const LEAST_COST = 64, MOST_COST = 4000;
/** In one bucket are the cells whose costs differ by less than 16. So many buckets, that a cell never comes into one in which cheaper ones still wait: a step away from the goal costs up to twice MOST_COST more. */
const BUCKET_BITS = 4, RING = 512;
/** The same, but bucket after bucket, and in a bucket in any order. So a way can cost up to 15 more than the cheapest. */
class Buckets {
    /** Each bucket is a chain: its first place, and for each place the next one; -1: the end. */
    readonly #first = new Int32Array(RING).fill(-1);
    #next = new Int32Array(4096);
    #costs = new Uint32Array(4096);
    #cells = new Int32Array(4096);
    /** The chain of places that are free again, and how many were ever used. */
    #free = -1;
    #used = 0;
    #bucket = 0;
    #length = 0;

    public get length(): number {
        return this.#length;
    }
    public get cost(): u32 {
        while (this.#first[this.#bucket] === -1) {
            this.#bucket = (this.#bucket + 1) & (RING - 1);
        }
        return this.#costs[this.#first[this.#bucket]!]! as u32;
    }
    public push(cost: u32, cell: Cell): void {
        let place = this.#free;
        if (place === -1) {
            place = this.#used++;
            if (place === this.#cells.length) {
                this.#grow();
            }
        } else {
            this.#free = this.#next[place]!;
        }
        const bucket = (cost >>> BUCKET_BITS) & (RING - 1);
        this.#costs[place] = cost;
        this.#cells[place] = cell;
        this.#next[place] = this.#first[bucket]!;
        this.#first[bucket] = place;
        this.#length++;
    }
    #grow(): void {
        const [next, costs, cells] = [this.#next, this.#costs, this.#cells], size = 2 * cells.length;
        [this.#next, this.#costs, this.#cells] = [new Int32Array(size), new Uint32Array(size), new Int32Array(size)];
        this.#next.set(next);
        this.#costs.set(costs);
        this.#cells.set(cells);
    }
    /** After `cost`: takes the one out to which that belongs. */
    public pop(): Cell {
        const place = this.#first[this.#bucket]!;
        this.#first[this.#bucket] = this.#next[place]!;
        this.#next[place] = this.#free;
        this.#free = place;
        this.#length--;
        return this.#cells[place]! as Cell;
    }
}

/** The whole sea, for the computer's fleets: without pools from which no way leads out. One plan at a time (sea/fleet_plans.ts). @unsaved it never changes, and a search begins anew after a snapshot */
let whole: SeaWays | undefined;
export function whole_sea(): SeaWays {
    if (!whole) {
        whole = new SeaWays(chart_from(POOLS), { are_pools: true, is_quick: true });
    }
    return whole;
}

/** In which direction the next cell of a way is. */
export function heading_to(from: Cell, to: Cell): u8 {
    return u8(is_at_edge(from) ? DX.findIndex((_, heading) => beside(from, heading) === to) : STEPS.indexOf(to - from));
}
/** From one cell to another as if there were no land: so many steps to the east and to the south, below 0 to the west and to the north. */
export function steps_to(from: Cell, to: Cell): readonly [dx: s16, dy: s16] {
    const dx = s16(column_of(to) - column_of(from)), half = CELL_COLUMNS >> 1;
    return [s16(dx > half ? dx - CELL_COLUMNS : dx < -half ? dx + CELL_COLUMNS : dx), s16(row_of(to) - row_of(from))];
}
/** For each cell in whose middle a fleet can't be, the place where it can: 0 to 8, row by row. @unsaved it never changes */
let odd_places: ReadonlyMap<Cell, u8> | undefined;
function all_odd_places(): ReadonlyMap<Cell, u8> {
    if (!odd_places) {
        const all = new Map<Cell, u8>(), bytes = atob(PLACES), NO_PLACE = 9;
        let cell: Cell = 0;
        for (let i = 0; i < bytes.length; i += 2) {
            const place = u8(bytes.charCodeAt(i + 1));
            cell = s32(cell + bytes.charCodeAt(i));
            if (place !== NO_PLACE) {
                all.set(cell, place);
            }
        }
        odd_places = all;
    }
    return odd_places;
}
/** Where a fleet can be in this cell, for sure and not in a corner without a way out: the middle, if it can be there. */
export function water_in(cell: Cell): Place {
    const { x, y } = place_of(cell), MIDDLE = 4, place = all_odd_places().get(cell) ?? MIDDLE;
    return { x: u16(x + urem16(place, CELL)), y: u16(y + udiv16(place, CELL)) };
}
/** The upper left tile of a cell. */
export const place_of = (cell: Cell): Place => ({ x: u16(column_of(cell) * CELL), y: u16(row_of(cell) * CELL) });
