// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): how the captain of a computer's fleet plans its course. As the hero's navigator does it for Auto Sail (pilot.ts), but he knows the whole sea and all
// ports. A long search is done in pieces, see fleet_courses.ts.
import { g } from "../../gen/globals.ts";
import type { FleetId, PortId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, PORTS } from "../../gen/limits.ts";
import { NEAR_PORTS, PORT_LEGS } from "../../gen/port_legs.ts";
import { int_abs } from "../../kl/math.ts";
import { MERCHANTS_KNOW_MORE } from "../../shared/rules.ts";
import { mul16, s16, s32, u16, u32, u8 } from "../../x86/int.ts";
import { fleet_ptr, port_ptr } from "../core/tables.ts";
import { escort_beside } from "../world/escorts.ts";
import { destination, is_free_pirate, is_livelier, is_merchant, Order, type Place } from "../world/fleets.ts";
import { chart_from } from "../world/sea_distance.ts";
import { type Cell, cell_at, cells_around, type InPieces, near_coast, type SeaWay, UNREACHED, whole_sea } from "../world/sea_ways.ts";
import { type Chart, type Leg, open_cells_of, pilot_level, plan_way, type Trip } from "./pilot.ts";
import { speeds_of, type TwoSpeeds, wind_areas, Winds } from "./usual_winds.ts";

// ------------------------------------------------------------ what they know
/** The whole sea and all ports. @unsaved it never changes */
let chart: Chart | undefined;
/** From each port to those near it. @unsaved they never change */
let legs: readonly (readonly Leg[])[] = [];
function whole_chart(): Chart {
    if (!chart) {
        const sea = whole_sea(), ids = Array.from({ length: PORTS.count }, (_, port): PortId => u8(port));
        legs = all_legs();
        chart = {
            sea,
            ports: new Map(ids.map((port) => [port, open_cells_of(sea, port)])),
            *legs_from(port) {
                return legs[port]!;
            },
            *near_ports(start, farthest) {
                const near_start = yield* sea.distances([start], farthest);
                return (cell) => near[cell] === 1 || near_start(cell) !== UNREACHED;
            },
            knows: (point) => sea.is_open(cell_at(point)),
        };
        near = chart_from(NEAR_PORTS);
    }
    return chart;
}
/** 1 for each cell from which it isn't too far to a port for a captain on level KNOWS_WINDS, the only one that asks for it. @unsaved it never changes */
let near: Uint8Array = new Uint8Array(0);
/** The ports at most so many cells away from this one by sea, the nearest first, beginning with itself. */
export function ports_by_sea(from: PortId, farthest: u16): PortId[] {
    whole_chart();
    const left = new Map<PortId, number>([[from, 0]]), ports: PortId[] = [];
    while (left.size > 0) {
        const [port, cells] = [...left].reduce((a, b) => (b[1] < a[1] ? b : a));
        left.delete(port);
        ports.push(port);
        for (const [next, more] of legs[port]!) {
            const all = cells + more;
            if (all <= farthest && !ports.includes(next) && all < (left.get(next) ?? Infinity)) {
                left.set(next, all);
            }
        }
    }
    return ports;
}
function all_legs(): Leg[][] {
    const all = Array.from({ length: PORTS.count }, (): Leg[] => []), bytes = atob(PORT_LEGS);
    let at = 0;
    const next = (): u8 => u8(bytes.charCodeAt(at++));
    for (let port: PortId = 0; port < PORTS.count; port++) {
        for (let left = next(); left > 0; left--) {
            const other: PortId = next(), cells = next();
            all[port]!.push([other, cells]);
            all[other]!.push([port, cells]);
        }
    }
    return all;
}
/** Everything that a plan needs and that never changes takes some time once: better while a game is loaded than in the middle of it. */
export function open_charts(): void {
    whole_chart();
    near_coast();
    wind_areas();
}

/** Which port is here. A fleet that has sailed into one can be a tile beside its middle. */
export function port_at({ x, y }: Place): PortId | undefined {
    for (let port: PortId = 0; port < PORTS.count; port++) {
        if (int_abs(s16(port_ptr(port).x - x)) <= 1 && int_abs(s16(port_ptr(port).y - y)) <= 1) {
            return port;
        }
    }
    return undefined;
}
export const FARTHEST_WATER = 4; // cells
/** In which cells a fleet can be at this place: beside a port, or in the open cell there, or in the nearest ones. */
function cells_at(place: Place): readonly Cell[] {
    const { sea, ports } = whole_chart(), here = cell_at(place), port = port_at(place);
    if (port !== undefined) {
        return ports.get(port)!;
    }
    for (let far = 0; far <= FARTHEST_WATER; far++) {
        const cells = cells_around(here, far).filter((cell) => sea.is_open(cell));
        if (cells.length > 0) {
            return cells;
        }
    }
    return [];
}

// ------------------------------------------------------------ a plan
/** A way over the chart, from the cell in which the fleet was. */
export interface Found {
    readonly way: SeaWay;
    /** So many cells at its end were added when the one whom the fleet follows had moved, since somebody has last looked for the whole way. */
    readonly added: u16;
}
/** What a captain has to find. Nothing in it changes while he is at work, whatever becomes of his fleet. */
export interface Plan extends Trip {
    readonly fleet: FleetId;
    /** What the fleet has to do, see Order, and which port or person that is about. */
    readonly mission: u8;
    readonly target: u8;
    /** Winds.all_steps for the fleet. */
    readonly steps: Uint16Array;
    /** What is left of the course to where the one whom it follows was before. */
    readonly old?: Found;
    /** Another captain has found this way before, see KnownWay. */
    readonly known?: SeaWay;
}
/** A way into a port, or to the water in front of it, that a captain has found. Others who are as good at it take it, too, from any place on it: most fleets sail again and again between the same ports. */
export interface KnownWay {
    readonly port: PortId;
    readonly level: u8;
    /** The same as a SeaWay, but quicker to copy for a snapshot. */
    readonly way: Uint32Array;
}
/** The rest of the first of these ways that leads over one of these cells, from there on. */
function known_from(ways: readonly KnownWay[], cells: readonly Cell[]): SeaWay | undefined {
    for (const { way } of ways) {
        const first = cells.find((cell) => way.includes(cell));
        if (first !== undefined) {
            return Array.from(way.subarray(way.indexOf(first)));
        }
    }
    return undefined;
}
const sails_after = ({ mission }: Pick<Plan, "mission">): boolean => mission >= Order.attack_merchants && mission !== Order.guard_port;
/** What others can learn from this plan. */
export function learned_from(plan: Plan, { way }: Found): KnownWay | undefined {
    const is_new = plan.port !== undefined && !plan.known && !sails_after(plan) && (is_livelier(plan.fleet) || is_free_pirate(plan.fleet));
    return is_new ? { port: plan.port, level: plan.level, way: Uint32Array.from(way) } : undefined;
}
/** How fast this fleet sails: a merchant with an escort beside him no faster than that. */
export function speeds_together(id: FleetId): TwoSpeeds {
    const escort = escort_beside(id), own = speeds_of(fleet_ptr(id)), other = escort === undefined ? undefined : speeds_of(fleet_ptr(escort));
    return other ? (heading, wind, current) => Math.min(own(heading, wind, current), other(heading, wind, current)) as s16 : own;
}
/** For this fleet, from where it is now to where it's going. `old`: see Plan; `ways`: that others know. */
export function plan_for(id: FleetId, old?: Found, ways: readonly KnownWay[] = []): Plan {
    const fleet = fleet_ptr(id), { mission, target, x, y, admiral } = fleet, to: Place = { x: destination(fleet).x, y: destination(fleet).y };
    const port = port_at(to), level = level_of_captain(id), here = cells_at({ x, y });
    const known = sails_after(fleet) ? undefined : known_from(ways.filter((one) => one.port === port && one.level === level), here);
    const start = known?.[0] ?? here[0] ?? cell_at({ x, y });
    return {
        fleet: id, mission, target, id: admiral, level, from: { x, y }, start, to, goals: cells_at(to),
        steps: new Winds(speeds_together(id)).all_steps(), ...(port !== undefined && { port }), ...(old && { old }), ...(known && { known }),
    };
}
/** How good the captain of this fleet is at it, 1 to 5. Merchants know their routes. */
export const level_of_captain = (id: FleetId): u8 => pilot_level(fleet_ptr(id).admiral, id < FLEET_PIRATE_FIRST && is_merchant(id) ? MERCHANTS_KNOW_MORE : 0);

/** Cells. When somebody whom a fleet follows is so near, it takes the shortest way, and when he has gone no farther than that, only the end of the course changes. */
const NEAR_BY: u16 = 40;

/** Making a plan takes as long as a search over so many cells. */
const MAKING = 5000;
/** Looks for the way. Undefined: there is none. */
export function* find_way(plan: Plan): InPieces<Found | undefined> {
    if (plan.known) {
        return { way: plan.known, added: 0 };
    }
    whole_sea().begins(MAKING);
    if (sails_after(plan)) {
        const found = yield* find_end(plan);
        if (found) {
            return found;
        }
    }
    const best = yield* plan_way(plan, whole_chart(), new Winds(plan.steps));
    return best && { way: [plan.start, ...best.way], added: 0 };
}

/**
 * The shortest way if he's near by, else the old course up to where it's best to leave it, and from there the shortest way to where he is now. The old course was planned for the wind, so an additional cell counts as much as
 * two of it. Undefined: he is too far away, or so much of the course would have been added that a new one could be much better.
 */
function* find_end({ start, goals, old }: Plan): InPieces<Found | undefined> {
    const { sea } = whole_chart(), distances = yield* sea.distances(goals, NEAR_BY), known = [start, ...(old?.way ?? [])];
    let [leaves, least]: [s32, u32] = [0, 0xFFFFFFFF];
    if (distances(start) === UNREACHED) {
        known.forEach((cell, i) => {
            const far = distances(cell), all = u32(i + mul16(2, far));
            if (far !== UNREACHED && all < least) {
                [leaves, least] = [s32(i), all];
            }
        });
        if (leaves === 0) {
            return undefined;
        }
    }
    const end = yield* sea.shortest(known[leaves]!, goals, NEAR_BY);
    if (!end) {
        return undefined;
    }
    const way = [...known.slice(leaves === 0 ? 0 : 1, leaves + 1), ...end], added = leaves === 0 ? 0 : u16(old!.added + end.length);
    return added > way.length >> 1 ? undefined : { way, added };
}
