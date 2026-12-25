// The options about sailing: both sides of each, on a sea of the test's own around the hero. That the original's side is right is compared in the decomp repo,
// tools/port/tests/sea_*.py.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { FLEET_SHIPS, FLEETS, ID_NONE } from "../src/game/gen/limits.ts";
import type { Fleet } from "../src/game/gen/types.ts";
import { ram } from "../src/game/machine/mem.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { fleet_ptr, person_ptr, port_ptr, ship_ptr, ship_type_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { opt, type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { fleet_ai_tick } from "../src/game/main_exe/sea/computer_fleets.ts";
import { sea_autosail_heading, sea_fleet_speed } from "../src/game/main_exe/sea/sailing.ts";
import { FleetFlag, forget_route, Order, position, RouteFlag } from "../src/game/main_exe/world/fleets.ts";
import { LAST_PLACE, sea_in_loaded_window, WINDOW } from "../src/game/main_exe/world/local_route.ts";
import { startGame } from "./game-state.ts";

const PORT = 5;
const WATER = 0, LAND = 0x34;
const LEFT = 24 * 4, TOP = 24 * 13; // of the loaded piece
const SHIP = 0x10, STOPPED = 8, DESTINATION = 0x80;

/** Fills the loaded piece of the sea: `land` says where. */
function sea(land: (column: number, row: number) => boolean): void {
    for (let row = 0; row <= WINDOW; row++) {
        for (let column = 0; column <= WINDOW; column++) {
            ram.wr8(g.tile_map >>> 16, (g.tile_map & 0xFFFF) + 96 * row + column, land(column, row) ? LAND : WATER);
        }
    }
}

/** The only fleet besides the hero's: here, in the loaded piece, on the way to a place on the map. */
function alone(column: number, row: number, dest: readonly [number, number]): Fleet {
    for (let i = 0; i < FLEETS.count; i++) {
        fleet_ptr(i).flags = 0;
    }
    const fleet = fleet_ptr(21);
    Object.assign(fleet, { x: LEFT + column, y: TOP + row, dest_x: dest[0], dest_y: dest[1], sub_x: 30, sub_y: 30, flags: FleetFlag.active, mission: Order.trade, target: PORT, admiral: 30 });
    forget_route(fleet, true);
    for (let i = 0; i < FLEET_SHIPS; i++) {
        Object.assign(fleet.ships(i), { status: i === 0 ? SHIP : 0, ship: 45, turn: 100, power: 100 });
    }
    Object.assign(person_ptr(30), { sea_level: 30, seamanship: 90, fleet: 21 });
    return fleet;
}

beforeEach(() => {
    startGame();
    g.hero_id = 0;
    newgame_init();
    g.cur_port = ID_NONE;
    g.map_part = 0;
    [g.window_x, g.window_y, g.window_block] = [LEFT, TOP, 13 * 30 + 4];
    [g.wind, g.current, g.time_tick] = [4 << 3 | 5, 0, 30];
    [g.hero_fleet.x, g.hero_fleet.y] = [LEFT + 36, TOP + 36];
});
afterEach(() => {
    for (const id of Object.keys(opt) as OptionId[]) {
        setOption(id, false);
    }
});

test("option fleet_no_way_heading: a fleet in a lake doesn't make a step to the south when it finds out", () => {
    for (const on of [false, true]) {
        setOption("fleet_no_way_heading", on);
        sea((column, row) => column < 10 || column > 20 || row < 10 || row > 20);
        const fleet = alone(15, 12, [LEFT + 60, TOP + 60]);
        Object.assign(fleet, { heading: 2, sub_y: 59 });
        fleet_ai_tick();
        assert.deepEqual([fleet.x, fleet.y, fleet.heading, fleet.flags], [LEFT + 15, TOP + (on ? 12 : 13), on ? 2 : 255, FleetFlag.active]);
        fleet_ai_tick();
        assert.equal(fleet.heading, 3, "straight to its destination");
    }
});

test("option waypoint_corner: a fleet at the edge of the loaded piece sails on to where it wants to go", () => {
    const { x, y } = port_ptr(PORT); // east of the loaded piece
    const is_there = (fleet: Fleet): void => assert.deepEqual([fleet.x, fleet.y, fleet.flags & FleetFlag.in_port], [x, y, FleetFlag.in_port]);
    for (const on of [false, true]) {
        setOption("waypoint_corner", on);
        sea(() => false);
        g.wind = 5; // to the north
        const fleet = alone(LAST_PLACE, y - TOP, [x, y]);
        fleet_ai_tick();
        if (on) {
            is_there(fleet);
            continue;
        }
        let was_in_corner = false;
        for (let i = 0; i < 300; i++) {
            fleet_ai_tick();
            was_in_corner ||= fleet.x === LEFT && fleet.y === TOP;
        }
        assert.ok(was_in_corner && sea_in_loaded_window(position(fleet)), "to the corner, and back to the edge, again and again");
    }
});

test("option auto_sail_no_way: where the hero has never been, the first mate doesn't set out", () => {
    for (const on of [false, true]) {
        setOption("auto_sail_no_way", on);
        sea(() => false);
        const fleet = g.hero_fleet;
        const { x, y } = port_ptr(60);
        Object.assign(fleet, { dest_x: x, dest_y: y, heading: 3, mission: Order.go_home });
        forget_route(fleet);
        g.sea_state = DESTINATION;
        const heading = sea_autosail_heading();
        assert.equal(heading === STOPPED, on);
        assert.equal((g.sea_state & DESTINATION) === 0, on);
        assert.equal((fleet.route.flags & RouteFlag.needs_route) !== 0, on);
    }
});

test("option cargo_speed_wrap: the more cargo, the slower", () => {
    const speed = (load: number, capacity: number): number => {
        for (let i = 0; i < FLEET_SHIPS; i++) {
            Object.assign(g.hero_fleet.ships(i), { status: i === 0 ? SHIP : 0, ship: 0, sailors: 100, turn: 100, power: 80 });
        }
        Object.assign(ship_ptr(0), { type: 3, flags: 0x10 });
        Object.assign(ship_type_ptr(3), { capacity, min_sailors: 10 });
        Object.assign(supply_ptr(0), { load, helm: 100, captain: 0 });
        Object.assign(person_ptr(0), { sea_level: 1, seamanship: 75 });
        return sea_fleet_speed(4, 4, 5, 0, 0);
    };
    const loads = [[100, 1000], [300, 1000], [400, 1000], [500, 1000], [900, 1000], [1000, 1000], [300, 160], [300, 200]] as const;
    assert.deepEqual(loads.map(([load, capacity]) => speed(load, capacity)), [30, 30, 30, 30, 30, 30, 30, 7]);
    setOption("cargo_speed_wrap", true);
    assert.deepEqual(loads.map(([load, capacity]) => speed(load, capacity)), [30, 30, 30, 30, 25, 22, 2, 7]);
});

test("option crew_split_rounding: the sailors that Crew shows sail the ship", () => {
    const speed = ([sailors, helm, lookout]: readonly [number, number, number]): number => {
        for (let i = 0; i < FLEET_SHIPS; i++) {
            Object.assign(g.hero_fleet.ships(i), { status: i === 0 ? SHIP : 0, ship: 0, sailors, turn: 100, power: 60 });
        }
        Object.assign(ship_ptr(0), { type: 3, flags: 0x10 });
        Object.assign(ship_type_ptr(3), { capacity: 1000, min_sailors: 10 });
        Object.assign(supply_ptr(0), { load: 0, helm, lookout, captain: 0 });
        Object.assign(person_ptr(0), { sea_level: 1, seamanship: 75 });
        return sea_fleet_speed(4, 4, 5, 0, 0);
    };
    const crews = [[5, 74, 26], [5, 52, 48], [100, 50, 25]] as const; // 3.7 and 2.6 men at the helm
    const before = crews.map(speed);
    setOption("crew_split_rounding", true);
    const after = crews.map(speed);
    assert.ok(after[0]! > before[0]!, `4 in place of 3.7: ${before[0]} ${after[0]}`);
    assert.ok(after[1]! > before[1]!, `3 in place of 2.6: ${before[1]} ${after[1]}`);
    assert.equal(after[2], before[2]);
});
