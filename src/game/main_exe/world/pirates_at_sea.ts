// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): what the pirates 61 to 69 do. Each hunts in the waters around his own port: he sails from the roads of one port to those of the next, goes after merchants
// who come near, and after the hero if he has a title, and lets them go when they leave these waters. After a robbery he lies low in port. The two of Algiers also sail to wherever the hero is, as in the original; two of
// Tunis go on raids (raids.ts). All of them flee from stronger war fleets (flights.ts).
//
// For the DOS game they are out to rob merchants (Order.attack_merchants), hunt somebody (Order.hunt) or sail home.
import { g } from "../../gen/globals.ts";
import type { FleetId, PersonId, PortId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEETS, ID_NONE, NATION_NONE, PORT_ECONOMY } from "../../gen/limits.ts";
import { CELL } from "../../gen/sea_cells.ts";
import type { Fleet } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { HERO_AS_PREY, PIRATE_HOMES, PIRATES, RAIDS } from "../../shared/rules.ts";
import { u16, type u8, udiv16, urem16 } from "../../x86/int.ts";
import { head_start } from "../battle/head_start.ts";
import { Outcome } from "../battle/units.ts";
import { is_hidden } from "../core/hidden_ports.ts";
import { fleet_ptr, nation_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { sails_unseen } from "../sea/fleet_courses.ts";
import { ports_by_sea } from "../sea/fleet_plans.ts";
import { gets_better_ships, steps_above } from "./better_ships.ts";
import { escort_beside } from "./escorts.ts";
import { fights } from "./fleet_battle.ts";
import { fleet_careers, RaidStage } from "./fleet_careers.ts";
import { npc_encounter_check, npc_pursuit_refresh } from "./fleet_day.ts";
import { destination, fleet_of, FleetFlag, is_at_sea, is_free_pirate, is_hunting, is_merchant, kind_of, Order, type Place, tiles_apart } from "./fleets.ts";
import { flees, is_stronger } from "./flights.ts";
import { is_loaded } from "./local_route.ts";
import { cruise_to, go_home, is_hero_noble, npc_assign_fleet_objective, order_of_policy } from "./orders.ts";
import { begins_raid, begins_to_hunt_there, raid_day, raid_ends } from "./raids.ts";
import { roads_of } from "./sea_distance.ts";
import { cell_at, short_way } from "./sea_ways.ts";

export const home_of = (id: FleetId): PortId => PIRATE_HOMES[id - FLEET_PIRATE_FIRST - 1]!;

// ------------------------------------------------------------ whom he hunts
/** He leaves everybody alone: on the way to a raid, or home after a fight. */
function is_peaceful(id: FleetId): boolean {
    const { lies_low, raid } = fleet_careers.of(id);
    return lies_low || raid?.stage === RaidStage.out || raid?.stage === RaidStage.home;
}
const is_hungry = (id: FleetId): boolean => fleet_careers.of(id).raid?.stage === RaidStage.hungry;
/** The middle of the waters in which he hunts: his port, or that of his raid. Undefined: there are no limits. */
function waters_of(id: FleetId): Place | undefined {
    const { raid, trails_hero } = fleet_careers.of(id);
    return trails_hero || is_hungry(id) ? undefined : port_ptr(raid ? raid.port : home_of(id));
}
/** Can he rob this fleet now? It's at sea, in his waters, and no escort beside it is stronger than he is. */
function is_in_reach(id: FleetId, prey: FleetId): boolean {
    const fleet = fleet_ptr(prey), waters = waters_of(id);
    if (!is_at_sea(fleet) || fleet.mission === Order.lie_in_wait || (waters && tiles_apart(fleet, waters) > (fleet_careers.of(id).raid ? RAIDS.waters : PIRATES.waters))) {
        return false;
    }
    if (prey === g.hero.fleet) {
        return is_hero_noble() && g.cur_port === ID_NONE && !head_start.counts;
    }
    const escort = escort_beside(prey);
    return (escort === undefined || !is_stronger(escort, id)) && (is_merchant(prey) || !is_stronger(prey, id));
}
/** Merchants, and the hero as if he were one. Who sails home from a raid hungry takes the first fleet of any kind. */
const is_prey = (id: FleetId, other: FleetId): boolean => other === g.hero.fleet || (kind_of(other) !== 0 && (is_merchant(other) || is_hungry(id)));

function lets_go(id: FleetId, prey: FleetId, days: u8): void {
    const { let_go } = fleet_careers.of(id);
    fleet_careers.change(id, { let_go: [...let_go.filter(({ fleet }) => fleet !== prey), { fleet: prey, days }] });
}
/** Pirates want bigger prey than themselves, see HERO_AS_PREY. */
const wants_hero = (fleet: Fleet): boolean => rand_n(100) < HERO_AS_PREY[steps_above(fleet, g.hero_fleet)]!;

/** The nearest one whom he can rob, not too far away. If that's the hero and he doesn't want him, he leaves him alone for some days. */
function finds_prey(id: FleetId, fleet: Fleet): FleetId | undefined {
    const { let_go, raid } = fleet_careers.of(id), near: (readonly [far: u16, prey: FleetId])[] = [], hears = raid?.stage === RaidStage.there ? RAIDS.hears : PIRATES.hears;
    for (let prey: FleetId = 0; prey < FLEET_PIRATE_FIRST; prey++) {
        const far = tiles_apart(fleet_ptr(prey), fleet);
        if (far <= hears && is_prey(id, prey) && !let_go.some((one) => one.fleet === prey) && is_in_reach(id, prey)) {
            near.push([far, prey]);
        }
    }
    const farthest = by_sea(hears);
    for (const [, prey] of near.toSorted(([a], [b]) => a - b)) {
        if (short_way(cell_at(fleet), [cell_at(fleet_ptr(prey))], farthest) === undefined) {
            continue; // on the other side of a cape
        }
        if (prey !== g.hero.fleet || wants_hero(fleet)) {
            return prey;
        }
        lets_go(id, prey, PIRATES.rest_days);
    }
    return undefined;
}

// ------------------------------------------------------------ what he does
/** So many cells by sea the ports in front of which he looks for prey are away at most: half as far again as his waters reach. */
const by_sea = (waters: u16): u16 => udiv16(u16(3 * waters), 2 * CELL);
/** Tiles: from one port to the next he is under way for some days, if there is one so far away. */
const WORTH_SAILING: u16 = 30;
/** Some ports in the waters around this one, as it comes. */
function calls_around(center: PortId, waters: u16): PortId[] {
    const all = ports_by_sea(center, by_sea(waters)).filter((port) => tiles_apart(port_ptr(port), port_ptr(center)) <= waters && port < PORT_ECONOMY.count && !is_hidden(port)), calls: PortId[] = [];
    for (let here = center; calls.length < PIRATES.calls && all.length > 0; here = calls.at(-1)!) {
        const far = all.filter((port) => tiles_apart(port_ptr(port), port_ptr(here)) >= WORTH_SAILING), some = far.length > 0 ? far : all;
        calls.push(...all.splice(all.indexOf(some[rand_n(u16(some.length))]!), 1));
    }
    return calls;
}
/** He goes on with what he has to do: to where the hero is, to where he raids, to the next port in his waters, or home. */
function goes_on(id: FleetId, fleet: Fleet): void {
    const { raid, ahead, lies_low, trails_hero } = fleet_careers.of(id);
    if (raid?.stage === RaidStage.out) {
        cruise_to(fleet, roads_of(raid.port));
    } else if (trails_hero) {
        npc_assign_fleet_objective(Order.hunt, g.hero.fleet, fleet);
    } else if (lies_low || ahead.length === 0) {
        go_home(fleet);
    } else {
        cruise_to(fleet, roads_of(ahead[0]!));
    }
}
/** Whom he has hunted has got away: he leaves him alone for some days and goes on. */
function loses(id: FleetId, fleet: Fleet, prey: FleetId): void {
    if (prey < FLEETS.count) {
        lets_go(id, prey, PIRATES.rest_days);
    }
    fleet_careers.change(id, { trails_hero: false });
    goes_on(id, fleet);
}
/** Something else has sent him home: a battle, a duty that is over. */
function is_sent_home(id: FleetId): void {
    raid_ends(id);
    fleet_careers.change(id, { ahead: [], trails_hero: false });
}
/** He is where he wanted to be, and nobody is there. */
function looks_elsewhere(id: FleetId, fleet: Fleet): void {
    const { raid, ahead: [, ...ahead] } = fleet_careers.of(id);
    if (raid?.stage === RaidStage.out) {
        begins_to_hunt_there(id);
        fleet_careers.change(id, { ahead: calls_around(raid.port, RAIDS.waters) });
    } else {
        fleet_careers.change(id, { ahead: raid?.stage === RaidStage.there && ahead.length === 0 ? calls_around(raid.port, RAIDS.waters) : ahead });
    }
    goes_on(id, fleet);
}

/** He looks around, `passed` steps of the time after the last time: flees, hunts, or sails on. Some decisions he makes once a day. */
function looks_around(id: FleetId, fleet: Fleet, { passed, is_new_day }: { readonly passed: u8; readonly is_new_day: boolean }): void {
    const now = fleet_careers.of(id), is_homeward = fleet.mission === Order.go_home;
    if (is_homeward && now.flees === 0 && (now.ahead.length > 0 || now.trails_hero || now.raid?.stage === RaidStage.out || now.raid?.stage === RaidStage.there)) {
        is_sent_home(id);
    }
    const go_on = (): void => goes_on(id, fleet), loses_prey = (): void => {
        if (is_hunting(fleet)) {
            lets_go(id, person_ptr(fleet.target).fleet, 2);
            fleet_careers.change(id, { trails_hero: false });
        }
    };
    if (flees(id, fleet, passed, { goes_on: go_on, loses_prey })) {
        return;
    }
    if (is_hunting(fleet)) {
        const prey = person_ptr(fleet.target).fleet, gives_up = is_new_day && rand_n(now.trails_hero ? TRAILS_FOR : PIRATES.gives_up_in) === 0;
        const is_worth_it = prey < FLEETS.count && !is_peaceful(id) && !now.let_go.some((one) => one.fleet === prey) && (now.trails_hero ? is_hero_noble() : is_in_reach(id, prey));
        if (gives_up || !is_worth_it) {
            loses(id, fleet, prey);
        }
        return;
    }
    const prey = is_peaceful(id) ? undefined : finds_prey(id, fleet);
    if (prey !== undefined) {
        npc_assign_fleet_objective(Order.hunt, prey, fleet);
    } else if (is_new_day && now.ahead.length === 0 && is_hungry(id)) {
        goes_on(id, fleet);
    } else if (is_new_day && fleet.mission === Order.attack_merchants && tiles_apart(fleet, destination(fleet)) <= AT_PLACE && rand_n(PIRATES.stays_in) !== 0) {
        looks_elsewhere(id, fleet);
    }
}
/** Tiles. */
const AT_PLACE: u16 = 4;
/** Who is after the hero anywhere in the world gives up one day in so many, as in the original. */
const TRAILS_FOR = 15;

// ------------------------------------------------------------ his day
const A_DAY = 72, LOOKS_AROUND = 12; // steps
const is_out = ({ mission }: Fleet): boolean => mission === Order.go_home || (mission >= Order.attack_merchants && mission <= Order.hunt_for_good);
/** The day of a pirate. True: he was at sea out of the hero's sight, and that was all. */
export function pirate_day(id: FleetId, fleet: Fleet): boolean {
    if (!is_free_pirate(id)) {
        return false;
    }
    raid_day(id);
    if (!is_at_sea(fleet) || !is_out(fleet)) {
        return false;
    }
    const is_seen = is_loaded(fleet);
    if (head_start.has_lost_him(id)) {
        return !is_seen;
    }
    looks_around(id, fleet, { passed: is_seen ? 0 : A_DAY, is_new_day: true });
    if (is_seen) {
        return false;
    }
    if (is_hunting(fleet)) {
        npc_pursuit_refresh(fleet);
        const met = npc_encounter_check(fleet);
        if (met !== ID_NONE && met !== g.hero_id && !is_loaded(fleet_of(met))) {
            attacks(id, fleet, met);
            return true;
        }
    }
    if ((fleet.flags & FleetFlag.in_port) === 0) {
        sails_unseen(fleet);
    }
    return true;
}
/** Out of the hero's sight. Somebody who has got away he leaves alone. */
function attacks(id: FleetId, fleet: Fleet, met: PersonId): void {
    const prey = person_ptr(met).fleet;
    if (!fights(met, fleet)) {
        loses(id, fleet, prey);
    }
}
/** A step of a pirate in the hero's sight: now and then he looks around. */
export function pirate_step(id: FleetId, fleet: Fleet): void {
    if (urem16(g.time_tick + id, LOOKS_AROUND) === 0 && is_free_pirate(id) && is_out(fleet) && !head_start.has_lost_him(id)) {
        looks_around(id, fleet, { passed: LOOKS_AROUND, is_new_day: false });
    }
}

// ------------------------------------------------------------ after a battle
/** He has had a battle with another fleet of the computer's. Whom he has attacked, or by whom he was beaten: then he sails home. After a robbery or a defeat he stays there for a long time. */
export function pirate_has_fought(id: FleetId, fleet: Fleet, { has_attacked, has_robbed, is_beaten }: { readonly has_attacked: boolean; readonly has_robbed: boolean; readonly is_beaten: boolean }): void {
    if (!is_free_pirate(id) || (!has_attacked && !is_beaten)) {
        return;
    }
    is_sent_home(id);
    if (has_robbed || is_beaten) {
        fleet_careers.change(id, { lies_low: true });
    }
    go_home(fleet);
}
/** After a battle with the hero in which he hasn't lost his fleet. */
export function pirate_has_met_hero(id: FleetId): void {
    if (!is_free_pirate(id)) {
        return;
    }
    const { battle_outcome } = g, has_robbed = battle_outcome === Outcome.surrendered, is_beaten = battle_outcome === Outcome.enemy_left, fleet = fleet_ptr(id);
    if (has_robbed || is_beaten || fleet_careers.of(id).raid) {
        pirate_has_fought(id, fleet, { has_attacked: true, has_robbed, is_beaten });
    } else if (battle_outcome === Outcome.hero_left && head_start.has_lost_him(id)) {
        lets_go(id, g.hero.fleet, PIRATES.rest_days); // he stays where he is for a day, and then sees that he has lost him
    } else if (battle_outcome === Outcome.hero_left) {
        loses(id, fleet, g.hero.fleet);
    }
}

// ------------------------------------------------------------ at home
const TRAILERS: readonly FleetId[] = [65, 66];
/** Does he sail to where the hero is? In the original only one of the two of Algiers does it at a time, in the months in which the pirates aren't after the hero by name. */
function trails(id: FleetId, fleet: Fleet): boolean {
    return TRAILERS.includes(id) && is_hero_noble() && order_of_policy(id, nation_ptr(NATION_NONE)) === Order.attack_merchants && !TRAILERS.some((other) => fleet_careers.of(other).trails_hero) && wants_hero(fleet);
}
/** He is at home, is repaired, has new money, and gets something to do. */
export function pirate_gets_orders(id: FleetId, fleet: Fleet): void {
    const home = home_of(id), is_at_home = fleet.target === home;
    fleet.home_port = home;
    gets_better_ships(id);
    fleet_careers.change(id, { ahead: [], days: 0, flees: 0, lies_low: false, raid: null, trails_hero: false });
    if (is_at_home && begins_raid(id) === undefined) {
        const trails_hero = trails(id, fleet);
        fleet_careers.change(id, { trails_hero, ahead: trails_hero ? [] : calls_around(home, PIRATES.waters) });
    }
    goes_on(id, fleet);
}
