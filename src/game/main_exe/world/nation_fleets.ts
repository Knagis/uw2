// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): what the fleets of the six nations do. All of them are at sea at once. Each merchant has a port of his own, and those whose ships are fit for it cross the
// ocean; one convoy patrols, two voyaging fleets escort merchants, and one of each kind does what the nation's policy says, as in the original. They only get orders that the original knows, so the DOS game can go on.
import type { FleetId, NationId, PersonId, PortId } from "../../gen/ids.ts";
import { FLEET_SHIPS, FLEETS, FLEETS_PER_NATION, ID_NONE, NATION_NONE, PORT_ECONOMY } from "../../gen/limits.ts";
import type { Fleet } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { MERCHANTS_COUNT_IN, OCEAN_CALLS, OCEAN_STEP, OCEAN_TRADES, type OceanTrade, PATROL, PATROL_REACH, PRECIOUS_GOODS, RICH_GOLD, RICH_GOODS } from "../../shared/rules.ts";
import { mul16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { is_hidden } from "../core/hidden_ports.ts";
import { fleet_ptr, nation_ptr, person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, ship_ptr } from "../core/tables.ts";
import { commanders_nation, CONTROLLER } from "../port/controller.ts";
import { is_ship } from "../port/ships.ts";
import { are_ships_fit, gets_better_ships, has_success } from "./better_ships.ts";
import { begins_to_guard, escort_of, is_beside_merchant, loses_merchant, merchant_of, sails_to_merchant, waits_for_escort } from "./escorts.ts";
import { fleet_careers } from "./fleet_careers.ts";
import { FleetFlag, FleetKind, is_livelier, is_war_fleet, kind_of, nation_of, Order, type Place, tiles_apart } from "./fleets.ts";
import { new_money } from "./fleet_refill.ts";
import { ports_for_merchants } from "./nations.ts";
import { go_home, npc_assign_fleet_objective, npc_assign_port_objective, npc_objective_argument, order_of_policy } from "./orders.ts";
import { cell_at, short_way } from "./sea_ways.ts";

const EUROPE = 0; // port_economy_t.region
const policy_order = (id: FleetId): u8 => order_of_policy(id, nation_ptr(nation_of(id)));
const is_in_port = ({ flags }: Fleet): boolean => (flags & FleetFlag.in_port) !== 0;
const is_active = ({ flags }: Fleet): boolean => (flags & FleetFlag.active) !== 0;
const same_place = (one: Place, other: Place): boolean => one.x === other.x && one.y === other.y;
const merchants_of = (nation: NationId): FleetId[] => Array.from({ length: FleetKind.convoy - FleetKind.merchants }, (_, i) => u8(nation * FLEETS_PER_NATION + FleetKind.merchants + i));

/** So many of these at random, in the order in which they are drawn. */
function some_of<T>(all: readonly T[], count: number): T[] {
    const [left, some]: [T[], T[]] = [[...all], []];
    while (some.length < count && left.length > 0) {
        some.push(...left.splice(rand_n(u16(left.length)), 1));
    }
    return some;
}
/** The nearest one first, then the one that is nearest to that, and so on. */
function one_after_the_other(ports: readonly PortId[], from: Place): PortId[] {
    const [left, way]: [PortId[], PortId[]] = [[...ports], []];
    for (let here = from; left.length > 0; here = port_ptr(way.at(-1)!)) {
        const nearest = left.reduce((one, other) => (tiles_apart(port_ptr(other), here) < tiles_apart(port_ptr(one), here) ? other : one));
        left.splice(left.indexOf(nearest), 1);
        way.push(nearest);
    }
    return way;
}

// ------------------------------------------------------------ where merchants go
/** Are its ships good enough to cross the ocean? */
const is_fit = (id: FleetId): boolean => is_livelier(id) && is_active(fleet_ptr(id)) && are_ships_fit(fleet_ptr(id), OCEAN_STEP);
const ports_of = ({ ports }: OceanTrade): PortId[] => ports.flatMap(([first, last]) => Array.from({ length: last - first + 1 }, (_, i) => u8(first + i))).filter((port) => !is_hidden(port));

/** To which part of the world this merchant has to sail now: where one of his nation is missing; or where another nation is, if that has too few fleets that can. Undefined: he is free. */
function ocean_for(id: FleetId): u8 | undefined {
    const own = nation_of(id), nations = OCEAN_TRADES[0]!.fleets.map((_, nation) => u8(nation));
    const sail_there = (ocean: number, nation: NationId): number => merchants_of(nation).filter((one) => one !== id && is_active(fleet_ptr(one)) && fleet_careers.of(one).ocean === ocean).length;
    const missing = OCEAN_TRADES.findIndex(({ fleets }, ocean) => sail_there(ocean, own) < fleets[own]!);
    if (missing >= 0) {
        return u8(missing);
    }
    const fit = nations.map((nation) => merchants_of(nation).filter(is_fit).length);
    const place = OCEAN_TRADES.findIndex(({ fleets }, ocean) => {
        const before = (nation: NationId): number => OCEAN_TRADES.slice(0, ocean).reduce((sum, { fleets: others }) => sum + others[nation]!, 0);
        const cannot = nations.reduce((sum, nation) => sum + Math.max(0, fleets[nation]! - Math.max(0, fit[nation]! - before(nation))), 0);
        const helpers = nations.reduce((sum, nation) => sum + Math.max(0, sail_there(ocean, nation) - fleets[nation]!), 0);
        return helpers < cannot;
    });
    return place < 0 ? undefined : u8(place);
}

/** A port for a merchant who is free: the one of his nation this month if nobody else sails there, else one drawn in the same way. None that a story hides. */
function port_for(id: FleetId): PortId {
    const nation = nation_of(id), { target_port, capital_port } = nation_ptr(nation), can_cross = is_fit(id);
    const taken = merchants_of(nation).filter((one) => one !== id).map(fleet_ptr).filter(({ mission }) => mission === Order.invest || mission === Order.trade).map(({ target }) => target);
    const is_right = (port: PortId): boolean => port !== capital_port && !is_hidden(port) && !taken.includes(port) && (can_cross || port_economy_ptr(port).region === EUROPE);
    if (is_right(target_port)) {
        return target_port;
    }
    const all = Array.from({ length: PORT_ECONOMY.count }, (_, port) => u8(port)), ports = ports_for_merchants(nation, is_right) ?? all.filter(is_right);
    for (;;) {
        for (const port of ports) {
            if (rand_n(5) === 0) {
                return port;
            }
        }
    }
}

/** A merchant leaves home. If there is an escort for him he is rich. */
function sails_to_trade(id: FleetId, fleet: Fleet): void {
    const ocean = is_fit(id) ? ocean_for(id) : undefined;
    const [first, ...ahead] = ocean === undefined ? [port_for(id)] : one_after_the_other(some_of(ports_of(OCEAN_TRADES[ocean]!), OCEAN_CALLS), fleet);
    fleet_careers.change(id, { ocean: ocean ?? null, ahead, is_rich: false });
    npc_assign_port_objective(policy_order(id), first!, fleet);
    if (is_in_port(fleet)) {
        return; // there is no water beside the port
    }
    const escort = escort_from_home(id), before = escort_of(id);
    if (before !== undefined && before !== escort && (escort !== undefined || is_in_port(fleet_ptr(before)))) {
        fleet_careers.change(before, { guards: null });
    }
    if (escort !== undefined) {
        is_made_ready(escort);
        begins_to_guard(escort, id, true);
        fleet.money = u16(RICH_GOLD.least + uint_min(udiv16(nation_ptr(nation_of(id)).power, RICH_GOLD.power), RICH_GOLD.most - RICH_GOLD.least));
        fleet_careers.change(id, { is_rich: true });
    }
}

// ------------------------------------------------------------ in a port
/** Of the merchants, who are many more than in the original, only one in some does anything to a port. */
export const counts_in_port = (id: FleetId): boolean => !is_livelier(id) || rand_n(MERCHANTS_COUNT_IN) === 0;
/**
 * What a merchant invests or buys goods for, in hundreds of gold: all that he has. With the option a rich one takes only as much as others have, and so does one who has sold the goods from his last port, or who was robbed but
 * still has more than others.
 */
export function money_to_spend(id: FleetId, fleet: Fleet): u16 {
    return is_livelier(id) && !spends_own_money(id, fleet) ? new_money(nation_of(id)) : fleet.money;
}
export const spends_own_money = (id: FleetId, fleet: Fleet): boolean => !is_livelier(id) || (!fleet_careers.of(id).is_rich && fleet.cargo_goods === ID_NONE && fleet.money < STILL_RICH);
/** Half of what a rich one has at least. */
const STILL_RICH: u16 = 250;

/** Room for goods on all its ships. */
function room_of(fleet: Fleet): u16 {
    let room: u16 = 0;
    for (let i = 0; i < FLEET_SHIPS; i++) {
        room = u16(room + (is_ship(fleet.ships(i)) ? ship_ptr(fleet.ships(i).ship).max_cargo : 0));
    }
    return room;
}
const MOST_CARGO: u16 = 1000;
/** A rich merchant loads what is precious in this part of the world. */
function loads_precious_goods(fleet: Fleet, port: PortId): void {
    const some = PRECIOUS_GOODS[port_economy_ptr(port).region]!, goods = some[rand_n(u16(some.length))]!, price = region_prices_ptr(EUROPE).sell_base(goods);
    const worth = s32(mul16(u16(RICH_GOODS.least + rand_n(RICH_GOODS.most - RICH_GOODS.least + 1)), 1000));
    fleet.cargo_goods = goods;
    fleet.cargo_qty = uint_min(u16(Math.min(ldiv(worth, price), MOST_CARGO)), u16(room_of(fleet) >>> 1));
}
/** A merchant is done in a port: he sails to the next one, or home. */
export function merchant_sails_on(id: FleetId, fleet: Fleet): void {
    const { ahead: [next, ...ahead], is_rich } = fleet_careers.of(id), port = fleet.target;
    has_success(id);
    fleet_careers.change(id, { ahead, days: 0 });
    if (next !== undefined) {
        npc_assign_port_objective(Order.trade, next, fleet);
        return;
    }
    if (is_rich) {
        loads_precious_goods(fleet, port);
    }
    go_home(fleet);
}

/** At home: the fleet has been repaired and has new money, and gets something to do. */
export function gets_orders(id: FleetId, fleet: Fleet): void {
    gets_better_ships(id);
    fleet_careers.change(id, { ocean: null, is_rich: false, ahead: [], days: 0, chase: null, guards: null });
    if (fleet.target !== nation_ptr(nation_of(id)).capital_port) {
        go_home(fleet);
        return;
    }
    if (!is_war_fleet(id)) {
        sails_to_trade(id, fleet);
        return;
    }
    const order = policy_order(id), is_convoy = kind_of(id) < FleetKind.voyaging;
    if (is_convoy ? is_patrol(id) : is_escort(id)) {
        if (is_convoy) {
            sails_on_patrol(id, fleet);
        } else {
            looks_for_merchant(id, fleet);
        }
        return;
    }
    fleet.mission = order;
    npc_objective_argument();
    if (is_in_port(fleet) && fleet.mission !== Order.go_home) { // there is nobody to attack
        sails_on_patrol(id, fleet);
    }
}
/** As after a stay at home. */
function is_made_ready(id: FleetId): void {
    const fleet = fleet_ptr(id);
    for (let i = 0; i < FLEET_SHIPS; i++) {
        fleet.ships(i).durability = fleet.ships(i).max_durability;
    }
    fleet.money = new_money(nation_of(id));
    gets_better_ships(id);
}

// ------------------------------------------------------------ escorts
/** The second and the third voyaging fleet are escorts, in peace the first one, too. */
const is_escort = (id: FleetId): boolean => kind_of(id) > FleetKind.voyaging || (kind_of(id) === FleetKind.voyaging && policy_order(id) === Order.guard_fleet);
/** The merchants of the nation who have no escort, those who cross the ocean by order first. */
function unguarded(nation: NationId): FleetId[] {
    const all = merchants_of(nation).filter((id) => is_livelier(id) && is_active(fleet_ptr(id)) && fleet_ptr(id).mission !== Order.lie_in_wait && escort_of(id) === undefined);
    return [...all.filter((id) => fleet_careers.of(id).ocean !== null), ...all.filter((id) => fleet_careers.of(id).ocean === null)];
}
/** An escort that lies in the merchant's port and leaves with him: the one that has come with him, or one that has nobody. Others than those who cross the ocean only get one if none of those is without. */
function escort_from_home(merchant: FleetId): FleetId | undefined {
    const nation = nation_of(merchant), home = port_ptr(nation_ptr(nation).capital_port), { ocean } = fleet_careers.of(merchant);
    if (ocean === null && unguarded(nation).some((id) => id !== merchant && fleet_careers.of(id).ocean !== null)) {
        return undefined;
    }
    const there = Array.from({ length: FLEETS_PER_NATION - FleetKind.voyaging }, (_, i) => u8(nation * FLEETS_PER_NATION + FleetKind.voyaging + i)).filter((id) => {
        const fleet = fleet_ptr(id), guarded = merchant_of(id);
        return is_livelier(id) && is_active(fleet) && is_in_port(fleet) && same_place(fleet, home) && fleet.mission === Order.go_home && is_escort(id) && (guarded === undefined || guarded === merchant);
    });
    return there.find((id) => merchant_of(id) === merchant) ?? there[0];
}
/** Tiles: a merchant who is so near will soon be here. */
const NEAR_HOME: u16 = 120;
/** An escort at home that has nobody: it waits for a merchant who lies there, too, or is coming home, else it patrols for a while. To sail after one who is far away makes no sense: they are faster. */
function looks_for_merchant(id: FleetId, fleet: Fleet): void {
    const comes = unguarded(nation_of(id)).map(fleet_ptr).some((his) => his.mission === Order.go_home && tiles_apart(his, fleet) <= NEAR_HOME);
    if (comes) {
        fleet.mission = Order.go_home;
        fleet.days = 1;
    } else {
        sails_on_patrol(id, fleet, 1);
    }
}
/** So many days a merchant waits for his escort, all in all in one port. */
const WAITS_FOR_ESCORT = 10;
/** A merchant could leave the port, but his escort isn't far away any more. */
export function stays_for_escort(id: FleetId, fleet: Fleet): boolean {
    if (!is_livelier(id) || is_war_fleet(id)) {
        return false;
    }
    const { days } = fleet_careers.of(id), stays = fleet.days === 0 && days < WAITS_FOR_ESCORT && waits_for_escort(id);
    if (stays) {
        fleet_careers.change(id, { days: u8(days + 1) });
    }
    return stays;
}
/** Tiles: an escort that is farther away from its merchant gives him up. */
const LOST: u16 = 240;
/** The day of an escort. True: it's beside its merchant, and has no day of its own. */
export function escort_day(id: FleetId, fleet: Fleet): boolean {
    if (!is_livelier(id) || !is_war_fleet(id)) {
        return false;
    }
    if (is_beside_merchant(id)) {
        return true;
    }
    const { guards, chase } = fleet_careers.of(id), merchant = merchant_of(id), is_guard = fleet.mission === Order.guard_fleet;
    if (chase) {
        return false;
    }
    if (merchant !== undefined && tiles_apart(fleet, fleet_ptr(merchant)) <= LOST) {
        loses_merchant(id);
        if (is_in_port(fleet)) {
            npc_assign_fleet_objective(Order.guard_fleet, merchant, fleet);
        } else if (!is_guard) {
            sails_to_merchant(id);
        }
    } else if (guards) { // he is far away, has lost his fleet, or somebody else needs him
        fleet_careers.change(id, { guards: null });
        if (is_guard) {
            go_home(fleet);
        }
    } else if (is_guard) { // its orders are from a time without the option
        const { fleet: guarded } = person_ptr(fleet.target);
        if (guarded < FLEETS.count && nation_of(guarded) === nation_of(id) && unguarded(nation_of(id)).includes(guarded)) {
            begins_to_guard(id, guarded, false);
        } else {
            go_home(fleet);
        }
    }
    return false;
}

// ------------------------------------------------------------ patrols
/** The second convoy patrols, in peace the first one, too. */
const is_patrol = (id: FleetId): boolean => kind_of(id) > FleetKind.convoy || policy_order(id) === Order.guard_port;
/** Is it on patrol, in the open sea in front of a port and never in it? */
export const patrols = (id: FleetId): boolean => is_livelier(id) && is_war_fleet(id) && fleet_ptr(id).mission === Order.guard_port;
/** Tiles: so near the port it is in front of it. */
const IN_FRONT: u16 = 6;

/** From home to so many of the nation's ports near by, one after the other. */
function sails_on_patrol(id: FleetId, fleet: Fleet, ports: number = PATROL.ports): void {
    const nation = nation_of(id), { capital_port } = nation_ptr(nation), home = port_ptr(capital_port), all = Array.from({ length: PORT_ECONOMY.count }, (_, port) => u8(port));
    const own = all.filter((port) => (port_ptr(port).flags & CONTROLLER) === nation && port !== capital_port && !is_hidden(port));
    const near = own.toSorted((a, b) => tiles_apart(port_ptr(a), home) - tiles_apart(port_ptr(b), home)).slice(0, PATROL.nearest);
    const [first = capital_port, ...ahead] = one_after_the_other(some_of(near, ports), home);
    fleet_careers.change(id, { ahead, days: 0 });
    npc_assign_port_objective(Order.guard_port, first, fleet);
}
/** The day of a patrol. True: it has stayed in front of its port. */
export function patrol_day(id: FleetId, fleet: Fleet): boolean {
    if (!patrols(id) || is_in_port(fleet)) {
        return false;
    }
    if (tiles_apart(fleet, port_ptr(fleet.target)) > IN_FRONT) {
        return false;
    }
    const { days, ahead: [next, ...ahead] } = fleet_careers.of(id);
    if (days < PATROL.days) {
        fleet_careers.change(id, { days: u8(days + 1) });
        return true;
    }
    fleet_careers.change(id, { days: 0, ahead });
    if (next === undefined) {
        go_home(fleet);
    } else {
        npc_assign_port_objective(Order.guard_port, next, fleet);
    }
    return false;
}

const LAZY = 0x80; // person_t.traits
const CELL = 3;
/**
 * A patrol goes after a pirate who hunts a fleet of its nation, or another nation's fleet that hunts a merchant, if he is near enough and nobody else of the nation does it already. War fleets of nations are left to
 * themselves: else one after the other all patrols of both nations would join them.
 */
export function patrol_defends(id: FleetId, fleet: Fleet): void {
    const nation = nation_of(id), hunts = ({ mission }: Fleet): boolean => mission >= Order.hunt && mission <= Order.hunt_for_good;
    const helps_against = (hunter: FleetId, prey: PersonId): boolean => nation_of(hunter) === NATION_NONE || !is_war_fleet(person_ptr(prey).fleet);
    for (let hunter: FleetId = 0; hunter < FLEETS.count; hunter++) {
        const his = fleet_ptr(hunter);
        if ((his.flags & (FleetFlag.active | FleetFlag.in_port | FleetFlag.story)) !== FleetFlag.active || !hunts(his) || nation_of(hunter) === nation || commanders_nation(his.target) !== nation
            || tiles_apart(his, fleet) > PATROL_REACH || !helps_against(hunter, his.target)) {
            continue;
        }
        const is_hunted = [...merchants_of(nation), ...Array.from({ length: FLEETS_PER_NATION - FleetKind.convoy }, (_, i) => u8(nation * FLEETS_PER_NATION + FleetKind.convoy + i))]
            .some((one) => is_active(fleet_ptr(one)) && hunts(fleet_ptr(one)) && fleet_ptr(one).target === his.admiral);
        if (is_hunted || short_way(cell_at(fleet), [cell_at(his)], udiv16(PATROL_REACH, CELL)) === undefined || rand_n((person_ptr(fleet.admiral).traits & LAZY) !== 0 ? 2 : 1) !== 0) {
            continue;
        }
        fleet_careers.change(id, { ahead: [], days: 0 });
        npc_assign_fleet_objective(kind_of(id) < FleetKind.voyaging ? Order.hunt : Order.hunt_2, hunter, fleet);
        return;
    }
}
