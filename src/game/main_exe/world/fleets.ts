// What all code about the computer's fleets shares. Fleets 10 n to 10 n + 9 belong to nation n: the first is that of a hero or a rival, then come 4
// of merchants, 2 convoys and 3 voyaging fleets. 60 to 69 are the pirates, in the same order.
import type { FleetId, NationId, PersonId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEETS, FLEETS_PER_NATION } from "../../gen/limits.ts";
import { type Fleet, WorldPos } from "../../gen/types.ts";
import { int_abs } from "../../kl/math.ts";
import { s16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { g } from "../../gen/globals.ts";
import { fleet_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { WORLD_WIDTH } from "./local_route.ts";

/** fleet_t.flags */
export const FleetFlag = { active: 0x01, in_port: 0x10, arrived: 0x20, story: 0x40 } as const;

/** fleet_t.mission: what a fleet has to do. `target` is a port for 0 to 3 and 9, and a person for the others. */
export const Order = {
    go_home: 0, invest: 1, trade: 2, lie_in_wait: 3, attack_merchants: 4, hunt: 5, hunt_2: 6, hunt_for_good: 7, guard_fleet: 8, guard_port: 9, meet_hero: 10,
} as const;

/** The first fleet of each kind, as the last digit of its number. */
export const FleetKind = { merchants: 1, convoy: 5, voyaging: 7 } as const;

/** The last digit of a fleet's number: 0 = a hero, 1 to 4 = merchants, 5 and 6 = a convoy, 7 to 9 = a voyaging fleet. */
export const kind_of = (id: FleetId): u8 => urem16(id, FLEETS_PER_NATION) as u8;
export const is_merchant = (id: FleetId): boolean => kind_of(id) >= FleetKind.merchants && kind_of(id) < FleetKind.convoy;
export const nation_of = (id: FleetId): NationId => udiv16(id, FLEETS_PER_NATION) as u8;
/** The number of a fleet. */
export const id_of = (fleet: Fleet): FleetId => u8(udiv16(fleet.p - FLEETS.base, FLEETS.size));

/**
 * The fleet that this person commands or belongs to. For somebody without a fleet that's number 255, which is no fleet at all but some other memory.
 */
export const fleet_of = (person: PersonId): Fleet => fleet_ptr(person_ptr(person).fleet);

/** Where a fleet is, where it's going, and the next point on the way there. The same memory as x, y, dest_x, ... of the fleet. */
export const position = (fleet: Fleet): WorldPos => new WorldPos(fleet.p);
export const destination = (fleet: Fleet): WorldPos => position(fleet).at(1);
export const waypoint = (fleet: Fleet): WorldPos => position(fleet).at(2);

/** A place on the map of the world, anywhere in memory or nowhere. */
export interface Place { readonly x: u16; readonly y: u16 }

/** Makes `to` the same place as `from`. */
export function set_place(to: WorldPos, from: Place): void {
    const { x, y } = from;
    [to.x, to.y] = [x, y];
}

/** fleet_route_t.flags */
export const RouteFlag = {
    /** The next step begins a new straight line. */
    new_line: 0x02,
    /** The waypoints go as far as the navigation point nearest to the destination. */
    reaches_dest: 0x08,
    /** The fleet sails for the destination itself, and no longer from one navigation point to the next. */
    to_dest: 0x20,
    /** There are no waypoints left: look for a route. */
    needs_route: 0x40,
    /** The fleet sails for fleet_t.way_x and way_y, around something. */
    to_waypoint: 0x80,
} as const;

/** The fleet has a new destination: it forgets its route. `straight`: it can see the destination and needs no route. */
export function forget_route(fleet: Fleet, straight = false): void {
    const { route } = fleet;
    route.slot = 0;
    route.flags = straight ? RouteFlag.needs_route | RouteFlag.to_dest : RouteFlag.needs_route;
}

/** Option `livelier_seas`: does this fleet sail along a course of its own, and not over the navigation points? Not the hero's, nor one of a story, nor who lies in wait. See sea/fleet_courses.ts. */
export const goes_by_course = (fleet: Fleet): boolean => opt.livelier_seas && fleet.p !== g.hero_fleet.p && (fleet.flags & FleetFlag.story) === 0 && fleet.mission !== Order.lie_in_wait;
/**
 * Option `livelier_seas`: is this one of the fleets of the six nations that have more to do then: merchants, convoys and voyaging fleets? No hero or rival, no pirate, and none that a story commands now. See
 * world/nation_fleets.ts.
 */
export const is_livelier = (id: FleetId): boolean => opt.livelier_seas && id < FLEET_PIRATE_FIRST && kind_of(id) !== 0 && (fleet_ptr(id).flags & FleetFlag.story) === 0;
/**
 * Option `livelier_seas`: is this one of the pirates 61 to 69, with nobody else's business to do: no story commands him, and he doesn't lie in wait for the hero because somebody wants him beaten? See
 * world/pirates_at_sea.ts. 60 is Antonio Khan's, who belongs to the stories.
 */
export const is_free_pirate = (id: FleetId): boolean =>
    opt.livelier_seas && id > FLEET_PIRATE_FIRST && id < FLEETS.count && (fleet_ptr(id).flags & FleetFlag.story) === 0 && fleet_ptr(id).mission !== Order.lie_in_wait;
/** Is the fleet out to attack somebody? */
export const is_hunting = ({ mission }: Fleet): boolean => mission >= Order.hunt && mission <= Order.hunt_for_good;
/** Somebody commands it, it's at sea, and no story needs it now. */
export const is_at_sea = ({ flags }: Fleet): boolean => (flags & (FleetFlag.active | FleetFlag.in_port | FleetFlag.story)) === FleetFlag.active;
/** Convoys and voyaging fleets, not merchants. */
export const is_war_fleet = (id: FleetId): boolean => kind_of(id) >= FleetKind.convoy;

/** How far apart they are in tiles, the longer side. The world is round. */
export function tiles_apart(one: Place, other: Place): u16 {
    const across = u16(int_abs(s16(one.x - other.x)));
    return Math.max(Math.min(across, WORLD_WIDTH - across), int_abs(s16(one.y - other.y))) as u16;
}
/** Is its destination a port, `fleet.target`, and not somebody's fleet or a place at sea? */
export const sails_to_port = ({ mission }: Fleet): boolean => mission < Order.lie_in_wait || mission === Order.guard_port;
/**
 * The destination of a fleet that sails to a port should be that port. In the original it isn't in a new game, where each fleet that is to go home sails somewhere else, nor for one that has to go home because
 * there are enough of its kind at sea: it keeps its old destination, and as soon as it's there it is at home. With `livelier_seas` it sails home.
 */
export function finds_its_port(fleet: Fleet): void {
    if (goes_by_course(fleet) && sails_to_port(fleet)) {
        const { x, y } = port_ptr(fleet.target), to = destination(fleet);
        if (to.x !== x || to.y !== y) {
            set_place(to, { x, y });
            forget_route(fleet);
        }
    }
}
