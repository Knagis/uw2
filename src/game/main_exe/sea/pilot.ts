// Options `navigator_routes` (decomp repo, docs/port/auto_sail.md) and `livelier_seas` (livelier_seas.md): how good the way of Auto Sail is goes by the navigator. A poor one sails from port to port and
// misjudges how far it is, a good one crosses the open sea with the wind behind him. The hero's only sail where his world map shows the sea; the captains of the computer's fleets know all of it. The original
// has one way for everybody, over a net of navigation points (world/navigation.ts).
import { g } from "../../gen/globals.ts";
import type { PersonId, PortId } from "../../gen/ids.ts";
import { ID_NONE, PORTS } from "../../gen/limits.ts";
import { CELL, CELL_COLUMNS, CELL_ROWS } from "../../gen/sea_cells.ts";
import { int_abs } from "../../kl/math.ts";
import { FOLLOWS_COASTS, KNOWS_WINDS, PILOT_LEVELS, PILOT_LEVELS_COUNT } from "../../shared/rules.ts";
import { idiv16, imul16, mul16, s16, s32, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";
import { lmul, lrem, uldiv } from "../../x86/longmath.ts";
import { crew_find_by_post, Post } from "../core/crew.ts";
import { person_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { type Place, position } from "../world/fleets.ts";
import { nodes_between } from "../world/navigation.ts";
import { at_once, type Cell, cell_at, cells_of_port, type InPieces, LEAST_COST, near_coast, SeaWays, type SeaWay, UNREACHED } from "../world/sea_ways.ts";
import { hero_speeds, PARTS_OF_A_TICK, WIND_AREAS, wind_areas, Winds } from "./usual_winds.ts";

// ------------------------------------------------------------ who
const CELESTIAL_NAVIGATION = 0x10; // person_t.skills

/** Who sets the course, or ID_NONE if nobody can: the first mate, or with option `mate_jobs` the chief navigator, if he knows Celestial Navigation. What the hero himself knows doesn't count. */
export function pilot(): PersonId {
    const mate = crew_find_by_post(opt.mate_jobs ? Post.chief_navigator : Post.first_mate);
    return mate !== ID_NONE && (person_ptr(mate).skills & CELESTIAL_NAVIGATION) !== 0 ? mate : ID_NONE;
}

/** 1 to 5, see PILOT_LEVELS. `more`: points on top, for somebody who knows his way. */
export function pilot_level(id: PersonId, more: u8 = 0): u8 {
    const { seamanship, knowledge, sea_level } = person_ptr(id);
    const points = idiv16(s16(seamanship + knowledge), 2) + Math.min(sea_level, PILOT_LEVELS_COUNT) + more;
    return u8(PILOT_LEVELS.filter((level) => points >= level.points).length);
}

/** Between -1000 and 1000, always the same for this navigator and these two things in any order: how wrong he is about them, in thousandths of what is possible. */
function mistake(id: PersonId, one: u16, other: u16): s16 {
    let mix = lmul(u32(mul16(id, 512) + Math.min(one, other)), s32(0x9E3779B1)) ^ lmul(Math.max(one, other) + 1, s32(0x85EBCA6B));
    mix = lmul(mix ^ (mix >>> 15), s32(0xC2B2AE35));
    return s16(lrem(mix ^ (mix >>> 13), 1001));
}
const THOUSAND = 1000, PERCENT = 100;
const DAY = 72; // ticks

// ------------------------------------------------------------ the ways
const KNOWN = 0x10; // port_t.flags
const CHART_CELL = 8; // cells of ours in one of the world map, in both directions
const FAR_OUT = 6 * LEAST_COST; // so many times as much a step away from the coast counts
const LONGEST_LINK = 120; // cells between two navigation points
/** What a turn costs the best navigators, so that they don't tack at every step: a fifth of a tick. */
const TURNING = 3;
/** So far is a port to which nobody has come. */
const NOT_YET: u32 = u32(0xFFFFFFFF);
/** The fleet itself, where it is one more port, and the place where it goes if that isn't a port. */
const START = PORTS.count, AT_SEA = PORTS.count + 1, ALL_PLACES = PORTS.count + 2;

/** Another port, and how far it is, in cells. */
export type Leg = readonly [port: PortId, cells: u16];
/** Where somebody can sail, and past which ports. */
export interface Chart {
    readonly sea: SeaWays;
    /** The ports that he knows, and where one passes them. */
    readonly ports: ReadonlyMap<PortId, readonly Cell[]>;
    /** The ports that he can reach from this one without passing another, at most LONGEST_LEG cells away. */
    legs_from(port: PortId): InPieces<readonly Leg[]>;
    /** Is a cell at most so many cells away from the one where he begins or from one of the ports? */
    near_ports(start: Cell, farthest: u16): InPieces<(cell: Cell) => boolean>;
    /** Does he know this navigation point? `is_charted`: the hero has been there. */
    knows(point: Place, is_charted: boolean): boolean;
}
/** In cells, for one of the levels that sail from port to port, and for all of them. */
const longest_leg = (level: u8): u16 => u16(idiv16(PILOT_LEVELS[level - 1]!.farthest!, CELL));
export const LONGEST_LEG: u16 = longest_leg(u8(KNOWS_WINDS - 1));
/** What other work takes as long as, in cells of a search, see SeaWays.is_piece: four navigation points on the way, the legs from one port. */
const NODES = 1500, LEGS = 60;

/** In cells: half of a way in tiles. If one port is at most `farthest` tiles from the next, one of the two is never farther away than that. */
export const half_of = (farthest: u16): u16 => u16(idiv16(farthest, 2 * CELL));

/** How far it is from these cells to the ports of a chart. */
export function* legs_to_ports(sea: SeaWays, from: readonly Cell[], ports: Chart["ports"], farthest = LONGEST_LEG): InPieces<Leg[]> {
    const distances = yield* sea.distances(from, farthest);
    return [...ports].map(([port, cells]) => [port, u16(Math.min(...cells.map(distances)))] as const).filter(([, cells]) => cells !== UNREACHED);
}

/** What the hero's world map shows, and the ports that he knows. `level`: of his navigator. */
function hero_chart(level: u8): Chart {
    const uncharted = new Uint8Array(mul16(CELL_COLUMNS, CELL_ROWS));
    for (let row = 0; row < CELL_ROWS; row++) {
        for (let chart = 0; chart * CHART_CELL < CELL_COLUMNS; chart++) {
            const is_charted = (g.explored_grid(udiv16(row, CHART_CELL), u16(chart >> 3)) & (0x80 >> (chart & 7))) !== 0, begin = mul16(row, CELL_COLUMNS);
            uncharted.fill(is_charted ? 0 : 1, begin + chart * CHART_CELL, begin + Math.min((chart + 1) * CHART_CELL, CELL_COLUMNS));
        }
    }
    const sea = new SeaWays(uncharted);
    const known = Array.from({ length: PORTS.count }, (_, i): PortId => u8(i)).filter((i) => (port_ptr(i).flags & KNOWN) !== 0);
    const ports = new Map(known.map((i) => [i, open_cells_of(sea, i)] as const).filter(([, cells]) => cells.length > 0));
    const legs = new Map<PortId, readonly Leg[]>();
    return {
        sea, ports,
        *legs_from(port) {
            const found = legs.get(port) ?? (yield* legs_to_ports(sea, ports.get(port)!, ports, longest_leg(u8(Math.min(level, KNOWS_WINDS - 1)))));
            legs.set(port, found);
            return found;
        },
        *near_ports(start, farthest) {
            const distances = yield* sea.distances([start, ...[...ports.values()].flat()], farthest);
            return (cell) => distances(cell) !== UNREACHED;
        },
        knows: (point, is_charted) => is_charted && sea.is_open(cell_at(point)),
    };
}
/** Where one can enter the port. */
export const open_cells_of = (sea: SeaWays, port: PortId): Cell[] => cells_of_port(port).filter((cell) => sea.is_open(cell));

/** From where to where, and who plans it. */
export interface Trip {
    readonly id: PersonId;
    /** 1 to 5, see PILOT_LEVELS. */
    readonly level: u8;
    readonly from: Place;
    readonly start: Cell;
    readonly to: Place;
    readonly goals: readonly Cell[];
    /** If it goes to one. */
    readonly port?: PortId;
}
/** A way, and how long it takes, in ticks. */
interface Planned {
    readonly way: SeaWay;
    readonly ticks: u32;
}

/** Looks for the way of one trip. */
class Pilot {
    readonly #trip: Trip;
    readonly #chart: Chart;
    readonly #winds: Winds;

    public constructor(trip: Trip, chart: Chart, winds: Winds) {
        [this.#trip, this.#chart, this.#winds] = [trip, chart, winds];
    }

    /** All ways that come into question for him; what somebody worse finds, he finds, too. */
    *#ways_he_knows(): InPieces<(SeaWay | undefined)[]> {
        const { start, goals, level } = this.#trip;
        if (!this.#chart.sea.is_open(start) || goals.length === 0) {
            return [];
        }
        const ways = [yield* this.#as_always()];
        if (level >= KNOWS_WINDS) {
            ways.push(yield* this.#over_open_sea(PILOT_LEVELS[level - 1]!.farthest));
        } else {
            for (let lower: u8 = 1; lower <= level; lower++) {
                ways.push(yield* this.#from_port_to_port(lower));
            }
            if (level >= FOLLOWS_COASTS) {
                ways.push(yield* this.#along_coasts());
            }
        }
        return ways;
    }

    /** As in the original, over the navigation points. */
    *#as_always(): InPieces<Cell[] | undefined> {
        const { from, to, goals } = this.#trip, work = nodes_between(from, to, (point, is_charted) => this.#chart.knows(point, is_charted));
        let next = work.next();
        for (; !next.done; next = work.next()) {
            if (this.#chart.sea.is_piece(NODES)) {
                yield;
            }
        }
        const points = next.value;
        return points && (yield* this.#join([...points.map((place) => [cell_at(place)]), goals], LONGEST_LINK));
    }

    /** The shortest way past these places, one after the other. */
    *#join(places: readonly (readonly Cell[])[], farthest?: u16): InPieces<Cell[] | undefined> {
        const way: Cell[] = [];
        for (const place of places) {
            const next = yield* this.#chart.sea.shortest(way.at(-1) ?? this.#trip.start, place, farthest);
            if (!next) {
                return undefined;
            }
            for (const cell of next) {
                way.push(cell);
            }
        }
        return way;
    }

    /** How far it is from the fleet to the ports, and if it doesn't go to a port, from them to where it goes. @unsaved */
    #ends: { readonly first: readonly Leg[]; readonly last: ReadonlyMap<PortId, u16> } | undefined;
    *#both_ends(): InPieces<{ readonly first: readonly Leg[]; readonly last: ReadonlyMap<PortId, u16> }> {
        const { start, goals, port: goal, level } = this.#trip, { sea, ports } = this.#chart, farthest = longest_leg(level);
        const first = yield* legs_to_ports(sea, [start], ports, farthest);
        const last = goal === undefined ? yield* legs_to_ports(sea, goals, new Map([...ports, [START, [start]] as const]), farthest) : [];
        return { first, last: new Map(last) };
    }
    *#legs_from(port: PortId): InPieces<readonly Leg[]> {
        const { first, last } = this.#ends ??= yield* this.#both_ends(), legs = port === START ? first : yield* this.#chart.legs_from(port), end = last.get(port);
        return end === undefined ? legs : [...legs, [AT_SEA, end]];
    }
    /** From one port that he knows to the next, by the way that he takes for the shortest. */
    *#from_port_to_port(level: u8): InPieces<Cell[] | undefined> {
        const { id, goals, port: goal = AT_SEA } = this.#trip;
        const { misjudges } = PILOT_LEVELS[level - 1]!, most = longest_leg(level);
        const far = new Uint32Array(ALL_PLACES).fill(NOT_YET), waits = new Uint8Array(ALL_PLACES), came_from = new Uint8Array(ALL_PLACES);
        [far[START], waits[START]] = [0, 1];
        for (;;) {
            let port: PortId = 0, least: u32 = NOT_YET;
            for (let other: PortId = 0; other < ALL_PLACES; other++) {
                if (waits[other] === 1 && far[other]! < least) {
                    [port, least] = [other, u32(far[other]!)];
                }
            }
            if (least === NOT_YET) {
                return undefined;
            }
            if (port === goal) {
                break;
            }
            waits[port] = 0;
            for (const [next, cells] of yield* this.#legs_from(port)) {
                if (cells <= most && next !== port) {
                    const wrong = idiv16(imul16(mistake(id, port, next), misjudges), PERCENT);
                    const there = u32(least + mul16(cells, THOUSAND + wrong));
                    if (there < far[next]!) {
                        [far[next], came_from[next], waits[next]] = [there, port, 1];
                    }
                }
            }
            if (this.#chart.sea.is_piece(LEGS)) {
                yield;
            }
        }
        const ports: PortId[] = [];
        for (let last = u8(goal); last !== START; last = came_from[last]! as PortId) {
            ports.unshift(last);
        }
        return yield* this.#join(ports.map((port) => (port === goal ? goals : this.#chart.ports.get(port)!)));
    }

    /** Never far from land if he can help it. */
    *#along_coasts(): InPieces<Cell[] | undefined> {
        const { start, goals } = this.#trip, steps = Uint16Array.from({ length: 2 * HEADINGS }, (_, i) => (i < HEADINGS ? FAR_OUT : LEAST_COST));
        return yield* this.#chart.sea.cheapest(start, goals, { kinds: near_coast(), steps, turning: 0 });
    }

    /** The quickest way with the usual winds and the currents. `farthest`: tiles from one port to the next, so half of that from the nearest one; or near a coast. */
    *#over_open_sea(farthest: u16 | undefined): InPieces<Cell[] | undefined> {
        const { id, level, start, goals } = this.#trip, { misjudges } = PILOT_LEVELS[level - 1]!, coast = near_coast();
        const steps = this.#winds.all_steps().slice();
        for (let area = 0; misjudges > 0 && area * HEADINGS < steps.length; area++) {
            const wrong = idiv16(imul16(mistake(id, udiv16(area, WIND_AREAS), u16(urem16(area, WIND_AREAS) + WIND_AREAS)), misjudges), PERCENT);
            for (let i = area * HEADINGS; i < (area + 1) * HEADINGS; i++) {
                steps[i] = uldiv(mul16(steps[i]!, THOUSAND + wrong), THOUSAND);
            }
        }
        const is_near = farthest === undefined ? undefined : yield* this.#chart.near_ports(start, half_of(farthest));
        const is_closed = is_near && ((cell: Cell): boolean => coast[cell] === 0 && !is_near(cell));
        return yield* this.#chart.sea.cheapest(start, goals, { kinds: wind_areas(), steps, turning: TURNING, ...(is_closed && { is_closed }) });
    }

    /** The quickest of all these ways. */
    public *best(): InPieces<Planned | undefined> {
        let best: Planned | undefined;
        for (const way of yield* this.#ways_he_knows()) {
            if (way) {
                const ticks = uldiv(this.#winds.all(this.#trip.start, way), PARTS_OF_A_TICK);
                if (!best || ticks < best.ticks) {
                    best = { way, ticks };
                }
            }
        }
        return best;
    }
}
const HEADINGS = 8;

/** The quickest of the ways that come into question for whoever plans this trip; undefined: there is none. */
export function plan_way(trip: Trip, chart: Chart, winds: Winds): InPieces<Planned | undefined> {
    return new Pilot(trip, chart, winds).best();
}

// ------------------------------------------------------------ the voyage
/** In thousandths: so long the voyages take that were tried in the game, compared with the usual wind on the way: it changes, and the fleet can't always sail through the middle of the cells. */
const LONGER = 1030, LONGER_BY_WIND = 1080;

/** What the navigator has planned. */
export interface Voyage {
    /** The cells on the way, from the fleet to the port. */
    readonly way: SeaWay;
    /** So many days it should take. */
    readonly days: u16;
    /** So many he thinks. */
    readonly days_said: u16;
}

/** From where the fleet is to this port. Undefined: his map shows no way. */
export function plan_voyage(id: PersonId, port: PortId): Voyage | undefined {
    const level = pilot_level(id), chart = hero_chart(level), { x, y } = port_ptr(port);
    const trip: Trip = { id, level, from: position(g.hero_fleet), start: cell_at(g.hero_fleet), to: { x, y }, goals: open_cells_of(chart.sea, port), port };
    const best = at_once(plan_way(trip, chart, new Winds(hero_speeds())));
    if (!best) {
        return undefined;
    }
    const { hopeful } = PILOT_LEVELS[level - 1]!;
    const ticks = uldiv(lmul(best.ticks, level >= KNOWS_WINDS ? LONGER_BY_WIND : LONGER), THOUSAND);
    const too_few = idiv16(imul16(int_abs(mistake(id, port, START)), hopeful), PERCENT); // in thousandths
    const days = (thousandths: s16): u16 => Math.max(1, u16(uldiv(uldiv(lmul(ticks, thousandths), THOUSAND) + (DAY >> 1), DAY))) as u16;
    return { way: best.way, days: days(THOUSAND), days_said: days(s16(THOUSAND - too_few)) };
}
