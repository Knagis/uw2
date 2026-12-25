// Option `detailed_land`: sand in the deserts, on the view at sea and on the paper maps (decomp repo, docs/port/deserts.md, "Checks").
import assert from "node:assert/strict";
import { afterEach, before, test } from "node:test";
import { go_to, place, start_at_sea } from "../scripts/sea-view.ts";
import { WIDTH } from "../scripts/world.ts";
import { g } from "../src/game/gen/globals.ts";
import type { DiscoveryId } from "../src/game/gen/ids.ts";
import { DISCOVERIES, PORTS } from "../src/game/gen/limits.ts";
import { type CellPicture, MAP_WIDTH, shown_pictures, VIEW_TILES } from "../src/game/kl/gfx/tile.ts";
import { setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { ds, ram } from "../src/game/machine/mem.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { plainText } from "../src/game/machine/text_trace.ts";
import { GAME_Y, screen, SCREEN_W } from "../src/game/machine/vga.ts";
import { discovery_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { type Ground, ground_at, IN_FOREST, IN_WARM_FOREST, Land, Side } from "../src/game/main_exe/sea/land_kinds.ts";
import { kind_of, land_picture, type Winter } from "../src/game/main_exe/sea/land_pictures.ts";
import { chart_draw_blocks } from "../src/game/main_exe/sea/map_views.ts";
import { sea_draw_tiles } from "../src/game/main_exe/sea/sea_tiles.ts";
import { Snow, snow_at, snow_on_grass_at } from "../src/game/main_exe/sea/snow.ts";
import { window_left } from "../src/game/main_exe/world/local_route.ts";
import { s16, u16, u8 } from "../src/game/x86/int.ts";
import { both, colours_of, differences, memory, pixels_of, TILE, tile_in } from "./sea_pictures.ts";
import {
    cells, changed_cells, FIRST_EDGE, FOREST, forest_of, ground, ground_in, ground_on, has_sand, is_land, is_village_at, is_water, load_tiles, longitude_of, looks_like, map_at, MAP_TILES, SAND, small, SMALL, tile_at, tiles, WARM_FOREST,
    WATER, where,
} from "./land_world.ts";

const BLACK = 0, GOLD = 11, CREAM = 15, CROSS = 2;
const PORT_KNOWN = 0x10, VILLAGE_SEEN = 0x40;

afterEach(() => {
    setGfxTrace(undefined);
    setSceneShown(undefined);
    setOption("detailed_land", false);
    setOption("treasure_map_crosses", false);
});

before(load_tiles);

/** The nine tiles around this one and itself. */
const around = (at: number): number[] => Array.from({ length: 9 }, (_, i) => at + (Math.floor(i / 3) - 1) * WIDTH + i % 3 - 1);
/** The water of the Nile through the desert, south of its delta. */
function nile(): Set<number> {
    const water = new Set(around(tile_at(24.5, 32.8)).filter((at) => is_water(tiles[at]!))), [north, south] = [place(30.4, 0).y, place(16.6, 0).y];
    for (const at of water) {
        [at - 1, at + 1, at - WIDTH, at + WIDTH].filter((one) => is_water(tiles[one]!) && Math.floor(one / WIDTH) >= north && Math.floor(one / WIDTH) <= south).forEach((one) => water.add(one));
    }
    return water;
}
/** How much of the land at most three tiles from this place is sand, 0 to 1. */
function sand_around(at: number): number {
    const near = Array.from({ length: 49 }, (_, i) => at + (Math.floor(i / 7) - 3) * WIDTH + i % 7 - 3).filter(is_land);
    assert.ok(near.length > 0, `land at ${where(at)}`);
    return near.filter((one) => ground(one).kind === Land.sand).length / near.length;
}

test("known places: sand and green", () => {
    const sandy: readonly (readonly [string, number, number])[] = [
        ["behind Argin", 20.5, -17], ["Tripoli's hinterland", 30.5, 13], ["Suez", 30, 33.8], ["Sinai", 29, 34.6], ["the Red Sea's west side", 24, 34], ["Eritrea", 16, 40.5], ["Horn of Africa", 11, 50],
        ["Mecca's coast", 21.5, 40], ["Oman", 21, 57], ["the Empty Quarter", 20, 50], ["the Persian Gulf's north side", 27.8, 54], ["Makran", 26, 62], ["Karakum", 41, 58], ["Gobi", 43, 103], ["Taklamakan", 39.5, 82],
        ["the Namib", -20, 14], ["Shark Bay", -23, 114.4], ["Eighty Mile Beach", -17.5, 119], ["the Nullarbor", -28, 127], ["the inside of Australia", -23, 130], ["Lima's coast", -12, -83.4], ["the Atacama", -25, -77],
        ["Baja California", 22, -116.5], ["Sonora", 24, -114], ["Chihuahua", 28, -107.6], ["the Thar", 27.5, 72.6],
    ];
    const green: readonly (readonly [string, number, number])[] = [
        ["the Nile's delta", 30.8, 31], ["Lisbon", 40, -8], ["Dakar's south", 13, -16], ["Bombay", 18.5, 74], ["Rio de Janeiro", -23, -50], ["the Levant", 33.6, 36.4], ["Cyrenaica", 32.4, 22], ["Morocco", 34, -6], ["Algiers", 36.5, 3.6],
        ["Tunis", 37, 10], ["Yemen's hills", 15.8, 46], ["the Kalahari", -23, 21], ["Patagonia", -42, -74], ["the Sahel", 13.5, 10], ["Ethiopia", 10, 39], ["Kenya", -1, 39], ["the Indus", 28, 68.6], ["south-western Australia", -30, 117],
        ["Queensland", -20, 146], ["Mesopotamia", 33.5, 47.4], ["California", 32, -122], ["the Zagros", 32.4, 50.4], ["Cape Town", -30, 19],
    ];
    for (const [name, latitude, longitude] of sandy) {
        assert.ok(sand_around(tile_at(latitude, longitude)) > 0.85, `sand: ${name}`);
    }
    for (const [name, latitude, longitude] of green) {
        assert.ok(sand_around(tile_at(latitude, longitude)) < 0.15, `green: ${name}`);
    }
});

test("these ports lie in sand, and no others", () => {
    start_at_sea();
    const in_sand = Array.from({ length: PORTS.count }, (_, id) => port_ptr(u8(id))).filter(({ x, y }) => sand_around(y * WIDTH + x) > 0.5).map(({ name }) => plainText(name));
    assert.deepEqual(in_sand, ["Argin", "Mogadishu", "Aden", "Hormuz", "Massawa", "Cairo", "Mecca", "Quatar", "Shiraz", "Muscat", "Callao", "Mollendo"]);
});

test("all sand of the game stays but on the banks of the Nile, and its edges are the same tiles as in the game", () => {
    let [edges, same, banks] = [0, 0, 0];
    const near_nile = new Set([...nile()].flatMap(around).flatMap(around).flatMap(around));
    tiles.forEach((tile, at) => {
        if (has_sand(tile) && ground(at).kind !== Land.sand) {
            assert.ok(near_nile.has(at) && tile <= 0x70, where(at));
            banks++;
        }
        if (tile >= FIRST_EDGE && tile < 0x71 && ground(at).trees !== 0 && !ground(at).greener) {
            edges++;
            same += land_picture(u8(tile), ground(at)) === undefined ? 1 : 0;
        }
    });
    assert.ok(edges > 40 && same > 0.6 * edges && banks > 150 && banks < 300, `${same} of ${edges}, ${banks} tiles on the banks of the Nile`);
});

test("the edges fit to each other: trees at one side of a tile of open land or at two that meet, never in water; the same for greener open land", () => {
    const fitting = [0, Side.left, Side.right, Side.up, Side.down, Side.left + Side.up, Side.right + Side.up, Side.left + Side.down, Side.right + Side.down];
    let [coasts, sandy_coasts, mixed_coasts, greener_sides] = [0, 0, 0, 0];
    tiles.forEach((tile, at) => {
        const { kind, trees, greener } = ground(at);
        if (tile === WATER) {
            return;
        }
        assert.ok(kind === Land.forest ? trees === 0 && !greener : fitting.includes(trees), `${where(at)}: ${trees}`);
        if (greener && !has_sand(tile)) { // the sand of the game stays, however narrow it is
            assert.ok(greener.kind > kind && greener.sides > 0 && (tile <= 0x20 || fitting.includes(greener.sides)), `${where(at)}: ${greener.kind} on the sides ${greener.sides}`);
            greener_sides++;
        }
        const sides = [[Side.left, at - 1], [Side.right, at + 1], [Side.up, at - WIDTH], [Side.down, at + WIDTH]] as const;
        for (const [side, other] of sides) {
            assert.ok((trees & side) === 0 || tiles[other] !== WATER, `trees in the water at ${where(at)}`);
        }
        if (tile <= 0x20) {
            const beside = sides.map(([, other]) => other).filter((other) => is_land(other)).map((other) => ground(other).kind);
            coasts++;
            sandy_coasts += kind === Land.sand && trees === 0 ? 1 : 0;
            mixed_coasts += trees !== 0 ? 1 : 0;
            assert.ok(kind === Land.forest || beside.includes(kind), `a coast of sand needs sand, one of grass needs grass: ${where(at)}`);
        }
    });
    assert.ok(sandy_coasts > 1500 && mixed_coasts > 500 && greener_sides > 1000, `${coasts} coasts, ${sandy_coasts} of sand, ${mixed_coasts} with trees at one end; ${greener_sides} tiles beside greener open land`);
});

test("no straight lines: the edge of the sand turns after a few tiles", () => {
    const lengths: number[] = [], along_nile: number[] = [], near_nile = new Set([...nile()].flatMap(around).flatMap(around).flatMap(around));
    for (const [along, across] of [[1, WIDTH], [1, -WIDTH], [WIDTH, 1], [WIDTH, -1]] as const) {
        const is_edge = (at: number): boolean => is_land(at) && is_land(at + across) && ground(at).kind === Land.sand && ground(at + across).kind !== Land.sand && (!has_sand(tiles[at]!) || has_sand(tiles[at + across]!)); // not the game's own edges
        for (let at = WIDTH; at < tiles.length - WIDTH; at++) {
            if (is_edge(at) && !is_edge(at - along)) {
                let length = 1;
                while (is_edge(at + length * along)) {
                    length++;
                }
                lengths.push(length);
                if (near_nile.has(at)) {
                    along_nile.push(length);
                }
            }
        }
    }
    const long = lengths.filter((length) => length > 8);
    assert.ok(along_nile.length > 100 && Math.max(...along_nile) <= 9, `the Nile, which runs straight for some 15 tiles: longest ${Math.max(...along_nile)}`);
    assert.ok(lengths.length > 2500 && Math.max(...lengths) <= 14 && long.length < 15, `${lengths.length} pieces, longest ${Math.max(...lengths)}, ${long.length} longer than 8`);
});

test("the Nile has green banks all the way through the desert, also where the game has sand there", () => {
    const water = nile(), width = new Map<number, number>();
    let [banks, former_sand] = [0, 0];
    assert.ok(water.size > 350 && water.size < 500, `${water.size} tiles of water`);
    for (const at of new Set([...water].flatMap(around))) {
        if (tiles[at] === WATER) {
            continue;
        }
        const on = ground(at), picture = land_picture(tiles[at] as u8, on);
        assert.equal(on, IN_WARM_FOREST, where(at));
        const shown = picture === undefined ? tiles[at]! : "tile" in picture ? picture.tile : 0;
        assert.ok(shown > 0 && !has_sand(shown), `no sand to be seen: ${where(at)}`);
        assert.ok(shown === tiles[at] || shown === WARM_FOREST || (shown === tiles[at]! - 0x18 && shown <= 8), `the warm forest and its coasts: ${where(at)}`);
        banks += is_land(at) ? 1 : 0;
        former_sand += has_sand(tiles[at]!) ? 1 : 0;
    }
    assert.ok(banks > 250 && former_sand > 120, `${banks} tiles of land, ${former_sand} where the game has sand`);
    // how wide the strip is, from the water to the right and to the left
    for (const at of water) {
        for (const step of [-1, 1]) {
            if (is_land(at + step)) {
                let wide = 0;
                while (is_land(at + step * (wide + 1)) && ground(at + step * (wide + 1)).kind === Land.forest && wide < 9) {
                    wide++;
                }
                width.set(wide, (width.get(wide) ?? 0) + 1);
            }
        }
    }
    const count = (from: number, to: number): number => [...width].filter(([wide]) => wide >= from && wide <= to).reduce((sum, [, n]) => sum + n, 0);
    assert.ok(count(0, 0) === 0 && count(1, 1) > 30 && count(2, 2) > 50 && count(1, 3) > 0.8 * count(1, 9), JSON.stringify([...width]));
});

test("the warm belt is where the game has its warm forest", () => {
    let [right, wrong] = [0, 0];
    tiles.forEach((tile, at) => {
        if (tile === FOREST || tile === WARM_FOREST) {
            [right, wrong] = (ground_at(s16(at % WIDTH), s16(Math.floor(at / WIDTH))).is_warm === true) === (tile === WARM_FOREST) ? [right + 1, wrong] : [right, wrong + 1];
        }
    });
    assert.ok(right > 700000 && wrong < 40, `${wrong} of ${right + wrong}`);
});

const DELTA = [31.5, 32], ARGIN = [20.5, -19], RED_SEA = [21, 38.5], PERU = [-13, -83], SHARK_BAY = [-22.5, 113.5], GOBI = [41, 107], AUSTRALIA = [-14.9, 122], ANDES = [-25, -76.6], RIO = [-25, -47], NILE = [27.7, 31.2];
const PLACES = [DELTA, NILE, ARGIN, RED_SEA, PERU, SHARK_BAY, GOBI, AUSTRALIA, ANDES] as [number, number][];

test("on the view at sea only land in and beside the deserts changes, and the memory is the same", () => {
    for (const at of PLACES) {
        const { off, on, memories } = both(at, 5, 20), { cells: changed, outside } = differences(off, on);
        assert.equal(memories[0], memories[1], `${at}`);
        assert.equal(outside, 0, `${at}`);
        assert.ok(changed.length > 60, `${at}: ${changed.length} cells`);
        for (const cell of changed) {
            assert.ok(kind_of(tile_in(cell)) !== undefined && (ground_in(cell).kind !== Land.forest || has_sand(tile_in(cell))), `${at}: cell ${cell}`);
        }
    }
    const { off, on } = both(RIO as [number, number], 5, 20);
    assert.deepEqual(differences(off, on).cells, []);
});

test("no snow lies on sand, but on mountains that stand in it and on the trees beside it", () => {
    const sand = (() => {
        start_at_sea();
        go_to(place(...ARGIN as [number, number]), 1, 20);
        return colours_of(SAND);
    })();
    let [bare, trees, peaks] = [0, 0, 0];
    for (const [at, month] of [[GOBI, 1], [ANDES, 7]] as const) {
        const { on } = both(at as [number, number], month, 20);
        for (const cell of cells) {
            const { kind, trees: beside } = ground_in(cell), land = kind_of(tile_in(cell)), key = shown_pictures.get(cell);
            if (kind !== Land.sand) {
                continue;
            }
            if (land === "land" && beside === 0) {
                bare++;
                assert.deepEqual(pixels_of(on, cell), sand, `${at}: cell ${cell}`);
            } else if (land === "land") {
                trees += ((key >> 8) & 3) !== Snow.none ? 1 : 0;
            } else if (land === "mountain") {
                peaks += ((key >> 10) & 3) !== Snow.none ? 1 : 0;
                assert.ok(beside !== 0 || pixels_of(on, cell).some((colour, i) => colour === sand[i]));
            }
        }
    }
    assert.ok(bare > 200 && trees > 10 && peaks > 20, `${bare} of sand, ${trees} with white trees, ${peaks} white mountains`);
});

test("the land looks the same from every place: also where the next window of 72 x 72 tiles is loaded", () => {
    start_at_sea();
    setOption("detailed_land", true);
    const blocks = new Set<number>();
    for (const [latitude, longitude, dx, dy] of [[31.8, 29, 1, 0], [18, -18.4, 0, -1], [-14.2, 121.4, 1, 0]] as const) {
        const { x, y } = place(latitude, longitude);
        let last: Uint8Array | undefined;
        for (let step = 0; step < 30; step++) {
            go_to({ x: u16(x + step * dx), y: u16(y + step * dy) }, 5, 20);
            blocks.add(g.window_block);
            const now = screen.readCopy(), before_that = last;
            if (before_that) {
                for (const cell of cells) {
                    const [row, column] = [Math.floor(cell / VIEW_TILES) + dy, cell % VIEW_TILES + dx];
                    if (row >= 0 && row < VIEW_TILES && column >= 0 && column < VIEW_TILES) {
                        assert.deepEqual(pixels_of(now, cell), pixels_of(before_that, row * VIEW_TILES + column), `${latitude}, ${longitude}, step ${step}, cell ${cell}`);
                    }
                }
            }
            last = now;
        }
    }
    assert.ok(blocks.size >= 6, `${blocks.size} windows`);
});

test("an unknown port and an unseen village in sand can't be seen; known ones have their signs and houses", () => {
    const sand_at = (knows_all: boolean, thing: { x: number; y: number }): boolean[] => {
        const { x, y } = thing; // before the memory is loaded anew
        start_at_sea(knows_all);
        setOption("detailed_land", true);
        go_to({ x: u16(x), y: u16(y) }, 5, 20);
        const sand = colours_of(SAND), picture = screen.readCopy(), first = (y - g.window_y - Math.floor(g.map_view_index / MAP_WIDTH)) * VIEW_TILES + x - window_left() - g.map_view_index % MAP_WIDTH;
        return [0, 1, VIEW_TILES, VIEW_TILES + 1].map((offset) => pixels_of(picture, first + offset).every((colour, i) => colour === sand[i]));
    };
    start_at_sea();
    const inside = ({ x, y }: { x: u16; y: u16 }): boolean => [0, 1, WIDTH, WIDTH + 1].every((offset) => {
        const { kind, trees, greener } = ground(y * WIDTH + x + offset);
        return kind === Land.sand && trees === 0 && !greener;
    });
    const list = (count: number, of: (id: u8) => { x: u16; y: u16 }): { x: u16; y: u16 }[] => Array.from({ length: count }, (_, id) => of(u8(id))).filter(inside).map(({ x, y }) => ({ x, y }));
    const [ports, villages] = [list(PORTS.count, port_ptr), list(DISCOVERIES.count, discovery_ptr)];
    assert.ok(ports.length > 3 && villages.length > 5, `${ports.length} ports, ${villages.length} villages`);
    for (const one of [...ports, ...villages]) {
        assert.deepEqual(sand_at(false, one), [true, true, true, true], `unknown: ${where(one.y * WIDTH + one.x)}`);
        assert.deepEqual(sand_at(true, one), [false, false, false, false], `known: ${where(one.y * WIDTH + one.x)}`);
    }
});

test("the closer world map shows the deserts, and no snow", () => {
    let signs = 0;
    for (const at of PLACES) {
        const [off, on] = [map_at(at, false), map_at(at, true)], changed = changed_cells(off, on);
        assert.equal(on.memory, off.memory, `${at}`);
        assert.ok(changed.length > 150, `${at}: ${changed.length} tiles`);
        const sand = small(colours_of(SAND));
        const world = on.pixels.map((_, cell) => tiles[(on.scene.top + Math.floor(cell / MAP_TILES)) * WIDTH + (on.scene.left + cell % MAP_TILES) % WIDTH]!);
        for (const cell of changed) {
            assert.ok(ground_on(on, cell).kind !== Land.forest || has_sand(world[cell]!), `${at}: cell ${cell}`);
            assert.ok(on.pixels[cell]!.every((colour) => colour >= 8), `${at}: colours of the chart`);
        }
        world.forEach((tile, cell) => {
            const land = ground_on(on, cell), kind = kind_of(u8(tile));
            if (kind === "port") {
                assert.ok(!changed.includes(cell), `${at}: cell ${cell}, the signs of the ports stay`);
                signs += land.kind === Land.sand ? 1 : 0;
            } else if (kind !== undefined && kind !== "village" && ![0x7C, 0x7D, 0x7E, 0x7F].includes(tile) && (land.kind === Land.sand || has_sand(tile))) {
                const picture: CellPicture | undefined = land_picture(u8(tile), land, undefined, true);
                const expected = kind === "land" && land.kind === Land.sand && land.trees === 0 && !land.greener ? sand : small(picture && "pixels" in picture ? picture.pixels : colours_of(picture?.tile ?? tile));
                assert.ok(is_village_at(on.scene, cell) || expected.every((colour, i) => colour === on.pixels[cell]![i]), `${at}: cell ${cell}, tile 0x${tile.toString(16)}`);
            }
        });
    }
    assert.ok(signs >= 8, `${signs} tiles of signs in sand`);
    assert.deepEqual(changed_cells(map_at(RIO, false), map_at(RIO, true)), []);
});
test("treasure maps show the deserts: the cross lies on sand, and nothing shows the ports", () => {
    start_at_sea();
    const in_sand = Array.from({ length: DISCOVERIES.count }, (_, id) => id as DiscoveryId).filter((id) => {
        const { x, y } = discovery_ptr(id);
        return ground(y * WIDTH + x).kind === Land.sand;
    });
    assert.ok(in_sand.length > 5, `${in_sand.length} villages`);
    for (const only_one of [false, true]) {
        for (const id of in_sand.slice(0, 6)) {
            start_at_sea();
            const { x, y } = discovery_ptr(id), at = [(640 - y) * 8 / 57, longitude_of(x)];
            setOption("treasure_map_crosses", only_one);
            const [off, on] = [map_at(at, false, id), map_at(at, true, id)];
            assert.equal(on.memory, off.memory);
            const crosses = on.pixels.map((pixels) => pixels.map((colour) => colour === CROSS));
            assert.deepEqual(crosses, off.pixels.map((pixels) => pixels.map((colour) => colour === CROSS)), "the crosses are where they were");
            assert.ok(crosses.flat().filter(Boolean).length > 20);
            const sand = small(colours_of(SAND));
            on.pixels.forEach((pixels, cell) => {
                const { kind, trees, greener } = ground_on(on, cell), tile = tiles[(on.scene.top + Math.floor(cell / MAP_TILES)) * WIDTH + (on.scene.left + cell % MAP_TILES) % WIDTH]!;
                if (kind === Land.sand && trees === 0 && !greener && (kind_of(u8(tile)) === "land" || tile >= 0x74)) {
                    assert.ok(pixels.every((colour, i) => colour === CROSS || colour === sand[i]), `village ${id}: cell ${cell}, tile 0x${tile.toString(16)}`);
                }
            });
            assert.ok(changed_cells(off, on).every((cell) => ground_on(on, cell).kind !== Land.forest));
        }
    }
});

test("an unknown port in sand can't be seen on the closer world map", () => {
    start_at_sea();
    const ports = Array.from({ length: PORTS.count }, (_, id) => port_ptr(u8(id))).map(({ x, y }) => ({ x, y })).filter(({ x, y }) => ground(y * WIDTH + x).kind === Land.sand && ground(y * WIDTH + x).trees === 0 && !ground(y * WIDTH + x).greener).slice(0, 4);
    for (const { x, y } of ports) {
        const map = map_at([(640 - y) * 8 / 57, longitude_of(x)], true, undefined, false), cell = (y - map.scene.top) * MAP_TILES + (x - map.scene.left + WIDTH) % WIDTH;
        assert.deepEqual(map.pixels[cell], small(colours_of(SAND)), where(y * WIDTH + x));
    }
    assert.ok(ports.length > 2);
});

test("the pictures have only colours of the game's tiles; each has a key of its own; sand gets no snow", () => {
    start_at_sea();
    go_to(place(...ARGIN as [number, number]), 1, 20);
    const keys = new Map<number, CellPicture>(), sand = colours_of(SAND);
    const grounds: Ground[] = [IN_FOREST, IN_WARM_FOREST, ...[0, 1, 2, 4, 5, 6, 8, 9, 10].map((trees) => ({ kind: Land.sand, trees }))];
    for (let tile = 0; tile < 0x80; tile++) {
        for (const on of grounds) {
            const summer = land_picture(u8(tile), on);
            assert.equal(summer === undefined, kind_of(u8(tile)) === undefined || (on.kind === Land.forest ? !has_sand(tile) : looks_like(tile, on) === tile));
            for (const winter of [undefined, { snow: Snow.light }, { snow: Snow.full, peak: Snow.full }, { snow: Snow.full, narrow: true, open: Side.up }] as (Winter | undefined)[]) {
                const picture = land_picture(u8(tile), on, winter);
                if (!picture || (winter?.narrow === true && !is_water(tile))) {
                    continue;
                }
                assert.equal(keys.get(picture.key) ?? picture, picture, `tile 0x${tile.toString(16)}`);
                keys.set(picture.key, picture);
                if ("pixels" in picture) {
                    const own = kind_of(u8(tile)) === "port" ? colours_of(tile) : []; // a sign has colours of its own
                    assert.ok(picture.pixels.every((colour, i) => colour === BLACK || colour >= 8 || colour === own[i]));
                }
                if (on.kind === Land.sand && on.trees === 0 && kind_of(u8(tile)) === "land") {
                    assert.equal("tile" in picture && picture.tile, SAND);
                }
                if (on.kind === Land.sand && on.trees === 0 && kind_of(u8(tile)) === "village") {
                    assert.ok("pixels" in picture && picture.pixels.filter((colour, i) => colour === sand[i]).length > 60);
                }
            }
        }
    }
    assert.ok(keys.size > 600, `${keys.size}`);
    assert.ok(sand.every((colour) => colour === GOLD || colour === CREAM));
});

const PORT = 0x74, SUPPLY_PORT = 0x78, BLUE = 9, LIGHT_BLUE = 12, SIGN = 2 * TILE;
/** The sign of a port, 32 x 32 colours. `of`: those of one of its four tiles. */
function sign_of(first: number, of: (tile: number) => ArrayLike<number>): number[] {
    const four = [0, 1, 2, 3].map((i) => of(first + i));
    return Array.from({ length: SIGN * SIGN }, (_, at) => four[((at >> 4) & 1) + 2 * (at >> 9)]![((at >> 5) & 15) * TILE + (at & 15)]!);
}
const pixels_on = (on: Ground, winter?: Winter) => (tile: number): ArrayLike<number> => {
    const picture = land_picture(u8(tile), on, winter);
    assert.ok(picture && "pixels" in picture, `tile 0x${tile.toString(16)}`);
    return picture.pixels;
};
/** The places beside this one, also from corner to corner; undefined beyond the edge. */
const near = (at: number, corners: boolean): (number | undefined)[] => [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]].slice(0, corners ? 8 : 4).map(([right, down]) => {
    const [x, y] = [at % SIGN + right!, Math.floor(at / SIGN) + down!];
    return x >= 0 && y >= 0 && x < SIGN && y < SIGN ? y * SIGN + x : undefined;
});

test("the sign of a port in sand: the ground around its frame, with the frame's black line and without dots", () => {
    start_at_sea();
    go_to(place(...ARGIN as [number, number]), 1, 20);
    const sand = colours_of(SAND), sand_there = sign_of(0, () => sand), is_dark = (colour: number): boolean => [BLACK, BLUE, LIGHT_BLUE].includes(colour);
    for (const first of [PORT, SUPPLY_PORT]) {
        const game = sign_of(first, colours_of), shown = sign_of(first, pixels_on({ kind: Land.sand, trees: 0 }));
        const is_new = shown.map((colour, at) => colour !== game[at]), black = new Set<number>();
        shown.forEach((colour, at) => {
            const where = `sign 0x${first.toString(16)}, ${at % SIGN}, ${Math.floor(at / SIGN)}`, sides = near(at, false);
            if (is_new[at]) {
                assert.ok(is_dark(game[at]!), `${where}: the frame and what is in it stay`);
                assert.equal(colour, sand_there[at], `${where}: sand as beside the sign`);
            } else if (is_dark(colour) && sides.some((side) => side === undefined || is_new[side])) { // outside of the frame
                assert.equal(colour, BLACK, `${where}: no blue is left`);
                assert.ok(sides.some((side) => side !== undefined && !is_dark(shown[side]!) && !is_new[side]), `${where}: a line along the frame`);
                black.add(at);
            }
        });
        for (const at of black) {
            const piece = new Set([at]);
            for (const one of piece) {
                near(one, true).filter((next) => next !== undefined && !is_new[next] && shown[next] === BLACK).forEach((next) => piece.add(next!));
            }
            assert.ok(piece.size >= 4, `sign 0x${first.toString(16)}: a dot at ${at % SIGN}, ${Math.floor(at / SIGN)}`);
        }
        const count = is_new.filter(Boolean).length;
        assert.ok(count > 60 && count < 250 && black.size > 40, `sign 0x${first.toString(16)}: ${count} pixels of sand, ${black.size} of the line`);
        const middle = is_new.filter((_, at) => [at % SIGN, Math.floor(at / SIGN)].every((n) => n >= 6 && n < SIGN - 6));
        assert.ok(!middle.includes(true), "nothing inside of the frame changes");
    }
});

test("the sign of a port at the edge of the desert and in snow: around its frame lies the land as it is beside the sign", () => {
    start_at_sea();
    go_to(place(...ARGIN as [number, number]), 1, 20);
    const dry = { kind: Land.sand, trees: 0 }, SNOWS = [Snow.none, Snow.light, Snow.full, Snow.ice];
    for (const first of [PORT, SUPPLY_PORT]) {
        const game = sign_of(first, colours_of), is_ground = sign_of(first, pixels_on(dry)).map((colour, at) => colour !== game[at]); // sand is neither black nor blue
        for (const on of [IN_FOREST, IN_WARM_FOREST, ...[1, 2, 4, 5, 6, 8, 9, 10].map((trees) => ({ kind: Land.sand, trees }))] as Ground[]) {
            const seen = new Set<string>();
            for (const snow of SNOWS.filter((one) => one !== Snow.none || on.kind !== Land.forest)) {
                const beside = land_picture(u8(forest_of(on)), on, { snow })!, land = sign_of(0, () => ("pixels" in beside ? beside.pixels : colours_of(beside.tile))), shown = sign_of(first, pixels_on(on, { snow }));
                assert.deepEqual(shown, game.map((colour, at) => (is_ground[at] ? land[at] : colour)), `sign 0x${first.toString(16)}, land ${on.kind}, trees ${on.trees}, snow ${snow}`);
                seen.add(shown.join());
            }
            assert.equal(seen.size, on.kind === Land.forest ? 3 : 4, "each snow looks different");
        }
        for (const tile of [0, 1, 2, 3].map((i) => u8(first + i))) {
            assert.equal(land_picture(tile, IN_FOREST), undefined, "in the forest without snow as in the game");
            SNOWS.forEach((snow) => assert.equal(land_picture(tile, dry, { snow }), land_picture(tile, dry), "no snow on sand"));
        }
    }
});

test("on the view at sea the signs of ports in sand and in snow have these pictures, those in the forest stay", () => {
    start_at_sea();
    const all = Array.from({ length: PORTS.count }, (_, id) => port_ptr(u8(id))).map(({ x, y, name }) => ({ x, y, name: plainText(name) }));
    const at_edge = all.filter(({ x, y }) => new Set([0, 1, WIDTH, WIDTH + 1].map((offset) => ground(y * WIDTH + x + offset).kind)).size > 1);
    const in_sand = all.filter(({ x, y }) => [0, 1, WIDTH, WIDTH + 1].every((offset) => ground(y * WIDTH + x + offset).kind === Land.sand));
    const kinds = new Set<number>(), north = all.filter(({ name }) => ["Stockholm", "Riga", "Coppermine", "Copenhagen", "Juneau", "Istanbul", "Athens"].includes(name)); // the last two in the warm belt
    const snows = [Snow.none, Snow.light, Snow.full].map(() => 0);
    let [changed, same] = [0, 0];
    for (const [{ x, y }, month] of [...[...at_edge, ...in_sand, ...all.slice(0, 4), ...north].map((one) => [one, 7] as const), ...north.map((one) => [one, 1] as const)]) {
        const [off, on] = [false, true].map((is_on) => {
            start_at_sea();
            setOption("detailed_land", is_on);
            go_to({ x: u16(x), y: u16(y) }, month, 20);
            return screen.readCopy();
        }) as [Uint8Array, Uint8Array];
        for (const cell of cells.filter((one) => kind_of(tile_in(one)) === "port")) {
            const land = ground_in(cell), tile = tile_in(cell), [row, column] = [Math.floor(g.map_view_index / MAP_WIDTH) + Math.floor(cell / VIEW_TILES), g.map_view_index % MAP_WIDTH + cell % VIEW_TILES];
            const snow = snow_at(row, column), picture = land_picture(tile, land, { snow, grass: snow_on_grass_at(row, column) });
            assert.deepEqual(pixels_of(off, cell), colours_of(tile));
            assert.deepEqual(pixels_of(on, cell), picture && "pixels" in picture ? [...picture.pixels] : colours_of(tile));
            assert.equal(picture === undefined, land.kind === Land.forest && snow === Snow.none);
            snows[snow]! += land.kind === Land.forest ? 1 : 0;
            [changed, same] = picture ? [changed + 1, same] : [changed, same + 1];
            kinds.add(picture ? tile : 0);
        }
    }
    assert.ok(snows.every((count) => count >= 4), `tiles without, with a little and with much snow: ${snows.join()}`);
    assert.ok(at_edge.length > 0 && changed > 40 && same > 10 && kinds.size === 9, `${at_edge.length} at an edge; ${changed} tiles changed, ${same} the same, ${kinds.size - 1} of the 8 tiles`);
});

test("narrow water in the desert has banks of sand on the same sides as the game's river has its trees", () => {
    start_at_sea();
    go_to(place(...ARGIN as [number, number]), 1, 20);
    const BANKS = [Side.up + Side.down, Side.left + Side.right, Side.up + Side.left + Side.down, Side.up + Side.right + Side.down, Side.up + Side.left + Side.right, Side.left + Side.right + Side.down];
    /** The pixels in the middle of each side. */
    const middles = [[Side.left, 7 * TILE], [Side.right, 7 * TILE + 15], [Side.up, 7], [Side.down, 15 * TILE + 7]] as const;
    const is_blue = (colour: number): boolean => colour === BLACK || colour === 9 || colour === 12;
    for (const first of [0x42, 0x4A]) {
        BANKS.forEach((banks, i) => {
            const picture = land_picture(u8(first + i), { kind: Land.sand, trees: 0 });
            assert.ok(picture && "pixels" in picture);
            for (const [side, at] of middles) {
                assert.equal(is_blue(picture.pixels[at]!), (banks & side) === 0, `tile 0x${(first + i).toString(16)}, side ${side}`);
            }
            assert.ok(picture.pixels.filter(is_blue).length > 25 && picture.pixels.every((colour) => colour < 13 || colour === CREAM), "no green");
        });
    }
});

test("mountains stand in the sand without the black between the game's trees; their rocks are the game's", () => {
    const GRAY = 8, GREENS = [13, 14];
    for (let tile = 0x34; tile <= 0x3F; tile++) {
        const own = colours_of(tile), picture = land_picture(u8(tile), { kind: Land.sand, trees: 0 }), sand = colours_of(SAND);
        assert.ok(picture && "pixels" in picture);
        const { pixels } = picture, name = `tile 0x${tile.toString(16)}`;
        const beside = (at: number): number[] => Array.from({ length: 9 }, (_, i) => [(at >> 4) + Math.floor(i / 3) - 1, (at & 15) + i % 3 - 1] as const)
            .filter(([y, x]) => x >= 0 && x < TILE && y >= 0 && y < TILE).map(([y, x]) => y * TILE + x).filter((other) => other !== at);
        pixels.forEach((colour, at) => {
            assert.ok(!GREENS.includes(colour) && (colour !== GRAY || own[at] === GRAY), `${name}: pixel ${at}`);
            assert.ok(colour !== BLACK || beside(at).some((other) => pixels[other] !== sand[other]), `${name}: a black pixel alone in the sand, ${at}`);
        });
        assert.ok(pixels.filter((colour) => colour === GRAY).length >= 0.9 * own.filter((colour) => colour === GRAY).length, name);
    }
});

test("a coast between forest and sand has both, each with its own beach; ice and snow keep off the sand", () => {
    const COAST_BELOW = 0x0F, SAND_BELOW = 0x1F, [forest, sandy] = [colours_of(COAST_BELOW), colours_of(SAND_BELOW)];
    for (const [side, from, to] of [[Side.left, 0, 2], [Side.right, 14, 16]] as const) {
        for (const tile of [COAST_BELOW, SAND_BELOW]) {
            const picture = land_picture(u8(tile), { kind: Land.sand, trees: side }), winter = land_picture(u8(tile), { kind: Land.sand, trees: side }, { snow: Snow.full });
            assert.ok(picture && "pixels" in picture && winter && "pixels" in winter);
            picture.pixels.forEach((colour, at) => {
                const x = at & 15;
                if (x >= from && x < to && at >= 11 * TILE) {
                    assert.equal(colour, forest[at], `trees at side ${side}, pixel ${at}`);
                }
                if (side === Side.left ? x >= 8 : x < 8) {
                    assert.equal(colour, sandy[at], `sand, pixel ${at}`);
                    assert.equal(winter.pixels[at], sandy[at], `no snow, pixel ${at}`);
                }
            });
            assert.ok(winter.pixels.some((colour, at) => colour !== picture.pixels[at]), "snow on the trees");
        }
    }
    const RIVER = 0x4A, river = { kind: Land.sand, trees: 0 }, [open, frozen] = [land_picture(u8(RIVER), river), land_picture(u8(RIVER), river, { snow: Snow.full, narrow: true })];
    assert.ok(open && "pixels" in open && frozen && "pixels" in frozen);
    open.pixels.forEach((colour, at) => {
        const is_land = colour === GOLD || colour === CREAM;
        assert.ok(is_land ? frozen.pixels[at] === colour : colour === BLACK || frozen.pixels[at] !== colour, `pixel ${at}`);
    });
});

test("snow on the trees at the edge of the forest leaves the sand in front of them", () => {
    start_at_sea();
    go_to(place(...ARGIN as [number, number]), 1, 20);
    for (const trees of [1, 2, 4, 5, 6, 8, 9, 10]) {
        const on = { kind: Land.sand, trees }, picture = land_picture(FOREST, on, { snow: Snow.full }), summer = colours_of(looks_like(FOREST, on) as number);
        assert.ok(picture && "pixels" in picture);
        let white = 0;
        picture.pixels.forEach((colour, at) => {
            const [x, y] = [at & 15, at >> 4], far = [[Side.left, x], [Side.right, 15 - x], [Side.up, y], [Side.down, 15 - y]] as const;
            if (far.filter(([side]) => (trees & side) !== 0).every(([, distance]) => distance > 13)) { // the side or the corner without trees
                assert.equal(colour, summer[at], `trees ${trees}, pixel ${at}`);
            } else {
                white += colour === summer[at] ? 0 : 1;
            }
        });
        assert.ok(white > 20);
    }
});

test("only what has changed is drawn again, also in the desert", () => {
    start_at_sea();
    setOption("detailed_land", true);
    go_to(place(...DELTA as [number, number]), 5, 20);
    let drawn = 0;
    setGfxTrace(() => void drawn++);
    sea_draw_tiles();
    assert.equal(drawn, 0);
});

test("the map of a town stays: its tiles have the same numbers, but aren't land of the world", () => {
    const TOWN = 2, ALL_TILES = 0x100, SMALL_BYTES = 32;
    const [off, on] = [false, true].map((is_on) => {
        start_at_sea();
        setOption("detailed_land", is_on);
        go_to(place(...ARGIN as [number, number]), 5, 20);
        for (let i = 0; i < 24 * MAP_WIDTH; i++) {
            ram.wr8(u16(g.tile_map >>> 16), u16(g.tile_map + i), u8(Math.floor(i / MAP_WIDTH) * 24 + i % MAP_WIDTH)); // all numbers in the 24 x 24 tiles that are shown
        }
        withBuffer(ALL_TILES * SMALL_BYTES, (small_tiles) => {
            for (let i = 0; i < ALL_TILES * SMALL_BYTES; i++) {
                ds.wr8(u16(small_tiles + i), u8(Math.floor(i / SMALL_BYTES))); // each looks different
            }
            chart_draw_blocks(s16(12), s16(8), s16(0), s16(0), small_tiles, TOWN);
        });
        return screen.readCopy();
    }) as [Uint8Array, Uint8Array];
    const [left, top, side] = [96, GAME_Y + 8, 24 * SMALL], rows = Array.from({ length: side }, (_, row) => (top + row) * SCREEN_W + left);
    assert.ok(rows.every((at) => Buffer.compare(off.subarray(at, at + side), on.subarray(at, at + side)) === 0));
});
