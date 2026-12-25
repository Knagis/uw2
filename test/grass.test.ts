// Option `detailed_land`: grassland beside the forests, on the view at sea and on the paper maps (decomp repo, docs/port/grass.md, "As built").
import assert from "node:assert/strict";
import { afterEach, before, test } from "node:test";
import { go_to, place, start_at_sea } from "../scripts/sea-view.ts";
import { HEIGHT, WIDTH } from "../scripts/world.ts";
import { g } from "../src/game/gen/globals.ts";
import { DISCOVERIES, PORTS } from "../src/game/gen/limits.ts";
import { type CellPicture, MAP_WIDTH, VIEW_TILES } from "../src/game/kl/gfx/tile.ts";
import { setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import { discovery_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { type Grass, grass_colour, is_grass, reaches, snow_on_grass } from "../src/game/main_exe/sea/grass.ts";
import { type Ground, ground_at, IN_FOREST, Land, Side } from "../src/game/main_exe/sea/land_kinds.ts";
import { kind_of, land_picture, type Winter } from "../src/game/main_exe/sea/land_pictures.ts";
import { GrassSnow, Snow, snow_in, snow_on_grass_in } from "../src/game/main_exe/sea/snow.ts";
import { window_left } from "../src/game/main_exe/world/local_route.ts";
import { s16, u16, u8 } from "../src/game/x86/int.ts";
import {
    cells, changed_cells, forest_of, FOREST, ground, ground_in, ground_on, is_land, is_water, latitude_of, load_tiles, longitude_of, looks_like, map_at, MAP_TILES, SAND, small, SMALL, tiles, WARM_FOREST, where,
} from "./land_world.ts";
import { both, colours_of, differences, pixels_of, TILE, tile_in } from "./sea_pictures.ts";

const BLACK = 0, GRAY = 8, BLUE = 9, BROWN = 10, GOLD = 11, LIGHT_BLUE = 12, DARK_GREEN = 13, GREEN = 14, WHITE = 15;
const GRASSES = [Land.steppe, Land.dry, Land.meadow] as const, KINDS = [Land.forest, Land.sand, ...GRASSES] as const;
const COASTS = [1, 2, 3, 4, 5, 6, 7, 8], SAND_COASTS = 0x18;
/** The sides on which trees or greener land can follow. */
const FITTING = [Side.left, Side.right, Side.up, Side.down, Side.left + Side.up, Side.right + Side.up, Side.left + Side.down, Side.right + Side.down];

afterEach(() => {
    setGfxTrace(undefined);
    setOption("detailed_land", false);
});
before(load_tiles);

/** At sea, where the game's tiles are loaded. */
function with_tiles(): void {
    start_at_sea();
    go_to(place(50, -10), 7, 20);
}
const pixels_on = (tile: number, on: Ground, winter?: Winter, is_paper = false): ArrayLike<number> => {
    const picture = land_picture(u8(tile), on, winter, is_paper);
    return picture && "pixels" in picture ? picture.pixels : colours_of(picture?.tile ?? tile);
};
const count = (pixels: ArrayLike<number>, ...colours: number[]): number => Array.from(pixels).filter((colour) => colours.includes(colour)).length;

/** Land from which the open sea is at most 12 tiles away, as a player sees it: water in which a square of 6 x 6 tiles fits. */
function near_sea(): Uint8Array {
    const SQUARE = 6, FAR = 12, squares = new Uint16Array(tiles.length), row = new Uint8Array(tiles.length), near = new Uint8Array(tiles.length);
    for (let at = WIDTH + 1; at < tiles.length; at++) {
        squares[at] = tiles[at]! <= 0x20 ? 1 + Math.min(squares[at - 1]!, squares[at - WIDTH]!, squares[at - WIDTH - 1]!) : 0;
        if (squares[at]! >= SQUARE) {
            row.fill(1, at - SQUARE + 1 - FAR, at + FAR + 1);
        }
    }
    row.forEach((is_near, at) => {
        for (let down = 1 - SQUARE - FAR; is_near === 1 && down <= FAR; down++) {
            near[Math.min(Math.max(at + down * WIDTH, 0), tiles.length - 1)] = 1;
        }
    });
    return near;
}

test("what grows on the coasts: so many percent of the land that a player sees", () => {
    // south, north, west, east; percent of steppe, dry grass and meadow, from and to
    const coasts: readonly (readonly [string, readonly number[], readonly number[]])[] = [
        ["England and Scotland", [49.5, 62, -7, 3], [0, 0, 0, 0, 35, 60]], ["northern France", [46, 51, -6, 4], [0, 0, 0, 0, 30, 60]], ["the North Sea to Denmark", [51, 57, 4, 12], [0, 0, 0, 0, 38, 52]],
        ["Italy", [37, 45, 8, 18], [0, 0, 0, 0, 30, 60]], ["the north of the Black Sea", [45, 48, 31, 40], [76, 92, 0, 0, 0, 8]], ["Senegal", [13, 16, -19, -14], [0, 0, 58, 82, 0, 0]],
        ["East Africa", [-12, 3, 37, 46], [0, 0, 50, 85, 0, 0]], ["the Cape", [-33, -28, 18, 28], [0, 0, 58, 82, 0, 0]], ["India's Gujarat and Coromandel", [12, 24, 77.6, 87], [0, 0, 35, 80, 0, 0]],
        ["northern Australia", [-18, -7, 126, 146], [0, 0, 50, 85, 0, 0]], ["New Zealand", [-46, -30, 163, 180], [0, 0, 0, 0, 20, 55]], ["New England", [35, 44, -80, -62], [0, 0, 0, 0, 18, 32]],
        ["Japan", [30, 46, 128, 147], [0, 0, 0, 0, 10, 35]], ["the River Plate and Uruguay", [-41, -32, -68, -58], [0, 5, 0, 0, 65, 95]], ["Patagonia's east", [-52, -43, -75, -66], [60, 100, 0, 0, 0, 10]],
        ["north-eastern Brazil", [-20, -8, -50, -40], [0, 0, 60, 98, 0, 0]], ["Iceland", [59, 67, -26, -12], [0, 0, 0, 0, 98, 100]], ["Novaya Zemlya and Taymyr", [74, 82, 45, 110], [0, 0, 0, 0, 97, 100]],
        // forest as in the game
        ["Norway", [60, 69, 3, 14], [0, 0, 0, 0, 0, 0]], ["the Gulf of Guinea", [4, 7, -12, 9], [0, 0, 0, 0, 0, 0]], ["the Congo", [-7, 4, 8, 16], [0, 0, 0, 3, 0, 0]], ["Borneo and Sumatra", [-6, 8, 95, 119], [0, 0, 0, 0, 0, 0]],
        ["New Guinea", [-7, 1, 129, 150], [0, 0, 0, 0, 0, 0]], ["Siam and Vietnam", [8, 21, 98, 110], [0, 0, 0, 0, 0, 5]], ["the mouth of the Amazon", [-4, 2, -62, -50], [0, 0, 0, 3, 0, 0]], ["Kamchatka", [51, 60, 154, 163], [0, 0, 0, 0, 0, 0]],
        ["Labrador", [46, 54, -78, -58], [0, 0, 0, 0, 0, 6]],
    ];
    const near = near_sea(), land = Array.from(tiles.keys()).filter((at) => near[at] === 1 && is_land(at));
    for (const [name, [south, north, west, east], limits] of coasts) {
        const there = land.filter((at) => latitude_of(at) >= south! && latitude_of(at) <= north! && longitude_of(at) >= west! && longitude_of(at) <= east!);
        assert.ok(there.length > 150, `${name}: ${there.length} tiles`);
        GRASSES.forEach((kind, i) => {
            const share = 100 * there.filter((at) => ground(at).kind === kind).length / there.length;
            assert.ok(share >= limits[2 * i]! && share <= limits[2 * i + 1]!, `${name}: ${share.toFixed(1)} % of kind ${kind}`);
        });
    }
});

test("grass and forest in patches, with uneven edges: no single tiles, and no long straight lines", () => {
    const seen = new Uint8Array(tiles.length), sizes: number[] = [], small_pieces: string[] = [];
    tiles.forEach((_, at) => {
        if (seen[at] === 1 || !is_land(at) || !is_grass(ground(at).kind)) {
            return;
        }
        const { kind } = ground(at), piece = new Set([at]);
        let is_alone = true;
        for (const one of piece) {
            seen[one] = 1;
            for (const next of [one - 1, one + 1, one - WIDTH, one + WIDTH].filter((other) => is_land(other))) {
                if (ground(next).kind === kind) {
                    piece.add(next);
                } else {
                    is_alone = false;
                }
            }
        }
        if (!is_alone) { // an island may be small
            sizes.push(piece.size);
            small_pieces.push(...(piece.size < 8 ? [where(at)] : []));
        }
    });
    sizes.sort((a, b) => a - b);
    const median = sizes[sizes.length >> 1]!;
    assert.ok(small_pieces.length < 5, small_pieces.join("; "));
    assert.ok(sizes.length > 200 && median > 30 && median < 150, `${sizes.length} pieces, half of them smaller than ${median}`);

    const lengths: number[] = [];
    for (const [along, across] of [[1, WIDTH], [1, -WIDTH], [WIDTH, 1], [WIDTH, -1]] as const) {
        const is_edge = (at: number): boolean => is_land(at) && is_land(at + across) && is_grass(ground(at).kind) && ground(at + across).kind === Land.forest;
        for (let at = WIDTH; at < tiles.length - WIDTH; at++) {
            if (is_edge(at) && !is_edge(at - along)) {
                let length = 1;
                while (is_edge(at + length * along)) {
                    length++;
                }
                lengths.push(length);
            }
        }
    }
    const long = lengths.filter((length) => length > 5).length;
    assert.ok(lengths.length > 10_000 && Math.max(...lengths) <= 14 && long < 0.01 * lengths.length, `${lengths.length} pieces, longest ${Math.max(...lengths)}, ${long} longer than 5`);
});

test("rivers in grassland run between trees, but not in the tundra; short inlets have none, because they would stand alone", () => {
    const TUNDRA = 74, NORTH = 50, SHORTEST = 5, seen = new Set<number>();
    const water = (at: number): boolean => is_water(tiles[at]!), is_thin = (at: number): boolean => water(at) && ![0, 1, WIDTH, WIDTH + 1].some((to) => [0, 1, WIDTH, WIDTH + 1].every((from) => water(at + to - from)));
    let [wooded, bare_north, inlets, wooded_inlets] = [0, 0, 0, 0];
    for (let first = 3 * WIDTH; first < tiles.length - 3 * WIDTH; first++) {
        if (seen.has(first) || !is_thin(first)) {
            continue;
        }
        const river = new Set([first]); // a gap of one tile, where it is wider, doesn't count
        for (const one of river) {
            seen.add(one);
            Array.from({ length: 25 }, (_, i) => one + (Math.floor(i / 5) - 2) * WIDTH + i % 5 - 2).filter(is_thin).forEach((near) => river.add(near));
        }
        for (const at of river) {
            const beside = [at - 1, at + 1, at - WIDTH, at + WIDTH].filter(is_land).map((one) => ground(one).kind), { kind } = ground(at);
            if (!beside.some(is_grass) || beside.includes(Land.sand)) {
                continue;
            }
            if (latitude_of(at) > TUNDRA) {
                assert.equal(kind, Land.meadow, where(at));
            } else if (river.size >= SHORTEST) {
                [wooded, bare_north] = kind === Land.forest ? [wooded + 1, bare_north] : [wooded, bare_north + 1];
                assert.ok(kind === Land.forest || Math.abs(latitude_of(at)) > NORTH, `a river of ${river.size} tiles without trees at ${where(at)}`);
            } else {
                [inlets, wooded_inlets] = [inlets + 1, wooded_inlets + (kind === Land.forest ? 1 : 0)];
            }
        }
    }
    assert.ok(wooded > 200 && bare_north > 20, `${wooded} tiles of rivers with trees, ${bare_north} without`);
    assert.ok(inlets > 50 && wooded_inlets < 0.05 * inlets, `${wooded_inlets} of ${inlets} tiles of inlets have trees`);
});

/** The four tiles of each port and of each village. */
const places = (): { x: number; y: number }[] => [...Array.from({ length: PORTS.count }, (_, id) => port_ptr(u8(id))), ...Array.from({ length: DISCOVERIES.count }, (_, id) => discovery_ptr(u8(id)))].map(({ x, y }) => ({ x, y }));
const four_of = ({ x, y }: { x: number; y: number }): number[] => [0, 1, WIDTH, WIDTH + 1].map((offset) => y * WIDTH + x + offset);

test("nothing gives away an unknown port or an unseen village: they have the picture of any land on this ground", () => {
    with_tiles();
    const found = new Map<Land, number>();
    let at_edge = 0;
    for (const one of places()) {
        const four = four_of(one), around = Array.from({ length: 16 }, (_, i) => four[0]! + (Math.floor(i / 4) - 1) * WIDTH + i % 4 - 1);
        for (const at of four) {
            const on = ground(at);
            for (const tile of [WARM_FOREST, FOREST, SAND]) { // what the game puts there
                for (const [winter, is_paper] of [[undefined, false], [undefined, true], [{ snow: Snow.light, grass: GrassSnow.half }, false], [{ snow: Snow.full, grass: GrassSnow.deep }, false]] as const) {
                    const same = on.kind !== Land.forest ? looks_like(SAND, on, winter, is_paper) : tile === SAND ? looks_like(forest_of(on), on, winter, is_paper) : looks_like(tile, on, winter, is_paper);
                    assert.equal(looks_like(tile, on, winter, is_paper), same, where(at));
                }
            }
            found.set(on.kind, (found.get(on.kind) ?? 0) + 1);
        }
        const kinds = around.filter((at) => is_land(at) || four.includes(at)).map((at) => ground(at).kind);
        const beside = around.filter((at) => is_land(at) && !four.includes(at)).map((at) => ground(at).kind);
        at_edge += new Set(kinds).size > 1 ? 1 : 0;
        assert.ok(beside.length === 0 || four.some((at) => beside.includes(ground(at).kind)), `the land of its own at ${where(four[0]!)}`);
    }
    assert.ok(KINDS.every((kind) => found.get(kind)! > 8), `${[...found].join("; ")}; ${at_edge} at an edge`);
});

/** The view with this place in the middle, and which cells its four tiles are in. */
function view_of({ x, y }: { x: number; y: number }, month: number, knows_all: boolean): { picture: Uint8Array; four: number[] } {
    start_at_sea(knows_all);
    setOption("detailed_land", true);
    go_to({ x: u16(x), y: u16(y) }, month, 20);
    const first = (y - g.window_y - Math.floor(g.map_view_index / MAP_WIDTH)) * VIEW_TILES + x - window_left() - g.map_view_index % MAP_WIDTH;
    return { picture: screen.readCopy(), four: [0, 1, VIEW_TILES, VIEW_TILES + 1].map((offset) => first + offset) };
}

test("on the view and on the closer map an unknown port or an unseen village in grass looks like the grass beside it; known ones have their signs and houses", () => {
    start_at_sea();
    const inside = places().filter((one) => {
        const [first, ...others] = [...four_of(one), four_of(one)[0]! - 1].map(ground);
        return is_grass(first!.kind) && is_land(four_of(one)[0]! - 1) && [first!, ...others].every(({ kind, trees, greener }) => kind === first!.kind && trees === 0 && !greener);
    });
    const kinds = new Set(inside.map((one) => ground(four_of(one)[0]!).kind)), chosen = GRASSES.flatMap((kind) => inside.filter((one) => ground(four_of(one)[0]!).kind === kind).slice(0, 5));
    assert.ok(kinds.size === 3 && chosen.length > 9, `${inside.length} places, ${kinds.size} kinds`);
    for (const one of chosen) {
        const name = where(one.y * WIDTH + one.x), grass = Array.from(pixels_on(FOREST, ground(four_of(one)[0]!)));
        const unknown = view_of(one, 7, false), known = view_of(one, 7, true);
        for (const cell of [...unknown.four, unknown.four[0]! - 1]) {
            assert.deepEqual(pixels_of(unknown.picture, cell), grass, `unknown: ${name}`);
        }
        assert.ok(known.four.every((cell) => pixels_of(known.picture, cell).some((colour, i) => colour !== grass[i])), `known: ${name}`);
        const map = map_at([latitude_of(one.y * WIDTH), longitude_of(one.x)], true, undefined, false), first = (one.y - map.scene.top) * MAP_TILES + (one.x - map.scene.left + WIDTH) % WIDTH;
        const paper = small(pixels_on(FOREST, ground(four_of(one)[0]!), undefined, true));
        for (const cell of [first, first + 1, first + MAP_TILES, first + MAP_TILES + 1, first - 1]) {
            assert.deepEqual(map.pixels[cell], paper, `unknown on the map: ${name}`);
        }
    }
});

const ENGLAND = [51, 0], PLATE = [-37, -62], AZOV = [46, 34], SENEGAL = [14.5, -17], ADELAIDE = [-31, 137], MARMARA = [41, 28], ICELAND = [63, -22];
const PLACES = [ENGLAND, PLATE, AZOV, SENEGAL, ADELAIDE, MARMARA, ICELAND] as [number, number][];

test("on the view at sea only the land changes, summer and winter, and the memory is the same", () => {
    const shown = new Set<Land>();
    for (const at of PLACES) {
        for (const month of [1, 4, 7]) {
            const { off, on, memories } = both(at, month, 20), { cells: changed, outside } = differences(off, on);
            assert.equal(memories[0], memories[1], `${at}`);
            assert.equal(outside, 0, `${at}`);
            assert.ok(changed.length > 60, `${at}: ${changed.length} cells`);
            for (const cell of changed) {
                assert.ok(kind_of(tile_in(cell)) !== undefined && (month !== 7 || ground_in(cell).kind !== Land.forest), `${at}: cell ${cell}`);
            }
            for (const cell of cells.filter((one) => kind_of(tile_in(one)) !== undefined && is_grass(ground_in(one).kind))) {
                assert.ok(changed.includes(cell), `${at}: cell ${cell}`);
                shown.add(ground_in(cell).kind);
            }
        }
    }
    assert.equal(shown.size, 3);
});

test("the closer world map shows the grass with signs of its own, lighter than the forest and other than sand", () => {
    const shown = new Map<Land, number[]>();
    let palette: Uint8Array = new Uint8Array();
    for (const at of PLACES) {
        const [off, on] = [map_at(at, false), map_at(at, true)], changed = changed_cells(off, on);
        assert.equal(on.memory, off.memory, `${at}`);
        assert.ok(changed.length > 60, `${at}: ${changed.length} tiles`);
        for (const cell of changed) {
            assert.notEqual(ground_on(on, cell).kind, Land.forest, `${at}: cell ${cell}`);
            assert.ok(on.pixels[cell]!.every((colour) => colour >= 8), `${at}: colours of the chart`);
        }
        ({ palette } = on);
        on.pixels.forEach((pixels, cell) => {
            const land = ground_on(on, cell), tile = tiles[((on.scene.top + Math.floor(cell / MAP_TILES)) * WIDTH) + (on.scene.left + cell % MAP_TILES) % WIDTH]!;
            if (kind_of(u8(tile)) === "land" && land.trees === 0 && !land.greener && !shown.has(land.kind)) {
                shown.set(land.kind, pixels);
            }
        });
    }
    const light = (pixels: readonly number[]): number => pixels.reduce((sum, colour) => sum + palette[3 * colour]! + palette[3 * colour + 1]! + palette[3 * colour + 2]!, 0) / pixels.length;
    const forest = light(shown.get(Land.forest)!);
    assert.equal(new Set([...shown.values(), small(colours_of(SAND))].map((pixels) => pixels.join())).size, 5, "each looks different");
    assert.ok(GRASSES.every((kind) => light(shown.get(kind)!) > 1.2 * forest), `forest ${forest}, grass ${GRASSES.map((kind) => light(shown.get(kind)!))}`);
    assert.ok(GRASSES.every((kind) => shown.get(kind)!.filter((colour) => palette[3 * colour]! < 20).length < SMALL * SMALL / 5), "few dark pixels");
});

test("the coast of grass is the game's coast of sand, with grass behind a narrow beach", () => {
    with_tiles();
    const is_blue = (colour: number): boolean => colour === BLUE || colour === LIGHT_BLUE;
    for (const kind of GRASSES) {
        for (const coast of COASTS) {
            const sandy = colours_of(SAND_COASTS + coast), at = (x: number, y: number): number => sandy[y * TILE + x]!;
            const beside_water = (i: number): boolean => Array.from({ length: 9 }, (_, n) => [(i & 15) + n % 3 - 1, (i >> 4) + Math.floor(n / 3) - 1] as const)
                .some(([x, y]) => x >= 0 && y >= 0 && x < TILE && y < TILE && is_blue(at(x, y)));
            for (const own of [coast, coast + 8, coast + SAND_COASTS]) { // the coasts of both forests and that of sand
                const pixels = Array.from(pixels_on(own, { kind, trees: 0 }));
                let [grass, beach] = [0, 0];
                pixels.forEach((colour, i) => {
                    const is_land_here = sandy[i] === GOLD || sandy[i] === WHITE;
                    assert.equal(colour, is_land_here && !beside_water(i) ? grass_colour(kind, i & 15, i >> 4, false) : sandy[i], `kind ${kind}, coast ${own}, pixel ${i}`);
                    [grass, beach] = !is_land_here ? [grass, beach] : beside_water(i) ? [grass, beach + 1] : [grass + 1, beach];
                });
                assert.ok(beach > 10 && beach < 70, `coast ${own}: ${beach} pixels of beach, ${grass} of grass`);
            }
        }
    }
});

test("at the edge of the forest stand the trees of the game's edge of the sand", () => {
    with_tiles();
    const sand = colours_of(SAND), EDGES = [5, 4, 6, 1, 2, 9, 8, 10]; // the sides with trees of the tiles 0x69 to 0x70
    for (const kind of GRASSES) {
        EDGES.forEach((trees, i) => {
            const edge = colours_of(0x69 + i), pixels = Array.from(pixels_on(FOREST, { kind, trees }));
            const grass = pixels.filter((colour, at) => colour === grass_colour(kind, at & 15, at >> 4, false)).length;
            const kept = pixels.filter((colour, at) => colour === edge[at] && colour !== sand[at]).length, trees_there = edge.filter((colour) => ![GOLD, WHITE].includes(colour)).length;
            assert.ok(kept > 0.85 * trees_there && kept > 15, `trees ${trees}: ${kept} of ${trees_there}`);
            assert.ok(grass > 60, `trees ${trees}: ${grass} pixels of grass`);
        });
    }
});

test("where two kinds of open land meet, the greener one comes over the edge and gets thinner", () => {
    with_tiles();
    const line = Array.from({ length: TILE }, (_, i) => i);
    for (const sides of FITTING) {
        const has = (side: number): boolean => (sides & side) !== 0;
        /** 0 at the edge or the corner where the greener land is, up to 15 or 30. */
        const distance = (x: number, y: number): number => (has(Side.left) ? x : has(Side.right) ? 15 - x : 0) + (has(Side.up) ? y : has(Side.down) ? 15 - y : 0);
        const by_distance = new Map<number, boolean[]>();
        line.forEach((y) => line.forEach((x) => by_distance.set(distance(x, y), [...by_distance.get(distance(x, y)) ?? [], reaches(sides, x, y)])));
        const [near, far] = [FITTING.indexOf(sides) < 4 ? 0 : 12, FITTING.indexOf(sides) < 4 ? 8 : 21];
        for (const [away, reached] of by_distance) {
            const part = reached.filter(Boolean).length / reached.length;
            assert.ok(away > near || part === 1, `sides ${sides}, ${away} pixels away: ${part}`);
            assert.ok(away < far || part === 0, `sides ${sides}, ${away} pixels away: ${part}`);
        }
        for (const [i, kind] of KINDS.entries()) {
            for (const greener of KINDS.slice(i + 1).filter(() => kind !== Land.forest)) {
                const pixels = pixels_on(FOREST, { kind, trees: 0, greener: { kind: greener, sides } }), barer = pixels_on(FOREST, { kind, trees: 0 }), all = pixels_on(FOREST, { kind: greener, trees: 0 });
                assert.ok(Array.from(pixels).every((colour, at) => colour === (reaches(sides, at & 15, at >> 4) ? all : barer)[at]), `kinds ${kind} and ${greener}, sides ${sides}`);
            }
        }
    }
});

test("snow on grass: from white specks to an even white, sooner than on the trees and never before there is some there; none on sand beside it", () => {
    with_tiles();
    const levels = [GrassSnow.none, GrassSnow.sparse, GrassSnow.half, GrassSnow.deep];
    for (const kind of GRASSES) {
        const summer = Array.from(pixels_on(FOREST, { kind, trees: 0 })), white = levels.map((grass) => {
            const pixels = Array.from(pixels_on(FOREST, { kind, trees: 0 }, { snow: Snow.light, grass }));
            assert.ok(grass === GrassSnow.deep || pixels.every((colour, at) => colour === summer[at] || colour === WHITE));
            assert.ok(pixels.every((colour, at) => colour === snow_on_grass(u8(summer[at]!), at & 15, at >> 4, grass)));
            return count(pixels, WHITE);
        });
        assert.ok(white[1]! > white[0]! + 40 && white[2]! > white[1]! + 60 && white[3]! > 235 && white[3]! < 254, `kind ${kind}: ${white} white pixels`);
    }
    // the same climate on the same day
    for (let january = -80; january < 80; january += 3) {
        const climate = { january: s16(january), july: s16(300) };
        for (let season = 0; season < 256; season += 5) {
            const [trees, grass] = [snow_in(climate, u8(season)), snow_on_grass_in(climate, u8(season))];
            assert.equal(trees === Snow.none, grass === GrassSnow.none);
            assert.ok(trees < Snow.full || grass === GrassSnow.deep);
            const with_own = snow_on_grass_in({ ...climate, own: s16(12) }, u8(season)), warmer = { january: s16(january + 6), july: s16(306) };
            assert.equal(with_own, snow_on_grass_in(warmer, u8(season)), "the own deviation of a tile counts half");
        }
    }
    const beside_steppe = { kind: Land.sand, trees: 0, greener: { kind: Land.steppe, sides: Side.up } }, sand = colours_of(SAND);
    const winter = pixels_on(FOREST, beside_steppe, { snow: Snow.full, grass: GrassSnow.deep });
    sand.forEach((colour, at) => assert.ok(reaches(Side.up, at & 15, at >> 4) ? [WHITE, GRAY, GREEN, DARK_GREEN].includes(winter[at]!) : winter[at] === colour, `pixel ${at}`));
});

test("on the view in January, the grass that comes over the edge of the sand is white, and the sand isn't", () => {
    const { on } = both([46, 60], 1, 20), sand = colours_of(SAND);
    const mixed = cells.filter((cell) => {
        const { kind, trees, greener } = ground_in(cell);
        return kind_of(tile_in(cell)) === "land" && kind === Land.sand && trees === 0 && greener !== undefined;
    });
    assert.ok(mixed.length > 5, `${mixed.length} cells`);
    for (const cell of mixed) {
        const { sides } = ground_in(cell).greener!, pixels = Array.from(pixels_of(on, cell)), over = pixels.filter((_, i) => reaches(sides, i & 15, i >> 4));
        assert.ok(count(over, WHITE, GRAY) > 0.9 * over.length, `cell ${cell}: ${count(over, WHITE, GRAY)} of ${over.length}`);
        assert.ok(pixels.every((colour, i) => reaches(sides, i & 15, i >> 4) || colour === sand[i]), `cell ${cell}: sand`);
    }
});

test("villages and mountains stand in the grass: their houses and rocks are the game's, and the roofs get snow", () => {
    with_tiles();
    for (const kind of GRASSES) {
        for (const tile of [0x7C, 0x7D, 0x7E, 0x7F]) {
            const own = colours_of(tile), summer = pixels_on(tile, { kind, trees: 0 }), winter = pixels_on(tile, { kind, trees: 0 }, { snow: Snow.full, grass: GrassSnow.deep });
            const in_forest = pixels_on(tile, IN_FOREST, { snow: Snow.full });
            own.forEach((colour, at) => {
                const is_meadow = colour === GREEN || colour === DARK_GREEN;
                assert.equal(summer[at], is_meadow ? grass_colour(kind, at & 15, at >> 4, false) : colour, `tile 0x${tile.toString(16)}, pixel ${at}`);
                assert.ok(is_meadow || colour === BROWN || winter[at] === in_forest[at], `snow on tile 0x${tile.toString(16)}, pixel ${at}`);
            });
        }
        for (let tile = 0x34; tile <= 0x3F; tile++) {
            const own = colours_of(tile), summer = pixels_on(tile, { kind, trees: 0 }), on_sand = pixels_on(tile, { kind: Land.sand, trees: 0 }), sand = colours_of(SAND);
            own.forEach((_, at) => assert.equal(summer[at], on_sand[at] === sand[at] && on_sand[at] !== own[at] ? grass_colour(kind, at & 15, at >> 4, false) : summer[at], `tile 0x${tile.toString(16)}, pixel ${at}`));
            assert.ok(count(summer, GRAY) >= 0.9 * count(own, GRAY) && count(summer, BLACK) <= count(own, BLACK));
        }
    }
});

test("the pictures have only colours of the game's tiles, and each has a key of its own, also on paper", () => {
    with_tiles();
    const keys = new Map<number, CellPicture>(), paper = new Map<number, CellPicture>();
    const TILES = [0x02, 0x09, 0x20, 0x35, 0x3C, 0x41, 0x44, FOREST, SAND, 0x74, 0x7D];
    const grounds: Ground[] = GRASSES.flatMap((kind) => [0, ...FITTING].flatMap((trees) => [
        { kind, trees }, { kind, trees, is_warm: true }, ...KINDS.filter((other) => other > kind).flatMap((other) => [Side.left, Side.up + Side.right].map((sides) => ({ kind, trees, greener: { kind: other, sides } }))),
    ]));
    const winters: Winter[] = [{ snow: Snow.none }, { snow: Snow.none, grass: GrassSnow.sparse }, { snow: Snow.light, grass: GrassSnow.half }, { snow: Snow.full, grass: GrassSnow.deep }, { snow: Snow.full, grass: GrassSnow.deep, peak: Snow.full }];
    for (const tile of TILES) {
        const own = kind_of(u8(tile)) === "port" ? colours_of(tile) : [];
        for (const on of grounds) {
            for (const winter of winters.filter(({ peak }) => peak === undefined || kind_of(u8(tile)) === "mountain")) {
                const picture = land_picture(u8(tile), on, winter)!;
                assert.ok(picture && !keys.has(picture.key), `tile 0x${tile.toString(16)} on ${JSON.stringify(on)} with ${JSON.stringify(winter)}`);
                keys.set(picture.key, picture);
                assert.ok("pixels" in picture && picture.pixels.every((colour, i) => colour === BLACK || colour >= 8 || colour === own[i]));
                assert.equal(land_picture(u8(tile), on, winter), picture, "made once");
            }
            const on_paper = land_picture(u8(tile), on, undefined, true)!;
            assert.ok(!paper.has(on_paper.key));
            paper.set(on_paper.key, on_paper);
            assert.notEqual(on_paper, land_picture(u8(tile), on));
        }
    }
    assert.ok(keys.size > 4500, `${keys.size}`);
    const inks = (kind: Grass): Set<number> => new Set(Array.from({ length: TILE * TILE }, (_, i) => grass_colour(kind, i & 15, i >> 4, true)));
    assert.ok(GRASSES.every((kind) => [...inks(kind)].every((colour) => colour >= 8 && colour < 16)));
});

test("the land is whole: every tile of the world has a kind, and the world is round", () => {
    const counts = KINDS.map(() => 0);
    tiles.forEach((_, at) => void counts[ground(at).kind]!++);
    assert.ok(counts.every((n) => n > 40_000), counts.join());
    // which land is greener, and on which sides, for every tile that has open land
    for (let at = WIDTH; at < tiles.length - WIDTH; at++) {
        const { kind, trees, greener } = ground(at), column = at % WIDTH;
        if (kind !== Land.forest && column > 0 && column < WIDTH - 1) {
            const beside = [[Side.left, at - 1], [Side.right, at + 1], [Side.up, at - WIDTH], [Side.down, at + WIDTH]].map(([side, other]) => ({ side: side!, there: ground(other!).kind }));
            const sides_with = (one: Land): number => beside.reduce((sum, { side, there }) => sum + (there === one ? side : 0), 0), greenest = Math.max(...beside.map(({ there }) => there)) as Land;
            assert.equal(trees, sides_with(Land.forest), where(at));
            assert.deepEqual(greener, greenest > kind ? { kind: greenest, sides: sides_with(greenest) } : undefined, where(at));
        }
    }
    for (let y = 0; y < HEIGHT; y += 7) {
        assert.deepEqual(ground(y * WIDTH), ground_beyond(y), `row ${y}`);
    }
});
/** The land right of the last column: that of the first. */
const ground_beyond = (y: number): Ground => ground_at(s16(WIDTH), s16(y));
