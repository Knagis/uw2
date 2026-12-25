// Where a fleet in the loaded piece of the sea steers to: from tile to tile, on a straight line to the next point of its way (sea.md section 5; JohanLi's
// fleet-navigation.md). The points come from world/navigation.ts and, around coasts, from world/local_route.ts.
import { g } from "../../gen/globals.ts";
import type { Fleet } from "../../gen/types.ts";
import { int_abs, int_sign } from "../../kl/math.ts";
import { idiv16, imul16, s16, u16 } from "../../x86/int.ts";
import { destination, position, RouteFlag, waypoint } from "../world/fleets.ts";
import { nav_local_waypoint } from "../world/local_route.ts";
import { nav_at_target, nav_route_state, next_goal } from "../world/navigation.ts";
import { STOPPED } from "./steps.ts";

/** nav_heading_toward: there is no way to where the fleet wants to go. */
export const NO_WAY = 0xFFFF;

/**
 * In which direction the fleet has to go now: 0 to 7, 8 if it's at its destination (or at the point it sails for), NO_WAY if it can't get there. It goes a
 * tile at a time along the longer side of the way, and now and then one to the side: fleet_route_t.accum counts when (Bresenham's line). A new line begins
 * in the middle, if RouteFlag.new_line says so; else with what is left of the last one.
 * @addr 2DFF:38D1
 */
export function nav_heading_toward(fleet: Fleet): u16 {
    const here = position(fleet);
    if (nav_at_target(destination(fleet), here) !== 0) {
        return STOPPED;
    }
    if (nav_route_state(fleet) === 0) {
        return NO_WAY;
    }
    const { route } = fleet;
    const goal = next_goal(fleet);
    const [dx, dy] = [s16(goal.x - here.x), s16(goal.y - here.y)];
    const [far_x, far_y] = [int_abs(dx), int_abs(dy)];
    if (route.flags & RouteFlag.new_line) {
        route.accum = s16(-idiv16(far_x, 2));
        route.flags &= ~RouteFlag.new_line;
    }
    const is_flat = far_y < far_x;
    const [long, short] = is_flat ? [far_x, far_y] : [far_y, far_x];
    route.accum = s16(route.accum + short);
    const goes_aside = route.accum >= 0;
    if (goes_aside) {
        route.accum = s16(route.accum - long);
    }
    const across = is_flat || goes_aside ? int_sign(dx) : 0;
    const down = !is_flat || goes_aside ? int_sign(dy) : 0;
    return g.heading_from_sign(u16(imul16(down + 1, 3) + across + 1));
}

/** The fleet has run into land: looks for the way to its waypoint again, only as far as it's straight. @addr 1E5F:5DDD */
export function nav_rerun_local_search(fleet: Fleet): void {
    nav_local_waypoint(waypoint(fleet), 0, position(fleet));
}
