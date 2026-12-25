// The land of the whole world and how it looks on the maps, for tests of the option `detailed_land`.
import assert from "node:assert/strict";
import { go_to, place, start_at_sea } from "../scripts/sea-view.ts";
import { for_each_tile, HEIGHT, WIDTH } from "../scripts/world.ts";
import type { DiscoveryId, ItemId } from "../src/game/gen/ids.ts";
import { DISCOVERIES } from "../src/game/gen/limits.ts";
import { g } from "../src/game/gen/globals.ts";
import { MAP_WIDTH, VIEW_TILES } from "../src/game/kl/gfx/tile.ts";
import { setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { dac, GAME_Y, screen, SCREEN_W } from "../src/game/machine/vga.ts";
import { discovery_ptr, item_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { type Ground, ground_at } from "../src/game/main_exe/sea/land_kinds.ts";
import { land_picture, type Winter } from "../src/game/main_exe/sea/land_pictures.ts";
import { chart_command, item_use_treasure_map, type MapScene } from "../src/game/main_exe/sea/map_views.ts";
import { window_left } from "../src/game/main_exe/world/local_route.ts";
import { s16, u16, u8 } from "../src/game/x86/int.ts";
import { CELLS, memory, TILE } from "./sea_pictures.ts";
import { TraceReplay, withoutPixels } from "./trace-replay.ts";
import { Player } from "./typist.ts";

export const SAND = 0x59, FOREST = 0x49, WARM_FOREST = 0x41, FIRST_EDGE = 0x69, WATER = 0;
const ENTER = 0x1C0D, ESC = 0x011B;

/** Every tile of the world, with all ports known and no village seen. */
export const tiles = new Uint8Array(WIDTH * HEIGHT);
export const load_tiles = (): void => for_each_tile((at, tile) => {
    tiles[at] = tile;
});

export const latitude_of = (at: number): number => (640 - Math.floor(at / WIDTH)) * 8 / 57;
export const longitude_of = (at: number): number => ((at % WIDTH + 0x7BD + WIDTH / 2) % WIDTH - WIDTH / 2) / 6;
export const where = (at: number): string => `${latitude_of(at).toFixed(1)}, ${longitude_of(at).toFixed(1)}, tile 0x${tiles[at]!.toString(16)}`;
export const tile_at = (latitude: number, longitude: number): number => {
    const { x, y } = place(latitude, longitude);
    return y * WIDTH + x;
};
export const ground = (at: number): Ground => ground_at(s16(at % WIDTH), s16(Math.floor(at / WIDTH)));
export const is_river = (tile: number): boolean => (tile >= 0x42 && tile <= 0x47) || (tile >= 0x4A && tile <= 0x4F);
export const is_water = (tile: number): boolean => tile <= 0x20 || is_river(tile);
export const is_land = (at: number): boolean => !is_water(tiles[at]!);
/** The game's own desert, with its coasts and the trees at its edges. */
export const has_sand = (tile: number): boolean => (tile >= 0x19 && tile <= 0x20) || tile === SAND || (tile >= FIRST_EDGE && tile <= 0x72);

/** The forest that the game has at this place: one in the warm belt, another one beyond. */
export const forest_of = ({ is_warm = false }: Ground): number => (is_warm ? WARM_FOREST : FOREST);

/** The number of the tile that is shown, or its pixels. */
export const looks_like = (tile: number, on: Ground, winter?: Winter, is_paper = false): number | string => {
    const picture = land_picture(u8(tile), on, winter, is_paper);
    return picture === undefined ? tile : "tile" in picture ? picture.tile : Buffer.from(picture.pixels).toString("hex");
};

/** The land in this cell of the view. */
export const ground_in = (cell: number): Ground => ground_at(s16(window_left() + g.map_view_index % MAP_WIDTH + cell % VIEW_TILES), s16(g.window_y + Math.floor(g.map_view_index / MAP_WIDTH) + Math.floor(cell / VIEW_TILES)));
export const cells = Array.from({ length: CELLS }, (_, cell) => cell);

/** One of the maps: the cells of 8 x 8 pixels in its picture, the tiles under them, and a hash of the whole memory. */
export interface MapPicture {
    readonly pixels: readonly number[][];
    readonly scene: MapScene;
    readonly memory: string;
    /** Red, green and blue of every colour, 0 to 63. */
    readonly palette: Uint8Array;
}
export const MAP_TILES = 48, SMALL = 8;
/** Opens a map with the hero at this place, and complains if the trace doesn't explain the picture. */
export function map_at([latitude, longitude]: readonly number[], is_on: boolean, treasure?: DiscoveryId, knows_all = true): MapPicture {
    start_at_sea(knows_all);
    setOption("detailed_land", is_on);
    go_to(place(latitude!, longitude!), 1, 20);
    for (let i = 0; i < 45 * 12; i++) {
        g.set_explored_grid(u16(Math.floor(i / 12)), u16(i % 12), u8(i % 12 < 11 ? 0xFF : 0xC0));
    }
    let shown: MapPicture | undefined, palette: Uint8Array | undefined;
    host.attach(new class extends Player {
        public override key(ah: number): number {
            palette ??= shown && dac.readCopy(); // it comes after the picture
            return super.key(ah);
        }
    }(treasure === undefined ? [ENTER, ESC, ESC] : [ENTER, ENTER]));
    const replay = new TraceReplay();
    setGfxTrace((op) => withoutPixels(op).forEach(replay.draw));
    setSceneShown((scene) => {
        if (scene.scene === "chart" || scene.scene === "treasure_map") {
            assert.equal(replay.difference(), undefined);
            const picture = screen.readCopy();
            const pixels = Array.from({ length: MAP_TILES * MAP_TILES }, (_, cell) => Array.from({ length: SMALL * SMALL }, (_pixel, i) =>
                picture[(GAME_Y + 8 + Math.floor(cell / MAP_TILES) * SMALL + (i >> 3)) * SCREEN_W + 96 + cell % MAP_TILES * SMALL + (i & 7)]!));
            shown = { pixels, scene: scene as MapScene, memory: memory(), palette: new Uint8Array() };
        }
    });
    if (treasure === undefined) {
        chart_command();
    } else {
        item_ptr(0 as ItemId).stat = treasure;
        item_use_treasure_map(0 as ItemId);
    }
    setGfxTrace(undefined);
    setSceneShown(undefined);
    assert.ok(shown && palette);
    return { ...shown, palette };
}
export const ground_on = ({ scene }: MapPicture, cell: number): Ground => ground_at(s16(scene.left + cell % MAP_TILES), s16(scene.top + Math.floor(cell / MAP_TILES)));
export const changed_cells = (one: MapPicture, other: MapPicture): number[] => one.pixels.flatMap((pixels, cell) => (pixels.some((colour, i) => colour !== other.pixels[cell]![i]) ? [cell] : []));
/** Of every four pixels the first and the last, of two rows the first; colours 8 to 15 only. */
export const small = (pixels: ArrayLike<number>): number[] => Array.from({ length: SMALL * SMALL }, (_, i) => pixels[(i >> 3) * 2 * TILE + [0, 3, 4, 7, 8, 11, 12, 15][i & 7]!]! | 8);

/** Does one of the villages lie on this tile of the map? */
export function is_village_at(scene: MapScene, cell: number): boolean {
    const [x, y] = [(scene.left + cell % MAP_TILES) % WIDTH, scene.top + Math.floor(cell / MAP_TILES)];
    return Array.from({ length: DISCOVERIES.count }, (_, id) => discovery_ptr(u8(id))).some((village) => x - village.x >= 0 && x - village.x < 2 && y - village.y >= 0 && y - village.y < 2);
}
