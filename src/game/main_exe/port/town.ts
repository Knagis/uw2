// The streets of a town (port.md section 2; JohanLi's townspeople.md): loading the map, the people on it, and where one can walk.
// The map has 96 x 96 tiles. A person covers 2 x 2 of them; its place is the upper left one, and it stands on the lower two.
import { G, g } from "../../gen/globals.ts";
import { ID_NONE, NATION_NONE, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import type { TownActor } from "../../gen/types.ts";
import { file_close, file_read, file_seek } from "../../kl/fileio/file.ts";
import { MAP_WIDTH } from "../../kl/gfx/tile.ts";
import { ls11_decode_far, ls11_read_dict } from "../../kl/ls11/ls11.ts";
import { rand_n } from "../../kl/math.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s16, s32, u16, u8 } from "../../x86/int.ts";
import { file_open_or_exit } from "../core/files.ts";
import { nation_ptr, port_ptr } from "../core/tables.ts";
import { actor_sprite, ACTORS, draw_actor, PERSON_SPRITES, shown_sprites, WALKERS } from "./town_draw.ts";

/** Numbers of the buildings, e.g. for g_building_entrances. */
export const Building = {
    market: 0, pub: 1, shipyard: 2, harbor: 3, lodge: 4, palace: 5, guild: 6, residence: 7, bank: 8, item_shop: 9, church: 10, fortune: 11,
} as const;
const BUILDINGS = 12;
/** Where people start, a walker and one who stands still at each. */
const STARTS = [Building.market, Building.pub, Building.shipyard, Building.lodge] as const;

/** Directions of a walker. */
const UP = 0, RIGHT = 1, DOWN = 2;

/** What a standing actor looks like. */
const GUARD = 2;
/** A person's place must be below this in both directions. */
const PLACES = MAP_WIDTH - 2;

/** Bits of port_t.flags and nation_t.diplomacy. */
const CONTROLLER = 7, BLOCKADE = 0x10;

const PORTCHIP_TILES = 0x7800; // bytes: 240 tiles
const SUPPLY_TILE_SET = 3;

/** Supply ports, 100 and up, all use record 100 of the files. */
const town_record = (): u8 => (g.cur_port > PORT_SUPPLY_FIRST ? PORT_SUPPLY_FIRST : g.cur_port);

/** Loads where the doors of the current port are. @addr 0000:8754 */
export function town_load_entrances(): void {
    const fd = file_open_or_exit(G.str_za_dat);
    const size = BUILDINGS * 2;
    file_seek(fd, s32(town_record() * size), 0);
    file_read(fd, G.building_entrances, size);
    file_close(fd);
}

/** Opens an archive while `read` runs. */
export function with_archive(path: u16, read: (fd: u16, dict: u16) => void): void {
    const fd = file_open_or_exit(path);
    withBuffer(0x100, (dict) => read(fd, ls11_read_dict(fd, dict)));
    file_close(fd);
}

/** Which of the 7 sets of tiles the current port uses, from CHIP_NO.DAT. Supply ports aren't in there. */
export function read_tile_set(): u8 {
    const fd = file_open_or_exit(G.str_chip_no_dat);
    return withBuffer(PORT_SUPPLY_FIRST, (sets) => {
        file_read(fd, sets, PORT_SUPPLY_FIRST);
        file_close(fd);
        return ds.rd8(sets + g.cur_port);
    });
}

/**
 * Loads the tiles, the map and the sprites for the current port: g_map_tiles, g_town_walkable, g_tile_map and g_worldmap_part_buf
 * (first the hero, then everybody else).
 * @addr 0000:8796
 */
export function town_load_map(): void {
    const tile_set = g.cur_port < PORT_SUPPLY_FIRST ? read_tile_set() : SUPPLY_TILE_SET;
    with_archive(G.str_portchip_lzw, (fd, dict) => {
        const [seg, limits] = [u16(g.map_tiles >>> 16), u16(g.map_tiles + PORTCHIP_TILES)];
        ls11_decode_far(fd, seg, 0, PORTCHIP_TILES, u16(tile_set * 2), dict);
        ls11_decode_far(fd, seg, limits, 4, u16(tile_set * 2 + 1), dict);
        for (let i = 0; i < 4; i++) {
            g.set_town_walkable(i, ram.rd8(seg, limits + i));
        }
    });
    with_archive(G.str_char_lzw, (fd, dict) => {
        const seg = u16(g.worldmap_part_buf >>> 16);
        ls11_decode_far(fd, seg, 0, 0, g.hero_id, dict);
        ls11_decode_far(fd, seg, PERSON_SPRITES, 0, 6, dict);
    });
    with_archive(G.str_portmap_lzw, (fd, dict) => {
        ls11_decode_far(fd, u16(g.tile_map >>> 16), 0, MAP_WIDTH * MAP_WIDTH, town_record(), dict);
    });
}

/** The building whose door the hero stands in front of, or -1. @addr 0000:5D7E */
export function town_building_at_player(): s16 {
    return building_with_door_at(u8(g.town_player_x + g.town_view_x), u8(g.town_view_y + g.town_player_y));
}

/** The building whose door is at this place of the map, or -1. */
export function building_with_door_at(x: u8, y: u8): s16 {
    for (let i = 0; i < BUILDINGS; i++) {
        const door = g.building_entrances.e(i);
        if (door.x === x && door.y === y) {
            return i;
        }
    }
    return -1;
}

/**
 * Is the hero's place blocked? One foot is on the left tile, one on the right. Tiles below limit 1 are free. Those up to limit 2 have
 * room for a left foot only, up to limit 3 for a right foot only, and the rest is blocked.
 * @addr 0000:5DC9
 */
export function town_is_blocked(): boolean {
    const row = u16(g.town_view_y + g.town_player_y);
    return town_walker_is_blocked(u16(u16(row * MAP_WIDTH) + g.town_player_x + g.town_view_x + MAP_WIDTH));
}

/**
 * town_is_blocked for any place. `cell`: index of the tile under the left foot, 96 * row + column.
 * @addr 0000:5E53
 */
export function town_walker_is_blocked(cell: u16): boolean {
    const [seg, off] = [u16(g.tile_map >>> 16), u16(g.tile_map)];
    const [left, right] = [ram.rd8(seg, off + cell), ram.rd8(seg, off + cell + 1)];
    const [free, left_only, right_only] = [g.town_walkable(1), g.town_walkable(2), g.town_walkable(3)];
    return left >= left_only || (right >= free && right < left_only) || right >= right_only;
}

/** True from 20:00 to 04:00; nobody else is in the streets then. @addr 0000:5E9A */
export function town_is_night(): boolean {
    return g.time_tick < 12 || g.time_tick >= 60; // not a table size
}

const is_near = (a: s16, b: s16): boolean => s16(b - 1) <= a && a <= s16(b + 1);

/**
 * Who is at most one tile away from this place? Returns 1 + the number of the actor, or 7 for any guard; 0 = nobody. `self` is left
 * out: for a walker its number, and then the hero counts as well (1); for the hero -1. At night always 0.
 * @addr 0000:5EAF
 */
export function town_find_townsperson_near(self: s16, x: s16, y: s16): u8 {
    if (town_is_night()) {
        return 0;
    }
    for (let i = 0; i < ACTORS; i++) {
        const actor = g.town_actors(i);
        if (i !== self && is_near(actor.x, x) && is_near(actor.y, y)) {
            return i >= WALKERS && actor.dir_or_kind === GUARD ? 7 : i + 1;
        }
    }
    const [hero_x, hero_y] = [s16(g.town_player_x + g.town_view_x), s16(g.town_view_y + g.town_player_y)];
    return self !== -1 && is_near(hero_x, x) && is_near(hero_y, y) ? 1 : 0;
}

/** Is a person at this tile of the map partly or completely outside of the view? @addr 0000:5F7E */
export function town_is_out_of_view(x: s16, y: s16): boolean {
    const inside = (edge: s16, v: s16): boolean => edge <= v && v < s16(edge + 23);
    return !(inside(g.town_view_x, x) && inside(g.town_view_y, y));
}

function place_actor(actor: TownActor, x: number, y: number, dir_or_kind: u8): void {
    actor.x = u8(x);
    actor.y = u8(y);
    actor.dir_or_kind = dir_or_kind;
}

/** Will the hero, who has just arrived by sea, find guards at the Harbor? */
function harbor_is_guarded(): boolean {
    const nation = port_ptr(g.cur_port).flags & CONTROLLER;
    const harbor = g.building_entrances.e(Building.harbor);
    return !town_is_night() && nation < NATION_NONE
        && (nation_ptr(nation).diplomacy(g.hero.nation_flags & 15) & BLOCKADE) !== 0
        && s16(harbor.x - g.town_player_x) === g.town_view_x && s16(harbor.y - g.town_player_y + 1) === g.town_view_y;
}

/**
 * Puts everybody in the streets at the place where they start: a walker and someone who stands still at the doors of the Market, the
 * Pub, the Shipyard and the Lodge. If the port's nation blockades the hero's and he has just landed, three guards take the place of
 * three of those who stand.
 * @addr 0000:89E2
 */
export function town_spawn_actors(): void {
    for (let i = 0; i < WALKERS; i++) {
        const building = STARTS[i]!;
        const door = g.building_entrances.e(building);
        const [walker, standing] = [g.town_actors(i), g.town_actors(WALKERS + i)];
        if (building === Building.shipyard) { // nobody stands here; this is the place of a guard
            place_actor(walker, door.x, door.y, DOWN);
            place_actor(standing, ID_NONE, ID_NONE, GUARD);
        } else {
            place_actor(walker, door.x - 2, door.y + 1, DOWN);
            place_actor(standing, door.x + 2, door.y + 1, i);
        }
    }
    if (harbor_is_guarded()) {
        const harbor = g.building_entrances.e(Building.harbor);
        for (let i = 0; i < 3; i++) {
            place_actor(g.town_actors(WALKERS + i), harbor.x + 2 * (i - 1), harbor.y + 2 + (i & 1), GUARD);
        }
    }
}

/** Where a walker gets with a step in this direction. */
function step_from(actor: TownActor, dir: u8): [x: s16, y: s16] {
    const [x, y] = [actor.x, actor.y];
    if (dir & 1) {
        return [s16(dir === RIGHT ? x + 1 : x - 1), y];
    }
    return [x, s16(dir === UP ? y - 1 : y + 1)];
}

/** Can walker number i stand there, without touching anyone? */
function is_free(i: u8, x: s16, y: s16): boolean {
    return town_find_townsperson_near(i, x, y) === 0 && u16(x) < PLACES && u16(y) < PLACES
        && !town_walker_is_blocked(u16(u16((y + 1) * MAP_WIDTH) + x));
}

/**
 * One turn for everybody in the streets: those who stand are drawn with one of their two pictures, and each walker may turn, take a
 * step, and is drawn. Someone who is in the way makes a walker turn left, right or not at all. At night everybody goes back to
 * where they start, and nobody is drawn. How many random numbers it takes depends on who is in view.
 * `_dir`, where the hero goes, has no effect.
 * @addr 0000:5FA6
 */
export function town_update_walkers(_dir: s16): void {
    shown_sprites.clear_actors();
    if (town_is_night()) {
        town_spawn_actors();
        return;
    }
    for (let i = WALKERS; i < ACTORS; i++) {
        const actor = g.town_actors(i);
        if (!town_is_out_of_view(actor.x, actor.y)) {
            draw_actor(i, actor.x, actor.y, actor_sprite(i, actor.dir_or_kind, u8(rand_n(2))));
        }
    }
    for (let i = 0; i < WALKERS; i++) {
        const actor = g.town_actors(i);
        const dir = rand_n(10) === 0 ? u8(rand_n(4)) : actor.dir_or_kind;
        const [x, y]: [s16, s16] = rand_n(3) === 0 ? step_from(actor, dir) : [actor.x, actor.y];
        const free = is_free(i, x, y);
        const [at_x, at_y]: [s16, s16] = free ? [x, y] : [actor.x, actor.y];
        if (!town_is_out_of_view(at_x, at_y)) {
            draw_actor(i, at_x, at_y, actor_sprite(i, dir, (at_x + at_y) & 1 ? 0 : 1));
        }
        actor.x = u8(at_x);
        actor.y = u8(at_y);
        actor.dir_or_kind = free ? dir : u8((rand_n(3) + dir - 1) & 3);
    }
}
