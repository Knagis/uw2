// Drawing the town view: 24 x 24 tiles of the map, and people of 2 x 2 tiles on them. A person is put together with the tiles
// below in memory first. Their pictures are in g_worldmap_part_buf: 8 for the hero (2 steps for each direction), 8 for
// a woman and 8 for a man who walk, and 2 for each of the 4 who stand still.
import { g } from "../../gen/globals.ts";
import type { HeroId, MarketRegionId, PortId, WorldRegionId } from "../../gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import {
    gfx_tile16_copy, gfx_tile16_masked, gfx_tile16_put_far, gfx_tilemap_draw_cached, gfx_tilemap_invalidate, gfx_tilemap_invalidate_cell,
    MAP_WIDTH, VIEW_TILES,
} from "../../kl/gfx/tile.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { assets } from "../../machine/assets.ts";
import { type DrawContext, gfxContext, type MapCell } from "../../machine/gfx_trace.ts";
import { host } from "../../machine/host.ts";
import { ram } from "../../machine/mem.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { s16, sar16, u16, u8 } from "../../x86/int.ts";
import { port_economy_ptr } from "../core/tables.ts";
import { town_scene } from "./town_scene.ts";

const TILE_BYTES = 0x80;
const CELL_BYTES = 0xA0; // a piece of a sprite: a tile and its mask
export const SPRITE_BYTES = 4 * CELL_BYTES;
/** The two pictures for one direction. */
const DIRECTION_BYTES = 2 * SPRITE_BYTES;
/** All 8 pictures of one person; those of the others start here. */
export const PERSON_SPRITES: u16 = 4 * DIRECTION_BYTES;

/** How many people there are in g_town_actors: 0..3 walk around, 4..7 stand still. */
export const WALKERS = 4, ACTORS = 8;

/** Where the picture of an actor starts. `dir_or_kind` as in TownActor; step: 0 or 1. */
export function actor_sprite(i: u8, dir_or_kind: u8, step: u8): u16 {
    const look = i < WALKERS ? 1 + (i & 1) : 3; // a woman, a man, or those who stand still
    return u16((look * 8 + dir_or_kind * 2 + step) * SPRITE_BYTES);
}

/** Where we are, for those who draw the town in another way. */
export interface TownPlace {
    readonly port: PortId;
    /** Part of the world, and market region, which also says what the culture is. Supply ports have neither. */
    readonly region: WorldRegionId | undefined;
    readonly market_region: MarketRegionId | undefined;
    /** Time of day in steps of 20 minutes. */
    readonly time_tick: u8;
}

/** What is known about everything that is drawn in a town. */
export interface TownContext extends DrawContext, TownPlace {
    readonly scene: "town";
    /** If a person is drawn: the hero, or the number of someone else in g_town_actors. */
    readonly person?: HeroId;
    readonly actor?: u8;
}

export function town_place(): TownPlace {
    const economy = g.cur_port < PORT_SUPPLY_FIRST ? port_economy_ptr(g.cur_port) : undefined;
    return { port: g.cur_port, region: economy?.region, market_region: economy?.price_zone, time_tick: g.time_tick };
}

/** Everything that `draw` draws belongs to the town. */
function in_town(draw: () => void): void {
    const context: TownContext = { scene: "town", ...town_place() };
    gfxContext.during(context, draw);
}

/**
 * The picture with which each person is on the screen, as an offset; undefined: not there. The game doesn't keep that, but the scene
 * descriptor needs it (town_scene.ts).
 */
class ShownSprites {
    public hero: u16 | undefined;
    #actors: (u16 | undefined)[] = [];

    public actor(i: u8): u16 | undefined {
        return this.#actors[i];
    }
    public set_actor(i: u8, sprite: u16): void {
        this.#actors[i] = sprite;
    }
    public clear_actors(): void {
        this.#actors = [];
    }
    /** Nobody is on the screen. */
    public clear(): void {
        this.restore({ hero: undefined, actors: [] });
    }

    public save(): { hero: u16 | undefined; actors: (u16 | undefined)[] } {
        return { hero: this.hero, actors: [...this.#actors] };
    }
    public restore(state: ReturnType<ShownSprites["save"]>): void {
        this.hero = state.hero;
        this.#actors = [...state.actors];
    }
}
export const shown_sprites = new ShownSprites();

/** Number of a cell for gfx_tilemap_invalidate_cell. */
const view_cell = (x: s16, y: s16): u16 => u16(u16(y * VIEW_TILES) + x);

/**
 * Draws a quarter of a person: the piece of a sprite at offset `sprite` on top of a tile. x counts columns of 8 pixels.
 * @addr 0000:5C60
 */
export function port_draw_cell(tile: u16, sprite: u16, x_col: u16, y: s16): void {
    const seg = mem_get_seg(g.window_stack);
    const [tiles_seg, tile_off] = [u16(g.map_tiles >>> 16), u16(tile * TILE_BYTES)];
    const sprites_seg = u16(g.worldmap_part_buf >>> 16);
    gfx_tile16_copy(tile_off, tiles_seg, 0, seg);
    gfx_tile16_masked(sprite, sprites_seg, 0, seg);
    assets.loaded(seg, 0, TILE_BYTES, {
        kind: "composed", layers: [assets.find(tiles_seg, tile_off, TILE_BYTES), assets.find(sprites_seg, sprite, CELL_BYTES)],
    });
    const cell: MapCell = { column: g.town_view_x + (x_col >> 1) - 6, row: g.town_view_y + sar16(y - 8, 4), tile: tile & 0xFF };
    gfx_tile16_put_far(x_col, y, 0, seg, cell);
}

/** Draws a person. x and y count tiles from the corner of the view. @addr 0000:5CBE */
export function port_draw_sprite_2x2(x: s16, y: s16, sprite: u16): void {
    const map = u16(u16((g.town_view_y + y) * MAP_WIDTH) + g.tile_map + x + g.town_view_x);
    in_town(() => {
        for (let i = 0; i < 4; i++) {
            const [right, below] = [i & 1, i >> 1];
            const tile = ram.rd8(u16(g.tile_map >>> 16), map + below * MAP_WIDTH + right);
            port_draw_cell(tile, u16(sprite + i * CELL_BYTES), u16((x + 6 + right) * 2), s16((y + below) * 16 + 8));
        }
    });
    gfx_tilemap_invalidate_cell(view_cell(x, y));
}

/** Draws someone from g_town_actors at tile x, y of the map. */
export function draw_actor(i: u8, x: s16, y: s16, sprite: u16): void {
    shown_sprites.set_actor(i, sprite);
    gfxContext.during({ actor: i }, () => port_draw_sprite_2x2(s16(x - g.town_view_x), s16(y - g.town_view_y), sprite));
}

/**
 * Draws the hero. x and y count tiles from the corner of the view; dir: 0 up, 1 right, 2 down, 3 left. With every call he takes another
 * step.
 * @addr 0000:5E1D
 */
export function port_draw_hero(x: s16, y: s16, dir: u16): void {
    g.hero_step ^= SPRITE_BYTES;
    const sprite = u16(u16(dir * DIRECTION_BYTES) + g.hero_step);
    shown_sprites.hero = sprite;
    gfxContext.during({ person: g.hero_id }, () => port_draw_sprite_2x2(x, y, sprite));
    gfx_tilemap_invalidate_cell(view_cell(x, y));
}

/**
 * Draws the hero and the people again with the pictures with which they were shown (`shown`, from shown_sprites.save), where they stand, in the order of a step (draw_streets in walk.ts): the hero,
 * those who stand, the walkers. Nothing in the game changes: no step, no random numbers, the hero's foot stays.
 */
export function town_draw_people_again(shown: ReturnType<ShownSprites["save"]>): void {
    if (shown.hero !== undefined) {
        const sprite = shown.hero;
        shown_sprites.hero = sprite;
        gfxContext.during({ person: g.hero_id }, () => port_draw_sprite_2x2(g.town_player_x, g.town_player_y, sprite));
    }
    const order: readonly u8[] = [...Array.from({ length: ACTORS - WALKERS }, (_, k) => u8(k + WALKERS)), ...Array.from({ length: WALKERS }, (_, k) => u8(k))];
    for (const i of order) {
        const sprite = shown.actors[i];
        if (sprite !== undefined) {
            const actor = g.town_actors(i);
            draw_actor(i, s16(actor.x), s16(actor.y), sprite);
        }
    }
    sceneShown?.(town_scene(host.irq0));
}

/** Draws the tiles of the view that have changed, and those where a person was. */
export function draw_view(): void {
    in_town(() => gfx_tilemap_draw_cached(u16(g.tile_map >>> 16), g.map_view_index, u16(g.map_tiles >>> 16), g.map_view_phase));
}

/** Draws the whole view again, with the hero looking down. @addr 0FC4:B1D8 */
export function town_redraw(): void {
    gfx_tilemap_invalidate();
    shown_sprites.clear_actors();
    draw_view();
    port_draw_hero(g.town_player_x, g.town_player_y, 2);
    sceneShown?.(town_scene(host.irq0));
}
