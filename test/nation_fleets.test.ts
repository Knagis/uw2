// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): what the fleets of the six nations do: where merchants go, who escorts them, better ships, patrols, chases of pirates.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, save } from "../scripts/bot/hands.ts";
import { is_sea } from "../scripts/bot/world.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, PersonId, PortId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, FLEETS, ID_NONE, PORTS, SHIP_TEMPLATE_FIRST } from "../src/game/gen/limits.ts";
import type { Fleet } from "../src/game/gen/types.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { battle_add_supporting_fleets } from "../src/game/main_exe/battle/start.ts";
import { fame_ptr, fleet_ptr, nation_ptr, person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, ship_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { somebody_loses_fleet } from "../src/game/main_exe/port/hunts.ts";
import { fleet_courses } from "../src/game/main_exe/sea/fleet_courses.ts";
import { find_way, learned_from, plan_for } from "../src/game/main_exe/sea/fleet_plans.ts";
import { gets_better_ships, has_success } from "../src/game/main_exe/world/better_ships.ts";
import { looks_for_pirates } from "../src/game/main_exe/world/chases.ts";
import { begins_to_guard, escort_beside, escort_of } from "../src/game/main_exe/world/escorts.ts";
import { fleet_careers } from "../src/game/main_exe/world/fleet_careers.ts";
import { fights } from "../src/game/main_exe/world/fleet_battle.ts";
import { FleetFlag, Order } from "../src/game/main_exe/world/fleets.ts";
import { counts_in_port, gets_orders, merchant_sails_on } from "../src/game/main_exe/world/nation_fleets.ts";
import { lie_in_wait } from "../src/game/main_exe/world/orders.ts";
import { roads_of } from "../src/game/main_exe/world/sea_distance.ts";
import { at_once, cell_at, cells_around, water_in, whole_sea } from "../src/game/main_exe/world/sea_ways.ts";
import { BETTER_SHIP, CHASE, OCEAN_CALLS, OCEAN_TRADES, PATROL, RICH_GOLD, RICH_GOODS, SHIPS } from "../src/game/shared/rules.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, options_off } from "./bot_game.ts";
import { a_day, a_step, apart, at_sea, DAY, ESCORT, in_port, is_in_port, MERCHANT, ON, PIRATE, port_named, puts_hero, sends, sends_home, WAR_FLEET } from "./sea_game.ts";

afterEach(() => {
    setGameListener(undefined);
    options_off();
});

const EUROPE = 0, SPAIN = 1, SEVILLE = 1 as PortId;
const ids = (from: number, to: number): FleetId[] => Array.from({ length: to - from + 1 }, (_, i) => (from + i) as FleetId);
const merchants_of = (nation: number): FleetId[] => ids(10 * nation + 1, 10 * nation + 4);
const region_of = (port: number): number => port_economy_ptr(port as PortId).region;
const types_of = (fleet: Fleet): number[] => ids(0, FLEET_SHIPS - 1).map((i) => fleet.ships(i)).filter(({ status }) => status & 0x10).map(({ ship }) => ship_ptr(ship).type);
const names_of = (fleet: Fleet): string[] => types_of(fleet).map((type) => SHIPS[type]!.name);

/** The fleet lies at home, and its days there are over. */
function is_at_home(id: FleetId): Fleet {
    const fleet = fleet_ptr(id), { x, y } = port_ptr(fleet.home_port);
    Object.assign(fleet, { x, y, dest_x: x, dest_y: y, mission: Order.go_home, target: fleet.home_port, days: 0, flags: FleetFlag.active | FleetFlag.in_port });
    return fleet;
}
/** It gets something to do, as in its turn. */
function gets_something_to_do(id: FleetId): Fleet {
    const fleet = is_at_home(id);
    [g.fleet_skip, g.port_fleet, g.port_fleet_nation] = [id, fleet, Math.floor(id / 10) as u8];
    gets_orders(id, fleet);
    return fleet;
}
function* a_day_passes(h: Hands, days: number): Script {
    for (let day = 0; day < days; day++) {
        yield* a_day(h);
    }
}

// ------------------------------------------------------------ merchants
test("a merchant whose ships are fit crosses the ocean, the others stay in Europe, and each one of a nation has another port", () => {
    in_port(ON, function* () {
        const all = [0, 1, 2, 3, 4, 5].flatMap(merchants_of), fleets = new Map(all.map((id) => [id, gets_something_to_do(id)]));
        for (const { fleets: quota, name } of OCEAN_TRADES) {
            const ocean = OCEAN_TRADES.findIndex((one) => one.name === name);
            const there = all.filter((id) => fleet_careers.of(id).ocean === ocean);
            assert.ok(there.length >= quota.reduce((sum, count) => sum + count, 0) - 1, `${name}: ${there.join(" ")}`);
            for (const id of there) {
                const calls = [fleets.get(id)!.target, ...fleet_careers.of(id).ahead];
                assert.equal(new Set(calls).size, OCEAN_CALLS);
                assert.ok(calls.every((port) => OCEAN_TRADES[ocean]!.ports.some(([first, last]) => port >= first && port <= last)), calls.join(" "));
            }
        }
        for (const id of all.filter((one) => types_of(fleet_ptr(one)).reduce((sum, type) => sum + SHIPS[type]!.trade! - 2, 0) < 0)) {
            assert.equal(region_of(fleets.get(id)!.target), EUROPE, `${id}`);
            assert.equal(fleet_careers.of(id).ocean, null);
        }
        for (const nation of [0, 1, 2, 3, 4, 5]) {
            const free = merchants_of(nation).filter((id) => fleet_careers.of(id).ocean === null).map((id) => fleets.get(id)!.target);
            assert.equal(new Set(free).size, free.length);
        }
        for (const fleet of fleets.values()) {
            assert.ok(!is_in_port(fleet) && [Order.invest, Order.trade].includes(fleet.mission as 1 | 2));
        }
    });
});

test("a merchant who crosses the ocean calls at three ports and sails home; after four trades one of his ships gets better", () => {
    in_port(ON, function* () {
        const fleet = gets_something_to_do(MERCHANT), first = fleet.target, { ahead } = fleet_careers.of(MERCHANT), calls: number[] = [];
        for (const port of [first, ...ahead]) {
            assert.equal(fleet.target, port);
            calls.push(port);
            Object.assign(fleet, { x: port_ptr(port).x, y: port_ptr(port).y });
            merchant_sails_on(MERCHANT, fleet);
        }
        assert.equal(calls.length, OCEAN_CALLS);
        assert.equal(fleet.mission, Order.go_home);
        assert.equal(fleet_careers.of(MERCHANT).successes, OCEAN_CALLS);
        const before = names_of(fleet);
        gets_something_to_do(MERCHANT);
        assert.deepEqual(names_of(fleet), before);
        has_success(MERCHANT);
        gets_something_to_do(MERCHANT);
        assert.notDeepEqual(names_of(fleet), before);
    });
});

test("of the merchants' trades only some change something in a port, and with the option off all of them", () => {
    in_port(ON, function* () {
        const count = Array.from({ length: 300 }, () => counts_in_port(MERCHANT)).filter(Boolean).length;
        assert.ok(count > 100 && count < 200, `${count}`);
        setOption("livelier_seas", false);
        assert.ok(Array.from({ length: 50 }, () => counts_in_port(MERCHANT)).every(Boolean));
    });
});

// ------------------------------------------------------------ better ships
test("the weakest and the best ship get better by turns, up to step 4, with the nation's own types", () => {
    in_port(ON, function* () {
        for (const [id, wins, track, last] of [[MERCHANT, BETTER_SHIP.trades, "trade", "Galleon"], [44, BETTER_SHIP.trades, "trade", "Venetian Galeass"], [15, BETTER_SHIP.wins, "war", undefined]] as const) {
            const fleet = fleet_ptr(id as FleetId), steps = (): number[] => types_of(fleet).map((type) => SHIPS[type]![track] ?? 1).toSorted((a, b) => a - b);
            for (let better = 0, sum = steps().reduce((a, b) => a + b, 0); steps()[0]! < BETTER_SHIP.last_step && better < 40; better++) {
                for (let win = 0; win < wins; win++) {
                    has_success(id as FleetId);
                }
                gets_better_ships(id as FleetId);
                const now = steps().reduce((a, b) => a + b, 0);
                assert.ok(now === sum + 1, `${id}: ${names_of(fleet).join(", ")}`);
                sum = now;
            }
            assert.equal(steps()[0], BETTER_SHIP.last_step);
            if (last) {
                assert.ok(names_of(fleet).includes(last), names_of(fleet).join(", "));
            }
            for (let i = 0; i < FLEET_SHIPS; i++) {
                const slot = fleet.ships(i);
                assert.ok(!(slot.status & 0x10) || (slot.ship === SHIP_TEMPLATE_FIRST + ship_ptr(slot.ship).type && slot.durability > 0), `ship ${i} of ${id}`);
            }
        }
        const before = names_of(fleet_ptr(PIRATE));
        has_success(PIRATE);
        gets_better_ships(PIRATE);
        assert.deepEqual(names_of(fleet_ptr(PIRATE)), before);
    });
});

// ------------------------------------------------------------ escorts
/** The merchant leaves Seville with this escort. */
function leaves_with_escort(): [Fleet, Fleet] {
    is_at_home(ESCORT + 1 as FleetId);
    const merchant = gets_something_to_do(MERCHANT);
    assert.equal(escort_beside(MERCHANT), ESCORT + 1);
    return [merchant, fleet_ptr(ESCORT + 1 as FleetId)];
}
test("an escort leaves with its merchant, is where he is, in port with him, and comes home with him; he is rich", () => {
    in_port(ON, function* (h) {
        const [merchant, escort] = leaves_with_escort(), { power } = nation_ptr(SPAIN);
        const { goods, worth } = { goods: new Set<number>(), worth: [] as number[] };
        assert.equal(merchant.money, Math.min(RICH_GOLD.least + Math.floor(power / RICH_GOLD.power), RICH_GOLD.most));
        assert.ok(fleet_careers.of(MERCHANT).is_rich);
        let [ports, days] = [0, 0];
        for (let was_in_port = false; merchant.mission !== Order.go_home || !is_in_port(merchant); days++) {
            assert.ok(days < 400);
            yield* a_day(h);
            assert.ok(apart(merchant, escort) === 0 && is_in_port(merchant) === is_in_port(escort), `day ${days}: ${merchant.x}, ${merchant.y} and ${escort.x}, ${escort.y}`);
            assert.equal(escort.mission, is_in_port(merchant) ? Order.go_home : Order.guard_fleet);
            assert.ok(merchant.money >= RICH_GOLD.least);
            ports += is_in_port(merchant) && !was_in_port ? 1 : 0;
            was_in_port = is_in_port(merchant);
            if (merchant.mission === Order.go_home && !is_in_port(merchant)) {
                goods.add(merchant.cargo_goods);
                worth.push(merchant.cargo_qty * region_prices_ptr(EUROPE).sell_base(merchant.cargo_goods));
            }
        }
        assert.equal(ports, OCEAN_CALLS + 1);
        assert.ok(goods.size === 1 && worth[0]! >= 0.9 * 1000 * RICH_GOODS.least && worth[0]! <= 1000 * RICH_GOODS.most, `${worth[0]}`);
        for (let day = 0; is_in_port(merchant); day++) {
            assert.ok(day < 20);
            yield* a_day(h);
        }
        assert.ok(escort_beside(MERCHANT) === ESCORT + 1 && !is_in_port(escort), "and out again with him");
    });
});

test("where the hero can see them the escort sails two tiles behind him, so that one sees two ships, on water, no faster than it can", () => {
    at_sea(ON, function* (h) {
        const merchant = sends_home(MERCHANT, "Istanbul", "Seville"), { way } = at_once(find_way(plan_for(MERCHANT)))!;
        puts_hero(water_in(way.at(-14)!));
        Object.assign(merchant, water_in(way.at(-22)!));
        const escort = fleet_ptr(ESCORT);
        escort.flags = FleetFlag.active;
        begins_to_guard(ESCORT, MERCHANT, true);
        let [steps, two_apart] = [0, 0];
        for (; !is_in_port(merchant); steps++) {
            assert.ok(steps < 20 * DAY);
            const last = { x: escort.x, y: escort.y };
            yield* a_step(h);
            two_apart += apart(merchant, escort) === 2 ? 1 : 0;
            assert.ok(is_in_port(escort) || apart(last, g.hero_fleet) > 12 || apart(last, escort) <= 1, `it hops from ${last.x}, ${last.y} to ${escort.x}, ${escort.y}`);
            assert.ok(apart(merchant, escort) <= 2 && is_in_port(merchant) === is_in_port(escort), `${merchant.x}, ${merchant.y} and ${escort.x}, ${escort.y}`);
            assert.ok(is_in_port(escort) || is_sea(escort.x, escort.y), `on land at ${escort.x}, ${escort.y}`);
        }
        assert.equal(apart(merchant, escort), 0);
        assert.ok(two_apart * 10 >= steps * 7, `${two_apart} of ${steps}`);
    });
});

test("an escort that comes back to its merchant where the hero can see it doesn't hop: at most a tile in a step", () => {
    at_sea(ON, function* (h) {
        const merchant = sends_home(MERCHANT, "Istanbul", "Seville"), { way } = at_once(find_way(plan_for(MERCHANT)))!;
        puts_hero(water_in(way.at(-14)!));
        Object.assign(merchant, water_in(way.at(-18)!));
        const behind = way.slice(0, -18).reverse().map(water_in).find((place) => apart(place, merchant) >= 3)!;
        const escort = sends(ESCORT, behind, merchant, Order.guard_fleet, merchant.admiral);
        begins_to_guard(ESCORT, MERCHANT, false);
        Object.assign(escort, behind);
        let last = { x: escort.x, y: escort.y }, joined = -1, farthest = 0;
        for (let steps = 0; steps < 2 * DAY && !is_in_port(merchant); steps++) {
            yield* a_step(h);
            if (is_in_port(merchant)) {
                break;
            }
            farthest = Math.max(farthest, apart(last, escort));
            assert.ok(is_sea(escort.x, escort.y), `on land at ${escort.x}, ${escort.y}`);
            last = { x: escort.x, y: escort.y };
            if (joined < 0 && apart(escort, merchant) <= 2) {
                joined = steps;
            } else if (joined >= 0) {
                assert.ok(apart(escort, merchant) <= 2, `${steps}`);
            }
        }
        assert.equal(farthest, 1);
        assert.ok(joined >= 0 && joined < DAY, `${joined}`);
        assert.equal(escort_of(MERCHANT), ESCORT);
    });
});

test("the escort of a merchant who has lost his fleet sails home; a merchant whose escort is lost sails on", () => {
    in_port(ON, function* (h) {
        const [merchant, escort] = leaves_with_escort();
        yield* a_day_passes(h, 6);
        const { admiral } = merchant;
        merchant.flags &= ~FleetFlag.active;
        somebody_loses_fleet(admiral, false);
        yield* a_day_passes(h, 2);
        assert.deepEqual([escort.mission, is_in_port(escort)], [Order.go_home, false]);
        assert.equal(fleet_careers.of(ESCORT + 1 as FleetId).guards, null);
    });
    in_port(ON, function* (h) {
        const [merchant, escort] = leaves_with_escort(), { target } = merchant;
        yield* a_day_passes(h, 3);
        const { x, y } = merchant;
        escort.flags &= ~FleetFlag.active;
        somebody_loses_fleet(escort.admiral, false);
        yield* a_day_passes(h, 3);
        assert.equal(escort_of(MERCHANT), undefined);
        assert.ok(merchant.target === target && apart(merchant, { x, y }) > 0);
    });
});

test("an escort that has lost sight of its merchant follows him while he is near, and gives him up when he is far away", () => {
    for (const [far, order] of [[60, Order.guard_fleet], [300, Order.go_home]] as const) {
        in_port(ON, function* (h) {
            const merchant = sends_home(MERCHANT, "Changan", "Seville"), { way } = at_once(find_way(plan_for(MERCHANT)))!, start = water_in(way[way.length >> 1]!);
            Object.assign(merchant, start);
            const place = way.slice(way.length >> 1).map(water_in).find((one) => apart(one, start) >= far)!;
            const escort = sends(ESCORT, place, merchant, Order.guard_fleet, merchant.admiral);
            fleet_careers.change(ESCORT, { guards: { fleet: MERCHANT, admiral: merchant.admiral, is_beside: false } });
            yield* a_day(h);
            assert.equal(escort.mission, order, `${far}`);
            assert.equal(escort_of(MERCHANT), order === Order.go_home ? undefined : ESCORT);
        });
    }
});

test("a captain whom the hero has to beat lies in wait for good, also one who had an escort or was one, and the other one of the two goes on", () => {
    for (const [wanted, other] of [[MERCHANT, ESCORT], [ESCORT, MERCHANT], [WAR_FLEET, undefined]] as const) {
        in_port(ON, function* (h) {
            const merchant = sends_home(MERCHANT, "Changan", "Seville"), { way } = at_once(find_way(plan_for(MERCHANT)))!;
            Object.assign(merchant, water_in(way[way.length >> 1]!));
            sends(ESCORT, merchant, merchant, Order.guard_fleet, merchant.admiral);
            begins_to_guard(ESCORT, MERCHANT, true);
            sends_home(WAR_FLEET, "Changan", "Lisbon");
            const port = port_named("Naples"), place = roads_of(port), fleet = fleet_ptr(wanted);
            lie_in_wait(fleet, port, place);
            const start = other && { x: fleet_ptr(other).x, y: fleet_ptr(other).y };
            for (let day = 0; day < 40; day++) {
                yield* a_day(h);
                assert.deepEqual([fleet.mission, fleet.target, is_in_port(fleet), fleet.x, fleet.y], [Order.lie_in_wait, port, false, place.x, place.y], `${wanted} on day ${day}`);
            }
            if (other !== undefined) {
                assert.equal(escort_of(MERCHANT), undefined);
                assert.notEqual(fleet_ptr(other).mission, Order.guard_fleet);
                assert.ok(is_in_port(fleet_ptr(other)) || apart(start!, fleet_ptr(other)) > 20, `${other}`);
            }
        });
    }
});

test("who attacks a merchant has to fight against his escort, and it helps him in a battle of the hero's", () => {
    in_port(ON, function* () {
        leaves_with_escort();
        const pirate = sends(PIRATE, fleet_ptr(MERCHANT), fleet_ptr(MERCHANT), Order.hunt, fleet_ptr(MERCHANT).admiral), fought: GameEvent[] = [];
        setGameListener((event) => fought.push(event));
        for (let n = 0; n < 200 && fought.length === 0; n++) {
            [g.fleet_skip, pirate.mission, pirate.target] = [PIRATE, Order.hunt, fleet_ptr(MERCHANT).admiral];
            fights(fleet_ptr(MERCHANT).admiral, pirate);
        }
        const [event] = fought;
        assert.ok(event?.kind === "fleetsFought");
        assert.equal(event.defender, fleet_ptr(ESCORT + 1 as FleetId).admiral);
    });
    at_sea(ON, function* () {
        const merchant = sends(MERCHANT, g.hero_fleet, port_ptr(SEVILLE), Order.go_home, SEVILLE), escort = fleet_ptr(ESCORT);
        escort.flags = FleetFlag.active;
        begins_to_guard(ESCORT, MERCHANT, true);
        merchant.x = (g.hero_fleet.x + 2) as u16;
        escort.x = (g.hero_fleet.x + 3) as u16; // too far for the original
        const [helps_attacker, helps_defender]: [PersonId[], PersonId[]] = [[ID_NONE], [ID_NONE]];
        battle_add_supporting_fleets(g.hero_id, merchant.admiral, helps_attacker as [PersonId], helps_defender as [PersonId]);
        assert.deepEqual([helps_attacker[0], helps_defender[0]], [ID_NONE, escort.admiral]);
    });
});

// ------------------------------------------------------------ patrols
test("a patrol stays some days in the water in front of each of its ports, never in one, and sails home", () => {
    in_port(ON, function* (h) {
        const fleet = gets_something_to_do(16 as FleetId), stays = new Map<number, number>();
        assert.equal(fleet.mission, Order.guard_port);
        assert.equal(fleet_careers.of(16 as FleetId).ahead.length, PATROL.ports - 1);
        for (let day = 0; fleet.mission === Order.guard_port; day++) {
            assert.ok(day < 200);
            const { x, y, target } = fleet;
            yield* a_day(h);
            assert.ok(!is_in_port(fleet) && is_sea(fleet.x, fleet.y), `${fleet.x}, ${fleet.y}`);
            if (fleet.x === x && fleet.y === y && apart(fleet, port_ptr(target as PortId)) <= 6) {
                stays.set(target, (stays.get(target) ?? 0) + 1);
            }
        }
        assert.equal(stays.size, PATROL.ports);
        assert.ok([...stays.values()].every((days) => days >= PATROL.days && days <= PATROL.days + 2), [...stays.values()].join(" "));
        assert.equal(fleet.mission, Order.go_home);
    });
});

test("a patrol goes after somebody who hunts a fleet of its nation if he is near", () => {
    const goes = (cells: number): boolean => {
        let does = false;
        in_port(ON, function* (h) {
            const cadiz = port_ptr(SEVILLE), patrol = sends(16 as FleetId, water_in(cells_around(cell_at(cadiz), 4).find((cell) => whole_sea().is_open(cell))!), cadiz, Order.guard_port, SEVILLE);
            const prey = sends_home(MERCHANT, "Changan", "Seville"), way = at_once(find_way(plan_for(16 as FleetId)))!.way;
            const lisbon_to_havana = sends_home(12 as FleetId, "Seville", "Havana"), out = at_once(find_way(plan_for(12 as FleetId)))!.way;
            lisbon_to_havana.flags = 0 as u8;
            Object.assign(patrol, water_in(way[0]!));
            const hunter = sends(37 as FleetId, water_in(out[cells]!), prey, Order.hunt_2, prey.admiral);
            for (let day = 0; day < 3 && !does; day++) {
                Object.assign(hunter, water_in(out[cells]!));
                yield* a_day(h);
                does = patrol.mission === Order.hunt && patrol.target === hunter.admiral;
            }
        });
        return does;
    };
    assert.equal(goes(12), true);
    assert.equal(goes(120), false);
});

// ------------------------------------------------------------ chases
/** A war fleet and a pirate three tiles away from it, both far from the hero: how often it goes after him, catches him within a day, and goes on with what it had to do. */
function chases(order: number): { begun: number; caught: number; back: number } {
    const count = { begun: 0, caught: 0, back: 0 }, id = 7 as FleetId, lisbon = port_named("Lisbon");
    in_port(ON, function* (h) {
        setGameListener(({ kind }: GameEvent) => {
            count.caught += kind === "fleetsFought" ? 1 : 0;
        });
        sends_home(MERCHANT, "Havana", "Lisbon");
        const { way } = at_once(find_way(plan_for(MERCHANT)))!, here = way[Math.floor(way.length / 2)]!;
        fleet_ptr(MERCHANT).flags = 0 as u8;
        for (let n = 0; n < 40; n++) {
            fleet_careers.ends(id);
            const fleet = sends(id, water_in(here), port_ptr(lisbon), Order.go_home, lisbon);
            const pirate = sends(PIRATE, water_in((here + 1) as typeof here), port_ptr(port_named("Algiers")), order, port_named("Algiers"));
            looks_for_pirates(id, fleet);
            const { chase } = fleet_careers.of(id);
            if (chase) {
                count.begun++;
                assert.deepEqual([fleet.mission, fleet.target, chase.before.mission], [Order.hunt_2, pirate.admiral, Order.go_home]);
                yield* a_day(h);
                assert.equal(fleet_careers.of(id).chase, null);
                assert.deepEqual(fleet_careers.of(id).let_go, [{ fleet: PIRATE, days: CHASE.rest_days }]);
                count.back += fleet.mission === Order.go_home && fleet.dest_x === port_ptr(lisbon).x ? 1 : 0;
                looks_for_pirates(id, fleet);
                assert.equal(fleet_careers.of(id).chase, null, "not the same one again");
            }
        }
    });
    return count;
}
test("a war fleet that sees a pirate goes after him for a day, seldom catches him, and goes on", () => {
    const { begun, caught, back } = chases(Order.go_home);
    assert.deepEqual([begun, back], [40, 40]);
    assert.ok(caught > 0 && caught < 20, `${caught}`);
});
test("it leaves a pirate alone whom the hero has to beat", () => {
    assert.equal(chases(Order.lie_in_wait).begun, 0);
});

test("in the hero's sight a chase is over after a day, and not repeated for a week", () => {
    at_sea(ON, function* (h) {
        fame_ptr(g.hero_id).title = 0 as u8;
        const way = (sends_home(MERCHANT, "Istanbul", "Lisbon"), at_once(find_way(plan_for(MERCHANT)))!.way), id = 7 as FleetId, lisbon = port_named("Lisbon");
        fleet_ptr(MERCHANT).flags = 0 as u8;
        puts_hero(water_in(way.at(-14)!));
        const fleet = sends(id, water_in(way.at(-13)!), port_ptr(lisbon), Order.go_home, lisbon);
        const pirate = sends(PIRATE, water_in(way.at(-14)!), port_ptr(port_named("Algiers")), Order.go_home, port_named("Algiers"));
        pirate.flags |= FleetFlag.arrived;
        let [begun, steps, after] = [0, 0, 0];
        for (let step = 0; step < 4 * DAY; step++) {
            const was = fleet_careers.of(id).chase;
            Object.assign(pirate, water_in(way.at(-14)!)); // always as near as at first, but he is never caught
            Object.assign(pirate, { x: fleet.x + 3 });
            yield* a_step(h);
            const { chase } = fleet_careers.of(id);
            begun += chase && !was ? 1 : 0;
            steps += chase ? 1 : 0;
            after += !chase && begun > 0 ? 1 : 0;
        }
        assert.equal(begun, 1);
        assert.ok(steps <= CHASE.steps + 1 && after > DAY, `${steps}, ${after}`);
    });
});

test("an escort beside its merchant doesn't leave him when he is the one whom the pirate hunts", () => {
    for (const hunts_him of [true, false]) {
        in_port(ON, function* (h) {
            const [merchant, escort] = leaves_with_escort(), id = ESCORT + 1 as FleetId;
            yield* a_day_passes(h, 5);
            sends(PIRATE, { x: merchant.x + 2, y: merchant.y }, merchant, Order.hunt, hunts_him ? merchant.admiral : fleet_ptr(1 as FleetId).admiral);
            looks_for_pirates(id, escort);
            assert.equal(fleet_careers.of(id).chase !== null, !hunts_him);
            assert.equal(escort_beside(MERCHANT), hunts_him ? id : undefined);
            if (!hunts_him) { // out of the hero's sight he waits for it
                const { x, y } = merchant;
                yield* a_day(h);
                assert.deepEqual([merchant.x, merchant.y, escort_beside(MERCHANT)], [x, y, id]);
            }
        });
    }
});

// ------------------------------------------------------------ saved games
const everybody = (): FleetId[] => ids(1, FLEETS.count - 1).filter((id) => id % 10 !== 0 && (fleet_ptr(id).flags & FleetFlag.active) !== 0);
const count_at_sea = (): number => everybody().filter((id) => !is_in_port(fleet_ptr(id))).length;
test("a saved game keeps what the fleets have to remember; without the option, and in an old one, they go on all the same", () => {
    let before: ReturnType<typeof fleet_careers.save> = [];
    const file = game(ON, function* (h) {
        yield* a_day_passes(h, 60);
        assert.ok(count_at_sea() >= 38, `${count_at_sea()}`);
        yield* save(h);
        before = structuredClone(fleet_careers.save());
    }, { blind: true });
    const sorted = (all: typeof before): typeof before => all.toSorted(([a], [b]) => a - b);
    game(ON, function* () {
        assert.deepEqual(sorted(fleet_careers.save()), sorted(before));
    }, { file, blind: true });
    game([], function* (h) {
        assert.ok(everybody().every((id) => fleet_ptr(id).mission <= Order.meet_hero && types_of(fleet_ptr(id)).length > 0));
        yield* a_day_passes(h, 120);
        assert.ok(everybody().filter((id) => is_in_port(fleet_ptr(id))).length > 20, "they are at home again as in the original");
        const old = count_at_sea();
        setOption("livelier_seas", true); // in the middle of a game
        yield* a_day_passes(h, 60);
        assert.ok(count_at_sea() > old && count_at_sea() >= 38, `${old}, ${count_at_sea()}`);
        setOption("livelier_seas", false);
        yield* a_day_passes(h, 120);
        assert.ok(count_at_sea() < 38, `${count_at_sea()}`);
    }, { file, blind: true });
});

test("captains know the ways of others who are as good, from any place on them", () => {
    in_port(ON, function* () {
        sends_home(MERCHANT, "Havana", "Seville");
        const plan = plan_for(MERCHANT), found = at_once(find_way(plan))!, known = learned_from(plan, found)!, middle = found.way[40]!;
        const other = sends(12 as FleetId, water_in(middle), port_ptr(SEVILLE), Order.go_home, SEVILLE), of = person_ptr(fleet_ptr(MERCHANT).admiral), { seamanship, knowledge, sea_level } = of;
        Object.assign(person_ptr(other.admiral), { seamanship, knowledge, sea_level });
        const next = plan_for(12 as FleetId, undefined, [known]);
        assert.deepEqual(at_once(find_way(next))!.way, found.way.slice(40));
        assert.equal(learned_from(next, found), undefined);
        Object.assign(person_ptr(other.admiral), { seamanship: 0, knowledge: 0, sea_level: 0 });
        assert.equal(plan_for(12 as FleetId, undefined, [known]).known, undefined);
        assert.ok(fleet_courses.save().known.length === 0 && PORTS.count > SEVILLE);
    });
});
