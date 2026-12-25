// What all code about the computer's fleets shares. Fleets 10 n to 10 n + 9 belong to nation n: the first is that of a hero or a rival, then come 4
// of merchants, 2 convoys and 3 voyaging fleets. 60 to 69 are the pirates, in the same order.
import type { FleetId, NationId, PersonId } from "../../gen/ids.ts";
import { FLEETS_PER_NATION } from "../../gen/limits.ts";
import { type Fleet, WorldPos } from "../../gen/types.ts";
import { type u16, type u8, udiv16, urem16 } from "../../x86/int.ts";
import { fleet_ptr, person_ptr } from "../core/tables.ts";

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
