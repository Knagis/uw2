// What the computer's fleets have to do, and where they go for it (JohanLi's fleet-objectives.md). Merchants invest and trade; convoys and voyaging
// fleets guard them or attack those of their nation's enemy. All of them go home in between.
import { g } from "../../gen/globals.ts";
import type { FleetId, NationId, PersonId, PortId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEETS_PER_NATION, ID_NONE } from "../../gen/limits.ts";
import { type Fleet, type Nation, WorldPos } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { withBuffer } from "../../machine/stack.ts";
import { LIES_LOW, PORT_DAYS_PART } from "../../shared/rules.ts";
import { type s16, type u16, u8, shr16, udiv16 } from "../../x86/int.ts";
import { fame_ptr, fleet_ptr, nation_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { own_nation } from "../port/controller.ts";
import { fleet_careers } from "./fleet_careers.ts";
import { destination, finds_its_port, FleetFlag, FleetKind, forget_route, is_free_pirate, is_livelier, kind_of, Order, nation_of, type Place, position, set_place } from "./fleets.ts";
import { nav_water_beside_port, PLACES_BESIDE_PORT, sea_in_loaded_window } from "./local_route.ts";
import { Policy } from "./nations.ts";

const PLAYER = 7; // nation_t.enemy: the hero himself
const WAIT = 5; // days
/** So many days in a port as in the original, or with option `livelier_seas` a part of them, and for a pirate who lies low many more. */
export function days_in_port(id: FleetId, days: u8): u8 {
    if (is_free_pirate(id) && fleet_careers.of(id).lies_low) {
        return LIES_LOW;
    }
    return is_livelier(id) || is_free_pirate(id) ? u8(udiv16(days + PORT_DAYS_PART - 1, PORT_DAYS_PART)) : days;
}

/** For npc_assign_port_objective and npc_assign_fleet_objective: only the destination is new, not what the fleet has to do. */
const SAME_ORDER = 0xFF; // not a table size

/**
 * Must the fleet g.fleet_skip stay at home, because enough of its kind are under way? Two fleets of merchants of each nation can be at sea at the
 * same time, and one of each other kind. One that was destroyed at sea still counts until it gets a new commander. 1 = yes. Option `livelier_seas`: all of the nations' fleets can, and the pirates, too.
 * @addr 2DFF:5E2E
 */
export function npc_category_guard(): s16 {
    if (is_livelier(g.fleet_skip) || is_free_pirate(g.fleet_skip)) {
        return 0;
    }
    const kind = kind_of(g.fleet_skip);
    const [first, end, most]: [u8, u8, u8] = kind >= FleetKind.merchants && kind < FleetKind.convoy ? [FleetKind.merchants, FleetKind.convoy, 2]
        : kind < FleetKind.voyaging ? [FleetKind.convoy, FleetKind.voyaging, 1] : [FleetKind.voyaging, FLEETS_PER_NATION, 1];
    let under_way = 0;
    for (let n = first; n < end; n++) {
        if ((fleet_ptr(u8(nation_of(g.fleet_skip) * FLEETS_PER_NATION + n)).flags & FleetFlag.in_port) === 0) {
            under_way++;
        }
    }
    return under_way >= most ? 1 : 0;
}

/** The fleet can't leave: it has to go home, or stay there, and tries again in five days. It keeps its old course, see finds_its_port. */
function has_to_wait(fleet: Fleet): void {
    fleet.mission = Order.go_home;
    fleet.target = fleet.home_port;
    fleet.days = days_in_port(g.fleet_skip, WAIT);
    finds_its_port(fleet);
}

/** A fleet that leaves a port which the hero can see is put on the water beside it. Returns false if there is none. */
function leaves_port(fleet: Fleet): boolean {
    if ((fleet.flags & FleetFlag.in_port) === 0 || sea_in_loaded_window(position(fleet)) === 0) {
        return true;
    }
    return withBuffer(WorldPos.size, (p) => {
        const water = new WorldPos(p);
        for (let i: u8 = 0; i < PLACES_BESIDE_PORT; i++) {
            if (nav_water_beside_port(i, water, position(fleet)) !== 0) {
                set_place(position(fleet), water);
                return true;
            }
        }
        return false;
    });
}

/** The fleet sets out for `place`. `target`: the port or the person who belongs to it. `straight`: see forget_route. */
function sets_out(fleet: Fleet, mission: u8, target: u8, place: Place, straight = false): void {
    if (mission !== SAME_ORDER) {
        fleet.mission = mission;
    }
    fleet.target = target;
    set_place(destination(fleet), place);
    forget_route(fleet, straight);
    fleet.flags &= ~(FleetFlag.in_port | FleetFlag.arrived) & 0xFF;
}

/**
 * Sends a fleet to a port, to do something there (see Order; SAME_ORDER: what it had to do before). Unless it's going home it may have to wait, see
 * npc_category_guard. @addr 2DFF:5F01
 */
export function npc_assign_port_objective(mission: s16, port: PortId, fleet: Fleet): void {
    const place = new WorldPos(port_ptr(port).p);
    if (mission === Order.go_home) {
        set_place(destination(fleet), place);
    } else if ((fleet.flags & FleetFlag.story) === 0 && npc_category_guard() !== 0) {
        has_to_wait(fleet);
        return;
    }
    if (leaves_port(fleet)) {
        sets_out(fleet, u8(mission), port, place);
    } else {
        has_to_wait(fleet);
    }
}

/** The fleet gives up whatever it had to do and sails home. */
export function go_home(fleet: Fleet): void {
    npc_assign_port_objective(Order.go_home, fleet.home_port, fleet);
}

/** Option `guild_jobs`: a fleet leaves its port at once, whatever it had to do there. It sails home; if it is at home, to `port`, trades there and comes back. */
export function flee_from_port(fleet: Fleet, port: PortId): void {
    const is_at_home = fleet.home_port === g.cur_port, to = is_at_home ? port : fleet.home_port;
    leaves_port(fleet);
    sets_out(fleet, is_at_home ? Order.trade : Order.go_home, to, new WorldPos(port_ptr(to).p));
}

/** Option `guild_jobs`: a fleet lies in wait at this place at sea, near `port`, until it gets another order. It is there at once, unless it is at sea and the hero can see it. */
export function lie_in_wait(fleet: Fleet, port: PortId, place: Place): void {
    const is_seen = g.cur_port === ID_NONE && sea_in_loaded_window(position(fleet)) !== 0, is_there = !is_seen || (fleet.flags & FleetFlag.in_port) !== 0;
    if (is_there) {
        set_place(position(fleet), place);
    }
    sets_out(fleet, Order.lie_in_wait, port, place, is_there);
}

/** Option `livelier_seas`: a pirate sails to this place at sea and looks for somebody to rob. For the DOS game he is after merchants near the hero, as in the original, and is almost there. */
export function cruise_to(fleet: Fleet, place: Place): void {
    if (leaves_port(fleet)) {
        sets_out(fleet, Order.attack_merchants, g.hero_id, place);
    } else {
        has_to_wait(fleet);
    }
}

/** Sends a fleet after another one, to attack it or to guard it. If that has no commander, the fleet goes home. @addr 2DFF:5FC9 */
export function npc_assign_fleet_objective(mission: u8, other: FleetId, fleet: Fleet): void {
    const prey = fleet_ptr(other);
    if ((fleet.flags & FleetFlag.story) === 0 && npc_category_guard() !== 0) {
        has_to_wait(fleet);
    } else if ((prey.flags & FleetFlag.active) === 0) {
        go_home(fleet);
    } else if (leaves_port(fleet)) {
        sets_out(fleet, mission, prey.admiral, position(prey));
    } else {
        has_to_wait(fleet);
    }
}

/** The hero has a title: from then on he is worth attacking. */
export const is_hero_noble = (): boolean => fame_ptr(g.hero_id).title !== 0;

/** A story has changed what a fleet has to do: finds out where it has to go for that. @addr 2DFF:608F */
export function fleet_recompute_course(fleet: Fleet): void {
    switch (fleet.mission) {
        case Order.go_home:
        case Order.invest:
        case Order.trade:
        case Order.lie_in_wait:
        case Order.guard_port:
            npc_assign_port_objective(SAME_ORDER, fleet.target, fleet);
            break;
        case Order.attack_merchants:
            if (is_hero_noble()) {
                npc_assign_fleet_objective(SAME_ORDER, g.hero.fleet, fleet);
            }
            break;
        default:
            npc_assign_fleet_objective(SAME_ORDER, person_ptr(fleet.target as PersonId).fleet, fleet);
    }
}

/**
 * One of the first five fleets of this nation: that of a hero or rival, or merchants. The hero's is always one of the nation for which he has begun, also after Defect. Option `defector_helpers`: it stands
 * for the first one of the nation that he serves now, and his old one has only its merchants.
 */
function hero_or_merchants(nation: NationId): FleetId {
    const fleet: FleetId = u8(nation * FLEETS_PER_NATION + rand_n(5));
    if (!opt.defector_helpers || kind_of(fleet) !== 0) {
        return fleet;
    }
    if (nation === own_nation()) {
        return g.hero.fleet;
    }
    return fleet === g.hero.fleet ? u8(fleet + rand_n(4) + FleetKind.merchants) : fleet;
}

/** Which fleet an attack is for, see any_prey. Undefined: the nation attacks nobody this month, or with option `livelier_seas` only the hero, who has no title and can't be attacked. */
function pick_prey(): FleetId | undefined {
    const prey = any_prey();
    return opt.livelier_seas && prey === g.hero.fleet && !is_hero_noble() ? undefined : prey;
}
/** The hero's fleet, or a random one of the nation's enemy. */
function any_prey(): FleetId | undefined {
    const nation = nation_ptr(g.port_fleet_nation);
    const enemy = nation.enemy === PLAYER ? own_nation() : nation.enemy;
    const one_of = (first: u16, count: u16): FleetId => u8(enemy * FLEETS_PER_NATION + rand_n(count) + first);
    switch (nation.policy) {
        case Policy.hunt_hero:
        case Policy.pirates_hunt_hero:
            return g.hero.fleet;
        case Policy.attack_stronger:
        case Policy.pirates_hunt_others:
            return fame_ptr(g.hero_id).title <= 2 ? one_of(FleetKind.merchants, 4) : hero_or_merchants(enemy);
        case Policy.attack_weaker:
            return one_of(FleetKind.convoy, 2);
        case Policy.hunt_pirates:
            return u8(rand_n(9) + FLEET_PIRATE_FIRST + 1);
        default:
            return undefined;
    }
}

/** The fleet g.port_fleet knows what to do next (fleet_t.mission): finds out where or against whom, and sends it there. @addr 2DFF:60EB */
export function npc_objective_argument(): void {
    const fleet = g.port_fleet;
    switch (fleet.mission) {
        case Order.go_home:
        case Order.guard_port:
            npc_assign_port_objective(SAME_ORDER, fleet.home_port, fleet);
            break;
        case Order.invest:
        case Order.trade:
            npc_assign_port_objective(SAME_ORDER, nation_ptr(g.port_fleet_nation).target_port, fleet);
            break;
        case Order.attack_merchants:
            npc_assign_fleet_objective(SAME_ORDER, g.hero.fleet, fleet);
            break;
        case Order.hunt:
        case Order.hunt_2: {
            const prey = pick_prey();
            if (prey !== undefined) {
                npc_assign_fleet_objective(SAME_ORDER, prey, fleet);
            }
            break;
        }
        case Order.guard_fleet: {
            const guarded = rand_n(4) + g.port_fleet_nation * FLEETS_PER_NATION + FleetKind.merchants;
            npc_assign_fleet_objective(SAME_ORDER, u8(guarded), fleet);
            break;
        }
    }
}

/** What the policy of this nation says for a fleet with this number, see Order. */
export function order_of_policy(id: FleetId, { policy }: Nation): u8 {
    const kind = kind_of(id);
    const column = kind >= FleetKind.merchants && kind < FleetKind.convoy ? 8 : kind < FleetKind.voyaging ? 4 : 0;
    return u8(shr16(g.npc_objective_table(policy), column) & 0x0F);
}

/**
 * What the fleet g.port_fleet does next, depending on its kind and its nation's policy (see Order). Only fleets that are based in the capital do
 * anything; most pirates aren't, so they only sail out and come home again.
 * @addr 2DFF:620F
 */
export function npc_select_objective(): u16 {
    const nation = nation_ptr(g.port_fleet_nation);
    return g.port_fleet.target !== nation.capital_port ? Order.go_home : order_of_policy(g.fleet_skip, nation);
}
