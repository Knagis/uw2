// Option `navigator_routes` (decomp repo, docs/port/auto_sail.md): how good the way of Auto Sail is goes by the navigator. Whole voyages in the running game.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import type { Hands } from "../scripts/bot/hands.ts";
import { auto_sail } from "../scripts/bot/sea.ts";
import { way_to_port, WIDTH } from "../scripts/bot/world.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, PersonId, PortId } from "../src/game/gen/ids.ts";
import { ID_NONE, MATES_MOST, PORTS } from "../src/game/gen/limits.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { fleet_ptr, person_ptr, port_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { nav_mark_charted_nodes, nav_show_charted_nodes, sea_view_recentre } from "../src/game/main_exe/sea/chart.ts";
import { hero_course } from "../src/game/main_exe/sea/course.ts";
import { pilot, pilot_level, plan_voyage } from "../src/game/main_exe/sea/pilot.ts";
import { SeaState } from "../src/game/main_exe/sea/sea_state.ts";
import { sea_view_build } from "../src/game/main_exe/sea/sea_view.ts";
import { worldmap_load_part } from "../src/game/main_exe/sea/world_map.ts";
import { RouteFlag } from "../src/game/main_exe/world/fleets.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, listen, options_off, port_name } from "./bot_game.ts";
import { goes_to_sea } from "./guild_game.ts";

afterEach(options_off);

const OPTIONS: readonly OptionId[] = ["navigator_routes", "mate_jobs"];
const CELESTIAL_NAVIGATION = 0x10, KNOWN = 0x50, DAY = 72, FIRST_MATE: PersonId = 40, NAVIGATOR: PersonId = 41;
/** Seamanship and Knowledge, and the Navigation Level, for level 1 to 5. */
const SKILLS = [[50, 5], [60, 5], [75, 5], [90, 5], [100, 10]] as const;

const port_named = (name: string): PortId => {
    const port = Array.from({ length: PORTS.count }, (_, id) => id as PortId).find((id) => port_name(id) === name);
    assert.ok(port !== undefined, name);
    return port;
};
function knows_as_much_as(id: PersonId, level: number): void {
    const [skill, sea_level] = SKILLS[level - 1]!, person = person_ptr(id);
    Object.assign(person, { seamanship: skill, knowledge: skill, sea_level, skills: person.skills | CELESTIAL_NAVIGATION });
}
/** The hero has been in every port, and his map is complete. */
function knows_the_world(): void {
    for (let row = 0; row < 45; row++) {
        for (let at = 0; at < 12; at++) {
            g.set_explored_grid(row as u16, at as u16, 0xFF);
        }
    }
    for (let port = 0; port < PORTS.count; port++) {
        port_ptr(port as PortId).flags |= KNOWN;
    }
    nav_mark_charted_nodes();
    nav_show_charted_nodes();
}
/** The fleet is at sea beside this port now. */
function put_beside(port: PortId): void {
    const at = way_to_port(port).findIndex((steps) => steps === 6); // not in a pool without a way out
    Object.assign(g.hero_fleet, { x: at % WIDTH, y: Math.floor(at / WIDTH) });
    g.map_part = Math.floor(g.hero_fleet.x / 720) as u8;
    worldmap_load_part();
    g.window_block = 0xFFFF as u16;
    sea_view_recentre();
    sea_view_build();
    g.sea_state &= ~SeaState.to_destination;
}
/** Nobody dies of thirst, the ship stays whole, and nobody attacks. */
function keep_well(): void {
    Object.assign(supply_ptr(0), { water: 9000, food: 9000, morale: 100, helm: 100, lookout: 0, load: 60 });
    Object.assign(ship_slot_ptr(0), { sailors: 20, durability: 27, max_durability: 27, turn: 70, power: 70 });
    for (let fleet = 60; fleet < 70; fleet++) {
        fleet_ptr(fleet as FleetId).flags &= ~1;
    }
}
const is_under_way = (): boolean => (g.sea_state & SeaState.to_destination) !== 0;

/** Sails from beside one port to the other with Auto Sail, and returns how many days that took. */
function* voyage(h: Hands, from: PortId, to: PortId, comes_by: (day: number) => void = () => {}): Script<number> {
    put_beside(from);
    keep_well();
    yield* auto_sail(h, to);
    let steps = 0;
    for (let before = g.time_tick; !(h.sees_yes_no && g.cur_port === to); before = g.time_tick) {
        assert.ok(is_under_way() || h.now.kind !== "sea", `${port_name(from)} to ${port_name(to)}: stopped at ${g.hero_fleet.x}, ${g.hero_fleet.y} after ${steps / DAY} days`);
        assert.ok(steps < 200 * DAY, `lost at ${g.hero_fleet.x}, ${g.hero_fleet.y}`);
        yield* h.interrupt(h);
        keep_well();
        steps += (g.time_tick - before + DAY) % DAY;
        comes_by(steps / DAY);
    }
    yield* h.say(false); // Port Call?
    while (h.now.kind !== "sea") {
        yield* h.interrupt(h);
    }
    return steps / DAY;
}

/** In place of the hero's mates. */
function has_mates(...mates: readonly PersonId[]): void {
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i as u16, mates[i] ?? ID_NONE);
    }
    for (const id of mates) {
        person_ptr(id).post = id === NAVIGATOR ? Post.chief_navigator : Post.first_mate;
    }
}
/** The game at sea, with a chief navigator of this level. */
const at_sea = (level: number, script: (h: Hands) => Script): Uint8Array => game(OPTIONS, function* (h) {
    yield* goes_to_sea(h);
    knows_the_world();
    has_mates(NAVIGATOR);
    knows_as_much_as(NAVIGATOR, level);
    yield* script(h);
}, { blind: true });

test("who sets the course, and how good that person is", () => {
    at_sea(1, function* () {
        const level_of = (level: number): number => {
            knows_as_much_as(NAVIGATOR, level);
            return pilot_level(NAVIGATOR);
        };
        assert.deepEqual([1, 2, 3, 4, 5].map(level_of), [1, 2, 3, 4, 5]);
        const navigator = person_ptr(NAVIGATOR);
        Object.assign(navigator, { seamanship: 82, knowledge: 84, sea_level: 30 });
        assert.equal(pilot_level(NAVIGATOR), 3, "ten of his levels count: 93 points");
        Object.assign(navigator, { seamanship: 87, knowledge: 86 });
        assert.equal(pilot_level(NAVIGATOR), 4, "96 points");
        navigator.knowledge = 87;
        assert.equal(pilot_level(NAVIGATOR), 5, "97 points");

        has_mates(FIRST_MATE, NAVIGATOR);
        knows_as_much_as(g.hero_id, 5);
        knows_as_much_as(FIRST_MATE, 3);
        assert.equal(pilot(), NAVIGATOR);
        navigator.skills &= ~CELESTIAL_NAVIGATION;
        assert.equal(pilot(), ID_NONE, "not the hero, who knows it");
        setOption("mate_jobs", false);
        assert.equal(pilot(), FIRST_MATE, "in the original's way the first mate");
        person_ptr(FIRST_MATE).skills &= ~CELESTIAL_NAVIGATION;
        assert.equal(pilot(), ID_NONE);
    });
});

test("the better the navigator, the sooner the fleet is in Havana, and about on the day that he had planned", () => {
    const days = [1, 2, 3, 4, 5].map((level) => {
        let took = 0;
        at_sea(level, function* (h) {
            const [lisbon, havana] = [port_named("Lisbon"), port_named("Havana")];
            put_beside(lisbon);
            keep_well();
            const { days, days_said } = plan_voyage(NAVIGATOR, havana)!;
            took = yield* voyage(h, lisbon, havana);
            assert.ok(took > 0.7 * days && took < 1.3 * days, `level ${level}: ${took} days, planned ${days}`);
            assert.ok(level === 5 ? days_said === days : days_said <= days);
        });
        return took;
    });
    assert.ok(days.every((took, i) => i === 0 || took < days[i - 1]!), days.join(", "));
    assert.ok(days[0]! > 3 * days[4]!, days.join(", "));
});

for (const level of [1, 5]) {
    test(`up the rivers and back to the sea, level ${level}`, () => {
        at_sea(level, function* (h) {
            for (const [from, to] of [["Lisbon", "Timbuktu"], ["Timbuktu", "Seville"], ["Alexandria", "Cairo"], ["Cairo", "Massawa"], ["Hormuz", "Basra"], ["Basra", "Goa"], ["London", "Hamburg"], ["Hamburg", "Antwerp"],
                ["Pernambuco", "Porto Velho"], ["Porto Velho", "Caracas"], ["Macao", "Changan"], ["Changan", "Nagasaki"], ["Istanbul", "Belgrade"], ["Belgrade", "Istanbul"]] as const) {
                yield* voyage(h, port_named(from), port_named(to));
            }
        });
    });
}

test("over the edges between the parts of the world map, and all around the world", () => {
    at_sea(3, function* (h) {
        for (const [from, to] of [["Amboa", "Dili"], ["Mindanao", "Calicut"], ["Guatemala", "Luanda"], ["Tahiti", "Santiago"], ["Jaffa", "Santa Barbara"]] as const) {
            yield* voyage(h, port_named(from), port_named(to));
        }
    });
});

test("only over what the map shows", () => {
    at_sea(5, function* (h) {
        const [lisbon, havana] = [port_named("Lisbon"), port_named("Havana")];
        put_beside(lisbon);
        assert.ok(plan_voyage(NAVIGATOR, havana));
        for (let row = 0; row < 45; row++) { // a strip of the Atlantic
            g.set_explored_grid(row as u16, 10 as u16, 0xF0);
        }
        const around = plan_voyage(NAVIGATOR, havana)!; // the other way around the world
        assert.ok(around.days > 50, `${around.days} days`);
        for (let row = 0; row < 45; row++) {
            g.set_explored_grid(row as u16, 5 as u16, 0); // and of the Pacific
        }
        assert.equal(plan_voyage(NAVIGATOR, havana), undefined);
        const heard = listen();
        yield* auto_sail(h, havana);
        yield* h.interrupt(h);
        assert.match(heard(), /Our map doesn't show a route to Havana\./);
        assert.ok(!is_under_way());
    });
});

test("the navigator says how many days he expects, and the first mate whether the supplies are enough", () => {
    at_sea(5, function* (h) {
        const [lisbon, seville, havana] = [port_named("Lisbon"), port_named("Seville"), port_named("Havana")];
        const heard = listen();
        const sails_to = function* (port: PortId, water: number): Script<string> {
            put_beside(lisbon);
            keep_well();
            supply_ptr(0).water = water as u16;
            yield* auto_sail(h, port);
            while (!h.sees_yes_no && h.now.kind !== "sea") {
                yield* h.interrupt(h);
            }
            return heard();
        };
        put_beside(lisbon);
        keep_well();
        const { days } = plan_voyage(NAVIGATOR, havana)!;
        assert.match(yield* sails_to(havana, 100), new RegExp(`We should reach Havana in about ${days} days\\.`));
        assert.ok(is_under_way(), "without a first mate nobody warns");

        has_mates(FIRST_MATE, NAVIGATOR);
        assert.doesNotMatch(yield* sails_to(havana, 9000), /supplies/);
        assert.ok(is_under_way());
        assert.doesNotMatch(yield* sails_to(seville, 100), /supplies/, "a short one");
        for (const sails of [false, true]) {
            assert.match(yield* sails_to(havana, 100), /But we don't have enough supplies for the trip! Do you want to sail all the same\?/);
            assert.ok(h.sees_yes_no);
            yield* h.say(sails);
            assert.equal(is_under_way(), sails);
        }
    });
});

test("a game saved on the way: the DOS game finds no navigation points but looks for its own, and we set a new course", () => {
    at_sea(4, function* (h) {
        const [lisbon, havana] = [port_named("Lisbon"), port_named("Havana")];
        let days_forgotten = 0;
        const days = yield* voyage(h, lisbon, havana, (day) => {
            if (day > 3 && days_forgotten === 0) {
                const { route } = g.hero_fleet;
                assert.ok(route.flags & RouteFlag.needs_route);
                assert.equal(route.flags & (RouteFlag.to_dest | RouteFlag.reaches_dest), 0);
                hero_course.course = undefined; // it isn't in the saved game
                days_forgotten = day;
            }
        });
        assert.ok(days_forgotten > 0 && days < 40, `${days} days`);
    });
});
