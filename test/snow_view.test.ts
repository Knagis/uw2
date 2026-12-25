// Option `detailed_land`: only the picture of the land in the view at sea changes (decomp repo, docs/port/snow.md, "Checks").
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { go_to, place, start_at_sea } from "../scripts/sea-view.ts";
import { G, g } from "../src/game/gen/globals.ts";
import { FLEETS, SAVE_HEADER_SIZE, STATE_BASE } from "../src/game/gen/limits.ts";
import { C, CODE } from "../src/game/kl/gfx/code_segment.ts";
import { gfx_tilemap_draw_cached, gfx_tilemap_invalidate, MAP_WIDTH, shown_pictures, VIEW_TILES } from "../src/game/kl/gfx/tile.ts";
import { setGfxTrace, type Tile } from "../src/game/machine/gfx_trace.ts";
import { ram } from "../src/game/machine/mem.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { IN_FOREST, Land, Side } from "../src/game/main_exe/sea/land_kinds.ts";
import { kind_of, land_picture } from "../src/game/main_exe/sea/land_pictures.ts";
import { sea_draw_tiles } from "../src/game/main_exe/sea/sea_tiles.ts";
import { Snow } from "../src/game/main_exe/sea/snow.ts";
import { sea_block_blocked } from "../src/game/main_exe/world/local_route.ts";
import { idiv16, irem16, s16, u16, u32, u8 } from "../src/game/x86/int.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, STREET, toSea, toStreet } from "./live-walk.ts";
import { ground_in } from "./land_world.ts";
import { both, CELLS, colours_of, differences, memory, pixels_of, TILE, tile_in } from "./sea_pictures.ts";
import { TraceReplay, withoutPixels } from "./trace-replay.ts";

const SAIL_SOUTH = 0x5032, ENTER = 0x1C0D;
const BLACK = 0, BLUE = 9, LIGHT_BLUE = 12;
/** The game's own desert, with its coasts and the trees at its edges: on forest ground it has another picture. */
const is_sandy = (tile: number): boolean => (tile >= 0x19 && tile <= 0x20) || tile === 0x59 || (tile >= 0x69 && tile <= 0x70);
const BERGEN = [62.5, 3.8], OSLO = [62.5, 10.5], GENOA = [45.5, 9.5], RIGA = [58, 24], GREENLAND = [77, -60], ICE_AND_WATER = [70.3, -56], ORDOS = [41, 110], STOCKHOLM = [61, 17], CAPE_HORN = [-56.4, -80], INDIA = [15, 73], EDGE = [58, 15];
const PLACES = [BERGEN, OSLO, GENOA, RIGA, GREENLAND, ICE_AND_WATER, ORDOS, CAPE_HORN, STOCKHOLM] as [number, number][];

afterEach(() => {
    setGfxTrace(undefined);
    setOption("detailed_land", false);
});

/** At sea, where the tiles of the world are loaded. */
function with_tiles(): void {
    start_at_sea();
    go_to(place(...BERGEN as [number, number]), 7, 20);
}

/** Is there sea, ice, or the sign of a port in the forest without snow in this cell of the view, which now shows the picture with the option? These stay. */
const stays = (tile: u8, cell: number): boolean => kind_of(tile) === undefined || (kind_of(tile) === "port" && snow_shown(cell).snow === Snow.none && ground_in(cell).kind === Land.forest);

test("with the option, only cells with land that can have snow look different, and the memory is the same", () => {
    for (const at of PLACES) {
        for (const [month, day] of [[1, 20], [4, 15], [7, 20], [11, 25]] as const) {
            const { off, on, memories } = both(at, month, day), { cells, outside } = differences(off, on), where = `${at}, ${month}/${day}`;
            assert.equal(memories[0], memories[1], where);
            assert.equal(outside, 0, where);
            assert.deepEqual(cells.filter((cell) => stays(tile_in(cell), cell)), [], where);
            assert.ok(month !== (at === PLACES[7] ? 7 : 1) || cells.length > 100, `${where}: ${cells.length} cells with snow`);
        }
    }
    const { cells } = differences(both(INDIA as [number, number], 1, 20).off, both(INDIA as [number, number], 1, 20).on);
    assert.deepEqual(cells, [], "none in India");
});

test("water where a fleet can sail never freezes, and narrow water does", () => {
    const is_blue = (color: number): boolean => color === BLUE || color === LIGHT_BLUE;
    let narrow = 0;
    const open = [0, 0, 0, 0];
    for (const at of PLACES) {
        const is_south = at === PLACES[7], off = both(at, is_south ? 1 : 7, 20).on, { on } = both(at, is_south ? 7 : 1, 20); // in summer, in winter
        const free = new Set<number>(), index = s16(g.map_view_index);
        const [top, left] = [idiv16(index, MAP_WIDTH), irem16(index, MAP_WIDTH)];
        for (let row = -1; row < VIEW_TILES; row++) {
            for (let column = -1; column < VIEW_TILES; column++) {
                const [x, y] = [s16(g.window_x + left + column), s16(g.window_y + top + row)];
                if (sea_block_blocked(x, y) === 0) {
                    [[row, column], [row, column + 1], [row + 1, column], [row + 1, column + 1]].filter((cell) => cell.every((n) => n >= 0 && n < VIEW_TILES)).forEach(([r, c]) => free.add(r! * VIEW_TILES + c!));
                }
            }
        }
        for (let cell = 0; cell < CELLS; cell++) {
            const [before, after] = [pixels_of(off, cell), pixels_of(on, cell)];
            const changed = before.filter((color, i) => is_blue(color) && color !== after[i]).length;
            const tile = tile_in(cell);
            if (free.has(cell)) {
                assert.ok(kind_of(tile) === "mountain" || changed === 0 || shown_pictures.get(cell) >> 8 === Snow.ice, `${at}: cell ${cell}, tile 0x${tile.toString(16)}`);
            } else if (changed > 0 && (kind_of(tile) === "coast" || kind_of(tile) === "river")) {
                narrow++;
                const [row, column] = [Math.floor(cell / VIEW_TILES), cell % VIEW_TILES], line = Array.from({ length: TILE }, (_, i) => i);
                const sides = [[column > 0, cell - 1, line.map((i) => i * TILE)], [column < VIEW_TILES - 1, cell + 1, line.map((i) => i * TILE + 15)], [row > 0, cell - VIEW_TILES, line],
                    [row < VIEW_TILES - 1, cell + VIEW_TILES, line.map((i) => 15 * TILE + i)]] as const;
                sides.forEach(([is_there, beside, edge], side) => {
                    if (is_there && free.has(beside) && snow_shown(cell).snow === Snow.full) { // always frozen land has the game's tiles
                        open[side]!++;
                        const frozen = edge.filter((i) => is_blue(before[i]!) && before[i] !== after[i]).length;
                        assert.ok(frozen <= 1, `${at}: cell ${cell} ends in points, side ${side}`);
                    }
                });
            }
        }
    }
    assert.ok(narrow > 50, `${narrow} cells with ice on the water`);
    assert.ok(open.every((count) => count > 0), `ice beside open water on the left, right, above, below: ${open}`);
});

/** What lies on the land in this cell of the view, and on its mountain, from the key of the picture that it shows. */
const snow_shown = (cell: number): { snow: number; peak: number } => ({ snow: (shown_pictures.get(cell) >> 8) & 3, peak: (shown_pictures.get(cell) >> 10) & 3 });
const cells_with = (is_it: (tile: u8) => boolean): number[] => Array.from({ length: CELLS }, (_, cell) => cell).filter((cell) => is_it(tile_in(cell)));

test("a village has the same snow on its four tiles, a mountain more than the land below", () => {
    let halves = 0, white_peaks = 0;
    for (let day = 15; day < 31; day++) {
        both(ORDOS as [number, number], 11, day);
        const village = cells_with((tile) => kind_of(tile) === "village"), [first] = village.map((cell) => snow_shown(cell).snow);
        assert.equal(village.length, 4);
        assert.ok(village.every((cell) => snow_shown(cell).snow === first), `November ${day}`);
        const [left, right] = [village[0]! - 1, village[1]! + 1].map((cell) => snow_shown(cell).snow);
        halves += left === right ? 0 : 1;
        both(GENOA as [number, number], 4, day);
        white_peaks += cells_with((tile) => kind_of(tile) === "mountain").filter((cell) => snow_shown(cell).snow === Snow.none && snow_shown(cell).peak !== Snow.none).length;
    }
    assert.ok(halves > 0, "on some days the snow begins there");
    assert.ok(white_peaks > 50, `${white_peaks} white peaks above green land`);
});

test("the edge of the snow is uneven, and each part of the world has its own climate", () => {
    both(EDGE as [number, number], 12, 18);
    const forest = new Set(cells_with((tile) => kind_of(tile) === "land")), snow = (cell: number): number => snow_shown(cell).snow;
    const alone = [...forest].filter((cell) => {
        const beside = [cell - 1, cell + 1, cell - VIEW_TILES, cell + VIEW_TILES];
        return beside.every((other) => forest.has(other) && snow(other) !== snow(cell));
    });
    assert.ok(alone.length > 2, `${alone.length} tiles that differ from all beside them`);

    start_at_sea();
    setOption("detailed_land", true);
    const PART = 720, { x, y } = place(...OSLO as [number, number]), east = { x: u16(x + PART), y };
    const pictures = [OSLO, BERGEN].map((before) => {
        go_to(place(...before as [number, number]), 4, 25);
        const block = g.window_block;
        go_to(east, 4, 25);
        return { same_block: block === g.window_block, picture: screen.readCopy() };
    });
    assert.deepEqual(pictures.map(({ same_block }) => same_block), [true, false]);
    assert.deepEqual(differences(pictures[0]!.picture, pictures[1]!.picture).cells, [], "the same place of another part of the world was shown before");
});

test("at midnight, and when the player switches the option, only the cells that change are drawn; it's the same picture as if all were", () => {
    start_at_sea();
    setOption("detailed_land", true);
    go_to(place(...GENOA as [number, number]), 12, 10);
    let drawn = 0;
    const redrawn = (): number => {
        drawn = 0;
        setGfxTrace((op) => void (drawn += op.kind === "tile" ? 1 : 0));
        sea_draw_tiles();
        setGfxTrace(undefined);
        return drawn;
    };
    assert.equal(redrawn(), 0, "nothing has changed");
    let changed = 0;
    for (let day = 10; day < 31; day++) {
        g.date.day = u8(day);
        const count = redrawn(), step_by_step = screen.readCopy();
        assert.ok(count < CELLS / 2, `${count} cells on one day`);
        changed += count;
        go_to(place(...GENOA as [number, number]), 12, day + 1);
        assert.deepEqual(differences(step_by_step, screen.readCopy()).cells, [], `December ${day + 1}`); // beside it, the date has changed
    }
    assert.ok(changed > 20, `${changed} cells in three weeks`);
    const { off, on } = both(GENOA as [number, number], 1, 20); // the option is on
    const cells = differences(off, on).cells.length;
    setOption("detailed_land", false);
    assert.ok(redrawn() >= cells, "switched off");
    assert.deepEqual(differences(off, screen.readCopy()), { cells: [], outside: 0 });
    setOption("detailed_land", true);
    assert.ok(redrawn() >= cells, "and on");
    assert.deepEqual(differences(on, screen.readCopy()), { cells: [], outside: 0 });
});

test("the pictures have only the colours of the game's tiles, so they get dark at night", () => {
    with_tiles();
    const TILES_OF_LAND = Array.from({ length: 0x80 }, (_, tile) => u8(tile)).filter((tile) => kind_of(tile) !== undefined && !is_sandy(tile));
    for (const tile of TILES_OF_LAND) {
        assert.equal(land_picture(tile, IN_FOREST, { snow: Snow.none }), undefined);
        for (const snow of [Snow.light, Snow.full, Snow.ice]) {
            for (const winter of [{ snow }, { snow, peak: Snow.full }, { snow, peak: Snow.light }, { snow, narrow: true, open: Side.left + Side.down }]) {
                const picture = land_picture(tile, IN_FOREST, winter)!;
                assert.equal(picture, land_picture(tile, IN_FOREST, { ...winter }), "kept");
                const own = kind_of(tile) === "port" ? colours_of(tile) : []; // a sign has colours of its own
                assert.ok(!("pixels" in picture) || picture.pixels.every((color, i) => color === BLACK || color >= 8 || color === own[i]), `tile 0x${tile.toString(16)}`);
            }
        }
    }
    for (const [tile, ice] of [[0x01, 0x11], [0x08, 0x18], [0x09, 0x11], [0x49, 0x51], [0x4A, 0x52]] as const) {
        const picture = land_picture(tile, IN_FOREST, { snow: Snow.ice })!;
        assert.equal("tile" in picture && picture.tile, ice, `the game's ice in place of tile 0x${tile.toString(16)}`);
    }
    for (const tile of [0x00, 0x11, 0x40, 0x51, 0x60]) {
        assert.equal(kind_of(u8(tile)), undefined, `sea, ice and desert stay: 0x${tile.toString(16)}`);
    }
});

test("on a mountain, the rocks and the forest around them have snow of their own", () => {
    with_tiles();
    const [seg, planes] = [u16(g.map_tiles >>> 16), [0, 1, 2, 3]];
    const pixel = (tile: number, i: number): number => planes.reduce((color, plane) => color | (((ram.rd8(seg, u16(tile * 0x80 + plane * 0x20 + (i >> 3))) >> (7 - (i & 7))) & 1) << plane), 0);
    const changed = (tile: number, snow: Snow, peak: Snow): number[] => {
        const picture = land_picture(u8(tile), IN_FOREST, { snow, peak })!;
        assert.ok("pixels" in picture);
        return [...picture.pixels].flatMap((color, i) => (color !== pixel(tile, i) ? [i] : []));
    };
    for (let tile = 0x34; tile <= 0x3F; tile++) {
        const [forest, rocks] = [changed(tile, Snow.full, Snow.none), changed(tile, Snow.none, Snow.full)];
        assert.ok((rocks.length > 0 || tile === 0x36 || tile === 0x37) && !rocks.some((i) => forest.includes(i)), `tile 0x${tile.toString(16)}: ${forest.length} pixels of the forest, ${rocks.length} of the rocks`);
        assert.ok(tile !== 0x36 || 10 * forest.filter((i) => i >= 6 * TILE).length > 8 * forest.length, "the forest in 0x36 is at the foot of the mountain");
    }
});

test("no two pictures have the same key", () => {
    with_tiles();
    const keys = new Map<number, object>();
    for (let tile = 0; tile < 0x80; tile++) {
        for (const snow of [Snow.none, Snow.light, Snow.full, Snow.ice]) {
            const winters = kind_of(u8(tile)) === "mountain" ? [Snow.none, Snow.light, Snow.full, Snow.ice].map((peak) => ({ snow, peak })) :
                [{ snow }, ...(snow >= Snow.full ? Array.from({ length: 16 }, (_, open) => ({ snow, narrow: true, open })) : [])];
            for (const winter of winters) {
                const picture = land_picture(u8(tile), IN_FOREST, winter);
                if (picture) {
                    assert.ok(picture.key !== 0 && (keys.get(picture.key) ?? picture) === picture);
                    assert.ok(!keys.has(picture.key), `tile 0x${tile.toString(16)}, ${JSON.stringify(winter)}`);
                    keys.set(picture.key, picture);
                }
            }
        }
    }
    assert.ok(keys.size > 500);
});

test("tile 0xFF isn't drawn after gfx_tilemap_invalidate, as in the original, also where another picture was", () => {
    start_at_sea();
    const map_seg = u16(g.tile_map >>> 16), tiles_seg = u16(g.map_tiles >>> 16), at = u16(g.tile_map), [first] = [ram.rd8(map_seg, at)];
    gfx_tilemap_invalidate();
    gfx_tilemap_draw_cached(map_seg, at, tiles_seg, u8(0), () => ({ key: u32(1), pixels: new Uint8Array(TILE * TILE).fill(15) }));
    const before = screen.readCopy();
    ram.wr8(map_seg, at, 0xFF);
    gfx_tilemap_invalidate();
    gfx_tilemap_draw_cached(map_seg, at, tiles_seg, u8(0));
    ram.wr8(map_seg, at, first!);
    assert.deepEqual(pixels_of(screen.readCopy(), 0), pixels_of(before, 0));
    assert.equal(shown_pictures.get(1), 0);
});

/** The hero's fleet of the game in the first slot is there, on this day at noon. */
function moved(file: Uint8Array, [latitude, longitude]: readonly number[], month: number, day: number): Uint8Array {
    const changed = Uint8Array.from(file), at = (address: number): number => SAVE_HEADER_SIZE + address - STATE_BASE;
    const { x, y } = place(latitude!, longitude!);
    const words = (...values: number[]): number[] => values.flatMap((value) => [value & 0xFF, value >> 8]);
    changed.set(words(x, y), at(FLEETS.base));
    changed.set(words(x - 12), at(G.view_x));
    changed.set(words(y - 12), at(G.view_y));
    changed.set([month - 1, day - 1, 36], at(G.resume_date) + 1);
    return changed;
}

test("a voyage of some days with the option: at each moment the same memory, random numbers and what will be saved, and the trace explains the snow", () => {
    const saves = moved(gameAtSea(), BERGEN, 1, 18), DAYS = 8;
    const voyage = (is_on: boolean): { memories: string[]; picture: Uint8Array; tiles: number[]; snow: number; end: string } => {
        const player = toSea(toStreet(new Player()), STREET + 1000), { game } = liveGame(player, saves);
        const memories: string[] = [];
        let replay: TraceReplay | undefined, day = -1, days = 0, snow = 0;
        game.onResumable = (from) => {
            if (from !== "sea") {
                return;
            }
            memories.push(memory());
            assert.equal(replay?.difference(), undefined);
            const next = replay = new TraceReplay();
            setGfxTrace((op) => {
                snow += op.kind === "tile" && (op as Tile).pixels ? 1 : 0;
                withoutPixels(op).forEach(next.draw);
            });
            if (day !== g.date.day) {
                [day, days] = [g.date.day, days + 1];
            }
            if (days > DAYS) {
                throw new Enough();
            }
        };
        player.plan({ at: STREET + 12_000, input: { key: SAIL_SOUTH } });
        setTextShown(({ source }) => { // somebody comes along with a story, which waits for a key after each text
            if (source?.kind === "story") {
                player.plan({ at: player.real + 2000, input: { key: ENTER } });
            }
        });
        setOption("detailed_land", is_on);
        assert.throws(() => game.start(), Enough);
        setOption("detailed_land", false);
        setGfxTrace(undefined);
        setTextShown(undefined);
        return { memories, picture: screen.readCopy(), tiles: Array.from({ length: CELLS }, (_, cell) => tile_in(cell)), snow, end: `${g.date.month}/${g.date.day}, ${g.hero_fleet.x}, ${g.hero_fleet.y}` };
    };
    const [off, on] = [voyage(false), voyage(true)];
    assert.equal(off.end, on.end);
    assert.ok(off.memories.length > 50, `${off.memories.length} moments`);
    assert.deepEqual(on.memories, off.memories);
    assert.equal(off.snow, 0);
    assert.ok(on.snow > 300, `${on.snow} snowy tiles drawn`);
    const { cells, outside } = differences(off.picture, on.picture);
    assert.equal(outside, 0);
    assert.deepEqual(cells.filter((cell) => stays(u8(off.tiles[cell]!), cell)), []);
});
