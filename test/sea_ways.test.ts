// The searches over the chart of the seas (world/sea_ways.ts) and in the loaded piece of the sea (world/local_route.ts): what makes them fast doesn't change what they find.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { CELL_COLUMNS, CELL_ROWS, NO_LINKS } from "../src/game/gen/sea_cells.ts";
import { WorldPos } from "../src/game/gen/types.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { port_ptr } from "../src/game/main_exe/core/tables.ts";
import { fleet_courses } from "../src/game/main_exe/sea/fleet_courses.ts";
import { Order, type Place, position } from "../src/game/main_exe/world/fleets.ts";
import { finds_sea_near_dest, flooded_distance, is_loaded, nav_local_flood, sea_block_blocked, sea_find_sea_near_dest, WaysFrom } from "../src/game/main_exe/world/local_route.ts";
import { roads_of, sea_cells } from "../src/game/main_exe/world/sea_distance.ts";
import { at_once, type Cell, cells_around, column_of, type Costs, heading_to, near_coast, row_of, SeaWays, short_way, UNREACHED, whole_sea } from "../src/game/main_exe/world/sea_ways.ts";
import { s16, type u16 } from "../src/game/x86/int.ts";
import { options_off } from "./bot_game.ts";
import { a_step, at_sea, is_a_way, MERCHANT, ON, port_named, puts_hero, sends, WAR_FLEET } from "./sea_game.ts";

afterEach(options_off);

const CELLS = CELL_COLUMNS * CELL_ROWS, HEADINGS = 8, EAST = 2;
/** Always the same numbers. */
function numbers(seed: number): (below: number) => number {
    let state = seed;
    return (below) => {
        state = (Math.imul(state, 1103515245) + 12345) >>> 0;
        return (state >>> 8) % below;
    };
}
/** Pairs of cells between which nothing can pass, as gen/sea_cells.ts has them: "cell heading", both ways. */
function closed_links(): Set<string> {
    const closed = new Set<string>();
    let link = 0;
    for (const more of NO_LINKS) {
        link += more;
        const cell = (link >> 2) as Cell, heading = EAST + (link & 3), there = [...cells_around(cell, 1)].find((other) => heading_to(cell, other) === heading)!;
        closed.add(`${cell} ${there}`).add(`${there} ${cell}`);
    }
    return closed;
}
/** Every so many cells one that is open. */
const some_cells = (sea: SeaWays, every: number): Cell[] => Array.from({ length: Math.floor(CELLS / every) }, (_, i) => (i * every) as Cell).filter((cell) => sea.is_open(cell));

test("from each cell a fleet comes to those beside it that are sea too, if no land is between them", () => {
    const sea = new SeaWays(), closed = closed_links(), is_sea = sea_cells();
    for (let cell = 0 as Cell; cell < CELLS; cell++) {
        if (is_sea[cell] === 1 && (cell % 7 === 0 || column_of(cell) === 0 || column_of(cell) === CELL_COLUMNS - 1 || row_of(cell) === 0 || row_of(cell) === CELL_ROWS - 1)) {
            const distances = at_once(sea.distances([cell], 1 as u16)), around = cells_around(cell, 1);
            assert.deepEqual(around.filter((there) => distances(there) === 1), around.filter((there) => is_sea[there] === 1 && !closed.has(`${cell} ${there}`)), `${cell}`);
        }
    }
});

test("a cell is near the coast if one at most 4 away is land", () => {
    const is_sea = sea_cells(), coast = near_coast();
    for (let cell = 0 as Cell; cell < CELLS; cell += 11) {
        const is_near = [0, 1, 2, 3, 4].some((far) => cells_around(cell, far).some((there) => is_sea[there] === 0));
        assert.equal(coast[cell], is_near ? 1 : 0, `${cell}`);
    }
});

test("the search towards a goal finds a shortest way, and none if it would be too long", () => {
    const sea = new SeaWays(), next = numbers(7), cells = some_cells(whole_sea(), 97);
    for (let n = 0; n < 150; n++) {
        const from = cells[next(cells.length)]!, to = Array.from({ length: 1 + next(3) }, () => cells[next(cells.length)]!);
        const far = at_once(sea.distances(to, 0xFFFE as u16))(from);
        assert.notEqual(far, UNREACHED);
        const way = at_once(sea.shortest(from, to, far))!;
        assert.equal(way.length, far, `${from} to ${to.join(", ")}`);
        assert.ok(is_a_way([from, ...way]) && (far === 0 || to.includes(way.at(-1)!)));
        if (far > 0) {
            assert.equal(at_once(sea.shortest(from, to, (far - 1) as u16)), undefined);
        }
    }
    const [pool] = some_cells(new SeaWays(), 1).filter((cell) => !whole_sea().is_open(cell));
    assert.equal(at_once(sea.shortest(cells[0]!, [pool!])), undefined, "no way leads into a lake");
    assert.deepEqual(short_way(cells[0]!, [cells[0]!], 5 as u16), []);
});

/** Made up: areas of 40 x 40 cells, in each a wind of its own. */
function made_up_costs(turning: number): Costs {
    const AREA = 40, next = numbers(3), kinds = Uint8Array.from({ length: CELLS }, (_, cell) => (Math.floor(row_of(cell as Cell) / AREA) * 5 + Math.floor(column_of(cell as Cell) / AREA)) % 23);
    return { kinds, steps: Uint16Array.from({ length: 23 * HEADINGS }, () => 64 + next(400)), turning: turning as u16 };
}
/** What this way costs. */
function price({ kinds, steps, turning }: Costs, way: readonly Cell[]): number {
    const headings = way.slice(1).map((cell, i) => heading_to(way[i]!, cell));
    return headings.reduce<number>((all, heading, i) => all + steps[kinds[way[i]!]! * HEADINGS + heading]! + (i > 0 && headings[i - 1] !== heading ? turning : 0), 0);
}
/** The plainest search for the cheapest way: over all cells, those with the lowest costs first, and of those the one with the lowest number. */
function plain_search(sea: SeaWays, from: Cell, to: Cell, costs: Costs, closed: ReadonlySet<string>): Cell[] {
    const best = new Map<Cell, { readonly cost: number; readonly heading: number; readonly before: Cell }>(), waiting: Cell[][] = [[from]];
    best.set(from, { cost: 0, heading: HEADINGS, before: from });
    for (let cost = 0; cost < waiting.length; cost++) {
        for (const cell of (waiting[cost] ?? []).toSorted((a, b) => a - b)) {
            const here = best.get(cell)!;
            if (cell === to) {
                const way = [cell];
                while (way[0] !== from) {
                    way.unshift(best.get(way[0]!)!.before);
                }
                return way;
            }
            if (here.cost !== cost) {
                continue;
            }
            for (const [there, heading] of cells_around(cell, 1).map((other) => [other, heading_to(cell, other)] as const).toSorted(([, a], [, b]) => a - b)) {
                const now = cost + costs.steps[costs.kinds[cell]! * HEADINGS + heading]! + (here.heading === HEADINGS || here.heading === heading ? 0 : costs.turning);
                if (sea.is_open(there) && !closed.has(`${cell} ${there}`) && now < (best.get(there)?.cost ?? Infinity)) {
                    best.set(there, { cost: now, heading, before: cell });
                    (waiting[now] ??= []).push(there);
                }
            }
        }
    }
    return [];
}
/** Trips of up to some 100 cells. */
function* trips(sea: SeaWays, count: number): Generator<readonly [from: Cell, to: Cell]> {
    const next = numbers(11), cells = some_cells(sea, 13);
    for (let n = 0; n < count; ) {
        const from = cells[next(cells.length)]!, to = cells[next(cells.length)]!, far = at_once(sea.distances([to], 100 as u16))(from);
        if (from !== to && far !== UNREACHED) {
            n++;
            yield [from, to];
        }
    }
}

test("the hero's navigator finds the way that a search in all directions finds", () => {
    const sea = new SeaWays(), costs = made_up_costs(30), closed = closed_links();
    for (const [from, to] of trips(sea, 25)) {
        assert.deepEqual([from, ...at_once(sea.cheapest(from, [to], costs))!], plain_search(sea, from, to, costs, closed), `${from} to ${to}`);
    }
});

test("the captains' quick search finds a way that costs at most 15 more", () => {
    const sea = whole_sea(), costs = made_up_costs(0), closed = closed_links();
    for (const [from, to] of trips(sea, 25)) {
        const way = [from, ...at_once(sea.cheapest(from, [to], costs))!], more = price(costs, way) - price(costs, plain_search(sea, from, to, costs, closed));
        assert.ok(is_a_way(way) && more >= 0 && more <= 15, `${from} to ${to}: ${more} more`);
    }
});

/** In the loaded piece, and a fleet can be there. */
const is_water = (place: Place): boolean => is_loaded(place) && sea_block_blocked(s16(place.x), s16(place.y)) === 0;
test("in the loaded piece the ways to several places are those that are found one by one", () => {
    let [found, too_far, none] = [0, 0, 0];
    at_sea(ON, function* (h) {
        for (const name of ["Lisbon", "Genoa", "Athens", "Stockholm", "Panama", "Guatemala", "Sakai", "Azov"]) {
            puts_hero(roads_of(port_named(name)));
            const next = numbers(name.length), { x, y } = roads_of(port_named(name)), here = (): { x: u16; y: u16 } => ({ x: (x + next(60) - 30) as u16, y: (y + next(60) - 30) as u16 });
            for (let n = 0; n < 12; n++) {
                const from = here(), fleet = sends(MERCHANT, from, here(), Order.go_home, 0);
                if (!is_water(from)) {
                    continue;
                }
                withBuffer(WorldPos.size, (p) => {
                    const place = new WorldPos(p);
                    const ways = new WaysFrom(position(fleet));
                    for (let i = 0; i < 6; i++) {
                        const to = here(), at_most = 20 + next(120);
                        if (is_water(to)) {
                            Object.assign(place, to);
                            const far = nav_local_flood(place, position(fleet)) === 0 ? Infinity : flooded_distance(position(fleet));
                            assert.equal(ways.leads_to(place, at_most as u16), far <= at_most, `${name} ${from.x},${from.y} to ${to.x},${to.y}`);
                            [found, too_far, none] = [found + (far <= at_most ? 1 : 0), too_far + (far > at_most && far < Infinity ? 1 : 0), none + (far === Infinity ? 1 : 0)];
                        }
                    }
                    sea_find_sea_near_dest(place, fleet);
                    const first = { x: place.x, y: place.y };
                    const is_reached = is_water(place) && nav_local_flood(place, position(fleet)) !== 0;
                    assert.equal(finds_sea_near_dest(place, fleet), is_reached);
                    if (is_reached) {
                        assert.deepEqual({ x: place.x, y: place.y }, first);
                    }
                });
            }
        }
        yield* a_step(h);
    });
    assert.ok(found > 50 && too_far > 20 && none > 5, `${found} ${too_far} ${none}`);
});

test("whose plan is soon ready is the first to sail, and in each step only a small piece of a plan is made", () => {
    at_sea(ON, function* (h) {
        puts_hero(roads_of(port_named("Lisbon")));
        const FAR = MERCHANT, NEAR = WAR_FLEET, from = roads_of(port_named("Massawa"));
        sends(FAR, from, port_ptr(port_named("Nagasaki")), Order.go_home, port_named("Nagasaki"));
        sends(NEAR, from, port_ptr(port_named("Aden")), Order.go_home, port_named("Aden"));
        fleet_courses.plans(FAR, true);
        fleet_courses.plans(NEAR, true);
        const ready: number[] = [];
        let steps = 0;
        for (; ready.length < 2; steps++) {
            assert.ok(steps < 200);
            const { pieces } = fleet_courses.save();
            yield* a_step(h);
            assert.ok(fleet_courses.save().pieces - pieces <= 1);
            ready.push(...[FAR, NEAR].filter((id) => fleet_courses.of(id) && !ready.includes(id)));
        }
        assert.deepEqual(ready, [NEAR, FAR]);
        assert.ok(steps > 4, `${steps}`);
    });
});
