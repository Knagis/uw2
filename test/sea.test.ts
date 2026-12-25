// The view at sea: its description as a scene, what is known about everything that is drawn, and the keys that the original doesn't have.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { type DrawContext, gfxContext, type DrawOp, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ram } from "../src/game/machine/mem.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { sea_view_recentre } from "../src/game/main_exe/sea/chart.ts";
import { sea_enter } from "../src/game/main_exe/sea/enter.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import type { SeaScene } from "../src/game/main_exe/sea/sea_scene.ts";
import { sea_view_redraw } from "../src/game/main_exe/sea/sea_view.ts";
import { sea_draw_side_panel } from "../src/game/main_exe/sea/side_panels.ts";
import { FleetFlag } from "../src/game/main_exe/world/fleets.ts";
import { ui_set_default_bar_colors } from "../src/game/main_exe/ui/bars.ts";
import type { u16 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";
import { loadGolden } from "./golden.ts";
import { playGolden } from "./play-golden.ts";

const VIEW = { x: 96, y: 48, size: 24 * 16 };
const AMSTERDAM = [222, 232] as const, OPEN_SEA = [60, 320] as const, INDIES = [1700, 400] as const;
const STORM = 1, FOG = 3;

beforeEach(() => {
    startGame();
    let reads = 0;
    host.attach({ key: () => 0, sound: () => 0, io: () => (reads++ & 1 ? 8 : 0) }); // nobody at the keyboard, and all waiting is over at once
    ui_set_default_bar_colors();
    newgame_init();
});
afterEach(() => {
    setSceneShown(undefined);
    setGfxTrace(undefined);
    setOption("panel_power_tacking", false);
    setOption("crew_split_rounding", false);
});

/** The scenes that the game shows while `run` runs. */
function scenesOf(run: () => void): SeaScene[] {
    const scenes: SeaScene[] = [];
    setSceneShown((scene) => void (scene.scene === "sea" && scenes.push(scene)));
    run();
    setSceneShown(undefined);
    return scenes;
}

/** The hero goes to sea at this place, in the middle of the day, and nobody else is there. */
function goToSea([x, y]: readonly [number, number], weather = 0): SeaScene[] {
    Object.assign(g.hero_fleet, { x, y, heading: 2, flags: FleetFlag.active });
    for (let id = 1; id < 70; id++) {
        g.fleets(id).flags = 0;
    }
    g.time_tick = 30;
    g.weather = weather;
    sea_view_recentre();
    return scenesOf(sea_enter);
}

/** Fleets all around, with every heading, with sails and oars, in front of and behind each other. */
function fleetsAround(): void {
    for (let id = 1; id < 60; id++) {
        const fleet = g.fleets(id);
        const ship = id % 100;
        Object.assign(fleet, { x: g.view_x + (id * 7) % 24, y: g.view_y + (id * 5) % 24, heading: id % 9, flags: FleetFlag.active });
        fleet.ships(0).ship = ship;
        g.ships(ship).flags = id % 3 === 0 ? 0x10 : 0;
    }
}

/** A picture of the view made only from the scene and the pictures of tiles and ships, as an HD renderer would do it. */
function paint(scene: SeaScene): Uint8Array {
    const pixels = new Uint8Array(VIEW.size * VIEW.size);
    const set = (g.map_tiles >>> 16) as u16;
    const planeBit = (off: number, x: number): number => (ram.rd8(set, off + (x >> 3)) >> (7 - (x & 7))) & 1;
    for (let i = 0; i < pixels.length; i++) {
        const [x, y] = [i % VIEW.size, Math.floor(i / VIEW.size)];
        const tile = scene.tiles[(y >> 4) * 24 + (x >> 4)]! * 0x80 + (y & 15) * 2;
        pixels[i] = [0, 1, 2, 3].reduce((color, plane) => color | planeBit(tile + plane * 32, x & 15) << plane, 0);
    }
    const poses = ["north", "east", "south", "west"];
    for (const fleet of scene.fleets) {
        const picture = (fleet.is_hero ? 0 : 16) + (fleet.has_sails ? 8 : 0) + 2 * poses.indexOf(fleet.pose) + fleet.step;
        for (let y = 0; y < 32; y++) {
            for (let x = 0; x < 32; x++) {
                const at = ((fleet.row - scene.view.row) * 16 + y) * VIEW.size + (fleet.column - scene.view.column) * 16 + x;
                const words = 0x4000 + picture * 0x200 + y * 16 + (x >> 4) * 8;
                const old = planeBit(words, x & 15) ? pixels[at]! : 0;
                pixels[at] = old | [0, 1, 2].reduce((color, plane) => color | planeBit(words + 2 + 2 * plane, x & 15) << plane, 0);
            }
        }
    }
    return pixels;
}

/** Is the picture on the screen the one that can be made from the scene? */
function check(scene: SeaScene, where: string): void {
    const at = paint(scene).findIndex((color, i) => color !== screen.get(VIEW.x + (i % VIEW.size), VIEW.y + Math.floor(i / VIEW.size)));
    assert.equal(at, -1, `${where}: another colour at ${at % VIEW.size}, ${Math.floor(at / VIEW.size)} of the view`);
}

test("a picture made from the scene alone is the original picture", () => {
    let fleets = 0;
    for (const [place, weather] of [[AMSTERDAM, 0], [OPEN_SEA, STORM], [INDIES, FOG], [INDIES, 2]] as const) {
        const [first, ...more] = goToSea(place, weather);
        assert.deepEqual(more, []);
        check(first!, `at ${place.join()}, at once`);
        assert.deepEqual(first!.fleets, []);
        fleetsAround();
        for (let i = 0; i < 4; i++) {
            g.time_tick++;
            g.hero_fleet.x++;
            g.view_x++;
            const [scene] = scenesOf(sea_view_redraw);
            check(scene!, `at ${place.join()}, tick ${i}`);
            fleets += scene!.fleets.length;
        }
    }
    assert.ok(fleets > 100, `only ${fleets} fleets seen`);
});

test("what the scene says about the place, the weather, the light and the fleets", () => {
    goToSea(OPEN_SEA);
    Object.assign(g.fleets(33), { x: 65, y: 318, heading: 5, flags: FleetFlag.active });
    g.fleets(33).ships(0).ship = 9;
    g.ships(9).flags = 0x10;
    const [scene] = scenesOf(sea_view_redraw);
    const { region, weather, light, time_tick, view, fleets, tile_set } = scene!;
    assert.deepEqual({ region, weather, light, time_tick, view }, { region: 4 * 30, weather: "ordinary", light: "day", time_tick: 30, view: { column: 49, row: 309, size: 24 } });
    assert.deepEqual(tile_set, { kind: "ls11", file: "DATA1.LZW", entry: 11, limit: 0 });
    assert.deepEqual(fleets.map(({ step, has_sails, ...fleet }) => fleet), [
        { id: 33, column: 65, row: 318, is_hero: false, heading: 5, pose: "west" }, { id: 0, column: 60, row: 320, is_hero: true, heading: 2, pose: "east" },
    ], "from top to bottom");
    assert.equal(fleets[0]!.has_sails, true);

    for (const [kind, name, light_then] of [[STORM, "storm", "night"], [2, "calm", "day"], [FOG, "fog", "overcast"]] as const) {
        g.weather = kind | 0xF0;
        const [then] = scenesOf(sea_view_redraw);
        assert.deepEqual([then!.weather, then!.light, then!.fleets.length], [name, light_then, kind === 2 ? 2 : 1]);
    }
});

test("the context of everything in the view: the place, and which fleet is drawn", () => {
    const drawn: { readonly op: DrawOp; readonly context: DrawContext | undefined }[] = [];
    goToSea(AMSTERDAM);
    Object.assign(g.fleets(40), { x: 218, y: 232, flags: FleetFlag.active });
    g.map_view_index++; // the view has moved, so there is something to draw
    setGfxTrace((op) => void drawn.push({ op, context: gfxContext.current }));
    sea_view_redraw();
    const place = { scene: "sea", region: 3 * 30 + 3, weather: "ordinary", light: "day", time_tick: 30 };
    const tiles = drawn.filter(({ op }) => op.kind === "tile"), ships = drawn.filter(({ op }) => op.kind === "maskedSprite");
    assert.ok(tiles.length === 0 || tiles.every(({ context }) => (assert.deepEqual(context, place), true)));
    assert.deepEqual(new Set(ships.map(({ context }) => context!["fleet"])), new Set([0, 40].filter((id) => ships.some(({ context }) => context!["fleet"] === id))));
    assert.ok(ships.every(({ context }) => context!.scene === "sea"));
    assert.equal(gfxContext.current, undefined);
});

test("the bars for Power and Tacking: the wrong way round as in the original, or right", () => {
    goToSea(OPEN_SEA);
    Object.assign(g.hero_fleet.ships(0), { power: 80, turn: 30, status: 0x10 });
    /** How long the bars under "Power" and "Tacking" are, in percent. */
    const bars = (): number[] => {
        sea_draw_side_panel();
        return [72, 96].map((y) => Array.from({ length: 50 }, (_, x) => screen.get(26 + x, 40 + y + 3)).filter((color) => color === 2).length * 2);
    };
    assert.deepEqual(bars(), [30, 80]);
    setOption("panel_power_tacking", true);
    assert.deepEqual(bars(), [80, 30]);
});

test("option crew_split_rounding: the lookout sees as far as there are men on lookout", () => {
    goToSea(OPEN_SEA);
    Object.assign(g.hero_fleet.ships(0), { status: 0x10, sailors: 16 });
    Object.assign(supply_ptr(0), { helm: 20, lookout: 36 }); // 5.76 men
    const range = (): number => {
        sea_draw_side_panel();
        return g.lookout_range;
    };
    assert.equal(range(), 5);
    setOption("crew_split_rounding", true);
    assert.equal(range(), 6);
});

const ernst = loadGolden("ernst_sail");
test("every scene of a recorded session is the picture on the screen", { skip: !ernst && "not recorded on this PC (see golden.ts)" }, () => {
    let scenes = 0;
    setSceneShown((scene) => {
        if (scene.scene === "sea") {
            scenes++;
            check(scene, `scene ${scenes}`);
        }
    });
    playGolden("ernst_sail", ernst!);
    assert.ok(scenes >= 2, `${scenes} scenes`);
});
