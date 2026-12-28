// The view at sea as a scene (docs/port/architecture.md 12.1 G10): what is to be seen, in terms of the game. An HD renderer draws the
// view from this and needs none of the drawing operations.
import { g } from "../../gen/globals.ts";
import type { FleetId } from "../../gen/ids.ts";
import { MAP_WIDTH, VIEW_TILES } from "../../kl/gfx/tile.ts";
import { type Asset, assets } from "../../machine/assets.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, s16, u16, type u8 } from "../../x86/int.ts";
import { type Light, light_now } from "../core/daylight.ts";
import { fleet_ptr } from "../core/tables.ts";
import { weather_now } from "./sea_state.ts";

const WEATHERS = ["ordinary", "storm", "calm", "fog"] as const; // by the number in g.weather
const REGION = 72; // tiles
const REGIONS_PER_ROW = 30;

/** Where we are and how it looks there, for those who draw the sea in another way. */
export interface SeaPlace {
    /** The part of the world, 72 x 72 tiles, that has a wind and a current of its own: 30 in a row, 15 rows. */
    readonly region: u16;
    readonly weather: typeof WEATHERS[number];
    /** The colours that this hour and this weather have. They change slowly. */
    readonly light: Light;
    /** Time of day in steps of 20 minutes. */
    readonly time_tick: u8;
}

export function sea_place(): SeaPlace {
    const { x, y } = g.hero_fleet;
    return {
        region: u16(u16(idiv16(s16(y), REGION) * REGIONS_PER_ROW) + idiv16(s16(x), REGION)),
        weather: WEATHERS[weather_now()] ?? "ordinary", light: light_now(), time_tick: g.time_tick,
    };
}

/** Pictures of ships in g_map_tiles, behind the tiles: 8 for the hero's ship with oars, 8 for it with sails, then the same for other fleets. */
export const SHIP_PICTURES = 0x4000, SHIP_PICTURE_BYTES = 0x200;
/** They face north, east, south or west, with two pictures each. */
const POSES = ["north", "east", "south", "west"] as const;

/** A fleet on the screen. It covers 2 x 2 tiles. */
export interface SeaFleet {
    /** Its number in g_fleets, which stays the same. */
    readonly id: FleetId;
    /** The place of its upper left tile on the map of the world. */
    readonly column: number;
    readonly row: number;
    readonly is_hero: boolean;
    /** Its ship has sails; else oars. */
    readonly has_sails: boolean;
    /** Where it sails to: 0 north, then clockwise up to 7; 8: it has no course. */
    readonly heading: u8;
    /** How its picture faces. North-east and south-east are like east, north-west and south-west like west. */
    readonly pose: typeof POSES[number];
    /** Option `ship_directions`: how its picture faces then, like `heading` from 0 to 7. */
    readonly direction?: number;
    /** 0 or 1: which of the two pictures of this pose. */
    readonly step: number;
}

export interface SeaScene extends SeaPlace {
    readonly scene: "sea";
    /** When this is true; the same clock for all scenes. */
    readonly tick: number;
    /** Where the 16 x 16 pixels of the tiles come from, 0x80 bytes for each number. The pictures of the ships are behind them. */
    readonly tile_set: Asset | undefined;
    /** The part of the world that is shown: the place of its upper left tile, and how many tiles there are in both directions. */
    readonly view: { readonly column: number; readonly row: number; readonly size: number };
    /** The tile numbers in the view, row by row. */
    readonly tiles: Uint8Array;
    /** The fleets that can be seen, in the order in which they are drawn. None in the first picture after something else was on the screen. */
    readonly fleets: readonly SeaFleet[];
}

/** A fleet that is drawn: its place in the view, and the number of its picture. */
export interface ShownFleet {
    readonly id: FleetId;
    readonly x: s16;
    readonly y: s16;
    readonly picture: number;
    /** Option `ship_directions`: where the ship points, 0 to 7. If that is diagonal, it is drawn with another picture. */
    readonly direction?: number;
}

function describe({ id, x, y, picture, direction }: ShownFleet): SeaFleet {
    return {
        id, column: g.view_x + x, row: g.view_y + y, is_hero: picture < 16, has_sails: (picture & 8) !== 0, heading: fleet_ptr(id).heading,
        pose: POSES[(picture >> 1) & 3]!, step: picture & 1, ...(direction !== undefined && { direction }),
    };
}

/** What the view at sea shows now, all of it copied. `tick` is put in as it is. */
export function sea_scene(tick: number, fleets: readonly ShownFleet[]): SeaScene {
    const map_seg = u16(g.tile_map >>> 16);
    const corner = u16(g.tile_map + g.map_view_index);
    const tiles = new Uint8Array(VIEW_TILES * VIEW_TILES);
    for (let row = 0; row < VIEW_TILES; row++) {
        for (let column = 0; column < VIEW_TILES; column++) {
            tiles[row * VIEW_TILES + column] = ram.rd8(map_seg, corner + row * MAP_WIDTH + column);
        }
    }
    return {
        scene: "sea", tick, ...sea_place(),
        tile_set: assets.find(u16(g.map_tiles >>> 16), 0)?.asset,
        view: { column: g.view_x, row: g.view_y, size: VIEW_TILES },
        tiles, fleets: fleets.map(describe),
    };
}
