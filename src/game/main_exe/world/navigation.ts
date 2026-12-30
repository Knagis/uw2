// How fleets find their way across the world: over the navigation points, a net of 622 places at sea (sea.md section 5; JohanLi's
// fleet-navigation.md). A fleet remembers the next four points of its route. Near the hero, in the loaded piece of the map, it looks for a way around
// the coasts in between (local_route.ts).
import { g } from "../../gen/globals.ts";
import type { NavNodeId } from "../../gen/ids.ts";
import type { Fleet, WorldPos } from "../../gen/types.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { int_abs } from "../../kl/math.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, imul16, irem16, s16, u16, u32, u8 } from "../../x86/int.ts";
import { destination, goes_by_course, Order, type Place, position, RouteFlag, set_place, waypoint } from "./fleets.ts";
import { opt } from "../options.ts";
import { goes_around, sails_on_course } from "../sea/course.ts";
import type { InPieces } from "./sea_ways.ts";
import {
    is_free, is_loaded, LAST_PLACE, nav_local_waypoint, PART_WIDTH, sea_block_blocked, sea_find_sea_near_dest, sea_in_loaded_window, shortens, WINDOW, window_left, WORLD_HEIGHT, WORLD_WIDTH,
} from "./local_route.ts";

const HALF_WORLD = WORLD_WIDTH >> 1;
const LINKS = 4; // of a navigation point
const NO_LINK: NavNodeId = 0xFFFF;
const CHARTED = 0x8000; // nav_node_t.x: the hero has been there. In the number of a point from nav_nearest_node: exactly there
const NODE_SIZE = 16;

/**
 * The navigation points. They are in a memory block of their own, so NavNode, which looks at DGROUP, can't show them. This is a copy of it, because a
 * search looks at hundreds of them.
 */
class Nodes {
    readonly #words: Uint16Array;

    public constructor() {
        this.#words = new Uint16Array(ram.readCopy(mem_get_seg(g.nav_graph_handle) << 4, u16(g.nav_node_count * NODE_SIZE)).buffer);
    }
    /** The n-th word of a point. */
    #word(id: NavNodeId, n: number): u16 {
        return this.#words[(id << 3) + n] as u16;
    }
    public x(id: NavNodeId): u16 {
        return u16(this.#word(id, 0) & ~CHARTED);
    }
    public y(id: NavNodeId): u16 {
        return this.#word(id, 1);
    }
    public is_charted(id: NavNodeId): boolean {
        return (this.#word(id, 0) & CHARTED) !== 0;
    }
    /** A point beside this one, or NO_LINK. i = 4: what comes behind them, as in the original. */
    public link(id: NavNodeId, i: number): NavNodeId {
        return this.#word(id, 2 + i);
    }
    /** How far that one is. */
    public cost(id: NavNodeId, i: number): u8 {
        const two = this.#word(id, 6 + (i >> 1));
        return u8(i & 1 ? two >> 8 : two);
    }
}

/** 1 if these are the same place. @addr 1E5F:4CE6 */
export function nav_at_target(target: WorldPos, pos: WorldPos): s16 {
    return target.x === pos.x && target.y === pos.y ? 1 : 0;
}

/**
 * The navigation point nearest to a place, as the crow flies; of two that are as near, the one with the larger number. + 8000h: the place is exactly
 * there.
 * @addr 1E5F:4D49
 */
export function nav_nearest_node(pos: WorldPos): u16 {
    return nearest_node(pos);
}
function nearest_node({ x, y }: Place): u16 {
    const nodes = new Nodes();
    let [nearest, least]: [u16, u32] = [0xFFFF, 0xFFFFFFFF];
    for (let n = 1; n <= g.nav_node_count && least !== 0; n++) {
        const id: NavNodeId = u16(g.nav_node_count - n);
        let dx = s16(nodes.x(id) - x);
        if (dx > HALF_WORLD) {
            dx = s16(dx - WORLD_WIDTH);
        } else if (dx < -HALF_WORLD) {
            dx = s16(dx + WORLD_WIDTH);
        }
        const dy = s16(nodes.y(id) - y);
        const distance = u32(imul16(dx, dx) + imul16(dy, dy));
        if (distance < least) {
            [nearest, least] = [id, distance];
        }
    }
    return nearest | (least === 0 ? CHARTED : 0);
}

// ------------------------------------------------------------ the route
/** A navigation point that the search has come to. */
interface Found {
    readonly id: NavNodeId;
    /** How far it is from the destination. */
    distance: s16;
    /** Links that were looked at from here or from the other side: 8 = the first, 4, 2, 1. */
    links: u8;
}

const link_bit = (i: number): u8 => 8 >> i as u8;

/** Which link of `from` leads to the point `to`. The net is made so that there always is one. */
function link_to(nodes: Nodes, from: NavNodeId, to: NavNodeId): u8 {
    let i = 0;
    while (nodes.link(from, i) !== to) {
        i++;
    }
    return link_bit(i);
}

/** What the search has found, by the number of the point. */
type AllFound = (Found | undefined)[];

/**
 * Looks for a way from the navigation point `goal` to `start`, backwards. The points are asked in the order in which they were found, not the nearest
 * first, so the way isn't always the shortest. `may_use`: only over those.
 */
function search(nodes: Nodes, goal: NavNodeId, start: NavNodeId, may_use: (id: NavNodeId) => boolean): AllFound {
    const queue: Found[] = [{ id: goal, distance: 0, links: 0 }];
    const found: AllFound = [];
    found[goal] = queue[0];
    for (let n = 0; n < queue.length && !found[start]; n++) {
        const here = queue[n]!;
        for (let i = 0; i < LINKS && !found[start]; i++) {
            const id = nodes.link(here.id, i);
            if (here.links & link_bit(i) || id === NO_LINK || !may_use(id)) {
                continue;
            }
            const distance = s16(nodes.cost(here.id, i) + here.distance);
            here.links |= link_bit(i);
            const back = link_to(nodes, id, here.id);
            const known = found[id];
            if (!known) {
                found[id] = { id, distance, links: back };
                queue.push(found[id]);
            } else {
                known.links |= back;
                known.distance = Math.min(known.distance, distance) as s16;
            }
        }
    }
    return found;
}

/**
 * The next navigation point from `id` to the destination. If there is no way (only for the hero, who can't sail where he hasn't been), the original
 * reads what is in front of its list, which is the first navigation point, and takes what stands behind the links of that one for the number of the
 * next.
 */
function next_node(nodes: Nodes, id: NavNodeId, found: AllFound): NavNodeId {
    const here = found[id];
    if (!here) {
        return nodes.link(0, LINKS);
    }
    let i = 0;
    while (i < LINKS && !((here.links & link_bit(i)) !== 0 && s16(nodes.cost(id, i) + found[nodes.link(id, i)]!.distance) === here.distance)) {
        i++;
    }
    return nodes.link(id, i);
}

const WAYPOINTS = 4; // fleet_route_t.node
const FILLED = 0xF0; // fleet_route_t.slot

/**
 * The fleet needs a route: plans the next four navigation points on the way to its destination. If it is at the one nearest to the destination, it
 * sails straight there from now on. Returns 1; only with option `auto_sail_no_way` 0 if there is no way.
 * @addr 1E5F:4E28
 */
export function nav_build_route(fleet: Fleet): s16 {
    const { route } = fleet;
    const nearest = nav_nearest_node(position(fleet));
    const start = u16(nearest & ~CHARTED);
    const goal = u16(nav_nearest_node(destination(fleet)) & ~CHARTED);
    const is_there = (nearest & CHARTED) !== 0;
    if (is_there && start === goal) {
        route.flags |= RouteFlag.to_dest | RouteFlag.reaches_dest;
        return 1;
    }

    const nodes = new Nodes();
    const is_hero = fleet.p === g.hero_fleet.p;
    const found = search(nodes, goal, start, (id) => !is_hero || nodes.is_charted(id)); // the hero only over those where he has been
    if (opt.auto_sail_no_way && !found[start]) {
        return 0;
    }
    const way: NavNodeId[] = is_there ? [] : [start];
    for (let id = start; id !== goal && way.length < WAYPOINTS; ) {
        id = next_node(nodes, id, found);
        way.push(id);
    }

    let slot = u16(route.slot & 7);
    while (route.slot & g.nav_slot_bits(slot)) {
        slot = u16((slot + 1) & 3);
    }
    for (const id of way) {
        if ((route.slot & FILLED) === FILLED) {
            break;
        }
        route.slot |= u8(g.nav_slot_bits(slot));
        route.set_node(slot, id);
        if (id === goal) {
            route.flags |= RouteFlag.reaches_dest;
            break;
        }
        slot = u16((slot + 1) & 3);
    }
    route.flags &= ~RouteFlag.needs_route;
    return 1;
}

/**
 * The navigation points over which nav_build_route takes a fleet from one place to another, all of them, but only those for which `may_use` says yes; `is_charted`: the hero has been there. Undefined: there is
 * no way. For options `navigator_routes` and `livelier_seas`, see sea/pilot.ts.
 */
export function* nodes_between(from: Place, to: Place, may_use: (place: Place, is_charted: boolean) => boolean): InPieces<Place[] | undefined> {
    const nodes = new Nodes();
    const place_of = (id: NavNodeId): Place => ({ x: nodes.x(id), y: nodes.y(id) });
    const [start, goal] = [from, to].map((place) => u16(nearest_node(place) & ~CHARTED)) as [NavNodeId, NavNodeId];
    const way: NavNodeId[] = [start];
    for (let from_here = start; from_here !== goal; from_here = way.at(-1)!) {
        const found = search(nodes, goal, from_here, (id) => may_use(place_of(id), nodes.is_charted(id)));
        if (!found[from_here]) {
            return undefined;
        }
        for (let id = from_here, n = 0; id !== goal && n < WAYPOINTS; n++) { // so many at a time, as there
            id = next_node(nodes, id, found);
            way.push(id);
        }
        yield;
    }
    return way.map(place_of);
}

/** Where the navigation point is that the fleet is sailing for. */
export function next_waypoint(fleet: Fleet): Place {
    const { route } = fleet;
    const [seg, at] = [mem_get_seg(g.nav_graph_handle), u16(route.node(u16(route.slot & 7)) * NODE_SIZE)];
    return { x: u16(ram.rd16(seg, at) & ~CHARTED), y: ram.rd16(seg, at + 2) };
}

/** Where the fleet wants to go: to its navigation point, or at last to the destination itself. */
export const far_goal = (fleet: Fleet): Place => (fleet.route.flags & RouteFlag.to_dest ? destination(fleet) : next_waypoint(fleet));

/** Where the fleet sails for now: the same, or first to the waypoint around something. */
export const next_goal = (fleet: Fleet): Place => (fleet.route.flags & RouteFlag.to_waypoint ? waypoint(fleet) : far_goal(fleet));

/**
 * The fleet stands at the edge of the loaded piece and wants to leave it: the nearest place on the way there is the one where it is. In the original it
 * sails to the upper left corner then, where it's stuck. With option `waypoint_corner` it jumps to its goal, like the fleets out of sight.
 */
export const wants_out = (fleet: Fleet): boolean => opt.waypoint_corner && !goes_by_course(fleet) && (fleet.route.flags & RouteFlag.to_waypoint) !== 0
    && nav_at_target(waypoint(fleet), position(fleet)) !== 0 && !is_loaded(far_goal(fleet));

/** If the fleet has come to its navigation point, the next one is its goal now. After the last one it needs a new route. */
function pass_node(fleet: Fleet): void {
    const { route } = fleet;
    const node = next_waypoint(fleet);
    if (node.x !== fleet.x || node.y !== fleet.y) {
        return;
    }
    const slot = route.slot & 7;
    route.slot = (route.slot & ~g.nav_slot_bits(u16(slot)) & 0xF8) | ((slot + 1) & 3);
    route.flags |= RouteFlag.new_line;
    if ((route.slot & FILLED) === 0) {
        route.flags |= RouteFlag.needs_route;
    }
}

/** The fleet's route is finished: either it can sail to the destination now, or it plans the next part. Returns 0 if there is none, see nav_build_route. */
function continue_route(fleet: Fleet): s16 {
    const { route } = fleet;
    if (route.flags & RouteFlag.reaches_dest) {
        route.flags |= RouteFlag.to_dest;
        return 1;
    }
    return nav_build_route(fleet);
}

// ------------------------------------------------------------ in the loaded piece of the map
/**
 * Where the fleet wants to go: to its navigation point, or at last to the destination. If that is a port, on land, the fleet gets the water beside it
 * as its new destination. Puts the place into `out`; returns 1 if it's in the loaded piece.
 * @addr 1E5F:59C8
 */
export function nav_select_node_or_endpoint(out: WorldPos, fleet: Fleet): s16 {
    if (fleet.route.flags & RouteFlag.to_dest) {
        const dest = destination(fleet);
        const goes_to_port = fleet.mission <= Order.lie_in_wait || fleet.mission === Order.guard_port;
        if (goes_to_port && sea_in_loaded_window(dest) !== 0 && sea_block_blocked(s16(dest.x), s16(dest.y)) !== 0) {
            sea_find_sea_near_dest(out, fleet);
            set_place(dest, out);
        }
        set_place(out, dest);
    } else {
        set_place(out, next_waypoint(fleet));
    }
    return sea_in_loaded_window(out);
}

/** `x` beside `beside`, if the edge of the world map is between them: below 0 or above its width. */
function unwrap_x(x: s16, beside: s16): s16 {
    const [first_part, last_part] = [PART_WIDTH, 2 * PART_WIDTH];
    if (beside < first_part && x >= last_part) {
        return s16(x - WORLD_WIDTH);
    }
    return beside >= last_part && x < first_part ? s16(x + WORLD_WIDTH) : x;
}

/**
 * How far to go in one direction while going `by` in the other: `by * rise / run`. The product is cut to 16 bits, so far away places come out
 * anywhere.
 */
export const along_line = (by: s16, rise: s16, run: s16): s16 => idiv16(s16(imul16(rise, by)), run);

/** The place in the loaded piece nearest to n, in x or in y; `first`: where it begins. */
export function nearest_in_window(n: s16, first: s16): s16 {
    return n < first ? first : n >= s16(first + WINDOW) ? s16(first + LAST_PLACE) : n;
}

/** Moves a target outside of the loaded piece to its edge, on the line to the fleet. Returns 1 if it's inside then. @addr 1E5F:5A6C */
export function nav_clip_target_to_area(target: WorldPos, fleet: WorldPos): s16 {
    const [fleet_x, fleet_y] = [s16(fleet.x), s16(fleet.y)];
    let [x, y] = [unwrap_x(s16(target.x), fleet_x), s16(target.y)];
    const edge_x = nearest_in_window(x, window_left());
    if (edge_x !== x) {
        y = s16(y + along_line(s16(edge_x - x), s16(fleet_y - y), s16(fleet_x - x)));
        x = edge_x;
    }
    const edge_y = nearest_in_window(y, s16(g.window_y));
    if (edge_y !== y) {
        x = s16(x + along_line(s16(edge_y - y), s16(fleet_x - x), s16(fleet_y - y)));
        y = edge_y;
    }
    [target.x, target.y] = [u16(x), u16(y)];
    return sea_in_loaded_window(target);
}

const LAST_COLUMN = PART_WIDTH - 2, LAST_ROW = WORLD_HEIGHT - 2; // where a fleet of 2 x 2 cells can be

/**
 * A fleet at the edge of one of the three parts of the world map that wants to leave it: its target is now two cells farther, in the next part.
 * Returns 1 if that was so; otherwise the target stays.
 * @addr 1E5F:5B7D
 */
export function nav_clip_target_part_edge(target: WorldPos, fleet: WorldPos): s16 {
    const [fleet_x, fleet_y] = [s16(fleet.x), s16(fleet.y)];
    const [x, y] = [unwrap_x(s16(target.x), fleet_x), s16(target.y)];
    const column = irem16(fleet_x, PART_WIDTH);
    if (column === 0 && x < fleet_x) {
        target.x = u16(fleet_x - 2);
    } else if (column === LAST_COLUMN && x > fleet_x) {
        target.x = u16(fleet_x + 2);
    } else if (fleet_y === 0 && y < fleet_y) {
        target.y = u16(fleet_y - 2);
    } else if (fleet_y === LAST_ROW && y > fleet_y) {
        target.y = u16(fleet_y + 2);
    } else {
        return 0;
    }
    return 1;
}

/**
 * A fleet in the loaded piece: when it has come to its waypoint, works out the next one (see nav_local_waypoint). Returns 1 if it has one; 0 if it
 * can't find a way, then the place it wants to go to is its waypoint.
 * @addr 1E5F:5C1C
 */
export function nav_route_advance(fleet: Fleet): s16 {
    const { route } = fleet;
    const [way, here] = [waypoint(fleet), position(fleet)];
    if (route.flags & RouteFlag.to_waypoint) {
        if (nav_at_target(way, here) === 0) {
            if (!looks_ahead(fleet) || (int_abs(s16(way.x - here.x)) <= WINDOW && is_free(here, way))) {
                return 1; // still on the way
            }
        } else {
            pass_node(fleet);
        }
    } else {
        route.flags |= RouteFlag.to_waypoint | RouteFlag.new_line;
    }
    if (sails_on_course(fleet, way)) {
        return 1;
    }
    if (route.flags & RouteFlag.needs_route && continue_route(fleet) === 0) {
        return 0;
    }
    const { x, y } = far_goal(fleet), goal: Place = { x, y };
    if (nav_select_node_or_endpoint(way, fleet) !== 0 && first_stretch(way, fleet) !== 0) {
        return 1;
    }
    if (nav_clip_target_part_edge(way, here) !== 0) {
        return 1;
    }
    if (nav_clip_target_to_area(way, here) !== 0 && first_stretch(way, fleet) !== 0) {
        return 1;
    }
    const was_chosen = (route.flags & RouteFlag.to_dest) !== 0 && (route.slot & FILLED) !== 0; // with Set Destination: a place that the player sees
    if (!opt.auto_sail_stuck || fleet.p !== g.hero_fleet.p || was_chosen || !goes_around(fleet, way, goal)) {
        return 0;
    }
    if (route.flags & RouteFlag.to_dest) {
        set_place(destination(fleet), goal); // the port again, and not a place beside it that can't be reached
    }
    return 1;
}

/**
 * Options `auto_sail_stuck` and `navigator_routes`: the hero's fleet doesn't run into a coast to which a current has carried it, or which is between the ends of a stretch with a turn; nor
 * does it sail all around the world when a current carries it back over the edge of a part. With `livelier_seas` the computer's fleets don't either.
 */
const looks_ahead = (fleet: Fleet): boolean => ((opt.auto_sail_stuck || opt.navigator_routes) && fleet.p === g.hero_fleet.p) || goes_by_course(fleet);

/** Looks for the first stretch of the way to this place, see nav_local_waypoint. With the option one without a turn if there is land on the line to its end. */
export function first_stretch(to: WorldPos, fleet: Fleet): s16 {
    const { x, y } = to, here = position(fleet), found = nav_local_waypoint(to, 1, here);
    if (found === 0 || !looks_ahead(fleet) || is_free(here, to)) {
        return found;
    }
    set_place(to, { x, y });
    shortens(to, 0, here);
    return found;
}
/** The same for the computer's fleets and the hero's with `navigator_routes`, when nav_local_flood has just found the way to this place. */
export function stretch_found(to: WorldPos, fleet: Fleet): void {
    const { x, y } = to, here = position(fleet);
    shortens(to, 1, here);
    if (!is_free(here, to)) {
        set_place(to, { x, y });
        shortens(to, 0, here);
    }
}

/**
 * A fleet's route is brought up to date: has it come to its next point, or does it need new ones? Returns 1 if it knows where to go.
 * @addr 1E5F:5D37
 */
export function nav_route_state(fleet: Fleet): s16 {
    const { route } = fleet;
    pass_node(fleet);
    if (sea_in_loaded_window(position(fleet)) !== 0) {
        return nav_route_advance(fleet);
    }
    route.flags &= ~RouteFlag.to_waypoint;
    if (route.flags & RouteFlag.needs_route) {
        continue_route(fleet);
    }
    return 1;
}
