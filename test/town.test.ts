import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { PortId } from "../src/game/gen/ids.ts";
import { gfx_tilemap_draw_cached } from "../src/game/kl/gfx/tile.ts";
import { assets, type ArchiveEntry } from "../src/game/machine/assets.ts";
import { type Address, type DrawContext, gfxContext, setGfxTrace, type Tile } from "../src/game/machine/gfx_trace.ts";
import { ram } from "../src/game/machine/mem.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import type { BuildingScene } from "../src/game/main_exe/port/building.ts";
import { Building, town_load_entrances, town_load_map, town_spawn_actors, town_update_walkers } from "../src/game/main_exe/port/town.ts";
import { port_draw_hero, shown_sprites, town_redraw } from "../src/game/main_exe/port/town_draw.ts";
import { type TownScene, town_scene } from "../src/game/main_exe/port/town_scene.ts";
import type { s16, u16 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";
import { loadGolden } from "./golden.ts";
import { playGolden } from "./play-golden.ts";

const HARBOR = 3;
/** From the Harbor of Lisbon to the pub. */
const sail = loadGolden("sail");
const VIEW = { x: 96, y: 48, size: 24 * 16 };

beforeEach(startGame);

/** The hero arrives at a door; the streets are as the game starts them. */
function arrive(port: PortId, building: u16): void {
    g.cur_port = port;
    g.time_tick = 30;
    town_load_entrances();
    town_load_map();
    const door = g.building_entrances.e(building);
    const corner = (v: number): s16 => Math.min(72, Math.max(0, v - 12));
    g.town_view_x = corner(door.x);
    g.town_view_y = corner(door.y + 1);
    g.town_player_x = door.x - g.town_view_x;
    g.town_player_y = door.y + 1 - g.town_view_y;
    g.map_view_index = 96 * g.town_view_y + g.town_view_x;
    town_spawn_actors();
}

/** One turn of the original's town loop (0FC4:B99C) while the hero stands still. */
function turn(dir: u16): void {
    gfx_tilemap_draw_cached((g.tile_map >>> 16) as u16, g.map_view_index, (g.map_tiles >>> 16) as u16, 0);
    port_draw_hero(g.town_player_x, g.town_player_y, dir);
    town_update_walkers(-1);
}

interface Drawn {
    readonly op: Tile;
    readonly context: DrawContext | undefined;
    readonly entry: ArchiveEntry | undefined;
    readonly layers: readonly { entry: number; from: number }[];
}

/** The tiles that reach the screen. Pictures put together in memory come with the archive entries of their layers. */
function listen(draw: () => void): Drawn[] {
    const drawn: Drawn[] = [];
    setGfxTrace((op) => {
        if (op.kind !== "tile" || op.target) {
            return;
        }
        const source = assets.find(op.source.seg, op.source.off, 0x80)!;
        assert.equal(source.modified, false);
        const all = source.asset.kind === "composed" ? source.asset.layers : [source];
        drawn.push({
            op, context: gfxContext.current, entry: all[0]!.asset as ArchiveEntry,
            layers: all.map((layer) => ({ entry: (layer!.asset as ArchiveEntry).entry, from: layer!.from })),
        });
    });
    draw();
    setGfxTrace(undefined);
    return drawn;
}

/** The colours of one tile, x and y 0..15. */
function tilePixel(at: Address, x: number, y: number): number {
    const bit = (plane: number): number => (ram.rd8(at.seg, at.off + plane * 32 + y * 2 + (x >> 3)) >> (7 - (x & 7))) & 1;
    return bit(0) | (bit(1) << 1) | (bit(2) << 2) | (bit(3) << 3);
}

/** A picture of the view made only from the scene, the tiles and the sprites, as an HD renderer would do it. */
function paint(scene: TownScene): Uint8Array {
    const pixels = new Uint8Array(VIEW.size * VIEW.size);
    const [tiles, sprites] = [(g.map_tiles >>> 16) as u16, (g.worldmap_part_buf >>> 16) as u16];
    const at = (x: number, y: number): number => y * VIEW.size + x;
    const mapTile = (x: number, y: number): number =>
        tilePixel({ seg: tiles, off: scene.tiles[(y >> 4) * 24 + (x >> 4)]! * 0x80 }, x & 15, y & 15);
    for (let y = 0; y < VIEW.size; y++) {
        for (let x = 0; x < VIEW.size; x++) {
            pixels[at(x, y)] = mapTile(x, y);
        }
    }
    const LOOKS = { "hero": 0, "woman": 8, "man": 16, "waving man": 24, "dog": 26, "guard": 28, "old man": 30 };
    for (const person of [scene.hero, ...scene.actors].filter((p) => p.shown)) {
        const picture = (LOOKS[person.look] + (person.dir ?? 0) * 2 + person.step) * 0x280;
        for (let y = 0; y < 32; y++) {
            for (let x = 0; x < 32; x++) {
                const [px, py] = [(person.column - scene.view.column) * 16 + x, (person.row - scene.view.row) * 16 + y];
                const off = picture + ((y >> 4) * 2 + (x >> 4)) * 0xA0;
                const transparent = (ram.rd8(sprites, off + 0x80 + (y & 15) * 2 + ((x & 15) >> 3)) >> (7 - (x & 7))) & 1;
                pixels[at(px, py)] = (transparent ? mapTile(px, py) : 0) | tilePixel({ seg: sprites, off }, x & 15, y & 15);
            }
        }
    }
    return pixels;
}

function viewOnScreen(): Uint8Array {
    return Uint8Array.from({ length: VIEW.size * VIEW.size }, (_, i) => screen.get(VIEW.x + (i % VIEW.size), VIEW.y + Math.floor(i / VIEW.size)));
}

test("the scene has the tiles that were drawn, at the places where they were drawn", () => {
    for (const [port, building] of [[0, 4], [1, 0], [42, 1], [99, 2], [100, HARBOR], [117, HARBOR]] as const) {
        arrive(port, building);
        const drawn = listen(() => {
            town_redraw();
            turn(1);
        });
        const scene = town_scene(7);
        const set = port < 100 ? (scene.tile_set as ArchiveEntry).entry : 6;
        const seen = new Map<number, number>();
        for (const { op, entry, layers } of drawn) {
            const { column, row, tile } = op.cell!;
            const [x, y] = [(op.x - VIEW.x) / 16, (op.y - VIEW.y) / 16];
            assert.deepEqual([column, row], [scene.view.column + x, scene.view.row + y]);
            assert.deepEqual([entry!.file, entry!.entry, layers[0]!.from], ["PORTCHIP.LZW", set, tile * 0x80]);
            seen.set(y * 24 + x, tile);
        }
        assert.equal(seen.size, 24 * 24);
        assert.deepEqual(scene.tiles, Uint8Array.from({ length: 24 * 24 }, (_, i) => seen.get(i)!), `port ${port}`);
        assert.deepEqual(scene.map, { kind: "ls11", file: "PORTMAP.LZW", entry: Math.min(port, 100), limit: 0x2400 });
        assert.equal(scene.tick, 7);
    }
});

test("a picture made from the scene alone is the original picture", () => {
    let people = 0;
    for (const [port, building] of [[0, HARBOR], [0, 0], [3, 1], [30, 4], [64, 2], [128, HARBOR]] as const) {
        arrive(port, building);
        town_redraw();
        assert.deepEqual(paint(town_scene(0)), viewOnScreen(), `port ${port}, at once`);
        for (let i = 0; i < 12; i++) {
            turn(i & 3);
            const scene = town_scene(i);
            assert.equal(scene.hero.dir, i & 3);
            people += scene.actors.filter((p) => p.shown).length;
            assert.deepEqual(paint(scene), viewOnScreen(), `port ${port}, turn ${i}`);
        }
    }
    assert.ok(people > 50, `only ${people} people seen`);
});

test("every scene of a recorded walk is the picture on the screen", { skip: !sail && "not recorded on this PC (see golden.ts)" }, () => {
    let scenes = 0;
    const buildings: BuildingScene[] = [];
    const views = new Set<string>();
    playGolden("sail", sail!, {
        onResumable: (n) => {
            if (n === 0) {
                setSceneShown((scene) => {
                    if (scene.scene === "building") {
                        buildings.push(scene);
                        return;
                    }
                    assert.ok(scene.scene === "town", scene.scene);
                    scenes++;
                    views.add(`${scene.view.column} ${scene.view.row}`);
                    assert.deepEqual(paint(scene), viewOnScreen(), `scene ${scenes}`);
                });
            }
        },
    });
    setSceneShown(undefined);
    assert.ok(scenes > 150 && views.size > 10, `${scenes} scenes, ${views.size} views`);
    assert.deepEqual(buildings.map(({ building }) => building), [Building.pub, Building.palace, Building.residence, Building.harbor]);
    assert.ok(buildings.every(({ port, mosque }) => port === 0 && !mosque));
});

test("who is in the streets", () => {
    arrive(0, 0);
    town_redraw();
    const atStart = town_scene(0);
    assert.deepEqual(atStart.actors.map((a) => [a.id, a.look, a.shown]), [
        [4, "waving man", false], [5, "dog", false], [7, "old man", false], [0, "woman", false], [1, "man", false], [2, "woman", false], [3, "man", false],
    ]);
    turn(2);
    const { x, y } = g.building_entrances.e(0);
    assert.deepEqual(town_scene(0).actors[0], {
        id: 4, column: x + 2, row: y + 1, look: "waving man", dir: undefined, step: town_scene(0).actors[0]!.step, shown: true,
    });
    const saved = structuredClone(shown_sprites.save());
    const scene = town_scene(1);
    town_redraw();
    shown_sprites.restore(saved);
    assert.deepEqual(town_scene(1), scene);

    g.time_tick = 60;
    turn(2);
    assert.deepEqual(town_scene(2).actors, [], "at night");
});

test("the context of everything in a town: port, time, and who is drawn", () => {
    arrive(5, 0);
    g.hero_id = 2;
    const place = { scene: "town", port: 5, region: g.port_economy(5).region, market_region: g.port_economy(5).price_zone, time_tick: 30 };
    const all = listen(town_redraw);
    assert.equal(all.length, 24 * 24 + 4);
    assert.deepEqual(all[0]!.context, place);
    const hero = all.slice(-4);
    assert.deepEqual(hero.map((d) => d.context), new Array(4).fill({ ...place, person: 2 }));
    assert.deepEqual(hero.map((d) => d.layers[1]), [0, 1, 2, 3].map((i) => ({ entry: 0, from: (4 + Number(g.hero_step !== 0)) * 0x280 + i * 0xA0 })));

    const others = listen(() => town_update_walkers(-1));
    const actors = new Set(others.map((d) => d.context?.["actor"]));
    assert.deepEqual([...actors].slice(0, 1), [4], "the man at the Market is drawn first");
    assert.ok(others.every((d) => d.layers[1]!.entry === 6));
    assert.equal(gfxContext.current, undefined);

    g.cur_port = 100;
    assert.equal(listen(() => port_draw_hero(0, 0, 0))[0]!.context?.["region"], undefined);
});
