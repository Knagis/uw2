// Option `navigator_routes`: how the hero's fleet follows the course that its navigator has set (sea/pilot.ts); the computer's fleets do it in the same way with `livelier_seas` (fleet_courses.ts). The course is a list of cells of our chart, kept beside the game's memory. In the saved game
// the fleet only has its destination and no route, so the DOS game looks for one of its own there; and so do we after loading, with a new course from where the fleet is then.
import { g } from "../../gen/globals.ts";
import type { PortId } from "../../gen/ids.ts";
import { ID_NONE, PORTS } from "../../gen/limits.ts";
import { CELL, CROSSINGS } from "../../gen/sea_cells.ts";
import { type Fleet, WorldPos } from "../../gen/types.ts";
import { int_abs } from "../../kl/math.ts";
import { KNOWS_WINDS } from "../../shared/rules.ts";
import { idiv16, imul16, type s32, s16, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";
import { uldiv } from "../../x86/longmath.ts";
import { port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { destination, goes_by_course, type Place, position, RouteFlag, set_place } from "../world/fleets.ts";
import { finds_sea_near_dest, flooded_distance, is_loaded, PART_WIDTH, sea_block_blocked, WaysFrom } from "../world/local_route.ts";
import { first_stretch, stretch_found } from "../world/navigation.ts";
import { type Cell, cell_at, place_of, type SeaWay, short_way, steps_to } from "../world/sea_ways.ts";
import { steers_on_course } from "./fleet_courses.ts";
import { pilot, pilot_level, plan_voyage } from "./pilot.ts";
import { hero_speeds, Winds } from "./usual_winds.ts";

/** The course of a fleet. */
export interface Course {
    /** Cells of the chart. */
    readonly way: SeaWay;
    /** So many of them are behind the fleet. */
    readonly passed: s32;
    /** For which of them it sails now, in the loaded piece of the sea. */
    readonly goal?: s32 | undefined;
    /** He goes by the wind: where the course turns, he does, too, although it would be nearer straight on. */
    readonly by_wind: boolean;
}
/** Of the hero's fleet. */
interface CourseToPort extends Course {
    readonly port: PortId;
}
class HeroCourse {
    #course: CourseToPort | undefined;

    public get course(): CourseToPort | undefined {
        return this.#course;
    }
    public set course(course: CourseToPort | undefined) {
        this.#course = course;
    }
    public save(): CourseToPort | null {
        return this.#course ?? null;
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: CourseToPort | null | undefined): void {
        this.#course = state ?? undefined;
    }
}
export const hero_course = new HeroCourse();

/** The hero's fleet sails to this port on this way. */
export function set_course(port: PortId, way: SeaWay): void {
    hero_course.course = { port, way, passed: 0, by_wind: pilot_level(pilot()) >= KNOWS_WINDS };
}
/** The navigator looks at his map again: from where the fleet is to the port that is its destination. */
function set_new_course(fleet: Fleet): CourseToPort | undefined {
    const { x, y } = destination(fleet), navigator = pilot();
    const port = Array.from({ length: PORTS.count }, (_, id): PortId => u8(id)).find((id) => port_ptr(id).x === x && port_ptr(id).y === y);
    const voyage = navigator === ID_NONE || port === undefined ? undefined : plan_voyage(navigator, port);
    if (!voyage) {
        return undefined;
    }
    set_course(port!, voyage.way);
    return hero_course.course;
}
/** The course to the fleet's destination, if there is one. */
function present_course(fleet: Fleet): CourseToPort | undefined {
    const { course } = hero_course, { x, y } = destination(fleet);
    return course && port_ptr(course.port).x === x && port_ptr(course.port).y === y ? course : undefined;
}

const STRAY = 8; // cells beside the course: a storm, or a battle
const AHEAD = 24; // cells: farther along the course the fleet can't be

export const distance = (one: Cell, other: Cell): s16 => {
    const [dx, dy] = steps_to(one, other);
    return Math.max(int_abs(dx), int_abs(dy)) as s16;
};
/** How many cells of the course are behind the fleet now; undefined: it isn't on it any more. */
export function cells_passed({ way, passed }: Course, here: Cell): s32 | undefined {
    let nearest = passed;
    for (let i = passed; i < Math.min(way.length, passed + AHEAD); i++) {
        if (distance(way[i]!, here) <= distance(way[nearest]!, here)) {
            nearest = i as s32;
        }
    }
    return way.length === 0 || distance(way[nearest]!, here) <= STRAY ? nearest : undefined;
}

const PLACES = 9;
/** Puts the middle of this cell into `out`, or another place of it where a fleet can be, but not `here`. Returns false if there is none. Outside of the loaded piece it's always the middle. */
export function place_in(cell: Cell, out: WorldPos, here: WorldPos): boolean {
    const { x, y } = place_of(cell);
    for (let i = 0; i < PLACES; i++) {
        const n = urem16(i + 4, PLACES);
        set_place(out, { x: u16(x + urem16(n, CELL)), y: u16(y + udiv16(n, CELL)) });
        if (!is_loaded(out)) {
            return true;
        }
        if ((out.x !== here.x || out.y !== here.y) && sea_block_blocked(s16(out.x), s16(out.y)) === 0) {
            return true;
        }
    }
    return false;
}

/** Could the fleet go straight from the cell number `from` of the course to the one number `to`, without losing the wind? */
function is_as_quick(winds: Winds, way: SeaWay, from: s32, to: s32): boolean {
    const SLACK = 50; // it may take 1/50 longer
    const straight = winds.straight(way[from]!, way[to]!), along = winds.all(way[from]!, way.slice(from + 1, to + 1));
    return straight <= u32(along + uldiv(along, SLACK));
}

/**
 * The cells of the course for which the fleet could sail next, the best first: the present one until it's there, because from a bit farther on the way to another one can go around the other side of an
 * island; then as far ahead as the loaded piece of the sea goes, then nearer ones.
 */
export function next_cells(course: Course, passed: s32, here: Cell, fleet_winds: Winds): Goal[] {
    const { way, by_wind, goal } = course, winds = by_wind ? fleet_winds : undefined;
    const keeps = goal !== undefined && goal > passed && is_loaded(place_of(way[goal]!));
    let last = keeps ? goal : passed;
    while (!keeps && last + 1 < way.length && is_well_inside(way[last + 1]!) && (!winds || last === passed || is_as_quick(winds, way, passed, (last + 1) as s32))) {
        last = (last + 1) as s32;
    }
    if (last === passed && last + 1 < way.length) {
        last = (last + 1) as s32; // near the edge of a part of the world it goes on cell by cell
    }
    const goals: Goal[] = [];
    let [cell, far]: [Cell, u16] = [here, 0];
    for (let i = passed; i <= last && i < way.length; i++) {
        const next = way[i]!, [dx, dy] = steps_to(cell, next);
        far = u16(far + CELL * (2 * Math.max(int_abs(dx), int_abs(dy)) + Math.min(int_abs(dx), int_abs(dy))));
        cell = next;
        if (next !== here) {
            goals.unshift({ index: i as s32, cell: next, far });
        }
    }
    return goals;
}
/** A cell of the course, and how far it is along the course, counted as in nav_local_flood. */
interface Goal {
    readonly index: s32;
    readonly cell: Cell;
    readonly far: u16;
}
const MARGIN = 2 * CELL; // tiles
/** Is this cell in the loaded piece of the sea, and not so near to its edge that the way there could be outside of it? */
export function is_well_inside(cell: Cell): boolean {
    const { x, y } = place_of(cell);
    return is_loaded({ x: u16(x - MARGIN), y: u16(y - MARGIN) }) && is_loaded({ x: u16(x + MARGIN), y: u16(y + MARGIN) });
}

export const IN_SIGHT: u16 = 48; // as nav_local_flood counts: 24 tiles, and so much of the sea on all sides of the fleet is always loaded
const BESIDE = 2; // tiles: where a fleet can enter a port
/** Is the port so near that the fleet could see it, if there is no land between them? */
export const is_near_port = (fleet: Fleet): boolean => {
    const to = destination(fleet), reach = s16((IN_SIGHT >> 1) + BESIDE);
    return is_loaded(to) && int_abs(s16(to.x - fleet.x)) <= reach && int_abs(s16(to.y - fleet.y)) <= reach;
};
/** The fleet sees the port and a short way to it: from now on it sails there without a course, as in the original. If the port is near, `way` is a place beside it afterwards. */
export function sees_port(fleet: Fleet, way: WorldPos, here: WorldPos): boolean {
    return is_near_port(fleet) && finds_sea_near_dest(way, fleet) && flooded_distance(here) <= IN_SIGHT;
}

/** Beside the port itself nobody goes by the course: a bit before it, the fleet sees the port, and only then it comes to its destination and not just to a place on its way. */
const is_beside = (one: Place, other: Place): boolean => int_abs(s16(one.x - other.x)) <= 2 && int_abs(s16(one.y - other.y)) <= 2;

/**
 * A fleet has come to its waypoint `way` and needs the next one. With the option that's for the hero's fleet the next one on the course of its navigator, with `livelier_seas` for the computer's the next one on
 * theirs. False: there is no course (without the options, for stories' fleets, near the port), and it goes on as in the original.
 */
export function sails_on_course(fleet: Fleet, way: WorldPos): boolean {
    if (goes_by_course(fleet)) {
        return steers_on_course(fleet, way);
    }
    const { route } = fleet, here = position(fleet);
    if (!opt.navigator_routes || fleet.p !== g.hero_fleet.p || route.flags & RouteFlag.to_dest) {
        return false;
    }
    if (sees_port(fleet, way, here)) {
        hero_course.course = undefined;
        route.flags = (route.flags & ~RouteFlag.needs_route) | RouteFlag.to_dest | RouteFlag.reaches_dest;
        return false;
    }
    for (const course of [present_course, set_new_course]) {
        const now = course(fleet), passed = now && cells_passed(now, cell_at(here));
        if (now === undefined || passed === undefined) {
            continue;
        }
        const ways = new WaysFrom(here);
        for (const { index, cell, far } of next_cells(now, passed, cell_at(here), new Winds(hero_speeds()))) {
            if (place_in(cell, way, here) && !is_beside(way, destination(fleet)) && comes_to(way, fleet, far, ways)) {
                hero_course.course = { ...now, passed, goal: index };
                route.flags |= RouteFlag.new_line;
                return true;
            }
        }
    }
    hero_course.course = undefined;
    return false;
}
/**
 * Looks for the first stretch of the way to this place, see nav_route_advance. False: there is no way in the loaded piece, or only a detour, because the course leaves it and comes back; `far`: how far it is
 * along the course. `ways`: the same for all places that come into question.
 */
export function comes_to(way: WorldPos, fleet: Fleet, far: u16, ways: WaysFrom): boolean {
    if (!is_loaded(way)) {
        return crosses_over(way, fleet);
    }
    const is_found = ways.leads_to(way, u16(far + (far >> 2) + 4 * CELL));
    if (is_found) {
        stretch_found(way, fleet);
    }
    return is_found;
}

/**
 * The next place is in another part of the world map, which isn't loaded: first to the edge of this one, in a row where there is sea on the other side, too, then straight over it. In the original the
 * fleet goes for any row there and is stuck if that is land.
 */
function crosses_over(way: WorldPos, fleet: Fleet): boolean {
    const here = position(fleet), part = idiv16(s16(here.x), PART_WIDTH), goes_east = steps_to(cell_at(here), cell_at(way))[0] > 0;
    const edge = u16(imul16(part, PART_WIDTH) + (goes_east ? PART_WIDTH - 2 : 0));
    const rows = CROSSINGS[goes_east ? urem16(part + 1, CROSSINGS.length) : part]!;
    const nearest = (y: u16): u16 => rows.map(([first, last]) => Math.min(Math.max(y, first), last) as u16).reduce((one, other) => (int_abs(s16(other - y)) < int_abs(s16(one - y)) ? other : one));
    if (here.x === edge && nearest(here.y) === here.y) {
        set_place(way, { x: u16(goes_east ? edge + 2 : edge - 2), y: here.y });
        return true;
    }
    set_place(way, { x: edge, y: nearest(way.y) });
    return is_loaded(way) && first_stretch(way, fleet) !== 0;
}

// ------------------------------------------------------------ when the original finds no way
const FARTHEST = 120; // cells: farther apart no two navigation points are

/**
 * Option `auto_sail_stuck`: no way through the loaded piece leads to where the fleet wants to go (`goal`), because it goes around land that is only partly in it. Looks for the way on our chart and goes
 * along it as far as the piece reaches. False: there is none either.
 */
export function goes_around(fleet: Fleet, way: WorldPos, goal: Place): boolean {
    const here = position(fleet), course = short_way(cell_at(here), cells_around(goal), FARTHEST) ?? [];
    const leaves = course.findIndex((cell) => !is_well_inside(cell));
    return course.slice(0, leaves === -1 ? course.length : Math.max(leaves, 1)).reverse().some((cell) => place_in(cell, way, here) && is_loaded(way) && first_stretch(way, fleet) !== 0);
}
/** The cells in which a fleet is at this place, or beside it if that is a port. */
const cells_around = ({ x, y }: Place): Cell[] => {
    const REACH = 2, places = [[0, 0], [0, -REACH], [0, REACH], [REACH, 0], [-REACH, 0]] as const;
    return [...new Set(places.map(([dx, dy]) => cell_at({ x: u16(x + dx), y: u16(y + dy) })))];
};
