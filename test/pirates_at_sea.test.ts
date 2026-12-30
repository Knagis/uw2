// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): what the pirates do: whom they hunt and where, raids, whom they flee from, how long they lie low.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, save } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, PortId } from "../src/game/gen/ids.ts";
import { FLEET_PIRATE_FIRST, ID_NONE, SHIP_TEMPLATE_FIRST } from "../src/game/gen/limits.ts";
import type { Fleet } from "../src/game/gen/types.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { head_start } from "../src/game/main_exe/battle/head_start.ts";
import { Outcome } from "../src/game/main_exe/battle/units.ts";
import { fame_ptr, fleet_ptr, nation_ptr, port_economy_ptr, port_ptr, ship_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { fleet_strength } from "../src/game/main_exe/port/royal_fleet.ts";
import { fleet_find_obj_at_cell } from "../src/game/main_exe/sea/computer_fleets.ts";
import { gets_better_ships, has_success } from "../src/game/main_exe/world/better_ships.ts";
import { begins_to_guard } from "../src/game/main_exe/world/escorts.ts";
import { fights } from "../src/game/main_exe/world/fleet_battle.ts";
import { fleet_careers, RaidStage } from "../src/game/main_exe/world/fleet_careers.ts";
import { fleet_relaunch } from "../src/game/main_exe/world/fleet_refill.ts";
import { FleetFlag, Order, type Place, tiles_apart } from "../src/game/main_exe/world/fleets.ts";
import { gets_orders, money_to_spend } from "../src/game/main_exe/world/nation_fleets.ts";
import { cruise_to, go_home, lie_in_wait } from "../src/game/main_exe/world/orders.ts";
import { home_of, pirate_gets_orders, pirate_has_met_hero, pirate_step } from "../src/game/main_exe/world/pirates_at_sea.ts";
import { roads_of } from "../src/game/main_exe/world/sea_distance.ts";
import { cell_at, cells_around, water_in, whole_sea } from "../src/game/main_exe/world/sea_ways.ts";
import { BETTER_SHIP, HEAD_START, LIES_LOW, PIRATE_HOMES, PIRATES, RAIDS, SHIPS } from "../src/game/shared/rules.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, options_off, port_name } from "./bot_game.ts";
import { a_day, a_step, apart, at_sea, DAY, ESCORT, in_port, is_in_port, MERCHANT, ON, port_named, puts_hero, sends, WAR_FLEET } from "./sea_game.ts";

afterEach(() => {
    setGameListener(undefined);
    options_off();
});

const HAVANA = 63 as FleetId, ALGIERS = 65 as FleetId, SYAROOK = 67 as FleetId, ULGU_ALI = 68 as FleetId, RACCAM = 69 as FleetId;
const BRIGANTINE = 7, SLOOP = 13, GALLEON = 10;
const at_port = (name: string): Place => water_in(cell_at(roads_of(port_named(name))));
/** Water about so many tiles away. */
function beside(place: Place, tiles: number): Place {
    const all = cells_around(cell_at(place), Math.ceil(tiles / 3) + 1).filter((cell) => whole_sea().is_open(cell)).map(water_in);
    return all.reduce((a, b) => (Math.abs(apart(b, place) - tiles) < Math.abs(apart(a, place) - tiles) ? b : a));
}
/** He sails here, and has these ports ahead of him. */
function cruises(id: FleetId, here: Place, ...ahead: string[]): Fleet {
    fleet_careers.ends(id);
    fleet_careers.change(id, { ahead: ahead.map(port_named) });
    return sends(id, here, ahead.length > 0 ? at_port(ahead[0]!) : port_ptr(home_of(id)), ahead.length > 0 ? Order.attack_merchants : Order.go_home, ahead.length > 0 ? g.hero_id : home_of(id));
}
/** All ships of the fleet are of this type and have so many guns. */
function has_ships(fleet: Fleet, type: number, guns: number): void {
    for (let i = 0; i < 10; i++) {
        const slot = fleet.ships(i);
        if (slot.status & 0x10) {
            Object.assign(slot, { guns });
            Object.assign(ship_ptr(slot.ship), { type });
        }
    }
}
/** Days pass, at most so many, until it is so. */
function* days_until(h: Hands, most: number, is_so: () => boolean): Script {
    for (let day = 0; !is_so(); day++) {
        assert.ok(day < most, `not after ${most} days`);
        yield* a_day(h);
    }
}
const hunts = (fleet: Fleet, prey = g.hero.fleet): boolean => fleet.mission === Order.hunt && fleet.target === fleet_ptr(prey).admiral;
/** The pirate is at home, his days there are over, and he gets something to do. */
function gets_something_to_do(id: FleetId): Fleet {
    const fleet = fleet_ptr(id), home = home_of(id), { x, y } = port_ptr(home);
    Object.assign(fleet, { x, y, dest_x: x, dest_y: y, mission: Order.go_home, target: home, home_port: home, days: 0, flags: FleetFlag.active | FleetFlag.in_port });
    [g.fleet_skip, g.port_fleet, g.port_fleet_nation] = [id, fleet, 6 as u8];
    pirate_gets_orders(id, fleet);
    return fleet;
}

// ------------------------------------------------------------ at home
test("each pirate hunts from his own port on, and begins again there when he has lost his fleet, after two months", () => {
    in_port(ON, function* () {
        assert.deepEqual(PIRATE_HOMES.map((port) => port_name(port as PortId)), ["Caracas", "Cartegena", "Havana", "Margarita", "Algiers", "Algiers", "Tunis", "Tunis", "Tunis"]);
        for (let id = FLEET_PIRATE_FIRST + 1; id < 70; id++) {
            const pirate = fleet_ptr(id as FleetId);
            fleet_relaunch(6, id as FleetId, pirate.admiral);
            assert.deepEqual([pirate.home_port, pirate.days, is_in_port(pirate)], [home_of(id as FleetId), LIES_LOW, true]);
        }
    });
});
test("without the option he begins again in Algiers after some days, as in the original", () => {
    in_port([], function* () {
        const pirate = fleet_ptr(HAVANA);
        fleet_relaunch(6, HAVANA, pirate.admiral);
        assert.equal(pirate.home_port, nation_ptr(6).capital_port);
        assert.ok(pirate.days >= 5 && pirate.days < 15);
    });
});

test("while nobody comes he sails from port to port in his waters, stays at sea all the time, and then goes home for some days", () => {
    in_port(ON, function* (h) {
        const pirate = gets_something_to_do(HAVANA), havana = port_ptr(home_of(HAVANA)), { ahead } = fleet_careers.of(HAVANA), places = new Set<string>();
        assert.equal(ahead.length, PIRATES.calls);
        assert.ok(ahead.every((port) => apart(port_ptr(port), havana) <= PIRATES.waters), ahead.map(port_name).join(" "));
        for (let n = 0; n < 20; n++) {
            gets_something_to_do(HAVANA);
            const [first, second] = fleet_careers.of(HAVANA).ahead;
            assert.ok(apart(port_ptr(first!), havana) >= 30 && apart(port_ptr(second!), port_ptr(first!)) >= 30, "some days of sailing each");
        }
        let days = 0;
        for (; !is_in_port(pirate); days++) {
            assert.ok(days < 200 && apart(pirate, havana) <= PIRATES.waters + 40, `${days} days, ${pirate.x}, ${pirate.y}`);
            places.add(`${pirate.x} ${pirate.y}`);
            yield* a_day(h);
        }
        assert.ok(days > 15 && places.size > 8, `${days} days, ${places.size} places`);
        assert.equal(pirate.target, home_of(HAVANA));
        assert.ok(pirate.days <= 5);
        yield* days_until(h, 6, () => !is_in_port(pirate));
    });
});

// ------------------------------------------------------------ prey
/** A pirate in front of Havana, and a merchant so many tiles away who lies there. Does the pirate go after him within two days? */
function sees_merchant(tiles: number, changes: (merchant: Fleet, pirate: Fleet) => void = () => {}): boolean {
    let is_so = false;
    in_port(ON, function* (h) {
        const here = at_port("Havana"), pirate = cruises(HAVANA, here, "Havana"), there = beside(here, tiles), merchant = sends(MERCHANT, there, there, Order.lie_in_wait, port_named("Havana"));
        merchant.mission = Order.trade;
        merchant.home_port = port_named("Lisbon");
        changes(merchant, pirate);
        yield* a_day(h);
        is_so = hunts(pirate, MERCHANT) || fleet_careers.of(HAVANA).lies_low || fleet_careers.of(HAVANA).let_go.length > 0; // or he has already met him
    });
    return is_so;
}
test("he goes after a merchant who comes near, but not after one far away", () => {
    assert.ok(sees_merchant(12));
    assert.ok(!sees_merchant(PIRATES.hears + 8));
});
test("whom he has let go he leaves alone for a week", () => {
    in_port(ON, function* (h) {
        const here = at_port("Havana"), pirate = cruises(HAVANA, here, "Havana"), there = beside(here, 12);
        fleet_careers.change(HAVANA, { let_go: [{ fleet: MERCHANT, days: PIRATES.rest_days }] });
        const merchant = sends(MERCHANT, there, there, Order.trade, port_named("Havana"));
        for (let day = 1; day < PIRATES.rest_days; day++) {
            Object.assign(merchant, { mission: Order.trade, x: there.x, y: there.y, flags: FleetFlag.active });
            cruise_to(pirate, here);
            yield* a_day(h);
            assert.ok(!hunts(pirate, MERCHANT), `day ${day}`);
            assert.deepEqual(fleet_careers.of(HAVANA).let_go, [{ fleet: MERCHANT, days: PIRATES.rest_days - day }]);
        }
        yield* a_day(h);
        assert.deepEqual(fleet_careers.of(HAVANA).let_go, []);
    });
});
test("he leaves a merchant alone whose escort is stronger than he is", () => {
    const has_escort = (guns: number) => (merchant: Fleet, pirate: Fleet): void => {
        const escort = sends(ESCORT, merchant, merchant, Order.guard_fleet, merchant.admiral);
        has_ships(escort, GALLEON, guns);
        begins_to_guard(ESCORT, MERCHANT, true);
        assert.equal(fleet_strength(ESCORT) > fleet_strength(HAVANA), guns > 20, `${fleet_strength(ESCORT)} and ${fleet_strength(HAVANA)} of ${pirate.p}`);
    };
    assert.ok(!sees_merchant(12, has_escort(80)));
    assert.ok(sees_merchant(12, has_escort(1)));
});
test("he turns back when his prey leaves his waters, and then lets him go for a week", () => {
    in_port(ON, function* (h) {
        const here = at_port("Havana"), pirate = cruises(HAVANA, here, "Havana", "Santiago"), merchant = sends(MERCHANT, beside(here, 12), port_ptr(port_named("Lisbon")), Order.go_home, port_named("Lisbon"));
        Object.assign(pirate, { mission: Order.hunt, target: merchant.admiral });
        Object.assign(merchant, at_port("Pernambuco"));
        yield* a_day(h);
        assert.equal(pirate.mission, Order.attack_merchants);
        assert.deepEqual(fleet_careers.of(HAVANA).let_go, [{ fleet: MERCHANT, days: PIRATES.rest_days }]);
        assert.ok(fleet_careers.of(HAVANA).ahead.length > 0);
    });
});

test("a robbed merchant loses a fifth of his gold and isn't rich any more; the pirate sails home and lies low for two months", () => {
    in_port(ON, function* (h) {
        const home = at_port("Havana"), pirate = cruises(HAVANA, home, "Havana");
        let merchant = fleet_ptr(MERCHANT), gold = 0;
        yield* days_until(h, 60, () => {
            if (fleet_careers.of(HAVANA).lies_low) {
                return true;
            }
            cruises(HAVANA, home, "Havana");
            merchant = sends(MERCHANT, home, home, Order.trade, port_named("Santiago"));
            Object.assign(merchant, { money: 600, power: 10, days: 0 });
            Object.assign(pirate, { money: 100, power: 250 });
            fleet_careers.change(MERCHANT, { is_rich: true });
            return false;
        });
        gold = pirate.money - 100;
        assert.deepEqual([gold, merchant.money, fleet_careers.of(MERCHANT).is_rich], [120, 480, false]);
        assert.equal(pirate.mission, Order.go_home);
        merchant.flags = 0 as u8;
        yield* days_until(h, 5, () => is_in_port(pirate));
        let days = 0;
        for (; is_in_port(pirate); days++) {
            yield* a_day(h);
        }
        assert.ok(days >= LIES_LOW - 2 && days <= LIES_LOW + 1, `${days} days`);
        assert.equal(fleet_careers.of(HAVANA).lies_low, false);
    });
});

test("who loses a battle robs nobody, and lies low, too, whether he has attacked or was attacked; a victory counts for better ships", () => {
    in_port(ON, function* () {
        const pirate = fleet_ptr(HAVANA), here = at_port("Havana"), merchant = fleet_ptr(MERCHANT), warships = fleet_ptr(WAR_FLEET);
        const fight = (one: FleetId, other: FleetId, [power, other_power]: readonly [number, number]): void => {
            for (let tries = 0; ; tries++) {
                cruises(HAVANA, here, "Santiago");
                sends(one === HAVANA ? other : one, here, here, Order.trade, port_named("Havana"));
                Object.assign(merchant, { money: 600 });
                [fleet_ptr(one).power, fleet_ptr(other).power] = [power as u8, other_power as u8];
                g.fleet_skip = one;
                g.time_tick = 30 as u8;
                if (fights(fleet_ptr(other).admiral, fleet_ptr(one))) {
                    return;
                }
                assert.ok(tries < 50);
            }
        };
        fight(HAVANA, MERCHANT, [10, 250]);
        assert.deepEqual([merchant.money, fleet_careers.of(HAVANA).lies_low, fleet_careers.of(HAVANA).successes], [600, true, 0]);
        fight(WAR_FLEET, HAVANA, [250, 10]);
        assert.deepEqual([fleet_careers.of(HAVANA).lies_low, pirate.mission], [true, Order.go_home]);
        fight(WAR_FLEET, HAVANA, [10, 250]);
        assert.deepEqual([fleet_careers.of(HAVANA).lies_low, fleet_careers.of(HAVANA).successes, pirate.mission], [false, 1, Order.attack_merchants]);
        warships.flags = 0 as u8;
    });
});
test("a robbed merchant still has more gold than others, but spends no more than they do", () => {
    in_port(ON, function* () {
        const merchant = sends(MERCHANT, at_port("Havana"), at_port("Havana"), Order.trade, port_named("Havana"));
        Object.assign(merchant, { money: 640, cargo_goods: ID_NONE });
        fleet_careers.change(MERCHANT, { is_rich: false });
        assert.ok(money_to_spend(MERCHANT, merchant) < 100);
        merchant.money = 60 as u16;
        assert.equal(money_to_spend(MERCHANT, merchant), 60);
    });
});

// ------------------------------------------------------------ the hero as prey
/** The hero with this title and ships of this type lies some tiles away from the pirate, who looks around so many times. How often does he go after him? */
function goes_after_hero(title: number, type: number, id = SYAROOK, name = "Tunis"): number {
    let count = 0;
    at_sea(ON, function* () {
        const here = at_port(name);
        puts_hero(beside(here, 9));
        fame_ptr(g.hero_id).title = title as u8;
        has_ships(g.hero_fleet, type, 40);
        for (let n = 0; n < 200; n++) {
            const pirate = cruises(id, here, name);
            g.fleet_skip = id;
            g.time_tick = ((12 - (id % 12)) % 12) as u8;
            pirate_step(id, pirate);
            count += hunts(pirate) ? 1 : 0;
        }
    });
    return count;
}
test("without a title the hero is nobody's prey; with one a pirate goes after him the less, the better his own ships are", () => {
    assert.equal(goes_after_hero(0, GALLEON), 0);
    assert.equal(goes_after_hero(2, GALLEON), 200);
    const sloop = goes_after_hero(2, SLOOP); // one or two steps lower
    assert.ok(sloop > 25 && sloop < 80, `${sloop} of 200`);
    const brigantine = goes_after_hero(2, BRIGANTINE); // two steps lower
    assert.ok(brigantine > 5 && brigantine < 40 && brigantine < sloop, `${brigantine} of 200`);
    const nao = goes_after_hero(2, 8); // less than one step lower
    assert.ok(nao > 70 && nao < 130, `${nao} of 200`);
});
test("only one of the two of Algiers sails to where the hero is, and only if he has a title", () => {
    const trailing = (title: number): number => {
        let most = 0;
        in_port(ON, function* () {
            fame_ptr(g.hero_id).title = title as u8;
            has_ships(g.hero_fleet, GALLEON, 40);
            nation_ptr(6).policy = 8 as u8;
            for (let n = 0; n < 20; n++) {
                const both = [ALGIERS, (ALGIERS + 1) as FleetId].map(gets_something_to_do), count = both.filter((fleet) => hunts(fleet)).length;
                assert.equal(count, [ALGIERS, (ALGIERS + 1) as FleetId].filter((id) => fleet_careers.of(id).trails_hero).length);
                most = Math.max(most, count);
                [ALGIERS, (ALGIERS + 1) as FleetId].forEach((id) => fleet_careers.ends(id));
            }
        });
        return most;
    };
    assert.equal(trailing(0), 0);
    assert.equal(trailing(3), 1);
});
test("a pirate who is on the hero's tile by chance attacks him only if he has chosen him", () => {
    at_sea(ON, function* () {
        fame_ptr(g.hero_id).title = 3 as u8;
        const pirate = cruises(HAVANA, g.hero_fleet, "Santiago");
        g.fleet_skip = HAVANA;
        assert.equal(fleet_find_obj_at_cell(pirate), ID_NONE);
        Object.assign(pirate, { mission: Order.hunt, target: g.hero_id });
        assert.equal(fleet_find_obj_at_cell(pirate), g.hero_id);
    });
});
test("a nation's war fleet doesn't hunt a hero without a title, and sails home when he loses his", () => {
    in_port(ON, function* (h) {
        const fleet = fleet_ptr(WAR_FLEET), nation = nation_ptr(0), hunting = (title: number): number => {
            fame_ptr(g.hero_id).title = title as u8;
            let count = 0;
            for (let n = 0; n < 20; n++) {
                Object.assign(fleet, { ...{ x: port_ptr(0).x, y: port_ptr(0).y }, mission: Order.go_home, target: 0, home_port: 0, days: 0, flags: FleetFlag.active | FleetFlag.in_port });
                fleet_careers.ends(WAR_FLEET);
                Object.assign(nation, { enemy: 7, policy: 3 }); // the hero himself
                [g.fleet_skip, g.port_fleet, g.port_fleet_nation] = [WAR_FLEET, fleet, 0 as u8];
                gets_orders(WAR_FLEET, fleet);
                count += fleet.mission >= Order.hunt && fleet.mission <= Order.hunt_for_good && fleet.target === g.hero_id ? 1 : 0;
            }
            return count;
        };
        assert.ok(hunting(3) > 0);
        assert.equal(hunting(0), 0);
        sends(WAR_FLEET, at_port("Goa"), g.hero_fleet, Order.hunt, g.hero_id);
        yield* a_day(h);
        assert.equal(fleet.mission, Order.go_home);
    });
});
test("after a battle with the hero: who has robbed him or was beaten lies low, from whom he has got away hunts others", () => {
    in_port(ON, function* () {
        for (const [outcome, lies_low] of [[Outcome.surrendered, true], [Outcome.enemy_left, true], [Outcome.hero_left, false]] as const) {
            const pirate = cruises(HAVANA, at_port("Havana"), "Santiago");
            Object.assign(pirate, { mission: Order.hunt, target: g.hero_id });
            g.battle_outcome = outcome;
            pirate_has_met_hero(HAVANA);
            assert.equal(fleet_careers.of(HAVANA).lies_low, lies_low);
            assert.equal(pirate.mission, lies_low ? Order.go_home : Order.attack_merchants);
            assert.equal(fleet_careers.of(HAVANA).let_go.length, lies_low ? 0 : 1);
        }
    });
});
test("with flee_head_start a pirate from whom the hero has got away first stays where he is for a day", () => {
    at_sea([...ON, "flee_head_start"], function* (h) {
        g.hero.luck = 200 as u8;
        const here = at_port("Havana");
        puts_hero(beside(here, 9));
        fame_ptr(g.hero_id).title = 3 as u8;
        has_ships(g.hero_fleet, GALLEON, 40);
        const pirate = cruises(HAVANA, here), { x, y } = pirate;
        Object.assign(pirate, { mission: Order.hunt, target: g.hero_id });
        g.battle_outcome = Outcome.hero_left;
        head_start.begins(HAVANA);
        pirate_has_met_hero(HAVANA);
        for (let steps = 0; steps < HEAD_START - 1; steps++) {
            yield* a_step(h);
            assert.deepEqual([pirate.x, pirate.y], [x, y]);
        }
        for (let steps = 0; hunts(pirate); steps++) {
            assert.ok(steps <= 14);
            yield* a_step(h);
        }
        assert.equal(pirate.mission, Order.go_home);
    });
});

// ------------------------------------------------------------ flight
/** A pirate in front of his port hunts the hero, and a war fleet with so many guns on each ship is there. */
function meets_war_fleet(guns: number, check: (h: Hands, pirate: Fleet, enemy: Fleet) => Script): void {
    at_sea(ON, function* (h) {
        g.hero.luck = 200 as u8;
        const here = beside(at_port("Tunis"), 30);
        puts_hero(beside(here, 9));
        fame_ptr(g.hero_id).title = 3 as u8;
        has_ships(g.hero_fleet, GALLEON, 40);
        const pirate = cruises(RACCAM, here, "Tunis"), enemy = sends(WAR_FLEET, beside(here, 3), port_ptr(port_named("Lisbon")), Order.go_home, port_named("Lisbon"));
        Object.assign(pirate, { mission: Order.hunt, target: g.hero_id });
        has_ships(enemy, GALLEON, guns);
        yield* check(h, pirate, enemy);
    });
}
test("a pirate who hunts the hero flees from a stronger war fleet, homewards, and has lost him; later he goes on with what he did", () => {
    meets_war_fleet(100, function* (h, pirate, enemy) {
        assert.ok(fleet_strength(WAR_FLEET) > fleet_strength(RACCAM));
        let steps = 0;
        for (; fleet_careers.of(RACCAM).flees === 0; steps++) {
            assert.ok(steps <= 12);
            yield* a_step(h);
        }
        assert.notEqual(pirate.mission, Order.hunt);
        assert.ok(fleet_careers.of(RACCAM).let_go.some(({ fleet }) => fleet === g.hero.fleet));
        const to = { x: pirate.dest_x, y: pirate.dest_y };
        assert.ok(apart(to, enemy) >= apart(to, pirate), `to ${to.x}, ${to.y} from ${pirate.x}, ${pirate.y}, the enemy at ${enemy.x}, ${enemy.y}`);
        enemy.flags = 0 as u8;
        for (steps = 0; fleet_careers.of(RACCAM).flees > 0; steps++) {
            assert.ok(steps <= DAY);
            yield* a_step(h);
        }
        assert.ok(steps >= 24, `${steps}`);
        assert.ok(!hunts(pirate));
    });
});
test("from a weaker one he doesn't flee", () => {
    meets_war_fleet(1, function* (h, pirate) {
        assert.ok(fleet_strength(WAR_FLEET) < fleet_strength(RACCAM));
        for (let steps = 0; steps < 13; steps++) {
            yield* a_step(h);
            assert.equal(fleet_careers.of(RACCAM).flees, 0);
        }
        assert.ok(hunts(pirate));
    });
});

// ------------------------------------------------------------ raids
test("the two strong ones of Tunis raid by turns, one at a time, in parts of the world without pirates; the third one never does", () => {
    in_port(ON, function* () {
        const turns: FleetId[] = [], regions = new Set<number>();
        for (let n = 0; n < 60; n++) {
            for (const id of [SYAROOK, ULGU_ALI, RACCAM]) {
                const pirate = gets_something_to_do(id), { raid, ahead } = fleet_careers.of(id);
                if (!raid) {
                    assert.equal(ahead.length, PIRATES.calls);
                    continue;
                }
                assert.equal(raid.stage, RaidStage.out);
                assert.deepEqual({ x: pirate.dest_x, y: pirate.dest_y }, { x: roads_of(raid.port).x, y: roads_of(raid.port).y });
                for (const other of [SYAROOK, ULGU_ALI].filter((one) => one !== id)) {
                    gets_something_to_do(other);
                    assert.equal(fleet_careers.of(other).raid, null, "one at a time");
                }
                regions.add(port_economy_ptr(raid.port).region);
                turns.push(id);
                gets_something_to_do(id); // he is back
                assert.equal(fleet_careers.of(id).raid, null);
            }
        }
        assert.ok(turns.length > 20 && turns.every((id, i) => id === (i % 2 === 0 ? turns[0] : turns[1])), turns.join(" "));
        assert.deepEqual(new Set(turns), new Set(RAIDS.fleets));
        assert.deepEqual([...regions].toSorted((a, b) => a - b), [...RAIDS.regions]);
    });
});
test("on the way to a raid he attacks nobody; there he hunts; after some weeks in vain the first war fleet on his way home is prey, too", () => {
    in_port(ON, function* (h) {
        const goa = port_named("Goa"), here = at_port("Goa"), out = beside(here, 30);
        const pirate = cruises(SYAROOK, out);
        Object.assign(pirate, { mission: Order.attack_merchants, dest_x: roads_of(goa).x, dest_y: roads_of(goa).y });
        fleet_careers.change(SYAROOK, { raid: { port: goa, stage: RaidStage.out, days: 0 } });
        const passes_by = (id: FleetId, tiles = 6): Fleet => {
            const there = beside(pirate, tiles), fleet = sends(id, there, there, Order.guard_fleet, 0);
            has_ships(fleet, BRIGANTINE, 1);
            return fleet;
        };
        const merchant = passes_by(MERCHANT);
        yield* a_day(h);
        assert.ok(!hunts(pirate, MERCHANT));
        merchant.flags = 0 as u8;
        yield* days_until(h, 10, () => fleet_careers.of(SYAROOK).raid!.stage === RaidStage.there);
        assert.ok(fleet_careers.of(SYAROOK).ahead.length > 0);

        const warships = passes_by(WAR_FLEET);
        yield* a_day(h);
        assert.ok(!hunts(pirate, WAR_FLEET) && pirate.mission === Order.attack_merchants);
        warships.flags = 0 as u8;
        yield* days_until(h, RAIDS.days, () => fleet_careers.of(SYAROOK).raid!.days === RAIDS.days - 1);
        fleet_careers.change(SYAROOK, { ahead: [goa, goa, goa] });
        yield* a_day(h);
        assert.deepEqual([fleet_careers.of(SYAROOK).raid!.stage, pirate.mission, fleet_careers.of(SYAROOK).ahead], [RaidStage.hungry, Order.go_home, []]);
        has_ships(passes_by(WAR_FLEET, 24), GALLEON, 100);
        assert.ok(fleet_strength(WAR_FLEET) > fleet_strength(SYAROOK));
        yield* a_day(h);
        assert.equal(pirate.mission, Order.go_home, "not a stronger one");
        passes_by(WAR_FLEET, 24);
        yield* a_day(h);
        assert.ok(hunts(pirate, WAR_FLEET) || fleet_careers.of(SYAROOK).raid!.stage === RaidStage.home || fleet_careers.of(SYAROOK).let_go.length > 0);
    });
});
test("on a raid he hears of prey from farther away than at home, and follows it farther", () => {
    in_port(ON, function* (h) {
        const goa = port_named("Goa"), pirate = cruises(SYAROOK, at_port("Goa"), "Goa"), far = beside(pirate, 60);
        assert.ok(tiles_apart(far, pirate) > PIRATES.hears && tiles_apart(far, pirate) <= RAIDS.hears);
        const merchant = sends(MERCHANT, far, far, Order.guard_fleet, 0);
        has_ships(merchant, BRIGANTINE, 1);
        fleet_careers.change(SYAROOK, { raid: { port: goa, stage: RaidStage.there, days: 3 } });
        yield* a_day(h);
        assert.ok(hunts(pirate, MERCHANT));
        const farther = beside(at_port("Goa"), 120);
        assert.ok(tiles_apart(farther, at_port("Goa")) > PIRATES.waters && tiles_apart(farther, at_port("Goa")) <= RAIDS.waters);
        Object.assign(merchant, { x: farther.x, y: farther.y });
        Object.assign(pirate, beside(farther, 10));
        yield* a_day(h);
        assert.ok(hunts(pirate, MERCHANT) || fleet_careers.of(SYAROOK).raid!.stage === RaidStage.home);
    });
});
test("after a fight on a raid he sails home, attacks nobody on the way, and then it's the other one's turn", () => {
    in_port(ON, function* (h) {
        const goa = port_named("Goa"), pirate = cruises(SYAROOK, at_port("Goa"), "Goa");
        fleet_careers.change(SYAROOK, { raid: { port: goa, stage: RaidStage.there, days: 3 }, raided_last: true });
        fleet_careers.change(ULGU_ALI, { raided_last: false });
        g.battle_outcome = Outcome.nightfall;
        pirate_has_met_hero(SYAROOK);
        assert.deepEqual([pirate.mission, fleet_careers.of(SYAROOK).raid!.stage], [Order.go_home, RaidStage.home]);
        const there = beside(pirate, 6);
        sends(MERCHANT, there, there, Order.trade, goa);
        yield* a_day(h);
        assert.equal(pirate.mission, Order.go_home);
        gets_something_to_do(SYAROOK);
        assert.equal(fleet_careers.of(SYAROOK).raid, null);
        gets_something_to_do(ULGU_ALI);
        assert.ok(fleet_careers.of(ULGU_ALI).raid);
    });
});

// ------------------------------------------------------------ jobs, ships, saved games
test("whom the hero has to beat comes out of his port at once, stays where he lies in wait, and later goes on as before", () => {
    in_port(ON, function* (h) {
        const pirate = fleet_ptr(HAVANA), here = at_port("Havana");
        gets_something_to_do(HAVANA);
        fleet_careers.change(HAVANA, { lies_low: true, ahead: [] });
        const { x, y } = port_ptr(home_of(HAVANA));
        Object.assign(pirate, { x, y, days: 50, flags: FleetFlag.active | FleetFlag.in_port });
        lie_in_wait(pirate, port_named("Havana"), here);
        const merchant = sends(MERCHANT, here, here, Order.trade, port_named("Havana"));
        for (let day = 0; day < 20; day++) {
            yield* a_day(h);
            assert.ok(!is_in_port(pirate) && pirate.mission === Order.lie_in_wait && apart(pirate, here) <= 4, `day ${day}`);
        }
        merchant.flags = 0 as u8;
        go_home(pirate);
        yield* days_until(h, LIES_LOW + 5, () => pirate.mission === Order.attack_merchants && !is_in_port(pirate));
    });
});
test("after a battle a story's fleet, and one who lies in wait for the hero, keep their orders", () => {
    in_port(ON, function* () {
        for (const [flags, mission] of [[FleetFlag.story, Order.hunt_for_good], [0, Order.lie_in_wait]] as const) {
            const pirate = cruises(HAVANA, at_port("Havana"), "Santiago");
            Object.assign(pirate, { mission, flags: FleetFlag.active | flags });
            g.battle_outcome = Outcome.enemy_left;
            pirate_has_met_hero(HAVANA);
            assert.deepEqual([pirate.mission, fleet_careers.of(HAVANA).lies_low], [mission, false]);
        }
    });
});
test("after three won battles one of his ships gets better, up to step 4", () => {
    in_port(ON, function* () {
        const pirate = fleet_ptr(HAVANA), steps = (): number[] => Array.from({ length: 10 }, (_, i) => pirate.ships(i)).filter(({ status }) => status & 0x10).map(({ ship }) => SHIPS[ship_ptr(ship).type]!.war!);
        const sum = (): number => steps().reduce((all, step) => all + step, 0), before = sum();
        for (let wins = 0; wins < BETTER_SHIP.pirate_wins; wins++) {
            gets_better_ships(HAVANA);
            assert.equal(sum(), before);
            has_success(HAVANA);
        }
        gets_better_ships(HAVANA);
        assert.equal(sum(), before + 1);
        for (let wins = 0; wins < 60 * BETTER_SHIP.pirate_wins; wins++) {
            has_success(HAVANA);
            gets_better_ships(HAVANA);
        }
        assert.ok(steps().every((step) => step === BETTER_SHIP.last_step), steps().join(" "));
    });
});
test("a saved game knows who lies low and how far a raid is; without the option the pirates go on all the same", () => {
    const raid = { port: 80 as PortId, stage: RaidStage.there, days: 12 };
    const saved = game(ON, function* (h) {
        yield* a_day(h);
        cruises(SYAROOK, at_port("Calicut"), "Calicut", "Goa");
        fleet_careers.change(SYAROOK, { raid, raided_last: true });
        fleet_careers.change(HAVANA, { lies_low: true });
        yield* save(h);
    });
    const goes_on = (options: readonly OptionId[], check: (h: Hands) => Script): Uint8Array => game(options, check, { file: saved, blind: true });
    goes_on(ON, function* () {
        assert.deepEqual(fleet_careers.of(SYAROOK).raid, raid);
        assert.deepEqual([fleet_careers.of(SYAROOK).raided_last, fleet_careers.of(HAVANA).lies_low], [true, true]);
    });
    goes_on([], function* (h) {
        const pirate = fleet_ptr(SYAROOK);
        yield* days_until(h, 120, () => is_in_port(pirate));
        setOption("livelier_seas", true);
        yield* days_until(h, 60, () => !is_in_port(pirate));
    });
});
