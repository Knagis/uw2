// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): how an escort sails with its merchant. It has no way of its own then: wherever he is, there it is, two tiles behind him where the hero can see them, and in
// port with him. So both sail as fast as the slower of the two. An escort that isn't beside him sails to him like any fleet that guards another one.
//
// For the DOS game an escort at sea guards a fleet (Order.guard_fleet), and one in a port goes home, so that it gets something to do there after some days.
import { g } from "../../gen/globals.ts";
import type { FleetId } from "../../gen/ids.ts";
import type { Fleet } from "../../gen/types.ts";
import { int_abs } from "../../kl/math.ts";
import { s16, u16, u8 } from "../../x86/int.ts";
import { fleet_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { fleet_careers } from "./fleet_careers.ts";
import { destination, FleetFlag, forget_route, is_livelier, is_war_fleet, Order, type Place, position, set_place, tiles_apart } from "./fleets.ts";
import { is_loaded, sea_block_blocked } from "./local_route.ts";

/** Tiles: farther away it isn't beside him any more, whatever has brought them apart. */
const BESIDE: u16 = 6;
const HEADINGS = 8;
/** Tiles between the two where the hero can see them. A fleet is drawn two tiles wide: with one tile between them they would look like one long ship. */
const BEHIND: u16 = 2;
/** Tiles: so near an escort has to come until it sails with him, or to the port where he is, or out of the hero's sight, where days count and not steps. For one that is so near to his port he waits. */
const JOINS: u16 = 2, JOINS_IN_PORT: u16 = 12, JOINS_UNSEEN: u16 = 30, WAITS: u16 = 120;

const is_in_port = ({ flags }: Fleet): boolean => (flags & FleetFlag.in_port) !== 0;
/** Somebody commands it, and it has no other business, a story's or as one whom the hero has to beat. */
const is_free = (id: FleetId): boolean => is_livelier(id) && (fleet_ptr(id).flags & FleetFlag.active) !== 0 && fleet_ptr(id).mission !== Order.lie_in_wait;

/** The merchant whom this fleet guards, if he still has his fleet. */
export function merchant_of(id: FleetId): FleetId | undefined {
    const { guards } = fleet_careers.of(id);
    return guards && is_free(id) && is_free(guards.fleet) && fleet_ptr(guards.fleet).admiral === guards.admiral ? guards.fleet : undefined;
}
/** The fleet that guards this merchant, wherever it is now. */
export function escort_of(merchant: FleetId): FleetId | undefined {
    const id = opt.livelier_seas ? fleet_careers.guard_of(merchant) : undefined;
    return id !== undefined && merchant_of(id) === merchant ? id : undefined;
}

/** Does this escort sail with its merchant, or lie in port with him? Then it has no turns of its own. */
export function is_beside_merchant(id: FleetId): boolean {
    const merchant = opt.livelier_seas && is_war_fleet(id) ? merchant_of(id) : undefined, { guards, chase } = fleet_careers.of(id);
    if (merchant === undefined || !guards!.is_beside || chase) {
        return false;
    }
    const [fleet, his] = [fleet_ptr(id), fleet_ptr(merchant)];
    return is_in_port(fleet) === is_in_port(his) && tiles_apart(fleet, his) <= BESIDE;
}
/** The escort that is beside this merchant now. */
export function escort_beside(merchant: FleetId): FleetId | undefined {
    const escort = escort_of(merchant);
    return escort !== undefined && is_beside_merchant(escort) ? escort : undefined;
}

/** The escort lies in the same port, as long as he does. */
function lies_with(fleet: Fleet, his: Fleet): void {
    const { home_port } = fleet;
    set_place(position(fleet), position(his));
    set_place(destination(fleet), port_ptr(home_port));
    forget_route(fleet);
    fleet.mission = Order.go_home;
    fleet.target = home_port;
    fleet.days = Math.max(his.days, 1) as u8;
    fleet.flags |= FleetFlag.in_port | FleetFlag.arrived;
}
/** It is at sea, and guards him. */
function guards(fleet: Fleet, his: Fleet): void {
    set_place(destination(fleet), position(his));
    forget_route(fleet);
    fleet.mission = Order.guard_fleet;
    fleet.target = his.admiral;
    fleet.days = 0;
    fleet.flags &= ~(FleetFlag.in_port | FleetFlag.arrived) & 0xFF;
}
/**
 * Where the hero can see it an escort doesn't hop: until its merchant is more than BEHIND tiles away it stays, then it comes a tile nearer in a step, best straight to him, else some other way towards `wake`, where he has
 * just been. From far away it's at `wake` at once.
 */
function follows(fleet: Fleet, his: Fleet, wake: Place): Place {
    const { x, y } = fleet, far = tiles_apart(fleet, his), to_wake = tiles_apart(fleet, wake);
    if (!is_loaded(fleet) || far > BESIDE || u16(int_abs(s16(his.x - x))) > BESIDE) {
        return wake;
    }
    if (far <= BEHIND) {
        return { x, y };
    }
    const beside = (dx: number, dy: number): Place => ({ x: u16(x + dx), y: u16(y + dy) }), towards = (goal: Place): Place => beside(Math.sign(s16(goal.x - x)), Math.sign(s16(goal.y - y)));
    const all_around = Array.from({ length: HEADINGS }, (_, heading) => beside(g.heading_dx(u8(heading)), g.heading_dy(u8(heading))));
    return [towards(his), towards(wake), ...all_around].find((next) => tiles_apart(next, wake) < to_wake && sea_block_blocked(s16(next.x), s16(next.y)) === 0) ?? wake;
}
/** It is where he is; where the hero can see them it follows him. `before`: where he was before this step. */
function keeps_up(id: FleetId, merchant: FleetId, before: Place & { readonly was_at_sea: boolean }): void {
    if (merchant_of(id) !== merchant) {
        return;
    }
    const [fleet, his] = [fleet_ptr(id), fleet_ptr(merchant)];
    if (is_in_port(his)) {
        lies_with(fleet, his);
        return;
    }
    const has_moved = before.x !== his.x || before.y !== his.y;
    if (!has_moved && before.was_at_sea) {
        if (is_loaded(his) && is_loaded(fleet)) {
            set_place(position(fleet), follows(fleet, his, his));
        }
        return;
    }
    const is_in_wake = before.was_at_sea && is_loaded(his) && is_loaded(before) && tiles_apart(before, his) <= JOINS && sea_block_blocked(s16(before.x), s16(before.y)) === 0;
    set_place(position(fleet), is_in_wake ? follows(fleet, his, before) : position(his));
    [fleet.heading, fleet.sub_x, fleet.sub_y] = [his.heading, his.sub_x, his.sub_y];
    guards(fleet, his);
}
/** Does something in which this fleet may sail on, come into a port or leave one. If it's a merchant's, the escort beside him does the same. */
export function takes_escort_along(id: FleetId, does: () => void): void {
    const escort = opt.livelier_seas ? escort_beside(id) : undefined;
    if (escort === undefined) {
        does();
        return;
    }
    const fleet = fleet_ptr(id), { x, y } = fleet, before = { x, y, was_at_sea: !is_in_port(fleet) };
    does();
    keeps_up(escort, id, before);
}

/** From now on this fleet guards that merchant. `is_beside`: it leaves the port with him, where both are. */
export function begins_to_guard(id: FleetId, merchant: FleetId, is_beside: boolean): void {
    const [fleet, his] = [fleet_ptr(id), fleet_ptr(merchant)];
    fleet_careers.change(id, { guards: { fleet: merchant, admiral: his.admiral, is_beside }, ahead: [], days: 0 });
    if (is_beside) {
        set_place(position(fleet), position(his));
    }
    guards(fleet, his);
}
/** An escort on its way comes to its merchant, at sea or in a port, and stays beside him from now on. `is_unseen`: out of the hero's sight it comes into the port from farther away. */
export function joins_merchant(id: FleetId, is_unseen: boolean): void {
    const merchant = opt.livelier_seas && is_war_fleet(id) ? merchant_of(id) : undefined, now = fleet_careers.of(id);
    if (merchant === undefined || now.chase || now.guards!.is_beside || is_in_port(fleet_ptr(id))) {
        return;
    }
    const [fleet, his] = [fleet_ptr(id), fleet_ptr(merchant)], lies = is_in_port(his);
    if (tiles_apart(fleet, his) <= (!is_unseen ? JOINS : lies ? JOINS_IN_PORT : JOINS_UNSEEN)) {
        fleet_careers.change(id, { guards: { ...now.guards!, is_beside: true } });
        if (lies) {
            lies_with(fleet, his);
        } else {
            if (is_unseen) {
                set_place(position(fleet), position(his));
            }
            guards(fleet, his);
        }
    }
}
/** It isn't beside him any more: it has sailed after a pirate, or they have lost each other. */
export function loses_merchant(id: FleetId): void {
    const { guards: now } = fleet_careers.of(id);
    if (now?.is_beside) {
        fleet_careers.change(id, { guards: { ...now, is_beside: false } });
    }
}
/** Out of the hero's sight a merchant waits a day for an escort that has gone after a pirate. In a port he waits for one that isn't far away any more. */
export function waits_for_escort(id: FleetId): boolean {
    const escort = escort_of(id);
    if (escort === undefined || is_beside_merchant(escort)) {
        return false;
    }
    const his = fleet_ptr(id), fleet = fleet_ptr(escort);
    return is_in_port(his) ? !is_in_port(fleet) && tiles_apart(fleet, his) <= WAITS : !is_loaded(his) && fleet_careers.of(escort).chase !== null;
}
/** Sails to him from where it is, a port or the sea. */
export function sails_to_merchant(id: FleetId): void {
    const merchant = merchant_of(id);
    if (merchant !== undefined) {
        loses_merchant(id);
        guards(fleet_ptr(id), fleet_ptr(merchant));
    }
}
