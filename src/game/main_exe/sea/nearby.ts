// What is near the hero's fleet: other fleets, the tiles of the map; and which port is at a place of the world.
import { g } from "../../gen/globals.ts";
import type { FleetId, PortId } from "../../gen/ids.ts";
import { FLEETS, PORTS } from "../../gen/limits.ts";
import type { Fleet } from "../../gen/types.ts";
import { MAP_WIDTH } from "../../kl/gfx/tile.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, imul16, irem16, lt16, s16, u16, type u8 } from "../../x86/int.ts";
import { fleet_ptr, port_ptr } from "../core/tables.ts";
import { FleetFlag, type Place } from "../world/fleets.ts";
import { BLOCK, PART_COLUMNS, PART_ROWS } from "./world_map.ts";

const distance = (a: u16, b: u16): s16 => s16(lt16(a, b) ? b - a : a - b);

/**
 * Is this place at most `radius` tiles away from the hero's fleet, in both directions? The map isn't round here: from x = 2159 to x = 0 it's
 * 2159 tiles. @addr 0FC4:31AC
 */
export function fleet_within_radius(radius: s16, x: u16, y: u16): boolean {
    return distance(g.hero_fleet.x, x) <= radius && distance(g.hero_fleet.y, y) <= radius;
}

/** The port whose upper left tile is at this place, or -1. The hero needn't know it. @addr 0FC4:BB82 */
export function port_find_at_position(x: u16, y: u16): PortId | -1 {
    for (let id: PortId = 0; id < PORTS.count; id++) {
        const port = port_ptr(id);
        if (port.x === x && port.y === y) {
            return id;
        }
    }
    return -1;
}

/** Lists the commanders of these fleets in g.list_result, without those in a port and without the hero. Returns how many. */
function list_commanders(of: (fleet: Fleet) => boolean): u16 {
    let count: u16 = 0;
    for (let id: FleetId = 0; id < FLEETS.count; id++) {
        const fleet = fleet_ptr(id);
        if ((fleet.flags & (FleetFlag.active | FleetFlag.in_port)) === FleetFlag.active && fleet.admiral !== g.hero_id && of(fleet)) {
            g.set_list_result(count++, fleet.admiral);
        }
    }
    return count;
}

/** Lists the commanders of all other fleets at most `radius` tiles away. Returns how many. @addr 0FC4:31FA */
export function fleet_list_nearby(radius: s16): u16 {
    return list_commanders((fleet) => fleet_within_radius(radius, fleet.x, fleet.y));
}

/** The view at sea: where it is on the screen, and its size in tiles of 16 pixels. */
export const VIEW_LEFT = 96, VIEW_TOP = 8, VIEW_TILES = 24, TILE = 16;

/** Is this place of the world the tile `cell` of the view, counted row by row? */
export const is_at_cell = (cell: s16, { x, y }: Place): boolean => u16(x - irem16(cell, VIEW_TILES)) === g.view_x && u16(y - idiv16(cell, VIEW_TILES)) === g.view_y;

/** Lists the commanders of the fleets whose upper left tile is this one of the view. Returns how many. @addr 0FC4:325A */
export function fleet_list_at_tile(cell: s16): u16 {
    return list_commanders((fleet) => is_at_cell(cell, fleet));
}

/** The piece of the map that is loaded has 3 x 3 blocks, with the fleet in the middle one if that isn't at the edge of its part of the world. */
const WINDOW_BLOCKS = 3;

/** Where the upper left tile of the hero's fleet is in the loaded piece of the map. */
export function fleet_in_window(): { readonly column: s16; readonly row: s16 } {
    const { x, y } = g.hero_fleet;
    const begins = (at: u16, blocks: number): number => BLOCK * Math.min(Math.max(s16(irem16(idiv16(s16(at), BLOCK), blocks) - 1), 0), blocks - WINDOW_BLOCKS);
    return { column: s16(irem16(s16(x), PART_COLUMNS * BLOCK) - begins(x, PART_COLUMNS)), row: s16(y - begins(y, PART_ROWS)) };
}

/** A tile of the loaded piece of the map, as the hero knows it: a port that he hasn't seen is just land. */
export const tile_in_window = (column: s16, row: s16): u8 => ram.rd8(u16(g.tile_map >>> 16), u16(imul16(row, MAP_WIDTH) + column + u16(g.tile_map)));
