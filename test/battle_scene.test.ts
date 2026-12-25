// The map of a battle: its description as a scene, and what is known about everything that is drawn there.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { HexDirectionId, HexId } from "../src/game/gen/ids.ts";
import { BATTLE_COLUMNS, BATTLE_ROWS, SHIP_TEMPLATE_FIRST } from "../src/game/gen/limits.ts";
import type { BattleUnit } from "../src/game/gen/types.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { font_get_ascii_glyph } from "../src/game/kl/text/font.ts";
import { type DrawContext, gfxContext, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ds, ram } from "../src/game/machine/mem.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { screen } from "../src/game/machine/vga.ts";
import { type BattleScene, type BattleShip, shown_on_map, unit_number } from "../src/game/main_exe/battle/battle_scene.ts";
import { battle_load_hdat } from "../src/game/main_exe/battle/box.ts";
import { battle_hex_in_view, col_of, HexBit, hex_at, is_free, Mark, Marker, marks, neighbour_of, row_of } from "../src/game/main_exe/battle/hexes.ts";
import { battle_draw_marker } from "../src/game/main_exe/battle/map_pieces.ts";
import { battle_draw_course_marks, battle_erase_ship, battle_redraw_full, battle_redraw_map, battle_ship_step, battle_view_clamp } from "../src/game/main_exe/battle/map_view.ts";
import { battle_anim_boarding, battle_anim_cannon_fire } from "../src/game/main_exe/battle/moving_pictures.ts";
import { Role, ships_of, UnitOrder } from "../src/game/main_exe/battle/units.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { fleet_ptr, ship_ptr } from "../src/game/main_exe/core/tables.ts";
import { u16, u8 } from "../src/game/x86/int.ts";
import { take_part } from "./at_battle.ts";
import { startGame } from "./game-state.ts";

const VIEW = { w: 13 * 32, h: 12.5 * 32 }, SMALL_MAP = { x: 424, y: 8, w: 208, h: 192 }, TOP = 40;
const NAO = 8, GALLEY = 1;

/** Not random, but mixed well. */
let state = 1;
const any = (n: number): number => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return Math.floor(state / 65536) % n;
};

/** Four fleets with four ships each around column 20, row 20, some of them lost, and land here and there. */
beforeEach(() => {
    startGame();
    host.attach({ key: () => 0, sound: () => 0, io: () => 8 }); // nobody at the keyboard, and all waiting is over at once
    newgame_init();
    battle_load_hdat();
    ds.wr16(u16(0x9C50), mem_get_seg(g.duel_canvas)); // g.battle_mark_map begins there
    state = 1;
    for (let hex = 0; hex < BATTLE_COLUMNS * BATTLE_ROWS; hex++) {
        g.set_battle_map(u16(hex), u8(any(5) === 0 ? any(13) | HexBit.blocked : any(13)));
    }
    for (const [side, fleet, role] of [[0, 0, Role.hero], [1, 36, Role.enemy], [2, 57, Role.helps_hero], [3, 37, Role.helps_enemy]] as const) {
        take_part(side, fleet_ptr(fleet), side === 0 ? g.hero_id : fleet_ptr(fleet).admiral, 4, role);
        for (let i = 0; i < 4; i++) {
            const unit = g.battle_units(u16(10 * side + i)), ship = u8(SHIP_TEMPLATE_FIRST + (i % 2 ? NAO : GALLEY));
            Object.assign(unit.slot, { ship, sailors: i === 2 ? 0 : 50, durability: 30, max_durability: 40, status: 0x10 });
            ship_ptr(ship).flags = i % 2 ? 0x10 : 0;
            Object.assign(unit, { orders: 0, facing: any(6) });
            put(unit, hex_at(u8(15 + any(10)), u8(15 + any(10))));
        }
    }
    g.battle_cur_unit = g.battle_units(0);
    Object.assign(g, { battle_wind_dir: 2, battle_wind_strength: 5, time_tick: 31, battle_course_steps: 0 });
    Object.assign(g.hero_fleet, { x: 60, y: 320 });
    battle_view_clamp(g.battle_cur_unit);
});
afterEach(() => {
    setSceneShown(undefined);
    setGfxTrace(undefined);
});

/** The ship goes to the next free hex from here on. */
function put(unit: BattleUnit, hex: HexId): void {
    while ((g.battle_map(hex) & HexBit.taken) !== 0) {
        hex = u16((hex + 1) % (BATTLE_COLUMNS * BATTLE_ROWS));
    }
    unit.pos = hex;
    g.set_battle_map(hex, g.battle_map(hex) | HexBit.attackers_ship);
}

/** The scenes that the game shows while `run` runs, each compared with the picture that is on the screen then. */
function scenesOf(run: () => void): BattleScene[] {
    const scenes: BattleScene[] = [];
    setSceneShown((scene) => {
        assert.equal(scene.scene, "battle");
        check(scene as BattleScene, scenes.length);
        scenes.push(scene as BattleScene);
    });
    run();
    setSceneShown(undefined);
    return scenes;
}

// ------------------------------------------------------------ a renderer that knows only the scene and the pictures
/** A picture in memory: the colour of a pixel, or undefined where nothing is. */
type Picture = (x: number, y: number) => number | undefined;

const bit = (seg: number, off: number, x: number): number => (ram.rd8(u16(seg), u16(off + (x >> 3))) >> (7 - (x & 7))) & 1;
/** For every 8 pixels a byte of each plane. `at`: how the bytes of a row follow each other. */
const planar = (seg: number, off: number, cols: number): ((x: number, y: number) => number) => (x, y) =>
    [0, 1, 2, 3].reduce((color, plane) => color | bit(seg, off + (y * cols + (x >> 3)) * 4 + plane, x & 7) << plane, 0);
/** Where the mask has a 1, nothing is. */
const masked = (seg: number, mask: number, picture: number, cols: number): Picture => {
    const color = planar(seg, picture, cols);
    return (x, y) => (bit(seg, mask + y * cols, x) ? undefined : color(x, y));
};
const stencil = (seg: number, off: number, color: number): Picture => (x, y) => (bit(seg, off + y * 4, x) ? color : undefined);

const hdat = (): number => g.map_tiles >>> 16;
const of_hdat = (at: number, cols: number, h: number): Picture => masked(hdat(), at, at + cols * h, cols);

/** The number on a ship: 8 x 16 pixels on black. */
function number_of(ship: BattleShip): Picture {
    const rows = withBuffer(16, (p) => {
        font_get_ascii_glyph(u16(0x30 + ship.number), p);
        return [...ds.readCopy(p, 16)];
    });
    return (x, y) => ((rows[y]! >> (7 - x)) & 1 ? (ship.is_flagship ? 7 : 1) : 0);
}

const SET = { "hero": 0, "helps hero": 0, "enemy": 1, "helps enemy": 1 } as const;
const DOT = { "hero": 7, "helps hero": 6, "enemy": 2, "helps enemy": 3 } as const;
const MARK = { choice: [0x3820, 2], possible: [0x3820, 4], "in range": [0x38A0, 6], beside: [0x3920, 3] } as const;

/** Both maps, made only from the scene and the pictures of tiles, ships, marks and hits, as an HD renderer would do it. */
function paint(scene: BattleScene): { readonly map: Uint8Array; readonly small: Uint8Array } {
    const { view, map_columns } = scene;
    const map = new Uint8Array(VIEW.w * VIEW.h), small = new Uint8Array(SMALL_MAP.w * SMALL_MAP.h).fill(5);
    const put_at = (x: number, y: number, w: number, h: number, picture: Picture): void => {
        for (let dy = 0; dy < h; dy++) {
            for (let dx = 0; dx < w; dx++) {
                const color = picture(dx, dy), [sx, sy] = [x + dx - view.column * 32, y + dy - view.row * 32];
                if (color !== undefined && sx >= 0 && sx < VIEW.w && sy >= 0 && sy < VIEW.h) {
                    map[sy * VIEW.w + sx] = color;
                }
            }
        }
    };
    const is_seen = ({ column, row }: { column: number; row: number }): boolean => column >= view.column && column < view.column + view.columns && row >= view.row && row < view.row + view.rows;
    const on_hex = ({ column, row }: { column: number; row: number }, w: number, h: number, picture: Picture, dx = 0, dy = 0): void => {
        if (is_seen({ column, row })) {
            put_at(column * 32 + dx, row * 32 + (column % 2) * 16 + dy, w, h, picture);
        }
    };
    const dot = (column: number, row: number, color: number): void => {
        for (let i = 0; i < 16; i++) {
            if ([6, 15, 15, 6][i >> 2]! >> (3 - (i & 3)) & 1) {
                small[(row * 4 + (i >> 2)) * SMALL_MAP.w + column * 4 + (i & 3)] = color;
            }
        }
    };

    for (let row = view.row; row <= view.row + view.rows; row++) { // one more, of which the upper half is seen
        for (let column = view.column; column < view.column + view.columns; column++) {
            const tile = scene.map[Math.min(row, BATTLE_ROWS - 1) * map_columns + column]! & 0x1F;
            put_at(column * 32, row * 32, 32, 32, planar(hdat(), tile * 0x200, 4));
        }
    }
    scene.map.forEach((hex, i) => hex & 0x80 && dot(i % map_columns, Math.floor(i / map_columns), 0));
    for (const ship of scene.ships.filter(({ is_there }) => is_there)) {
        const set = SET[ship.whose] + (ship.has_sails ? 0 : 2);
        on_hex(ship, 32, 32, of_hdat(0x1A00 + (set * 6 + ship.facing) * 0x280, 4, 32));
        if (!ship.is_wreck) {
            on_hex(ship, 8, 16, number_of(ship), ship.side >= 2 ? 24 : 0);
        }
        dot(ship.column, ship.row, DOT[ship.whose]);
    }
    for (const mark of scene.marks) {
        const [seg, [at, color]] = mark.kind === "course" ? [hdat(), [0x6B40 + mark.facing! * 0x80, 4]] as const : [mem_get_seg(g.frame_gfx), MARK[mark.kind]] as const;
        on_hex(mark, 32, 32, stencil(seg, at, color));
    }
    const { action } = scene;
    if (action?.kind === "ball" && action.at) {
        put_at(action.at.x, action.at.y, 8, 8, of_hdat(0x7B60, 1, 8));
    }
    if (action?.kind === "hits") {
        if (action.explosion !== undefined) {
            on_hex(action.at, 32, 32, of_hdat(0x6E40 + action.explosion * 0x280, 4, 32));
        }
        if (action.splash) {
            on_hex(action.at, 16, 20, of_hdat(0x7840 + action.splash.picture * 0xC8, 2, 20), action.splash.is_right ? 16 : 0, 12);
        }
    }
    if (action?.kind === "boarding") {
        const at = 0x2E20 + action.picture * 0x280;
        on_hex(action.at, 32, 32, masked(mem_get_seg(g.frame_gfx), at + 0x200, at, 4));
    }
    return { map, small };
}

/** Are the pictures on the screen those that can be made from the scene? */
function check(scene: BattleScene, number: number): void {
    const { map, small } = paint(scene);
    for (const [what, picture, x, y, w] of [["map", map, 0, 0, VIEW.w], ["small map", small, SMALL_MAP.x, SMALL_MAP.y, SMALL_MAP.w]] as const) {
        const at = picture.findIndex((color, i) => color !== screen.get(x + (i % w), TOP + y + Math.floor(i / w)));
        assert.equal(at, -1, `scene ${number}: another colour at ${at % w}, ${Math.floor(at / w)} of the ${what}`);
    }
}

// ------------------------------------------------------------
const unit = (side: number, i: number): BattleUnit => g.battle_units(u16(10 * side + i));

test("pictures of the maps made from the scene alone are the original pictures", () => {
    battle_redraw_full();
    for (let n = 0; n < 12; n++) {
        const [scene, ...more] = scenesOf(battle_redraw_map);
        assert.deepEqual(more, []);
        assert.equal(scene!.ships.length, 16);
        assert.deepEqual(scene!.marks, []);

        marks.fill(Mark.none);
        for (let i = 0; i < 30; i++) {
            marks.set(hex_at(u8(g.battle_view_col + any(13)), u8(g.battle_view_row + any(12))), u8(Mark.possible | (any(2) ? Mark.choice : 0)));
        }
        const steps = any(4);
        for (let step = 0; step <= steps; step++) {
            g.set_battle_course(u16(step), hex_at(u8(g.battle_view_col + 2 + step), u8(g.battle_view_row + any(12))));
            g.set_battle_course_facings(u16(step), u8(any(6)) as HexDirectionId);
        }
        g.battle_course_steps = u8(steps);
        const [course] = scenesOf(battle_draw_course_marks);
        assert.deepEqual(course!.marks.filter(({ kind }) => kind === "course").map(({ column, row, facing }) => [hex_at(u8(column), u8(row)), facing]),
            Array.from({ length: steps }, (_, i) => [g.battle_course(u16(i + 1)), g.battle_course_facings(u16(i + 1))]));

        const ship = unit(any(4), [0, 1, 3][any(3)]!);
        g.battle_cur_unit = ship;
        battle_view_clamp(ship);
        scenesOf(battle_redraw_map);
        for (let step = 0; step < 6; step++) {
            ship.facing = u8(any(6)) as HexDirectionId;
            const [col, row] = neighbour_of(col_of(ship.pos), row_of(ship.pos), ship.facing);
            const ahead = scenesOf(() => battle_ship_step(is_free(hex_at(col, row)) ? 1 : 0)); // the game only asks for free hexes
            assert.equal(ahead.length, 1);
        }
        if (n % 4 === 3) {
            const gone = unit(1, 3 - (n >> 2));
            const [without] = scenesOf(() => battle_erase_ship(gone));
            gone.orders = UnitOrder.left;
            assert.equal(without!.ships.find(({ id }) => id === 13 - (n >> 2))!.is_there, false);
        }
    }
});

test("pictures of the ball, the hits and the fight made from the scene alone are the original pictures", () => {
    const [attacker, target] = [unit(0, 0), unit(1, 0)];
    for (const [from, to, look_from] of [[[20, 20], [24, 21], [14, 14]], [[21, 20], [21, 24], [20, 14]], [[20, 20], [17, 17], [18, 18]], [[20, 20], [23, 19], [8, 10]]] as const) {
        for (const [ship, [col, row]] of [[attacker, from], [target, to]] as const) {
            g.set_battle_map(hex_at(col, row), 1);
            g.set_battle_map(ship.pos, 1);
            put(ship, hex_at(col, row));
        }
        [g.battle_view_col, g.battle_view_row] = look_from;
        g.battle_cur_unit = attacker;
        attacker.gun_range = 5;
        battle_redraw_full();
        battle_redraw_map();
        target.slot.sailors = 0; // the volley has killed them all, but the map doesn't show that yet
        const scenes = scenesOf(() => battle_anim_cannon_fire(target));
        const balls = scenes.flatMap(({ action }) => (action?.kind === "ball" ? [action] : [])), hits = scenes.flatMap(({ action }) => (action?.kind === "hits" ? [action] : []));
        assert.deepEqual(balls.map(({ step }) => step), Array.from(balls, (_, i) => i));
        assert.equal(balls.at(-1)!.steps, balls.length - 1);
        assert.deepEqual([balls[0]!.from, balls[0]!.to], [{ column: from[0], row: from[1] }, { column: to[0], row: to[1] }]);
        assert.equal(balls[0]!.at, undefined);
        assert.ok(balls.some(({ at }) => at));
        const is_seen = to[0] >= look_from[0] && to[0] < look_from[0] + 13;
        assert.deepEqual(hits.map(({ step, explosion }) => [step, explosion]), is_seen ? Array.from({ length: 12 }, (_, i) => [i, i % 4]) : []);
        assert.ok(scenes.every(({ ships }) => !ships.find(({ id }) => id === 10)!.is_wreck));
        target.slot.sailors = 9;

        const fight = scenesOf(() => battle_anim_boarding(target));
        const pictures = fight.flatMap(({ action }) => (action?.kind === "boarding" ? [action] : []));
        assert.equal(pictures.length, 8 + (is_seen ? 16 : 0));
        assert.equal(fight.length, pictures.length + 1);
        assert.deepEqual(pictures.slice(-8).map(({ picture }) => picture), [0, 1, 2, 3, 1, 3, 0, 2]);
    }
});

test("what the scene says about the battle and a ship", () => {
    const helper = unit(3, 1);
    Object.assign(helper, { pos: hex_at(22, 18), facing: 4 });
    helper.slot.sailors = 33;
    const [scene] = scenesOf(() => {
        battle_redraw_full();
        battle_redraw_map();
    });
    const { map, ships, tile_set, tick, ...rest } = scene!;
    assert.deepEqual(rest, {
        scene: "battle", region: 4 * 30, time_tick: 31, map_columns: 52, wind: { direction: 2, strength: 5 }, marks: [], action: undefined,
        view: { column: g.battle_view_col, row: g.battle_view_row, columns: 13, rows: 12 },
    });
    assert.deepEqual(tile_set, { kind: "file", file: "HDAT.PUT" });
    assert.equal(map.length, 52 * 48);
    assert.deepEqual(ships.find(({ id }) => id === 31), {
        id: 31, side: 3, whose: "helps enemy", number: 1, is_flagship: false, type: NAO, has_sails: true, column: 22, row: 18, facing: 4, is_there: true, is_wreck: false, sailors: 33, durability: 30,
        max_durability: 40,
    });
    assert.deepEqual(ships.filter(({ is_wreck }) => is_wreck).map(({ id }) => id), [2, 12, 22, 32]);
    assert.deepEqual(ships.filter(({ is_flagship }) => is_flagship).map(({ id }) => id), [0, 10, 20, 30]);
});

test("what is on the map can be saved and comes back", () => {
    battle_redraw_map();
    battle_draw_marker(20, 20, Marker.in_range);
    const saved = shown_on_map.save();
    shown_on_map.clear();
    assert.deepEqual(shown_on_map.save(), { ships: [], markers: [] });
    shown_on_map.restore(saved);
    assert.deepEqual(shown_on_map.markers, [[hex_at(20, 20), Marker.in_range]]);
    assert.deepEqual(shown_on_map.ship(unit(1, 3)), { hex: unit(1, 3).pos, facing: unit(1, 3).facing, has_crew: true });
});

test("the context of everything that is drawn: the battle, and which ship", () => {
    const contexts: (DrawContext | undefined)[] = [];
    setGfxTrace(() => void contexts.push(gfxContext.current));
    battle_redraw_full();
    battle_redraw_map();
    battle_draw_marker(20, 20, Marker.beside);
    battle_anim_cannon_fire(unit(1, 0));
    battle_anim_boarding(unit(1, 0));
    const restored = contexts.filter((context) => context === undefined); // what was under a moving picture
    const others = contexts.filter((context) => context !== undefined);
    assert.ok(others.every(({ scene, region, time_tick }) => scene === "battle" && region === 4 * 30 && time_tick === 31));
    const in_view = [0, 1, 2, 3].flatMap((side) => [...ships_of(g.battle_sides(u16(side)))]).filter(({ pos }) => battle_hex_in_view(col_of(pos), row_of(pos)) !== 0);
    assert.deepEqual(new Set(others.flatMap(({ ship }) => (ship === undefined ? [] : [ship]))), new Set(in_view.map(unit_number)));
    assert.deepEqual(restored, []);
    assert.equal(gfxContext.current, undefined);
});
