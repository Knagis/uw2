// How the computer's fleets sail in the loaded piece of the sea around the hero: one step in every tick (sea.md section 5). All others have one turn a day,
// see world/fleet_day.ts.
import { g } from "../../gen/globals.ts";
import type { FleetId, PersonId } from "../../gen/ids.ts";
import { FLEETS, ID_NONE } from "../../gen/limits.ts";
import type { Fleet } from "../../gen/types.ts";
import { mouse_buttons } from "../../kl/input/mouse.ts";
import { int_sign } from "../../kl/math.ts";
import { irem16, s16, s8, type u16, u8 } from "../../x86/int.ts";
import { head_start } from "../battle/head_start.ts";
import { locals, type ResumePoint } from "../core/resume.ts";
import { fleet_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { chase_has_fought, chase_step } from "../world/chases.ts";
import { escort_beside, is_beside_merchant, joins_merchant, takes_escort_along } from "../world/escorts.ts";
import { attack_hero, fights } from "../world/fleet_battle.ts";
import { follow, jump_on } from "../world/fleet_day.ts";
import { destination, fleet_of, FleetFlag, id_of, is_free_pirate, Order, position, RouteFlag } from "../world/fleets.ts";
import { fleet_ai_in_port, npc_arrive_port } from "../world/in_port.ts";
import { PART_WIDTH, sea_block_blocked, sea_in_loaded_window, WINDOW } from "../world/local_route.ts";
import { nav_at_target, wants_out } from "../world/navigation.ts";
import { go_home } from "../world/orders.ts";
import { pirate_step } from "../world/pirates_at_sea.ts";
import { fleet_calc_speed } from "./fleet_speed.ts";
import { nav_heading_toward, nav_rerun_local_search, NO_WAY } from "./steering.ts";
import { type Advance, arrive_on_tile, direction_of, slide_along_coast, step_or_turn, STOPPED, strength_of, TILE_PARTS } from "./steps.ts";

/** Are both fleets on the same tile? */
const meet = (a: Fleet, b: Fleet): boolean => nav_at_target(position(a), position(b)) !== 0;

/**
 * Whom this fleet attacks now, because he is on the same tile; ID_NONE: nobody. Those who are after merchants only find the hero, and hunt from then on.
 * Those who hunt somebody find only him, and not in a port; if he has no fleet any more, they go home. Option `flee_head_start`: nobody finds the hero just after he has got away from somebody.
 * Option `livelier_seas`: pirates decide before whom they hunt, see world/pirates_at_sea.ts.
 * @addr 0FC4:ABC1
 */
export function fleet_find_obj_at_cell(fleet: Fleet): PersonId {
    if (fleet.mission < Order.attack_merchants || fleet.mission > Order.hunt_for_good) {
        return ID_NONE;
    }
    if (fleet.mission === Order.attack_merchants) {
        if (head_start.counts || is_free_pirate(id_of(fleet)) || !meet(fleet, g.hero_fleet)) {
            return ID_NONE;
        }
        fleet.mission = Order.hunt;
        return g.hero_fleet.admiral;
    }
    const prey = fleet_of(fleet.target);
    if ((prey.flags & FleetFlag.active) === 0) {
        go_home(fleet);
        return ID_NONE;
    }
    if (head_start.counts && prey.p === g.hero_fleet.p) {
        return ID_NONE;
    }
    return (prey.flags & (FleetFlag.in_port | FleetFlag.story)) === 0 && meet(fleet, prey) ? fleet.target : ID_NONE;
}

/** A step of a computer fleet in x or in y, `sub`: its sub_x or sub_y. */
function advance(sub: u8, step: s8, speed: u8): Advance {
    const velocity = s8(step * speed);
    const there = u8(sub + velocity);
    return { velocity, sub: there, tiles: there < TILE_PARTS ? 0 : velocity < 0 ? -1 : 1 };
}

/**
 * One step of a computer fleet with this speed. The current doesn't carry it along, it only changes its speed (fleet_calc_speed). Returns true if there
 * is land; then the fleet stays where it is. Where the loaded piece ends it goes a tile further, whatever is there.
 * @addr 0FC4:AE90
 */
export function fleet_step(heading: u8, speed: u8, fleet: Fleet): boolean {
    const [dx, dy] = [g.heading_dx(heading), g.heading_dy(heading)];
    const [across, down] = [advance(fleet.sub_x, dx, speed), advance(fleet.sub_y, dy, speed)];
    const [column, row] = [irem16(s16(fleet.x), PART_WIDTH), s16(fleet.y)];
    let [x, y] = [s16(column + across.tiles), s16(row + down.tiles)];
    const in_piece = (n: s16, first: u16): boolean => n >= s16(first) && n < s16(first + WINDOW);
    let leaves = false;
    if (!in_piece(x, g.window_x)) {
        [x, y] = [s16(x + int_sign(across.velocity)), row];
        leaves = true;
    }
    if (!in_piece(y, g.window_y)) {
        [x, y] = [column, s16(y + int_sign(down.velocity))];
        leaves = true;
    }
    if (leaves || sea_block_blocked(x, y) === 0) {
        arrive_on_tile(fleet, x, y, across, down);
        return false;
    }
    if (sea_block_blocked(s16(fleet.x + dx), s16(fleet.y + dy)) !== 0) {
        return true;
    }
    slide_along_coast(fleet, across, down);
    return false;
}

/** A fleet is exactly where it was going: a port, or the place where somebody was whom it hunts or guards. Robbers stay there. */
function is_there(fleet: Fleet): void {
    switch (fleet.mission) {
        case Order.attack_merchants:
            break;
        case Order.hunt:
        case Order.hunt_2:
        case Order.hunt_for_good:
        case Order.guard_fleet:
        case Order.meet_hero:
            follow(fleet);
            fleet.flags &= ~(FleetFlag.in_port | FleetFlag.arrived) & 0xFF;
            joins_merchant(g.fleet_skip, false);
            break;
        default:
            npc_arrive_port(fleet);
    }
}

/**
 * A fleet at sea, near the hero: it attacks the one that it's after, or sails on. If it has just found out that there is no way to where it wants to go, the
 * original takes the low byte of NO_WAY for its heading, 255, and reads the step from behind the tables: south, at twice the speed. Option
 * `fleet_no_way_heading`. After that it sails straight there, as far as it can. Option `flee_head_start`: one that has just lost the hero stays where it is. Option `livelier_seas`: a merchant isn't faster than the
 * escort beside him.
 */
function fleet_sails(fleet: Fleet, wind: u8, current: u8): void {
    if (head_start.has_lost_him(g.fleet_skip) && fleet.mission >= Order.attack_merchants && fleet.mission <= Order.hunt_for_good) {
        return;
    }
    const met = fleet_find_obj_at_cell(fleet);
    if (met !== ID_NONE) {
        if (fights(met, fleet)) {
            chase_has_fought(g.fleet_skip, fleet);
        }
        return;
    }
    if (nav_at_target(destination(fleet), position(fleet)) !== 0) {
        is_there(fleet);
    }
    const way = nav_heading_toward(fleet);
    if (way === NO_WAY && opt.fleet_no_way_heading) {
        return;
    }
    if (wants_out(fleet)) {
        jump_on(fleet);
        return;
    }
    const heading = u8(way);
    if (heading === STOPPED) {
        fleet.flags |= FleetFlag.arrived;
        return;
    }
    fleet.heading = heading;
    const speed_of = (one: Fleet): u8 => fleet_calc_speed(direction_of(wind), strength_of(wind), one, direction_of(current), strength_of(current));
    const escort = escort_beside(g.fleet_skip);
    let speed = speed_of(fleet);
    if (escort !== undefined) {
        fleet_ptr(escort).heading = heading;
        speed = Math.min(speed, speed_of(fleet_ptr(escort))) as u8;
    }
    if (step_or_turn(heading, (to) => fleet_step(to, speed, fleet))) {
        nav_rerun_local_search(fleet);
    }
}

const RIGHT_BUTTON = 0x82; // mouse_buttons: only this one
const PAUSE = 1; // g.sea_input_flags

/**
 * Every tick: the 70 fleets except the hero's. Those in a port have their turn at midnight; those in the loaded piece of the sea sail, unless they are on
 * land. After a battle (g.fleet_skip) or at the end of the game the others wait for the next tick. Before each one the game looks at the mouse, so that
 * no click with the right button is missed. `from`: go on with the battle of a snapshot that the fleet locals.attacking_fleet has begun.
 * @addr 0FC4:B01D
 */
export function fleet_ai_tick(from?: ResumePoint): void {
    const { wind, current } = g;
    if (!from) {
        g.fleet_skip = 0;
        head_start.passes();
    }
    for (let id: FleetId = from ? locals.attacking_fleet : 0; g.exit_code === 0 && g.fleet_skip < FLEETS.count; id++) {
        if (from) {
            attack_hero(fleet_ptr(id), from);
            from = undefined;
        } else {
            if (mouse_buttons() === RIGHT_BUTTON) {
                g.sea_input_flags |= PAUSE;
            }
            fleet_turn(fleet_ptr(id), wind, current);
        }
        g.fleet_skip = u8(g.fleet_skip + 1);
    }
}

function fleet_turn(fleet: Fleet, wind: u8, current: u8): void {
    if (fleet.p === g.hero_fleet.p || (fleet.flags & FleetFlag.active) === 0) {
        return;
    }
    if (fleet.flags & FleetFlag.in_port && g.time_tick === 0) {
        takes_escort_along(g.fleet_skip, () => fleet_ai_in_port(fleet));
    }
    if (fleet.flags & FleetFlag.in_port || sea_block_blocked(s16(fleet.x), s16(fleet.y)) !== 0) {
        return;
    }
    if (g.cur_port === ID_NONE && sea_in_loaded_window(position(fleet)) !== 0) {
        chase_step(g.fleet_skip, fleet);
        pirate_step(g.fleet_skip, fleet);
        if (is_beside_merchant(g.fleet_skip)) {
            return;
        }
        joins_merchant(g.fleet_skip, false);
        takes_escort_along(g.fleet_skip, () => fleet_sails(fleet, wind, current));
    } else {
        fleet.route.flags &= ~RouteFlag.to_waypoint;
    }
}
