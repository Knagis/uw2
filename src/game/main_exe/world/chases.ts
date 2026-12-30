// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): a war fleet that happens to see a pirate a few tiles away goes after him, whatever it has to do, and soon lets him go if it can't catch him. Out of the
// hero's sight that takes the fleet's next day: it catches him if it's fast enough to get in a day to where he is by then. In the hero's sight both sail step by step.
//
// Meanwhile the fleet hunts him (Order.hunt or hunt_2), so the DOS game can go on with that, too.
import { g } from "../../gen/globals.ts";
import type { FleetId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEETS } from "../../gen/limits.ts";
import type { Fleet } from "../../gen/types.ts";
import { CHASE } from "../../shared/rules.ts";
import { rand_n } from "../../kl/math.ts";
import { u16, u8, urem16 } from "../../x86/int.ts";
import { fleet_ptr } from "../core/tables.ts";
import { PARTS_OF_A_TICK, speeds_of, Winds } from "../sea/usual_winds.ts";
import { joins_merchant, loses_merchant, merchant_of } from "./escorts.ts";
import { fleet_careers } from "./fleet_careers.ts";
import { fights } from "./fleet_battle.ts";
import { follow } from "./fleet_day.ts";
import { destination, FleetKind, forget_route, is_at_sea, is_free_pirate, is_hunting, is_livelier, is_war_fleet, kind_of, Order, position, set_place, tiles_apart } from "./fleets.ts";
import { is_loaded } from "./local_route.ts";
import { type Cell, cell_at, heading_to, short_way } from "./sea_ways.ts";

/** A pirate at sea, but not one whom the hero has to beat: that's his. */
const can_be_chased = (pirate: Fleet): boolean => is_at_sea(pirate) && pirate.mission !== Order.lie_in_wait;

/** The nearest pirate whom this fleet sees. Not the one that it has just let go, and if it's beside a merchant, not one who is after him: then it stays there. */
function pirate_in_sight(id: FleetId, fleet: Fleet): FleetId | undefined {
    const { let_go, guards } = fleet_careers.of(id), merchant = guards?.is_beside ? merchant_of(id) : undefined;
    let [nearest, shortest]: [FleetId | undefined, u16] = [undefined, u16(CHASE.sees + 1)];
    for (let pirate: FleetId = FLEET_PIRATE_FIRST + 1; pirate < FLEETS.count; pirate++) {
        const his = fleet_ptr(pirate);
        const is_his_prey = merchant !== undefined && is_hunting(his) && his.target === fleet_ptr(merchant).admiral;
        if (can_be_chased(his) && !let_go.some((one) => one.fleet === pirate) && !is_his_prey && tiles_apart(fleet, his) < shortest) {
            [nearest, shortest] = [pirate, tiles_apart(fleet, his)];
        }
    }
    return nearest;
}

/** Looks around: if there is a pirate near by, the fleet goes after him. */
export function looks_for_pirates(id: FleetId, fleet: Fleet): void {
    if (!is_livelier(id) || !is_war_fleet(id) || !is_at_sea(fleet) || fleet.mission === Order.lie_in_wait || fleet_careers.of(id).chase) {
        return;
    }
    const pirate = pirate_in_sight(id, fleet);
    if (pirate === undefined || (is_hunting(fleet) && fleet.target === fleet_ptr(pirate).admiral)) {
        return;
    }
    const { mission, target, dest_x: x, dest_y: y } = fleet;
    loses_merchant(id);
    fleet_careers.change(id, { chase: { pirate, left: CHASE.steps, before: { mission, target, x, y } } });
    fleet.mission = kind_of(id) < FleetKind.voyaging ? Order.hunt : Order.hunt_2;
    fleet.target = fleet_ptr(pirate).admiral;
    follow(fleet);
}

/** The chase is over. After a fight a fleet goes home, as after each one, but an escort goes back to its merchant; without one, all go on with what they had to do. */
function ends(id: FleetId, fleet: Fleet, has_fought: boolean): void {
    const { chase, guards, let_go } = fleet_careers.of(id);
    if (!chase) { // it has lost its commander
        return;
    }
    fleet_careers.change(id, { chase: null, let_go: [...let_go, { fleet: chase.pirate, days: CHASE.rest_days }] });
    if (!has_fought || guards) {
        const { mission, target, x, y } = chase.before;
        [fleet.mission, fleet.target] = [mission, target];
        set_place(destination(fleet), { x, y });
        forget_route(fleet);
        joins_merchant(id, !is_loaded(fleet));
    }
}
/** Something else has given it another order, or there is nobody to chase any more. */
function is_off(id: FleetId, fleet: Fleet): boolean {
    const { chase } = fleet_careers.of(id);
    if (!chase) {
        return true;
    }
    const his = fleet_ptr(chase.pirate);
    if (!is_hunting(fleet) || fleet.target !== his.admiral) {
        const has_lost_him = fleet.mission === Order.go_home; // he has lost his fleet, and it was sent home
        if (has_lost_him) {
            ends(id, fleet, false);
        } else {
            fleet_careers.change(id, { chase: null });
        }
        return true;
    }
    if (!can_be_chased(his)) {
        ends(id, fleet, false);
        return true;
    }
    return false;
}

const A_DAY = 72; // steps
const FARTHEST: u16 = 14; // cells
/** Can it come to where he is now in a day? If so, he may still get away: he sails, too. */
function catches(fleet: Fleet, his: Fleet): boolean {
    const here = cell_at(fleet), way = short_way(here, [cell_at(his)], FARTHEST);
    if (way === undefined) {
        return false;
    }
    const time_of = (one: Fleet): u16 => {
        const winds = new Winds(speeds_of(one));
        let [cell, time]: [Cell, number] = [here, 0];
        for (const next of way) {
            time += winds.step(cell, heading_to(cell, next));
            cell = next;
        }
        return u16(Math.min(time, 0xFFFF));
    };
    const time = Math.max(time_of(fleet), 1);
    return time <= A_DAY * PARTS_OF_A_TICK && rand_n(u16(CHASE.luck * time)) < Math.max(time_of(his), 1);
}
/** Another day since it has let pirates go, or since a pirate has let somebody go. */
export function rests_from_chase(id: FleetId): void {
    const { let_go } = fleet_careers.of(id);
    if ((is_livelier(id) || is_free_pirate(id)) && let_go.length > 0) {
        fleet_careers.change(id, { let_go: let_go.filter(({ days }) => days > 1).map(({ fleet, days }) => ({ fleet, days: u8(days - 1) })) });
    }
}
/** The day of a fleet out of the hero's sight that is after a pirate. False: it isn't, and has its usual day. */
export function chase_day(id: FleetId, fleet: Fleet): boolean {
    if (!is_livelier(id) || is_off(id, fleet)) {
        return false;
    }
    const his = fleet_ptr(fleet_careers.of(id).chase!.pirate), has_caught_him = catches(fleet, his);
    let has_fought = false;
    if (has_caught_him) {
        set_place(position(fleet), position(his));
        has_fought = fights(his.admiral, fleet);
    }
    ends(id, fleet, has_fought);
    return true;
}

const LOOKS_AGAIN = 6, LOOKS_AROUND = 12; // steps
/** A step of a fleet in the hero's sight: is it after a pirate, or does it see one? Not every fleet looks around in the same step, and none in each. */
export function chase_step(id: FleetId, fleet: Fleet): void {
    if (!is_livelier(id) || !is_war_fleet(id)) {
        return;
    }
    if (!fleet_careers.of(id).chase) {
        if (urem16(g.time_tick + id, LOOKS_AROUND) === 0) {
            looks_for_pirates(id, fleet);
        }
        return;
    }
    if (is_off(id, fleet)) {
        return;
    }
    const chase = fleet_careers.of(id).chase!;
    if (chase.left === 0) {
        ends(id, fleet, false);
        return;
    }
    fleet_careers.change(id, { chase: { ...chase, left: u8(chase.left - 1) } });
    if (urem16(chase.left, LOOKS_AGAIN) === 0) {
        follow(fleet);
    }
}
/** After a battle in the hero's sight. */
export function chase_has_fought(id: FleetId, fleet: Fleet): void {
    ends(id, fleet, true);
}
