// Option `map_scroll`: the port map and the close-up of the chart move with the arrows. What they show is compared with the same maps without the option, which
// are compared with the original (decomp repo: tools/port/tests/maps.py).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { ID_NONE } from "../src/game/gen/limits.ts";
import { host } from "../src/game/machine/host.ts";
import { ds, ram } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { dac, GAME_Y, screen, SCREEN_W } from "../src/game/machine/vga.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { game_init_runtime_state } from "../src/game/main_exe/core/newgame.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { town_load_entrances, town_load_map } from "../src/game/main_exe/port/town.ts";
import { chart_command, item_use_treasure_map, type MapScene, port_map_view } from "../src/game/main_exe/sea/map_views.ts";
import { sea_load_fleet_sprites } from "../src/game/main_exe/sea/side_panels.ts";
import { worldmap_build_window, worldmap_load_part } from "../src/game/main_exe/sea/world_map.ts";
import { startGame } from "./game-state.ts";
import { Enough, liveGame, STREET, toStreet } from "./live-walk.ts";
import { Player as LivePlayer } from "./live-player.ts";
import { Player } from "./typist.ts";

const ENTER = 0x1C0D, ESC = 0x011B, SPACE = 0x3920, F3 = 0x3D00;
const UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00;
/** The number pad with NumLock, which the game always switches on. */
const PAD = { up: 0x4838, down: 0x5032, left: 0x4B34, right: 0x4D36 } as const;

afterEach(() => {
    setOption("chart_far_south", false);
    setOption("map_scroll", false);
    setOption("any_key_lost", false);
    setFocusChanged(undefined);
    setSceneShown(undefined);
});

interface Picture {
    readonly pixels: Uint8Array;
    readonly palette: Uint8Array;
}
const picture = (): Picture => ({ pixels: screen.readCopy(), palette: dac.readCopy() });
/** Only yes or no: a list of 300,000 pixels helps nobody. */
const same = (a: Picture | undefined, b: Picture | undefined): boolean =>
    a !== undefined && b !== undefined && Buffer.from(a.pixels).equals(b.pixels) && Buffer.from(a.palette).equals(b.palette);

type Place = readonly [column: number, row: number];
interface Seen {
    /** The places of the maps, in order. */
    readonly places: Place[];
    readonly scenes: MapScene[];
    /** What was on the screen when the player pressed each key, with its colours. */
    readonly pictures: Picture[];
    /** The cells that the frame of the overview was on. */
    readonly frames: number[];
    /** Keys that the game took. */
    readonly taken: number;
}

/** Presses the keys one after another, each when the game has waited for a while, and looks at the screen before each. */
function watch(keys: readonly number[], run: () => void): Seen {
    const seen = { places: [] as Place[], scenes: [] as MapScene[], pictures: [] as Picture[], frames: [] as number[] };
    const player = new class extends Player {
        public override key(ah: number): number {
            const key = super.key(ah);
            if (ah === 1 && key !== 0) {
                seen.pictures.push(picture());
            }
            return key;
        }
    }(keys);
    host.attach(player);
    setSceneShown((scene) => {
        if (scene.scene === "port_map" || scene.scene === "chart" || scene.scene === "treasure_map") {
            seen.scenes.push(scene);
            seen.places.push([scene.left / 24, scene.top / 24]);
        }
    });
    setFocusChanged((focus) => focus && seen.frames.push(focus.item));
    run();
    return { ...seen, taken: player.taken };
}

/** `run` with the maps as in the original. Only, no key gets lost. */
function original<T>(run: () => T): T {
    setOption("map_scroll", false);
    setOption("any_key_lost", true);
    const result = run();
    setOption("any_key_lost", false);
    setOption("map_scroll", true);
    return result;
}

/** Lisbon, as after the start of the program. */
function begin(): void {
    startGame();
    g.options &= ~1; // no animations
    game_set_hero_record_ptrs();
    game_init_runtime_state();
    g.cur_port = g.prev_port = 0;
    town_load_entrances();
    town_load_map();
    setOption("map_scroll", true);
}
beforeEach(begin);

// ------------------------------------------------------------ the town
/** The hero stands where the map shows the blocks from this one on. */
function stand_at([column, row]: Place): void {
    Object.assign(g, { town_view_x: 24 * column + 14, town_view_y: 24 * row + 14, town_player_x: 10, town_player_y: 10 });
}

test("the port map moves by a quarter of the screen and stops at the edges of the town", () => {
    stand_at([1, 1]);
    const keys = [RIGHT, RIGHT, RIGHT, DOWN, DOWN, DOWN, LEFT, UP, PAD.right, PAD.down, PAD.left, PAD.up, SPACE];
    const { places, taken } = watch(keys, port_map_view);
    assert.deepEqual(places, [[1, 1], [1.5, 1], [2, 1], [2, 1.5], [2, 2], [1.5, 2], [1.5, 1.5], [2, 1.5], [2, 2], [1.5, 2], [1.5, 1.5]]);
    assert.equal(taken, keys.length, "every key was used once, also those that did nothing");

    const corner = watch([LEFT, LEFT, LEFT, UP, UP, UP, SPACE], port_map_view);
    assert.deepEqual(corner.places, [[1, 1], [0.5, 1], [0, 1], [0, 0.5], [0, 0]]);
});

test("a part of the town looks the same whether the map has been moved there or the hero stands there, with the names of its buildings", () => {
    stand_at([0, 0]);
    const [across, back, down] = [Array(4).fill(RIGHT), Array(4).fill(LEFT), [DOWN, DOWN]] as [number[], number[], number[]];
    const tour = [...across, ...down, ...back, ...down, ...across, ENTER];
    const { pictures, places } = watch(tour, port_map_view);
    assert.equal(pictures.length, tour.length);
    const whole = places.map((place, i) => ({ place, picture: pictures[i] })).filter(({ place }) => place.every(Number.isInteger));
    assert.equal(new Set(whole.map(({ place }) => String(place))).size, 9, "everywhere");
    for (const { place, picture: moved } of whole) {
        stand_at(place);
        assert.ok(same(moved, original(() => watch([ENTER], port_map_view)).pictures[0]), `${place}`);
    }
});

test("between two blocks the port map is put together from what is seen at both", () => {
    const tiles = (pixels: Uint8Array, left: number, top: number): number[] => { // 12 x 12 tiles of 8 x 8 pixels; without the names, which move along
        const colors: number[] = [];
        for (let y = 0; y < 96; y++) {
            const from = (GAME_Y + 8 + 8 * top + y) * SCREEN_W + 96 + 8 * left;
            colors.push(...pixels.subarray(from, from + 96));
        }
        return colors;
    };
    for (let i = 0; i < 12; i++) {
        g.building_entrances.e(i).x = g.building_entrances.e(i).y = 200; // nowhere
    }
    stand_at([1, 1]);
    const { pictures } = watch([RIGHT, DOWN, ENTER], port_map_view);
    const [first, right, below] = pictures.map(({ pixels }) => pixels) as [Uint8Array, Uint8Array, Uint8Array];
    for (let x = 0; x < 36; x += 12) {
        for (let y = 0; y < 48; y += 12) {
            assert.deepEqual(tiles(right, x, y), tiles(first, x + 12, y));
            if (y < 36) {
                assert.deepEqual(tiles(below, x, y), tiles(first, x + 12, y + 12));
            }
        }
    }
    assert.notDeepEqual(right, first);
});

test("without the option an arrow closes the port map like any other key", () => {
    for (const key of [RIGHT, PAD.up, ESC, ENTER]) {
        stand_at([1, 1]);
        assert.deepEqual(original(() => watch([key], port_map_view)).places, [[1, 1]]);
    }
});

/** Names of the globals, by address. */
const GLOBALS = Object.entries(G).filter(([, at]) => typeof at === "number").sort(([, a], [, b]) => a - b);

/** What is different after two ways to spend the first minute of the game: globals, addresses in other memory, the picture. What is left on the stack doesn't count. */
function differences(one: () => void, other: () => void): string[] {
    const MEMORY = 0xA0000, STACK = 0xC800; // the stack is the end of DGROUP
    const data = ds.number * 16;
    const name = (at: number): string => {
        const offset = at - data;
        return offset < 0 || offset > 0xFFFF ? `memory ${at.toString(16)}` : offset >= STACK ? "" : GLOBALS.findLast(([, start]) => start <= offset)?.[0] ?? "?";
    };
    const [first, second] = [one, other].map((run) => {
        begin();
        run();
        return { memory: ram.readCopy(0, MEMORY), shown: picture() };
    }) as [{ memory: Uint8Array; shown: Picture }, { memory: Uint8Array; shown: Picture }];
    const found = new Set<string>();
    first.memory.forEach((byte, at) => byte !== second.memory[at] && found.add(name(at)));
    found.delete("");
    return [...found, ...(same(first.shown, second.shown) ? [] : ["the picture"])];
}

test("after the port map everything is as if it had never been moved", () => {
    const visit = (keys: readonly number[]) => () => {
        stand_at([1, 1]);
        watch(keys, port_map_view);
    };
    const different = differences(() => original(visit([ENTER])), visit([RIGHT, DOWN, UP, UP, LEFT, ENTER]));
    assert.deepEqual(different.filter((name) => name !== "text_x" && name !== "text_y"), [], "only where the last name ended, which nobody needs");
    assert.deepEqual([g.clip_x0, g.clip_y0, g.clip_x1, g.clip_y1], [0, 0, 639, 399]);
});

// ------------------------------------------------------------ the world
const COLUMNS = 90, SHIFT = 30;
const frame_at = ([column, row]: Place): number => row * COLUMNS + (column + SHIFT) % COLUMNS;

/** The hero knows only these blocks of the world, or all. */
function knows(...blocks: Place[] | ["all"]): void {
    for (let row = 0; row < 45; row++) {
        for (let i = 0; i < 12; i++) {
            g.set_explored_grid(row, i, blocks[0] === "all" ? (i < 11 ? 0xFF : 0xC0) : 0); // column 90 and the rest are never known
        }
    }
    for (const block of blocks) {
        if (block !== "all") {
            const [column, row] = block;
            g.set_explored_grid(row, column >> 3, g.explored_grid(row, column >> 3) | 0x80 >> (column & 7));
        }
    }
}

/** The frame of the overview begins at this block. */
function sail_to([column, row]: Place): void {
    g.hero_fleet.x = 24 * column;
    g.hero_fleet.y = 24 * row;
}

/** One corner of the map on the screen: 24 x 24 tiles of 8 x 8 pixels. */
function corner(pixels: Uint8Array, right: 0 | 1, down: 0 | 1): number[] {
    const colors: number[] = [];
    for (let y = 0; y < 192; y++) {
        const from = (GAME_Y + 8 + 192 * down + y) * SCREEN_W + 96 + 192 * right;
        colors.push(...pixels.subarray(from, from + 192));
    }
    return colors;
}
const COVERED = 9;

test("the map of a place in the chart moves around the world, and the frame in the overview goes along", () => {
    knows("all");
    sail_to([88, 20]);
    const { places, frames, scenes } = watch([ENTER, RIGHT, RIGHT, PAD.right, DOWN, ENTER, ESC], chart_command);
    assert.deepEqual(places, [[88, 20], [89, 20], [0, 20], [1, 20], [1, 21]]);
    assert.ok(scenes.every(({ known }) => known.every(Boolean)), "also at the last column, where the original's chart takes the right half for unknown before it opens");
    assert.deepEqual(frames, [frame_at([88, 20]), frame_at([1, 21])]);

    sail_to([1, 20]);
    assert.deepEqual(watch([ENTER, LEFT, LEFT, LEFT, SPACE, ESC], chart_command).places, [[1, 20], [0, 20], [89, 20], [88, 20]]);
});

test("in the far north and south the map stays", () => {
    knows("all");
    sail_to([10, 1]);
    const north = watch([ENTER, UP, UP, PAD.up, RIGHT, ENTER, ESC], chart_command);
    assert.deepEqual(north.places, [[10, 1], [10, 0], [11, 0]]);
    assert.equal(north.taken, 7);
    sail_to([10, 42]);
    assert.deepEqual(watch([ENTER, DOWN, DOWN, PAD.down, LEFT, ENTER, ESC], chart_command).places, [[10, 42], [10, 43], [9, 43]]);
});

test("where the fleet is in the far south, the map begins half outside of the world, as in the original, and the first arrow brings it back", () => {
    knows("all");
    for (const [key, column] of [[RIGHT, 21], [DOWN, 20], [UP, 20]] as const) {
        sail_to([20, 44]);
        const { places, frames } = watch([ENTER, key, ENTER, ESC], chart_command);
        assert.deepEqual([places, frames], [[[20, 44], [column, 43]], [frame_at([20, 44]), frame_at([column, 43])]]);
    }
});

test("with the option the map begins inside of the world there, also where the original hangs", () => {
    setOption("chart_far_south", true);
    knows("all");
    for (const column of [20, 45]) { // with the fleet in column 45, the original looks for a part of the world that its file doesn't have
        sail_to([column, 44]);
        assert.deepEqual(watch([ENTER, ENTER, ESC], chart_command).places, [[column, 43]]);
        sail_to([column, 43]);
        assert.deepEqual(watch([ENTER, ENTER, ESC], chart_command).places, [[column, 43]]);
    }
});

test("a place looks the same whether the map has been moved there or the player has pointed at it", () => {
    // two of the blocks are known at some of them, four at others; the parts of the world that are loaded one at a time meet at 30, 60 and 90
    knows([28, 14], [29, 14], [30, 14], [30, 15], [31, 15], [88, 14], [89, 14], [89, 15], [0, 14], [0, 15], [1, 15]);
    for (const [from, key, steps] of [[[28, 14], RIGHT, 3], [[87, 14], RIGHT, 4], [[29, 15], UP, 2], [[1, 14], LEFT, 3]] as [Place, number, number][]) {
        sail_to(from);
        const { pictures, places } = watch([ENTER, ...new Array<number>(steps).fill(key), ENTER, ESC], chart_command);
        assert.equal(places.length, steps + 1);
        places.forEach((place, i) => {
            sail_to(place);
            const pointed = original(() => watch([ENTER, ENTER, ESC], chart_command));
            assert.deepEqual(pointed.places, [place]);
            assert.ok(same(pictures[i + 1], pointed.pictures[1]), `${place}`);
        });
    }
});

test("what the hero doesn't know stays covered, also where nothing is known", () => {
    knows([50, 20]);
    sail_to([50, 20]);
    const { pictures, scenes, frames } = watch([ENTER, RIGHT, DOWN, LEFT, UP, LEFT, ENTER, ENTER, ENTER, ESC], chart_command);
    assert.deepEqual(scenes.map(({ known }) => known), [
        [true, false, false, false], [false, false, false, false], [false, false, false, false], [false, false, false, false], [true, false, false, false],
        [false, true, false, false], [false, true, false, false],
    ]);
    scenes.slice(0, 6).forEach(({ known }, i) => {
        known.forEach((is_known, n) => {
            const colors = new Set(corner(pictures[i + 1]!.pixels, (n & 1) as 0 | 1, (n >> 1) as 0 | 1));
            assert.equal(colors.size === 1 && colors.has(COVERED), !is_known, `picture ${i}, block ${n}`);
        });
    });
    assert.deepEqual(frames, [50, 49, 49].map((column) => frame_at([column, 20])));
});

/**
 * What the player's own way through the chart changes: every look at the keyboard takes a random number while he points at a place; where the frame is; how many files
 * have been opened.
 */
const OWN_WAY = ["rand_state", "menu_cursor", "ls11_fd"];
const others = (names: readonly string[]): string[] => names.filter((name) => !OWN_WAY.includes(name));

test("after the chart everything is as if the player had pointed at the last place, in a port", () => {
    const visit = (...keys: readonly number[]) => () => {
        knows("all");
        sail_to([29, 19]);
        watch(keys, chart_command);
        sail_to([0, 0]);
    };
    const pointed = (): void => original(visit(ENTER, ENTER, RIGHT, RIGHT, DOWN, ENTER, ENTER, ESC));
    assert.deepEqual(others(differences(pointed, visit(ENTER, RIGHT, RIGHT, DOWN, ENTER, ESC))), []);
});

test("at sea the part of the world around the fleet is there again", () => {
    const WINDOW = 20 * 30 + 10;
    const visit = (keys: readonly number[]) => () => {
        knows("all");
        sail_to([29, 20]);
        g.cur_port = ID_NONE;
        g.map_part = 0;
        g.window_block = WINDOW;
        worldmap_load_part();
        sea_load_fleet_sprites();
        worldmap_build_window(WINDOW);
        watch(keys, chart_command);
    };
    const still = (): void => original(visit([ENTER, ENTER, ESC]));
    for (const way of [[RIGHT, RIGHT, LEFT, LEFT], [RIGHT, RIGHT, RIGHT], new Array<number>(45).fill(LEFT)]) { // the last one to the third part of the world
        assert.deepEqual(others(differences(still, visit([ENTER, ...way, ENTER, ESC]))), []);
    }
    assert.equal(g.map_part, 0);
});

test("treasure maps don't move", () => {
    assert.equal(watch([RIGHT, RIGHT, RIGHT, RIGHT], () => item_use_treasure_map(80)).places.length, 1);
});

// ------------------------------------------------------------ in the live game
test("in the game: quick keys all count, and a held arrow comes as the keyboard repeats it", () => {
    const player = toStreet(new LivePlayer());
    const at = (ms: number): number => STREET + 1000 + ms;
    player.plan({ at: at(0), input: { key: F3 } }, { at: at(500), input: { key: UP } }, { at: at(1000), input: { key: ENTER } }); // Port Map is the last item
    player.plan({ at: at(1200), input: { key: ENTER } }); // before the map is there: doesn't count
    player.plan(...[LEFT, LEFT, UP, UP, DOWN, DOWN].map((key) => ({ at: at(3000), input: { key } }))); // all at once
    player.hold(RIGHT, at(4000), at(4510)); // pressed, and repeated once
    player.plan({ at: at(5000), input: { key: LEFT } }, { at: at(5500), input: { key: ESC } });
    const { game } = liveGame(player);
    const maps: string[] = [];
    let towns = 0;
    setSceneShown((scene) => {
        if (scene.scene === "port_map") {
            maps.push(`${scene.left / 12} ${scene.top / 12}`);
            towns = 0;
        } else if (scene.scene === "town") {
            towns++;
        }
    });
    player.onPublish = () => {
        if (player.real > at(7000)) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    assert.deepEqual(maps, ["2 4", "1 4", "0 4", "0 3", "0 2", "0 3", "0 4", "1 4", "2 4", "1 4"]);
    assert.ok(towns > 3, "back in the street");
});
