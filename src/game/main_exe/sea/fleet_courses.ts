// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): the computer's fleets sail, each along a course of its own. Out of the hero's sight a fleet goes along the cells of our chart, once a day as far as
// it gets in the usual wind; in the loaded piece of the sea it steers from place to place on its course, in every step of the time (nav_route_advance). In the original it jumps from one navigation point to the
// next, one each day, whatever ship and wind.
//
// The courses are kept beside the game's memory. In a saved game a fleet has only its destination and no points, so the DOS game looks for a way of its own there; after loading, the captains plan anew.
import { g } from "../../gen/globals.ts";
import type { FleetId } from "../../gen/ids.ts";
import { type Fleet, WorldPos } from "../../gen/types.ts";
import { withBuffer } from "../../machine/stack.ts";
import { KNOWS_WINDS } from "../../shared/rules.ts";
import { s16, s32, u16, type u8 } from "../../x86/int.ts";
import { fleet_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { comes_to_destination, follow, jump_on } from "../world/fleet_day.ts";
import { is_beside_merchant, joins_merchant, takes_escort_along } from "../world/escorts.ts";
import { destination, FleetFlag, forget_route, goes_by_course, id_of, Order, type Place, position, RouteFlag, sails_to_port, set_place, tiles_apart } from "../world/fleets.ts";
import { npc_arrive_port } from "../world/in_port.ts";
import { patrols } from "../world/nation_fleets.ts";
import { is_loaded, nav_local_flood, sea_block_blocked, WaysFrom } from "../world/local_route.ts";
import { nav_at_target, nav_route_state } from "../world/navigation.ts";
import { type Cell, cell_at, cells_around, heading_to, place_of, type SeaWay, water_in, whole_sea } from "../world/sea_ways.ts";
import { cells_passed, comes_to, type Course, distance, IN_SIGHT, is_near_port, is_well_inside, next_cells, place_in, sees_port } from "./course.ts";
import { FARTHEST_WATER, find_way, type Found, type KnownWay, learned_from, open_charts, type Plan, plan_for, port_at, speeds_together } from "./fleet_plans.ts";
import { PARTS_OF_A_TICK, Winds } from "./usual_winds.ts";

const DAY = 72; // steps

/** The course of a fleet; its way begins with the cell where it was planned. */
interface FleetCourse extends Course, Found {
    /** For what: with another order it doesn't count any more. */
    readonly mission: u8;
    readonly target: u8;
    /** Where it leads. If the fleet follows somebody, he may be somewhere else by now. */
    readonly to: Place;
    /** What is left of its time, in the units of Winds.step: too little to get to the next cell. */
    readonly left: u16;
}
/** Somebody needs a course. */
interface Waiting {
    readonly fleet: FleetId;
    /** The fleet has its day still before it and sails as soon as it can. */
    readonly sails: boolean;
}
interface State {
    readonly courses: readonly (readonly [FleetId, FleetCourse])[];
    readonly waiting: readonly Waiting[];
    /** The one at which a captain works now, and how many pieces are done. */
    readonly plan: Plan | null;
    readonly pieces: s32;
    readonly known: readonly KnownWay[];
}

/**
 * So many pieces of plans (see InPieces) at most are done in a step of the time: at sea there are up to 240 of them in a second, at 4x speed, and a slow computer needs 2 ms for one piece. Usually it's one; more only while many
 * captains are waiting, as after loading a game, when all of them need a new course.
 */
const MOST_PIECES = 3;
const pieces_for = (waiting: number): number => Math.min(1 + (waiting >> 2), MOST_PIECES);
/** So many ways into ports the captains know from each other. */
const MOST_KNOWN = 200;

class FleetCourses {
    #courses = new Map<FleetId, FleetCourse>();
    #waiting: readonly Waiting[] = [];
    #plan: Plan | undefined;
    #pieces: s32 = 0;
    /** The one that was found last is the last one. */
    #known: readonly KnownWay[] = [];
    /** The work itself. After a snapshot it's done again up to the same piece, always with the same result. */
    #work: ReturnType<typeof find_way> | undefined;

    /** The one that this fleet has for what it has to do now. */
    public of(id: FleetId): FleetCourse | undefined {
        const course = this.#courses.get(id), { mission, target } = fleet_ptr(id);
        return course && (course.mission !== mission || course.target !== target) ? undefined : course;
    }
    public set(id: FleetId, course: FleetCourse): void {
        this.#courses.set(id, course);
    }
    public drop(id: FleetId): void {
        this.#courses.delete(id);
    }

    /** The captain of this fleet has to plan. */
    public plans(id: FleetId, sails: boolean): void {
        const before = this.#waiting.find(({ fleet }) => fleet === id);
        if (!before || (sails && !before.sails)) {
            this.#waiting = [...this.#waiting.filter((one) => one !== before), { fleet: id, sails }];
        }
    }
    /** A step of the time: some pieces of a plan. */
    public passes(): void {
        const pieces = pieces_for(this.#waiting.length);
        for (let n = 0; n < pieces && this.#waiting.length > 0; n++) {
            this.#plan ??= this.#next();
            if (this.#plan) {
                this.#goes_on(this.#plan);
            }
        }
    }
    #goes_on(plan: Plan): void {
        if (!this.#work) {
            this.#work = find_way(plan);
            for (let piece = 0; piece < this.#pieces; piece++) {
                this.#work.next();
            }
        }
        const { done, value } = this.#work.next();
        this.#pieces++;
        if (done) {
            const sails = this.#waiting.find(({ fleet }) => fleet === plan.fleet)!.sails;
            this.#waiting = this.#waiting.filter(({ fleet }) => fleet !== plan.fleet);
            this.#stops();
            const learned = value && learned_from(plan, value as Found);
            if (learned) {
                this.#known = [...this.#known, learned].slice(-MOST_KNOWN);
            }
            has_planned(plan, value as Found | undefined, sails);
        }
    }
    #stops(): void {
        [this.#plan, this.#work, this.#pieces] = [undefined, undefined, 0];
    }
    /** Who comes first: those near the hero, who stand still meanwhile, then who hasn't far to go, because his plan is soon ready. */
    #next(): Plan | undefined {
        this.#waiting = this.#waiting.filter(({ fleet }) => is_at_sea(fleet_ptr(fleet)));
        const [one] = this.#waiting.toSorted((a, b) => still_to_go(a) - still_to_go(b));
        if (!one) {
            return undefined;
        }
        const course = this.of(one.fleet), way = course && way_from(course, fleet_ptr(one.fleet));
        return plan_for(one.fleet, course && way && { way, added: course.added }, this.#known);
    }

    /** Another game, new or loaded, or the option is off. */
    public forget(): void {
        this.#courses = new Map();
        this.#waiting = [];
        this.#known = [];
        this.#stops();
        if (opt.livelier_seas) {
            open_charts();
        }
    }
    public save(): State {
        return { courses: [...this.#courses], waiting: this.#waiting, plan: this.#plan ?? null, pieces: this.#pieces, known: this.#known };
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: State | undefined): void {
        this.#stops();
        this.#courses = new Map(state?.courses);
        this.#waiting = state?.waiting ?? [];
        this.#known = state?.known ?? [];
        this.#plan = state?.plan ?? undefined;
        this.#pieces = state?.pieces ?? 0;
        if (opt.livelier_seas) {
            open_charts();
        }
    }
}
export const fleet_courses = new FleetCourses();

/** Is this fleet at sea, and one that sails along a course? An escort beside its merchant has none. */
const is_at_sea = (fleet: Fleet): boolean => goes_by_course(fleet) && (fleet.flags & (FleetFlag.active | FleetFlag.in_port)) === FleetFlag.active && !is_beside_merchant(id_of(fleet));
/** Tiles to its destination as if there were no land, or less than any if it's in the loaded piece of the sea. */
const still_to_go = ({ fleet: id }: Waiting): number => {
    const fleet = fleet_ptr(id);
    return is_loaded(fleet) ? -1 : tiles_apart(fleet, destination(fleet));
};
/** What is before the fleet; undefined: it isn't on its course any more. */
function way_from(course: FleetCourse, fleet: Fleet): SeaWay | undefined {
    const passed = cells_passed(course, cell_at(fleet));
    return passed === undefined ? undefined : course.way.slice(passed);
}
const leads_to = ({ to }: FleetCourse, { x, y }: Place): boolean => to.x === x && to.y === y;

/** A captain has finished his plan. */
function has_planned(plan: Plan, found: Found | undefined, sails: boolean): void {
    const id = plan.fleet, fleet = fleet_ptr(id);
    if (!is_at_sea(fleet)) {
        return;
    }
    const { mission, target, to } = plan;
    if (fleet.mission !== mission || fleet.target !== target) {
        fleet_courses.plans(id, sails); // he has got another order meanwhile
        return;
    }
    fleet_courses.set(id, { ...(found ?? NO_WAY), mission, target, to, passed: 0, by_wind: plan.level >= KNOWS_WINDS, left: fleet_courses.of(id)?.left ?? 0 });
    if (sails) {
        g.fleet_skip = id;
        takes_escort_along(id, () => sails_unseen(fleet));
    }
}
/** There is none over our chart, which shouldn't happen: the fleet goes over the navigation points, as in the original, until it gets another destination. */
const NO_WAY: Found = { way: [], added: 0 };
const has_no_way = ({ way }: FleetCourse): boolean => way.length === 0;

// ------------------------------------------------------------ out of sight
/**
 * The day of the fleet g.fleet_skip at sea, out of the hero's sight: as far along its course as it gets in the usual wind and the current there, but only up to the edge of the loaded piece of the sea; from there it
 * steers by itself. If it has no course, it sails as soon as its captain has planned one.
 */
export function sails_unseen(fleet: Fleet): void {
    const id = g.fleet_skip, course = fleet_courses.of(id), here = cell_at(fleet);
    if (is_loaded(fleet)) {
        return; // it has just left a port that the hero can see
    }
    const is_known = course !== undefined && leads_to(course, destination(fleet));
    if (course && has_no_way(course) && is_known) {
        if (nav_route_state(fleet) !== 0) {
            jump_on(fleet);
        }
        return;
    }
    const passed = course && !has_no_way(course) ? cells_passed(course, here) : undefined;
    if (!course || passed === undefined || distance(course.way[passed]!, here) > FARTHEST_WATER) {
        fleet_courses.drop(id);
        fleet_courses.plans(id, true);
        return;
    }
    if (!is_known) { // it follows somebody, and until it has a new course it sails to where he was
        const is_there = passed + 1 === course.way.length;
        fleet_courses.plans(id, is_there);
        if (is_there) {
            return;
        }
    }
    sails_along(id, fleet, course, passed);
}

function sails_along(id: FleetId, fleet: Fleet, course: FleetCourse, from: s32): void {
    const { way } = course, winds = new Winds(speeds_together(id));
    let [passed, left] = [from, u16(course.left + DAY * PARTS_OF_A_TICK)];
    forget_route(fleet);
    fleet.flags &= ~FleetFlag.arrived;
    while (passed + 1 < way.length) {
        const [cell, next] = [way[passed]!, way[passed + 1]!], heading = heading_to(cell, next), time = winds.step(cell, heading);
        if (time > left) {
            break;
        }
        if (is_loaded(place_of(next))) {
            [passed, left] = [comes_into_sight(fleet, way, passed), 0];
            break;
        }
        [passed, left] = [s32(passed + 1), u16(left - time)];
        fleet.heading = heading;
        set_place(position(fleet), water_in(next));
    }
    const is_there = passed + 1 === way.length;
    fleet_courses.set(id, { ...course, passed, goal: undefined, left: is_there ? 0 : left });
    if (is_there && !is_loaded(fleet)) {
        comes_to_destination(fleet);
        if (fleet.flags & FleetFlag.in_port) {
            fleet_courses.drop(id);
        }
    }
}

const EDGE = 4; // cells
/** Puts the fleet into this cell of the loaded piece, best where our chart has water; false: it can't be there. At the edge of the piece the coast isn't exact: water can look like land there, and land like water. */
function puts_into(cell: Cell, fleet: Fleet): boolean {
    const { x, y } = water_in(cell), here = position(fleet);
    if (is_loaded({ x, y }) && whole_sea().is_open(cell) && sea_block_blocked(s16(x), s16(y)) === 0) {
        set_place(here, { x, y });
        return true;
    }
    return withBuffer(WorldPos.size, (p) => {
        const water = new WorldPos(p), is_free = is_loaded(place_of(cell)) && place_in(cell, water, here);
        if (is_free) {
            set_place(here, water);
        }
        return is_free;
    });
}
/** The fleet is at the edge of the loaded piece now, in the first cell where it can be. Returns how many cells are behind it; if there is no water, it stays where it was. */
function comes_into_sight(fleet: Fleet, way: SeaWay, passed: s32): s32 {
    for (let i = s32(passed + 1), left = EDGE; left > 0 && i < way.length && is_loaded(place_of(way[i]!)); i++, left--) {
        if (puts_into(way[i]!, fleet)) {
            return i;
        }
    }
    return passed;
}

// ------------------------------------------------------------ in the loaded piece of the sea
/**
 * The fleet has come to its waypoint `way` and needs the next one, see nav_route_advance: the next place on its course. False: as in the original, it sails straight for its destination, because it can see that, or it has
 * no way over our chart. If it has to stay where it is, that is its waypoint. Who follows somebody that is in a port waits in the water beside it, and so does a patrol.
 */
export function steers_on_course(fleet: Fleet, way: WorldPos): boolean {
    const { route } = fleet, id = id_of(fleet), here = position(fleet), course = fleet_courses.of(id);
    const is_patrol = patrols(id), waits = is_patrol || (!sails_to_port(fleet) && port_at(destination(fleet)) !== undefined);
    if (!waits && sees_destination(fleet, way, here)) {
        route.flags = (route.flags & ~RouteFlag.needs_route) | RouteFlag.to_dest | RouteFlag.reaches_dest;
        return false;
    }
    if (!course || !leads_to(course, destination(fleet))) {
        fleet_courses.plans(id, false);
    } else if (has_no_way(course)) {
        forget_route(fleet);
        return false;
    }
    sails_to_waypoint(fleet);
    if (waits && is_near_port(fleet)) {
        const sees = sees_port(fleet, way, here);
        if (nav_at_target(way, here) !== 0) {
            if (!is_patrol) {
                follow(fleet);
                joins_merchant(id, false);
            }
            stays_here(fleet, way);
            return true;
        }
        if (sees && comes_to(way, fleet, IN_SIGHT, new WaysFrom(here))) {
            return true;
        }
    }
    const passed = course && !has_no_way(course) ? cells_passed(course, cell_at(here)) : undefined;
    if (!course || passed === undefined) {
        fleet_courses.drop(id);
        fleet_courses.plans(id, false);
        stays_here(fleet, way);
        return true;
    }
    if (passed + 1 === course.way.length) {
        ends_near(fleet);
        stays_here(fleet, way);
        return true;
    }
    const ways = new WaysFrom(here);
    for (const { index, cell, far } of next_cells(course, passed, cell_at(here), new Winds(speeds_together(id)))) {
        if (is_loaded(place_of(cell)) && place_in(cell, way, here) && comes_to(way, fleet, far, ways)) {
            fleet_courses.set(id, { ...course, passed, goal: index, left: 0 });
            return true;
        }
    }
    return leaves_sight(id, fleet, course, passed, way);
}

/** From now on it sails from place to place, and asks for the next one when it is there. */
function sails_to_waypoint(fleet: Fleet): void {
    fleet.route.slot = 0;
    fleet.route.flags = RouteFlag.needs_route | RouteFlag.to_waypoint | RouteFlag.new_line;
    fleet.flags &= ~FleetFlag.arrived;
}
function stays_here(fleet: Fleet, way: WorldPos): void {
    set_place(way, position(fleet));
    if ((fleet.flags & FleetFlag.in_port) === 0) {
        sails_to_waypoint(fleet);
    }
}

/** Can it sail straight for its destination, or for the water beside the port? */
function sees_destination(fleet: Fleet, way: WorldPos, here: WorldPos): boolean {
    return sails_to_port(fleet) ? sees_port(fleet, way, here) : is_loaded(destination(fleet)) && nav_local_flood(destination(fleet), here) !== 0;
}
/** The course ends here, but the fleet doesn't see its destination: the port is behind the edge of the loaded piece, or somebody whom it follows is in a port or has sailed on. */
function ends_near(fleet: Fleet): void {
    if (sails_to_port(fleet)) {
        npc_arrive_port(fleet);
    } else if (fleet.mission !== Order.attack_merchants) {
        follow(fleet);
    }
}
/**
 * There is no way through the loaded piece to the next cells of the course. That's so at its edge: they are outside of it, and from there on the fleet sails unseen; or the way there leads around something outside. So it is
 * at once in the first one that it can be in; the hero can't see that far. False: it isn't at the edge.
 */
function leaves_sight(id: FleetId, fleet: Fleet, course: FleetCourse, passed: s32, way: WorldPos): boolean {
    const here = position(fleet);
    for (let i = s32(passed + 1), left = 2 * EDGE; left > 0 && i < course.way.length; i++, left--) {
        const cell = course.way[i]!, is_out = !is_loaded(place_of(cell));
        if (is_out || (!is_well_inside(cell) && !is_well_inside(cell_at(here)) && place_in(cell, way, here))) {
            set_place(here, is_out ? water_in(cell) : way);
            set_place(way, here);
            fleet_courses.set(id, { ...course, passed: i, goal: undefined, left: 0 });
            return true;
        }
    }
    forget_route(fleet);
    return false;
}

/** Another piece of the sea has been loaded, and the fleet is on land there, because it was in a port or the coast isn't exact at the edge: it goes to the nearest water, best in a cell of our chart. */
export function gets_off_land(fleet: Fleet): void {
    const here = cell_at(fleet), near = [0, 1, 2, 3].flatMap((far) => cells_around(here, u16(far)));
    for (const cells of [near.filter((cell) => whole_sea().is_open(cell)), near]) {
        if (cells.some((cell) => puts_into(cell, fleet))) {
            return;
        }
    }
}
