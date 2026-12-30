// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): the computer's fleets sail along courses of their own, out of the hero's sight and in it, and all of them can fight out of his sight.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, test } from "node:test";
import { save } from "../scripts/bot/hands.ts";
import { is_sea } from "../scripts/bot/world.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, PortId } from "../src/game/gen/ids.ts";
import { FLEETS, PORTS } from "../src/game/gen/limits.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { fame_ptr, fleet_ptr, person_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { cells_passed, distance } from "../src/game/main_exe/sea/course.ts";
import { fleet_courses } from "../src/game/main_exe/sea/fleet_courses.ts";
import { find_way, type Found, level_of_captain, plan_for, speeds_together } from "../src/game/main_exe/sea/fleet_plans.ts";
import { pilot_level } from "../src/game/main_exe/sea/pilot.ts";
import { PARTS_OF_A_TICK, Winds } from "../src/game/main_exe/sea/usual_winds.ts";
import { fleet_careers } from "../src/game/main_exe/world/fleet_careers.ts";
import { FleetFlag, goes_by_course, Order, type Place, sails_to_port } from "../src/game/main_exe/world/fleets.ts";
import { patrols } from "../src/game/main_exe/world/nation_fleets.ts";
import { is_loaded } from "../src/game/main_exe/world/local_route.ts";
import { roads_of } from "../src/game/main_exe/world/sea_distance.ts";
import { at_once, cell_at, cells_around, water_in, whole_sea } from "../src/game/main_exe/world/sea_ways.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, options_off, port_name } from "./bot_game.ts";
import { goes_to_sea } from "./guild_game.ts";
import { a_day, a_step, apart, at_sea, DAY, days_for, empties_the_sea, ESCORT, in_port, is_a_way, is_in_port, MERCHANT, ON, PIRATE, port_named, puts_hero, sends, sends_home, WAR_FLEET, WORLD } from "./sea_game.ts";

afterEach(() => {
    setGameListener(undefined);
    options_off();
});

test("to each of the 130 ports there is a way over our chart", () => {
    in_port(ON, function* () {
        for (let port = 0; port < PORTS.count; port++) {
            const from = (port * 37 + 11) % PORTS.count, to = port_ptr(port as PortId);
            if (from !== port) {
                sends(MERCHANT, port_ptr(from as PortId), to, Order.go_home, port);
                const found = at_once(find_way(plan_for(MERCHANT))), names = `${port_name(from as PortId)} to ${port_name(port as PortId)}`;
                assert.ok(found && found.way.length > 1, names);
                assert.ok(is_a_way(found.way) && found.way.every((cell) => whole_sea().is_open(cell)), names);
                assert.ok(apart(water_in(found.way.at(-1)!), to) <= 12, names);
            }
        }
    });
});

test("out of sight a fleet sails to its port, each day as far as the usual wind takes it", () => {
    const voyages = [["Lisbon", "Timbuktu"], ["Seville", "Cairo"], ["London", "Havana"], ["Genoa", "Basra"], ["Amsterdam", "Changan"], ["Venice", "Porto Velho"], ["Lisbon", "Istanbul"], ["Istanbul", "Belgrade"]] as const;
    in_port(ON, function* (h) {
        for (const [from, to] of voyages) {
            const fleet = sends_home(MERCHANT, from, to), names = `${from} to ${to}`;
            let days = 0, reckoned = 0;
            for (let before = { x: fleet.x, y: fleet.y }; !is_in_port(fleet); days++) {
                assert.ok(days < 200, `${names}: ${fleet.x}, ${fleet.y}`);
                yield* a_day(h);
                const course = fleet_courses.of(MERCHANT);
                if (course && !reckoned) {
                    reckoned = days_for(fleet, course.way);
                }
                assert.ok(is_in_port(fleet) || days === 0 || whole_sea().is_open(cell_at(fleet)), `${names}: on land at ${fleet.x}, ${fleet.y}`);
                assert.ok(apart(before, fleet) < 90, `${names}: from ${before.x}, ${before.y} to ${fleet.x}, ${fleet.y} in a day`);
                before = { x: fleet.x, y: fleet.y };
            }
            assert.ok(days >= 0.85 * reckoned - 1 && days <= 1.15 * reckoned + 3, `${names}: ${days} days, reckoned ${reckoned}`);
            assert.equal(apart(fleet, port_ptr(port_named(to))), 0, names);
            assert.equal(fleet_courses.of(MERCHANT), undefined, "in port it needs none");
        }
    });
});

test("a fleet comes into the hero's sight on its course, sails through and out again", () => {
    for (const more of [[], ["navigator_routes", "ship_directions", "waypoint_corner", "auto_sail_stuck"]] as readonly OptionId[][]) {
        at_sea([...ON, ...more], function* (h) {
            for (const [from, to] of [["Lisbon", "Istanbul"], ["London", "Havana"]] as const) {
                puts_hero({ x: 2060, y: 1000 }); // far away
                const fleet = sends_home(MERCHANT, from, to);
                while (!fleet_courses.of(MERCHANT)) {
                    yield* a_step(h);
                }
                const { way } = fleet_courses.of(MERCHANT)!, middle = way.length >> 1;
                puts_hero(water_in(way[middle]!));
                let steps = 0, seen = 0, first = 0, behind = 0;
                for (let before = { x: fleet.x, y: fleet.y }, was_seen = false; behind < DAY && !is_in_port(fleet); steps++) {
                    assert.ok(steps < 150 * DAY, `lost at ${fleet.x}, ${fleet.y}`);
                    yield* a_step(h);
                    const is_seen = is_loaded(fleet), course = fleet_courses.of(MERCHANT);
                    if (is_seen) {
                        assert.ok(is_sea(fleet.x, fleet.y), `on land at ${fleet.x}, ${fleet.y}`);
                        assert.ok(!was_seen || apart(before, fleet) <= 1, `it jumps from ${before.x}, ${before.y} to ${fleet.x}, ${fleet.y}`);
                        first ||= course!.passed;
                        seen++;
                    }
                    assert.equal(course?.way, is_in_port(fleet) ? undefined : way, "always the same course");
                    assert.ok(!was_seen || is_seen || is_in_port(fleet) || distance(way[course!.passed]!, cell_at(fleet)) <= 1, `it leaves its course at ${fleet.x}, ${fleet.y}`);
                    behind = seen > 0 && !is_seen ? behind + 1 : 0;
                    [before, was_seen] = [{ x: fleet.x, y: fleet.y }, is_seen];
                }
                const { passed } = fleet_courses.of(MERCHANT)!;
                assert.ok(first < middle && passed > middle, `${first} to ${passed}, the hero at ${middle}`);
                const reckoned = days_for(fleet, way.slice(first, passed + 1)), days = (seen + behind) / DAY;
                assert.ok(days > 0.5 * reckoned && days < 1.7 * reckoned + 1, `${days} days in sight, reckoned ${reckoned}`);
            }
        });
    }
});

/** Those of the computer's fleets that are at sea and sail along a course of their own, as they are now. */
const at_sea_now = (): Map<FleetId, { x: number; y: number; is_seen: boolean; course: ReturnType<typeof fleet_courses.of> }> => new Map(Array.from({ length: FLEETS.count }, (_, id) => id as FleetId)
    .filter((id) => goes_by_course(fleet_ptr(id)) && (fleet_ptr(id).flags & (FleetFlag.active | FleetFlag.in_port)) === FleetFlag.active)
    .map((id) => [id, { x: fleet_ptr(id).x, y: fleet_ptr(id).y, is_seen: is_loaded(fleet_ptr(id)), course: fleet_courses.of(id) }]));
test("wherever the hero is, the fleets are on the water, go on, and don't jump in his sight", () => {
    const EDGE_OF_PIECE = 6, places = [["Lisbon", 4], ["Bordeaux", 5], ["Genoa", 5], ["Tunis", 5], ["Athens", 5], ["Copenhagen", 5], ["Havana", 5], ["Bissau", 5]] as const;
    let [sailed, seen] = [0, 0];
    game(ON, function* (h) {
        yield* goes_to_sea(h);
        fame_ptr(g.hero_id).title = 0 as u8; // nobody attacks him
        for (let step = 0; step < 3 * DAY; step++) {
            yield* a_step(h); // all captains have a course
        }
        for (const [name, far] of places) {
            const cells = Array.from({ length: far + 6 }, (_, n) => cells_around(cell_at(port_ptr(port_named(name))), (far + n) as u16)).flat();
            puts_hero(water_in(cells.find((cell) => whole_sea().is_open(cell))!));
            const still = new Map<FleetId, number>();
            for (let step = 0; step < 4 * DAY; step++) {
                const before = at_sea_now(), window = g.window_block;
                yield* a_step(h);
                const now = at_sea_now();
                for (const [id, was] of before) {
                    const is = now.get(id), who = `fleet ${id} at ${is?.x}, ${is?.y}, before at ${was.x}, ${was.y}, the hero at ${g.hero_fleet.x}, ${g.hero_fleet.y}`;
                    if (!is) {
                        continue;
                    }
                    const from_edge = Math.min(is.x - g.window_x, g.window_x + 71 - is.x, is.y - g.window_y, g.window_y + 71 - is.y);
                    if (is.is_seen && from_edge > 0) {
                        assert.ok(is_sea(is.x, is.y), `on land: ${who}`);
                    }
                    if (is.is_seen && was.is_seen && window === g.window_block && from_edge > EDGE_OF_PIECE) {
                        assert.ok(apart(was, is) <= 1, `jumps: ${who}`);
                        seen++;
                    }
                    if (is.is_seen || was.is_seen || !sails_to_port(fleet_ptr(id)) || patrols(id) || fleet_careers.of(id).let_go.length > 0) { // a patrol waits, and who has been after a pirate is where he was
                        still.delete(id);
                    } else if (apart(was, is) > 0) {
                        const { course } = is;
                        assert.ok(course && whole_sea().is_open(cell_at(is)), who);
                        const is_same = was.course?.way === course.way, from = is_same ? cells_passed(was.course!, cell_at(was)) : 0, way = course.way.slice(from, course.passed + 1);
                        const time = new Winds(speeds_together(id)).all(way[0]!, way.slice(1)), had = (was.course?.left ?? 0) + DAY * PARTS_OF_A_TICK;
                        assert.ok(is_a_way(way) && (!is_same || time + course.left <= had), `${time} + ${course.left} of ${had}: ${who}`);
                        assert.ok(!is_same || time + course.left === had || course.passed + 1 === course.way.length, `${time} + ${course.left} of ${had}: ${who}`);
                        still.delete(id);
                        sailed++;
                    } else {
                        still.set(id, (still.get(id) ?? 0) + 1);
                        assert.ok(still.get(id)! <= 3 * DAY, `stands still: ${who}`);
                    }
                }
            }
        }
    }, { blind: true });
    assert.ok(sailed > 200 && seen > 1000, `${sailed}, ${seen}`);
});

test("a fleet comes to its port, and to somebody at sea, before the hero's eyes", () => {
    at_sea(ON, function* (h) {
        const merchant = sends_home(MERCHANT, "Istanbul", "Lisbon"), { way } = at_once(find_way(plan_for(MERCHANT)))!;
        for (const comes of [Order.trade, Order.hunt_for_good] as const) {
            puts_hero(water_in(way.at(-8)!));
            const to = comes === Order.trade ? port_ptr(port_named("Lisbon")) : water_in(way.at(-5)!), id = comes === Order.trade ? MERCHANT : WAR_FLEET;
            if (comes !== Order.trade) { // he lies in wait there
                Object.assign(merchant, { x: to.x, y: to.y, dest_x: to.x, dest_y: to.y, mission: Order.lie_in_wait, flags: FleetFlag.active, days: 0 });
            }
            const fleet = sends(id, water_in(way.at(-22)!), to, comes, comes === Order.trade ? port_named("Lisbon") : merchant.admiral);
            let steps = 0;
            for (; !is_in_port(fleet) && fleet.mission === comes && apart(fleet, to) > (comes === Order.trade ? 0 : 1); steps++) {
                assert.ok(steps < 20 * DAY, `${comes}: ${fleet.x}, ${fleet.y}`);
                yield* a_step(h);
                assert.ok(is_in_port(fleet) || is_sea(fleet.x, fleet.y), `${comes}: on land at ${fleet.x}, ${fleet.y}`);
            }
            assert.ok(steps > 20 && apart(fleet, to) <= 1, `${comes}: ${fleet.x}, ${fleet.y}`);
        }
    });
});

test("a captain who gets another order while he plans sails to the new place", () => {
    in_port(ON, function* (h) {
        const fleet = sends_home(MERCHANT, "Lisbon", "Changan");
        fleet_courses.plans(MERCHANT, true);
        fleet_courses.passes();
        assert.ok(fleet_courses.save().plan);
        Object.assign(fleet, { dest_x: port_ptr(port_named("Seville")).x, dest_y: port_ptr(port_named("Seville")).y, mission: Order.trade, target: port_named("Seville") });
        for (let step = 0; step < 100 && !fleet_courses.of(MERCHANT); step++) {
            fleet_courses.passes();
        }
        const course = fleet_courses.of(MERCHANT);
        assert.ok(course && course.mission === Order.trade && course.passed > 0, "he sails as soon as he has it");
        assert.ok(apart(water_in(course.way.at(-1)!), port_ptr(port_named("Seville"))) <= 12);
        for (let days = 0; !is_in_port(fleet); days++) {
            assert.ok(days < 10);
            yield* a_day(h);
        }
    });
});

test("without a way over our chart a fleet goes over the navigation points, as in the original", () => {
    in_port(ON, function* (h) {
        const fleet = sends_home(MERCHANT, "Lisbon", "Istanbul");
        fleet_courses.set(MERCHANT, { way: [], added: 0, passed: 0, by_wind: false, left: 0, mission: fleet.mission, target: fleet.target, to: { x: fleet.dest_x, y: fleet.dest_y } });
        const places = new Set<string>();
        for (let days = 0; !is_in_port(fleet); days++) {
            assert.ok(days < 60, `${fleet.x}, ${fleet.y}`);
            yield* a_day(h);
            places.add(`${fleet.x}, ${fleet.y}`);
            assert.ok(is_in_port(fleet) || fleet_courses.of(MERCHANT)?.way.length === 0);
        }
        assert.ok(places.size > 5);
        assert.equal(apart(fleet, port_ptr(port_named("Istanbul"))), 0);
    });
});

test("who follows somebody gets a new end of the course when that one has sailed on, and a new course when he is far away", () => {
    in_port(ON, function* () {
        const prey = sends_home(MERCHANT, "Lisbon", "Istanbul"), way = at_once(find_way(plan_for(MERCHANT)))!.way;
        const looks = (from: number, to: number, old?: Found): Found => {
            Object.assign(prey, water_in(way[to]!));
            sends(WAR_FLEET, water_in(way[from]!), prey, Order.guard_fleet, prey.admiral);
            const found = at_once(find_way(plan_for(WAR_FLEET, old)))!;
            assert.ok(is_a_way(found.way));
            assert.ok(found.way[0] === way[from] && found.way.at(-1) === way[to]);
            return found;
        };
        assert.equal(looks(5, 20).added, 0, "near by: the shortest way");
        const far = looks(0, way.length - 40);
        assert.equal(far.added, 0);
        const next = looks(0, way.length - 34, far);
        assert.ok(next.added > 0 && next.added < 40, `${next.added}`);
        assert.deepEqual(next.way.slice(0, 40), far.way.slice(0, 40));
        assert.equal(looks(0, 60, far).added <= 60 >> 1, true, "not more than half of it");
    });
});

test("a guard hears where its merchant is, and its course follows him", () => {
    in_port(ON, function* (h) {
        const prey = sends_home(MERCHANT, "Lisbon", "Changan");
        yield* a_day(h);
        const guard = sends(ESCORT, port_ptr(port_named("Bordeaux")), prey, Order.guard_fleet, prey.admiral), added = new Set<number>();
        let [follows, sails] = [0, 0];
        for (let day = 0; day < 30; day++) {
            const { x, y } = guard;
            yield* a_day(h);
            const course = fleet_courses.of(ESCORT);
            follows += course && course.to.x === guard.dest_x && course.to.y === guard.dest_y ? 1 : 0;
            sails += guard.x !== x || guard.y !== y ? 1 : 0;
            added.add(course?.added ?? 0);
            if (day === 14) { // now he is near by, and comes to where the merchant was a day ago
                Object.assign(guard, water_in(cells_around(cell_at(prey), 16).find((cell) => whole_sea().is_open(cell))!));
            }
        }
        assert.equal(guard.mission, Order.guard_fleet);
        assert.ok(follows >= 20 && sails >= 28, `${follows}, ${sails}`);
        assert.ok(added.size > 1, "the end of the course changes, not the whole");
    });
});

test("captains plan by what they know, merchants with 20 points more", () => {
    in_port(ON, function* () {
        const merchant = person_ptr(fleet_ptr(MERCHANT).admiral), officer = person_ptr(fleet_ptr(WAR_FLEET).admiral);
        for (const one of [merchant, officer]) {
            Object.assign(one, { seamanship: 70, knowledge: 70, sea_level: 5 });
        }
        assert.equal(level_of_captain(WAR_FLEET), pilot_level(fleet_ptr(WAR_FLEET).admiral));
        assert.ok(level_of_captain(MERCHANT) > level_of_captain(WAR_FLEET));
        Object.assign(officer, { seamanship: 90, knowledge: 90 });
        assert.equal(level_of_captain(WAR_FLEET), level_of_captain(MERCHANT));
    });
});

/** So many battles of a pirate with a merchant beside him in 40 nights, in front of his port and far from the hero. */
function battles(options: readonly OptionId[]): number {
    let count = 0;
    in_port(options, function* (h) {
        setGameListener(({ kind }: GameEvent) => {
            count += kind === "fleetsFought" ? 1 : 0;
        });
        const at = water_in(cell_at(roads_of(port_named("Algiers"))));
        for (let night = 0; night < 40; night++) {
            const prey = sends(MERCHANT, at, port_ptr(port_named("Lisbon")), Order.go_home, port_named("Lisbon"));
            Object.assign(prey, { power: 100, days: 0 });
            fleet_careers.ends(PIRATE); // he would leave him alone after a battle
            sends(PIRATE, at, prey, Order.attack_merchants, prey.admiral).power = 200 as u8; // stronger, else he lets him go
            yield* a_day(h);
        }
        setGameListener(undefined);
    });
    return count;
}
test("pirates fight out of the hero's sight, though their turn comes at night", () => {
    assert.equal(battles([]), 0);
    assert.ok(battles(ON) > 0);
});

test("a fleet that goes home sails there, also at the start of a new game, where the original sends it somewhere else first", () => {
    const wrong = (options: readonly OptionId[]): FleetId[] => {
        let all: FleetId[] = [];
        game(options, function* (h) {
            yield* a_day(h);
            yield* a_day(h); // everybody has had a turn
            all = Array.from({ length: FLEETS.count }, (_, id) => id as FleetId).filter((id) => {
                const fleet = fleet_ptr(id), home = port_ptr(fleet.home_port);
                return id % 10 !== 0 && fleet.mission === Order.go_home && !is_in_port(fleet) && (fleet.dest_x !== home.x || fleet.dest_y !== home.y);
            });
        }, { blind: true });
        return all;
    };
    assert.ok(wrong([]).length > 40);
    assert.deepEqual(wrong(ON), []);
});

test("who follows somebody into a port waits in the water beside it, where the hero can see it", () => {
    at_sea(ON, function* (h) {
        const lisbon = port_ptr(port_named("Lisbon")), prey = sends(MERCHANT, lisbon, lisbon, Order.go_home, port_named("Lisbon"));
        Object.assign(prey, { flags: FleetFlag.active | FleetFlag.in_port, days: 200 });
        sends_home(MERCHANT + 1 as FleetId, "Istanbul", "Lisbon");
        const { way } = at_once(find_way(plan_for(MERCHANT + 1 as FleetId)))!;
        fleet_ptr(MERCHANT + 1 as FleetId).flags = 0 as u8;
        puts_hero(water_in(way.at(-6)!));
        const guard = sends(WAR_FLEET, water_in(way.at(-9)!), lisbon, Order.hunt_for_good, prey.admiral);
        for (let steps = 0; steps < 6 * DAY; steps++) {
            yield* a_step(h);
            assert.ok(is_sea(guard.x, guard.y), `on land at ${guard.x}, ${guard.y}`);
        }
        assert.ok(apart(guard, lisbon) <= 3, `${guard.x}, ${guard.y}`);
        assert.ok(!is_in_port(guard));
        assert.equal(guard.mission, Order.hunt_for_good);
    });
});

test("a pirate who hunts the hero comes to him from far away, and leaves him alone when he has no title any more", () => {
    at_sea(ON, function* (h) {
        g.hero.luck = 200 as u8; // no storms
        sends_home(MERCHANT, "Lisbon", "Istanbul");
        puts_hero(water_in(at_once(find_way(plan_for(MERCHANT)))!.way[10]!));
        empties_the_sea();
        const pirate = sends(PIRATE, port_ptr(port_named("Tunis")), g.hero_fleet, Order.hunt_for_good, g.hero_id);
        fleet_careers.change(PIRATE, { trails_hero: true });
        fame_ptr(g.hero_id).title = 2 as u8;
        for (let steps = 0; apart(pirate, g.hero_fleet) > 4; steps++) {
            assert.ok(steps < 40 * DAY, `${pirate.x}, ${pirate.y} to ${pirate.dest_x}, ${pirate.dest_y}, the hero at ${g.hero_fleet.x}, ${g.hero_fleet.y}`);
            assert.ok(!is_loaded(pirate) || is_sea(pirate.x, pirate.y));
            assert.equal(pirate.target, g.hero_id);
            yield* a_step(h);
        }
        fame_ptr(g.hero_id).title = 0 as u8;
        for (let steps = 0; pirate.mission !== Order.go_home; steps++) {
            assert.ok(steps < DAY / 2);
            yield* a_step(h);
        }
    });
});

test("a story's fleet and one that lies in wait go on as in the original", () => {
    for (const [flags, mission] of [[FleetFlag.story, Order.go_home], [0, Order.lie_in_wait]] as const) {
        const sails = (options: readonly OptionId[]): Place[] => {
            const places: Place[] = [];
            in_port(options, function* (h) {
                const lisbon = port_named("Lisbon"), fleet = sends(MERCHANT, port_ptr(port_named("Istanbul")), port_ptr(lisbon), mission, lisbon);
                for (let day = 0; day < 12; day++) {
                    fleet.flags |= flags;
                    yield* a_day(h);
                    places.push({ x: fleet.x, y: fleet.y });
                    assert.equal(fleet_courses.of(MERCHANT), undefined);
                }
            });
            return places;
        };
        assert.deepEqual(sails(ON), sails([]));
    }
});

const hash = (): string => createHash("sha256").update(ram.readCopy(0, RAM_SIZE)).update(JSON.stringify(fleet_courses.save().courses)).digest("hex");
test("a snapshot in the middle of a plan changes nothing", () => {
    const plays = (every?: number): { end: string; in_a_plan: number } => {
        let end = "", in_a_plan = 0;
        game(ON, function* (h) {
            yield* goes_to_sea(h);
            for (let step = 0; step < 4 * DAY; step++) {
                yield* a_step(h);
                if (every !== undefined && step % every === 0) {
                    const state = structuredClone(fleet_courses.save());
                    in_a_plan += state.plan && state.pieces > 1 ? 1 : 0;
                    fleet_courses.forget();
                    fleet_courses.restore(state);
                }
            }
            end = hash();
        }, { blind: true });
        return { end, in_a_plan };
    };
    const without = plays(), often = plays(1), seldom = plays(7);
    assert.ok(often.in_a_plan > 20, `${often.in_a_plan}`);
    assert.deepEqual([often.end, seldom.end], [without.end, without.end]);
});

test("a saved game goes on without the courses, and with the option off", () => {
    const file = in_port(ON, function* (h) {
        const fleet = sends_home(MERCHANT, "Lisbon", "Istanbul");
        for (let day = 0; day < 8; day++) {
            yield* a_day(h);
        }
        assert.ok(fleet_courses.of(MERCHANT) && !is_in_port(fleet));
        yield* save(h);
    });
    for (const options of [ON, []]) {
        game(options, function* (h) {
            const fleet = fleet_ptr(MERCHANT);
            assert.equal(fleet_courses.of(MERCHANT), undefined);
            assert.ok(!is_in_port(fleet));
            let days = 0;
            for (; !is_in_port(fleet); days++) {
                assert.ok(days < 60, `${fleet.x}, ${fleet.y}`);
                yield* a_day(h);
            }
            assert.equal(fleet.mission, Order.go_home);
        }, { file, blind: true });
    }
});

test("the option is switched off while they sail", () => {
    in_port(ON, function* (h) {
        const fleet = sends_home(MERCHANT, "Lisbon", "Istanbul");
        for (let day = 0; day < 5; day++) {
            yield* a_day(h);
        }
        setOption("livelier_seas", false);
        for (let days = 0; !is_in_port(fleet); days++) {
            assert.ok(days < 60, `${fleet.x}, ${fleet.y}`);
            yield* a_day(h);
        }
        assert.equal(apart(fleet, port_ptr(port_named("Istanbul"))), 0);
    });
});
