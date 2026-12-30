// The computer's fleets at sea, for tests of option `livelier_seas`: a game in which only those are at sea whom the test sends, in the port or at sea.
import assert from "node:assert/strict";
import { sleep } from "../scripts/bot/crew.ts";
import type { Script } from "../scripts/bot/game.ts";
import type { Hands } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, PortId } from "../src/game/gen/ids.ts";
import { FLEETS, PORTS } from "../src/game/gen/limits.ts";
import type { Fleet } from "../src/game/gen/types.ts";
import { fleet_ptr, port_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import type { OptionId } from "../src/game/main_exe/options.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { sea_view_recentre } from "../src/game/main_exe/sea/chart.ts";
import { fleet_courses } from "../src/game/main_exe/sea/fleet_courses.ts";
import { sea_view_build } from "../src/game/main_exe/sea/sea_view.ts";
import { PARTS_OF_A_TICK, speeds_of, Winds } from "../src/game/main_exe/sea/usual_winds.ts";
import { worldmap_load_part } from "../src/game/main_exe/sea/world_map.ts";
import { FleetFlag, Order, type Place, RouteFlag } from "../src/game/main_exe/world/fleets.ts";
import { cells_around, type SeaWay } from "../src/game/main_exe/world/sea_ways.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, port_name } from "./bot_game.ts";
import { goes_to_sea } from "./guild_game.ts";

export const ON: readonly OptionId[] = ["livelier_seas"];
export const DAY = 72, MERCHANT = 13 as FleetId, WAR_FLEET = 7 as FleetId, ESCORT = 17 as FleetId, PIRATE = 65 as FleetId, WORLD = 2160;

export const port_named = (name: string): PortId => {
    const port = Array.from({ length: PORTS.count }, (_, id) => id as PortId).find((id) => port_name(id) === name);
    assert.ok(port !== undefined, name);
    return port;
};
/** Nobody is at sea but the hero and those whom the test sends. */
export function empties_the_sea(): void {
    for (let id = 1; id < FLEETS.count; id++) {
        const fleet = fleet_ptr(id as FleetId);
        if (fleet.p !== g.hero_fleet.p) {
            fleet.flags &= ~FleetFlag.active;
        }
    }
}
export function sends(id: FleetId, from: Place, to: Place, mission: number, target: number): Fleet {
    const fleet = fleet_ptr(id);
    Object.assign(fleet, { x: from.x, y: from.y, dest_x: to.x, dest_y: to.y, mission, target, flags: FleetFlag.active });
    Object.assign(fleet.route, { flags: RouteFlag.needs_route, slot: 0 });
    fleet_courses.drop(id);
    return fleet;
}
export const sends_home = (id: FleetId, from: string, to: string): Fleet => sends(id, port_ptr(port_named(from)), port_ptr(port_named(to)), Order.go_home, port_named(to));
export const is_in_port = (fleet: Fleet): boolean => (fleet.flags & FleetFlag.in_port) !== 0;
export const apart = (a: Place, b: Place): number => {
    const x = Math.abs(a.x - b.x);
    return Math.max(Math.min(x, WORLD - x), Math.abs(a.y - b.y));
};
/** Days for the whole way in the usual wind. */
export const days_for = (fleet: Fleet, way: SeaWay): number => new Winds(speeds_of(fleet)).all(way[0]!, way.slice(1)) / PARTS_OF_A_TICK / DAY;
export const is_a_way = (way: SeaWay): boolean => way.every((cell, i) => i === 0 || cells_around(way[i - 1]!, 1).includes(cell));

/** The hero sleeps in the Lodge, and it's the next day. */
export function* a_day(h: Hands): Script {
    [g.gold, g.time_tick] = [50_000 as typeof g.gold, 36 as u8];
    yield* h.enter(Building.lodge);
    yield* sleep(h);
}
export const in_port = (options: readonly OptionId[], script: (h: Hands) => Script): Uint8Array => game(options, function* (h) {
    empties_the_sea();
    yield* script(h);
}, { blind: true });

/** The hero's fleet is here, and the sea around it is loaded. */
export function puts_hero({ x, y }: Place): void {
    Object.assign(g.hero_fleet, { x, y });
    g.map_part = Math.floor(x / 720) as u8;
    worldmap_load_part();
    g.window_block = 0xFFFF as u16;
    sea_view_recentre();
    sea_view_build();
}
/** A step of the time while the hero lies at anchor; he wants for nothing. */
export function* a_step(h: Hands): Script {
    yield* h.interrupt(h);
    Object.assign(supply_ptr(0), { water: 9000, food: 9000, morale: 100, helm: 100, lookout: 0, load: 60 });
    Object.assign(ship_slot_ptr(0), { sailors: 20, durability: 27, max_durability: 27, turn: 70, power: 70 });
    g.weather = 0 as u8;
}
export const at_sea = (options: readonly OptionId[], script: (h: Hands) => Script): Uint8Array => game(options, function* (h) {
    yield* goes_to_sea(h);
    empties_the_sea();
    yield* script(h);
}, { blind: true });
