// The town view as a scene (docs/port/architecture.md 12.1 G10): what is to be seen, in terms of the game. An HD renderer draws the
// view from this and needs none of the drawing operations.
import { g } from "../../gen/globals.ts";
import type { HeroId } from "../../gen/ids.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { MAP_WIDTH, VIEW_TILES } from "../../kl/gfx/tile.ts";
import { type Asset, assets } from "../../machine/assets.ts";
import { ram } from "../../machine/mem.ts";
import { s16, u16, type u8, udiv16, urem16 } from "../../x86/int.ts";
import { town_is_night } from "./town.ts";
import { actor_sprite, shown_sprites, SPRITE_BYTES, type TownPlace, town_place } from "./town_draw.ts";

export type TownLook = "hero" | "woman" | "man" | "waving man" | "dog" | "guard" | "old man";
const WALKING: readonly TownLook[] = ["hero", "woman", "man"];
const STANDING: readonly TownLook[] = ["waving man", "dog", "guard", "old man"];

/** Those who stand still are drawn first, then the walkers. */
const DRAWING_ORDER: readonly u8[] = [4, 5, 6, 7, 0, 1, 2, 3];

/** The hero or someone in the streets. They cover 2 x 2 tiles; this is the place of the upper left one on the map. */
export interface TownPerson {
    readonly column: number;
    readonly row: number;
    readonly look: TownLook;
    /** 0 up, 1 right, 2 down, 3 left. Undefined: always looks the same way. */
    readonly dir: number | undefined;
    /** 0 or 1: which of the two pictures of this pose. */
    readonly step: number;
    /** False: not on the screen, because the place isn't completely inside the view. */
    readonly shown: boolean;
}

export interface TownScene extends TownPlace {
    readonly scene: "town";
    /** When this is true; the same clock for all scenes. */
    readonly tick: number;
    /** Where the 16 x 16 pixels of the tiles come from, 0x80 bytes for each number. */
    readonly tile_set: Asset | undefined;
    /** The whole map, 96 x 96 tile numbers. */
    readonly map: Asset | undefined;
    /** The part of the map that is shown: the place of its upper left tile, and how many tiles there are in both directions. */
    readonly view: { readonly column: number; readonly row: number; readonly size: number };
    /** The tile numbers in the view, row by row. */
    readonly tiles: Uint8Array;
    /** `person`: which of the six heroes. */
    readonly hero: TownPerson & { readonly person: HeroId };
    /** The others, in the order in which they are drawn. `id` is their number in g_town_actors and stays the same. Nobody at night. */
    readonly actors: readonly (TownPerson & { readonly id: u8 })[];
}

/** `sprite`: the offset of the picture. */
function describe(column: number, row: number, sprite: u16, shown: boolean): TownPerson {
    const picture = udiv16(sprite, SPRITE_BYTES);
    const [look, dir, step] = [picture >> 3, (picture >> 1) & 3, picture & 1];
    const walks = look < WALKING.length;
    return { column, row, look: walks ? WALKING[look]! : STANDING[dir]!, dir: walks ? dir : undefined, step, shown };
}

/** What the town view shows now, all of it copied. `tick` is put in as it is. */
export function town_scene(tick: number): TownScene {
    const map_seg = u16(g.tile_map >>> 16);
    const corner = u16(g.tile_map + g.map_view_index);
    const tiles = new Uint8Array(VIEW_TILES * VIEW_TILES);
    for (let row = 0; row < VIEW_TILES; row++) {
        for (let column = 0; column < VIEW_TILES; column++) {
            tiles[row * VIEW_TILES + column] = ram.rd8(map_seg, corner + row * MAP_WIDTH + column);
        }
    }
    const { port, region, market_region, time_tick } = town_place();
    const hero_sprite = shown_sprites.hero;
    const in_streets = town_is_night() ? [] : DRAWING_ORDER.filter((id) => g.town_actors(id).x !== ID_NONE);
    return {
        scene: "town", tick, port, region, market_region, time_tick,
        tile_set: assets.find(u16(g.map_tiles >>> 16), 0)?.asset,
        map: assets.find(map_seg, u16(g.tile_map))?.asset,
        view: { column: urem16(g.map_view_index, MAP_WIDTH), row: udiv16(g.map_view_index, MAP_WIDTH), size: VIEW_TILES },
        tiles,
        hero: {
            person: g.hero_id,
            ...describe(s16(g.town_view_x + g.town_player_x), s16(g.town_view_y + g.town_player_y), hero_sprite ?? 0, hero_sprite !== undefined),
        },
        actors: in_streets.map((id) => {
            const { x, y, dir_or_kind } = g.town_actors(id);
            const sprite = shown_sprites.actor(id);
            return { id, ...describe(x, y, sprite ?? actor_sprite(id, dir_or_kind, 0), sprite !== undefined) };
        }),
    };
}
