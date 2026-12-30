// What the computer's fleets do in a day (JohanLi's fleet-objectives.md). Each of the 70 has one turn a day. Out of the hero's sight a fleet jumps
// from one navigation point to the next, meets others and fights them; in the loaded piece of the map it sails from cell to cell while the hero is at
// sea.
import { g } from "../../gen/globals.ts";
import type { FleetId, PersonId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEETS, ID_NONE } from "../../gen/limits.ts";
import { type Fleet, WorldPos } from "../../gen/types.ts";
import { int_abs, rand_n } from "../../kl/math.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, imul16, irem16, s16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { fleet_ptr, person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { commanders_nation } from "../port/controller.ts";
import { wanted_day } from "../port/hunts.ts";
import { sails_unseen } from "../sea/fleet_courses.ts";
import { chase_day, looks_for_pirates, rests_from_chase } from "./chases.ts";
import { joins_merchant, takes_escort_along, waits_for_escort } from "./escorts.ts";
import { fleet_auto_battle } from "./fleet_battle.ts";
import { destination, finds_its_port, fleet_of, FleetFlag, FleetKind, forget_route, goes_by_course, is_free_pirate, is_hunting, is_livelier, kind_of, Order, nation_of, position, RouteFlag, set_place, tiles_apart } from "./fleets.ts";
import { fleet_ai_in_port, npc_arrive_port } from "./in_port.ts";
import { LAST_PLACE, sea_block_blocked, sea_in_loaded_window, WINDOW, WORLD_HEIGHT, WORLD_WIDTH } from "./local_route.ts";
import { escort_day, patrol_day, patrol_defends, patrols } from "./nation_fleets.ts";
import { along_line, far_goal, nav_at_target, nav_route_state, nearest_in_window, next_goal, wants_out } from "./navigation.ts";
import { go_home, is_hero_noble, npc_assign_fleet_objective } from "./orders.ts";
import { EXISTS } from "./persons.ts";
import { pirate_day } from "./pirates_at_sea.ts";

// person_t.traits
const PATIENT = 0x20; // hunts for longer
const LAZY = 0x80; // attacks less often

/** What somebody hunts or guards has moved, and the fleet with it: it sails where the other one is now. */
export function follow(fleet: Fleet): void {
    set_place(destination(fleet), position(fleet_of(fleet.target)));
    forget_route(fleet, sea_in_loaded_window(position(fleet)) !== 0);
}

const NEAR_BY = 120, NEAR_PREY = 40; // tiles
/** Option `livelier_seas`: is this escort not far from its merchant any more, or a pirate from his prey? Then it hears of him every day. */
const is_near_him = (id: FleetId, fleet: Fleet): boolean =>
    ((is_livelier(id) && fleet.mission === Order.guard_fleet) || is_free_pirate(id)) && tiles_apart(fleet, fleet_of(fleet.target)) <= (is_free_pirate(id) ? NEAR_PREY : NEAR_BY);

/**
 * A fleet that follows somebody finds out where he is now: every day in the loaded piece of the map, else every fourth day. If he has no fleet any
 * more, it goes home. Option `livelier_seas`: an escort that is near its merchant and a pirate near his prey every day.
 * @addr 0FC4:A70E
 */
export function npc_pursuit_refresh(fleet: Fleet): void {
    const follows = (fleet.mission >= Order.hunt && fleet.mission <= Order.guard_fleet) || fleet.mission === Order.meet_hero;
    if (!follows) {
        return;
    }
    const person = person_ptr(fleet.target);
    if ((person.nation_flags & EXISTS) === 0 || person.fleet === ID_NONE) {
        go_home(fleet);
    } else if (sea_in_loaded_window(position(fleet)) !== 0 || is_near_him(g.fleet_skip, fleet) || rand_n(4) === 0) {
        follow(fleet);
    }
}

// ------------------------------------------------------------ second thoughts
/** A hunter gives up when his prey is in a port, and else one day in 15, 30 or 60. */
function may_give_up(fleet: Fleet): void {
    const days = kind_of(g.fleet_skip) < FleetKind.voyaging ? 15 : 30;
    const is_patient = (person_ptr(fleet.admiral).traits & PATIENT) !== 0;
    if (fleet_of(fleet.target).days !== 0 || rand_n(is_patient ? u16(2 * days) : days) === 0) {
        go_home(fleet);
    }
}

/** Somebody is hunting a fleet of the guard's own nation: the guard hunts him. If there are several, the last one. After Defect the hero is still one of his old nation; option `defector_helpers`. */
function defends_nation(fleet: Fleet): void {
    const is_lazy = (person_ptr(fleet.admiral).traits & LAZY) !== 0;
    for (let id = 0; id < FLEETS.count; id++) {
        const other = fleet_ptr(id);
        const hunts = other.flags & FleetFlag.active && other.p !== fleet.p && other.mission >= Order.hunt && other.mission <= Order.hunt_for_good;
        if (hunts && commanders_nation(other.target) === nation_of(g.fleet_skip) && rand_n(is_lazy ? 2 : 1) === 0) {
            npc_assign_fleet_objective(kind_of(g.fleet_skip) < FleetKind.voyaging ? Order.hunt : Order.hunt_2, id, fleet);
        }
    }
}

/**
 * Pirates in the loaded piece of the map look for a merchant, or for the hero if he has a title, anywhere in the world. They use g.list_result for
 * it; if it's empty, they take what was there before.
 */
function finds_prey(fleet: Fleet): void {
    const is_lazy = (person_ptr(fleet.admiral).traits & LAZY) !== 0;
    if (rand_n(is_lazy ? 3 : 2) !== 0) {
        return;
    }
    let count: u16 = 0;
    for (let id = 0; id < FLEET_PIRATE_FIRST; id++) {
        const other = fleet_ptr(id);
        const is_merchant = kind_of(id) >= FleetKind.merchants && kind_of(id) < FleetKind.convoy;
        if ((other.admiral !== g.hero_id || is_hero_noble()) && (is_merchant || other.p === g.hero_fleet.p) && other.flags & FleetFlag.active && other.p !== fleet.p) {
            g.set_list_result(count++, id);
        }
    }
    npc_assign_fleet_objective(Order.hunt, u8(g.list_result(rand_n(count))), fleet);
}

/**
 * A fleet may change its mind: hunters give up, guards defend their nation (only in those turns that come every four hours), and pirates find
 * somebody better. Merchants never do, nor do fleets of a story. Option `livelier_seas`: of the guards only patrols do it, every day, and only for somebody near by.
 * @addr 0FC4:A4DB
 */
export function fleet_ai_retarget(fleet: Fleet): void {
    if (fleet.flags & FleetFlag.story) {
        return;
    }
    if (g.fleet_skip > FLEET_PIRATE_FIRST || kind_of(g.fleet_skip) >= FleetKind.convoy) {
        switch (fleet.mission) {
            case Order.attack_merchants:
            case Order.hunt:
            case Order.hunt_2:
                may_give_up(fleet);
                break;
            case Order.guard_fleet:
            case Order.guard_port:
                if (is_livelier(g.fleet_skip)) {
                    if (patrols(g.fleet_skip)) {
                        patrol_defends(g.fleet_skip, fleet);
                    }
                } else if (urem16(g.time_tick, 12) === 0) {
                    defends_nation(fleet);
                }
                break;
        }
    }
    if (g.fleet_skip > FLEET_PIRATE_FIRST && fleet.mission === Order.attack_merchants && sea_in_loaded_window(position(fleet)) !== 0) {
        finds_prey(fleet);
    }
}

// ------------------------------------------------------------ meetings
const AREA = 24, AREAS_PER_ROW = 90; // cells; the world is 2160 cells wide
/** The world in areas of 24 x 24 cells: fleets in the same one meet. */
const area_of = ({ x, y }: Fleet): s16 => s16(imul16(idiv16(s16(y), AREA), AREAS_PER_ROW) + idiv16(s16(x), AREA));

/**
 * Whom a fleet that is out to attack meets today: the commander that it hunts, or for pirates anybody who is weaker. From then on these pirates are
 * hunters, but not his: fleet_t.target is still the hero. ID_NONE: nobody. The pirates are meant to look only for merchants, but a mistake in the
 * comparison lets them take anybody; option `pirates_merchants`.
 * @addr 0FC4:AAAF
 */
export function npc_encounter_check(fleet: Fleet): PersonId {
    if (fleet.mission < Order.attack_merchants || fleet.mission > Order.hunt_for_good) {
        return ID_NONE;
    }
    const can_meet = (other: Fleet): boolean => area_of(other) === area_of(fleet) && (other.flags & (FleetFlag.in_port | FleetFlag.story)) === 0;
    if (fleet.mission === Order.attack_merchants) {
        for (let id = 0; id < FLEET_PIRATE_FIRST; id++) {
            const other = fleet_ptr(id);
            const is_prey = !opt.pirates_merchants || (kind_of(id) >= FleetKind.merchants && kind_of(id) < FleetKind.convoy);
            if (other.flags & FleetFlag.active && can_meet(other) && is_prey && fleet.power > other.power) {
                fleet.mission = Order.hunt;
                return other.admiral;
            }
        }
        return ID_NONE;
    }
    const prey = fleet_of(fleet.target);
    if ((prey.flags & FleetFlag.active) === 0) {
        go_home(fleet);
        return ID_NONE;
    }
    return can_meet(prey) ? fleet.target : ID_NONE;
}

// ------------------------------------------------------------ jumps
/**
 * Where the fleet sails to now: its next navigation point, the waypoint around something, or the destination itself. A fleet that is there and finds
 * no other way goes home, and stays where it is today.
 * @addr 0FC4:A100
 */
export function npc_resolve_target(out: WorldPos, fleet: Fleet): void {
    const { route } = fleet;
    if (route.flags & RouteFlag.needs_route && nav_at_target(destination(fleet), position(fleet)) !== 0 && nav_route_state(fleet) === 0) {
        if ((fleet.flags & FleetFlag.story) === 0) {
            go_home(fleet);
        }
        set_place(out, position(fleet));
        return;
    }
    set_place(out, wants_out(fleet) ? far_goal(fleet) : next_goal(fleet));
}

const BLOCK = 24, BLOCKS_PER_ROW = 30; // g.window_block

/**
 * The first place along the edge of the loaded piece, from `first` on, where a fleet can be; the last one (71) if there is none. `is_free`: for the
 * place n.
 */
function first_free(first: s16, is_free: (n: s16) => boolean): s16 {
    let n = first;
    while (n < s16(first + WINDOW - 1) && !is_free(n)) {
        n++;
    }
    return n;
}

/** A fleet that jumps to a place in the loaded piece comes out at its edge, where the line from the fleet to the target crosses it. */
function enter_window(fleet: Fleet, target: WorldPos): [s16, s16] {
    const [left, top] = [
        s16((g.map_part * BLOCKS_PER_ROW + urem16(g.window_block, BLOCKS_PER_ROW)) * BLOCK),
        s16(udiv16(g.window_block, BLOCKS_PER_ROW) * BLOCK),
    ];
    const [to_x, to_y] = [s16(target.x), s16(target.y)];
    let [x, y] = [s16(fleet.x), s16(fleet.y)];
    const is_free = (column: s16, row: s16): boolean => sea_block_blocked(column, row) === 0;
    if (int_abs(s16(x - to_x)) >= WORLD_WIDTH >> 1) { // the other way around the world is shorter
        x = s16(to_x > x ? x + WORLD_WIDTH : x - WORLD_WIDTH);
    }

    const edge_x = nearest_in_window(x, left);
    if (edge_x !== x) {
        y = s16(y + along_line(s16(edge_x - x), s16(to_y - y), s16(to_x - x)));
        x = edge_x;
        if (!is_free(x, y)) {
            y = first_free(top, (row) => is_free(x, row));
        }
    }
    if (y < top) {
        x = s16(x + along_line(s16(top - y), s16(to_x - x), s16(to_y - y)));
        y = top;
        if (!is_free(x, y)) {
            x = first_free(left, (column) => is_free(column, y));
        }
    } else if (y >= s16(top + WINDOW)) {
        x = s16(x + along_line(s16(top + LAST_PLACE - y), s16(to_x - x), s16(to_y - y)));
        y = s16(top + LAST_PLACE);
        if (!is_free(x, y)) {
            // the original compares the row with the last column instead of the column: either it doesn't look at all, or it doesn't stop at the corner
            x = left;
            while (s16(left + WINDOW - 1) > y && !is_free(x, y)) {
                x++;
            }
        }
    }
    return [x, y];
}

/**
 * Out of the hero's sight a fleet has come to where it was going. Robbers wait there for some days, with option `livelier_seas` as long as they like, see world/pirates_at_sea.ts; who follows somebody looks where he is now.
 */
export function comes_to_destination(fleet: Fleet): void {
    switch (fleet.mission) {
        case Order.attack_merchants:
            if (!is_free_pirate(g.fleet_skip) && rand_n(10) === 0) {
                go_home(fleet);
            }
            break;
        case Order.hunt:
        case Order.hunt_2:
        case Order.hunt_for_good:
        case Order.guard_fleet:
        case Order.meet_hero:
            follow(fleet);
            fleet.flags &= ~(FleetFlag.in_port | FleetFlag.arrived) & 0xFF;
            joins_merchant(g.fleet_skip, true);
            break;
        default:
            npc_arrive_port(fleet);
    }
}

/**
 * A fleet's way of a day out of sight: it is at once where it sails to. If that is in the loaded piece of the map, only at its edge. If it's the
 * destination, the fleet does what it has to do there.
 * @addr 0FC4:A216
 */
export function fleet_jump_waypoint(target: WorldPos, fleet: Fleet): void {
    const [x, y] = sea_in_loaded_window(target) !== 0 ? enter_window(fleet, target) : [s16(target.x), s16(target.y)];
    fleet.x = u16(irem16(s16(x + WORLD_WIDTH), WORLD_WIDTH));
    fleet.y = u16(irem16(s16(y + WORLD_HEIGHT), WORLD_HEIGHT));
    if (nav_at_target(destination(fleet), position(fleet)) !== 0) {
        comes_to_destination(fleet);
    }
    if (sea_in_loaded_window(position(fleet)) !== 0) {
        nav_route_state(fleet);
    }
}

/** The fleet is at once at the next point of its way. */
export function jump_on(fleet: Fleet): void {
    withBuffer(WorldPos.size, (p) => {
        const target = new WorldPos(p);
        npc_resolve_target(target, fleet);
        fleet_jump_waypoint(target, fleet);
    });
}

// ------------------------------------------------------------ the day
/** Option `livelier_seas`: nobody can attack a hero without a title, so a fleet of a nation that is after him when he loses it sails home. For pirates see is_in_reach in world/pirates_at_sea.ts. */
function lets_hero_go(id: FleetId, fleet: Fleet): void {
    if (is_livelier(id) && is_hunting(fleet) && fleet.target === g.hero_id && !is_hero_noble()) {
        go_home(fleet);
    }
}
/** Was the fleet in a port the whole day? */
function stays_in_port(fleet: Fleet): boolean {
    if ((fleet.flags & FleetFlag.in_port) === 0) {
        return false;
    }
    fleet_ai_in_port(fleet);
    return (fleet.flags & FleetFlag.in_port) !== 0;
}

/**
 * The turn of one fleet, once a day. The hero's does nothing here, nor do those without a commander. At sea those in the loaded piece of the map sail
 * by themselves; this only tells them to look for their waypoint. Options `guild_jobs` and `royal_missions`: whoever the hero has to beat stays at sea. Option `livelier_seas`: the others don't jump, they sail, and those of the nations and the pirates
 * have more to do, see world/nation_fleets.ts and world/pirates_at_sea.ts.
 * @addr 0FC4:AC54
 */
export function fleet_ai_daily(fleet: Fleet): void {
    if ((fleet.flags & FleetFlag.active) === 0) {
        return;
    }
    takes_escort_along(g.fleet_skip, () => fleet_day(fleet));
}
function fleet_day(fleet: Fleet): void {
    if (kind_of(g.fleet_skip) !== 0 && (fleet.flags & FleetFlag.story) === 0) {
        wanted_day(fleet);
    }
    rests_from_chase(g.fleet_skip);
    if (escort_day(g.fleet_skip, fleet)) {
        if (sea_in_loaded_window(position(fleet)) === 0) {
            looks_for_pirates(g.fleet_skip, fleet);
        }
        return;
    }
    if ((fleet.flags & FleetFlag.in_port) === 0 && waits_for_escort(g.fleet_skip)) {
        return;
    }
    finds_its_port(fleet);
    lets_hero_go(g.fleet_skip, fleet);
    if (pirate_day(g.fleet_skip, fleet)) {
        return;
    }
    if (patrol_day(g.fleet_skip, fleet)) {
        patrol_defends(g.fleet_skip, fleet);
        looks_for_pirates(g.fleet_skip, fleet);
        return;
    }
    if (g.cur_port === ID_NONE && sea_in_loaded_window(position(fleet)) !== 0) {
        fleet.route.flags |= RouteFlag.to_waypoint;
        return;
    }
    if (fleet.p === g.hero_fleet.p || chase_day(g.fleet_skip, fleet)) {
        return;
    }
    npc_pursuit_refresh(fleet);
    fleet_ai_retarget(fleet);
    const met = npc_encounter_check(fleet);
    if (met !== ID_NONE) {
        if (sea_in_loaded_window(position(fleet_of(met))) === 0) {
            fleet_auto_battle(met, fleet);
        }
    } else if (!stays_in_port(fleet)) {
        if (goes_by_course(fleet)) {
            sails_unseen(fleet);
        } else if (nav_route_state(fleet) !== 0) {
            jump_on(fleet);
        }
    }
    looks_for_pirates(g.fleet_skip, fleet);
}
