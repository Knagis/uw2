// Option `auto_sail_stuck` (decomp repo, docs/port/auto_sail.md): the places at which Auto Sail never gets on in the original, on the real map with its winds and currents.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId } from "../src/game/gen/ids.ts";
import { FLEETS } from "../src/game/gen/limits.ts";
import { fleet_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { nav_mark_charted_nodes, nav_show_charted_nodes, sea_view_recentre } from "../src/game/main_exe/sea/chart.ts";
import { sea_player_move } from "../src/game/main_exe/sea/sailing.ts";
import { SeaState } from "../src/game/main_exe/sea/sea_state.ts";
import { sea_view_build } from "../src/game/main_exe/sea/sea_view.ts";
import { wind_reroll } from "../src/game/main_exe/sea/wind.ts";
import { worldmap_load_part } from "../src/game/main_exe/sea/world_map.ts";
import { forget_route, Order, type Place } from "../src/game/main_exe/world/fleets.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, options_off } from "./bot_game.ts";
import { goes_to_sea } from "./guild_game.ts";

afterEach(options_off);

const DAY = 72, WIND = 12; // ticks
const at = (x: number, y: number): Place => ({ x: x as u16, y: y as u16 });

/** Runs `script` at sea, with an empty world, a ship that never fails, and every navigation point known. */
const at_sea = (options: readonly OptionId[], script: () => void): Uint8Array => game(options, function* (h) {
    yield* goes_to_sea(h);
    for (let fleet = 1; fleet < FLEETS.count; fleet++) {
        fleet_ptr(fleet as FleetId).flags &= ~1;
    }
    for (let row = 0; row < 45; row++) {
        for (let byte = 0; byte < 12; byte++) {
            g.set_explored_grid(row as u16, byte as u16, 0xFF);
        }
    }
    nav_mark_charted_nodes();
    nav_show_charted_nodes();
    script();
}, { blind: true });

/** Puts the fleet at one place and sails to the other. Returns how many days that takes; undefined: it isn't there after ten. */
function days_to(from: Place, to: Place, chosen = false): number | undefined {
    const fleet = g.hero_fleet;
    Object.assign(fleet, { ...from, dest_x: to.x, dest_y: to.y, mission: Order.go_home });
    g.map_part = Math.floor(from.x / 720) as u8;
    worldmap_load_part();
    g.window_block = 0xFFFF as u16;
    sea_view_recentre();
    sea_view_build();
    forget_route(fleet, chosen);
    g.rand_state = 1; // always the same winds
    g.sea_state = (g.sea_state & ~(SeaState.anchored | SeaState.ashore)) | SeaState.to_destination;
    Object.assign(supply_ptr(0), { water: 100, food: 100, morale: 100, helm: 100, lookout: 0, load: 60 });
    Object.assign(ship_slot_ptr(0), { sailors: 20, durability: 27, max_durability: 27, turn: 70, power: 70 });
    for (let tick = 0; tick < 10 * DAY && (g.sea_state & SeaState.to_destination) !== 0; tick++) {
        if (tick % WIND === 0) {
            g.weather = 0;
            wind_reroll();
            g.weather = 0;
        }
        if (fleet.x === fleet.dest_x && fleet.y === fleet.dest_y) {
            return tick / DAY;
        }
        sea_player_move();
        sea_view_build();
    }
    return undefined;
}

const STUCK: readonly (readonly [where: string, from: Place, to: Place])[] = [
    ["Newfoundland: a current carries it behind a cape", at(1923, 364), at(1947, 364)],
    ["Greenland: back over the edge of the world map", at(2158, 180), at(8, 175)],
    ["Angola: a turn in front of land", at(250, 711), at(254, 704)],
    ["Santa Cruz", at(88, 441), at(74, 438)],
    ["Australia: the way leaves the loaded piece", at(1062, 886), at(1042, 930)],
    ["the Antarctic", at(1744, 1060), at(1674, 1070)],
    ["Belgrade", at(274, 333), at(292, 312)],
];

test("in the original it never arrives there, with the option it does", () => {
    for (const on of [false, true]) {
        at_sea(on ? ["auto_sail_stuck"] : [], () => {
            for (const [where, from, to] of STUCK) {
                const days = days_to(from, to);
                assert.equal(days !== undefined, on, `${where}: ${days} days`);
            }
        });
    }
});

test("where no coast is near, nothing changes", () => {
    const WAYS = [[at(8, 175), at(2158, 180)], [at(1947, 364), at(2000, 340)], [at(2000, 340), at(1947, 364)]] as const;
    const days = (on: boolean): (number | undefined)[] => WAYS.map(([from, to]) => {
        let took: number | undefined;
        at_sea(on ? ["auto_sail_stuck"] : [], () => {
            took = days_to(from, to);
        });
        return took;
    });
    const before = days(false);
    assert.ok(before.every((day) => day !== undefined), before.join());
    assert.deepEqual(days(true), before);
});

test("to a place that the player has chosen on the map it doesn't go a long way around", () => {
    at_sea(["auto_sail_stuck"], () => assert.equal(days_to(at(1062, 886), at(1042, 930), true), undefined));
});
