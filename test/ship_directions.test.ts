// Option `ship_directions`: only the pictures of the ships at sea change (decomp repo, docs/port/ship_icons.md, "As built").
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { Fleet } from "../src/game/gen/types.ts";
import { type DrawOp, type MaskedSprite, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { ram } from "../src/game/machine/mem.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { screen, SCREEN_W } from "../src/game/machine/vga.ts";
import { fleet_ptr, port_ptr, ship_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { nav_mark_nodes } from "../src/game/main_exe/sea/chart.ts";
import { fleet_ai_tick } from "../src/game/main_exe/sea/computer_fleets.ts";
import { sea_player_move } from "../src/game/main_exe/sea/sailing.ts";
import type { SeaFleet } from "../src/game/main_exe/sea/sea_scene.ts";
import { SeaState } from "../src/game/main_exe/sea/sea_state.ts";
import { sea_draw_fleets_again, sea_view_redraw } from "../src/game/main_exe/sea/sea_view.ts";
import { diagonal_ship } from "../src/game/main_exe/sea/ship_directions.ts";
import { destination, FleetFlag, forget_route, Order, set_place } from "../src/game/main_exe/world/fleets.ts";
import { go_to, place, start_at_sea } from "../scripts/sea-view.ts";
import { gameFile } from "./dos-state.ts";
import { TraceReplay } from "./trace-replay.ts";

const VIEW = { x: 96, y: 48, size: 24 * 16 }, SHIP = 32, HAS_SAILS = 0x10;
const MID_ATLANTIC = place(38, -22);

let shown: readonly SeaFleet[] = [];
beforeEach(() => {
    start_at_sea();
    setSceneShown((scene) => {
        if (scene.scene === "sea") {
            shown = scene.fleets;
        }
    });
});
afterEach(() => {
    setSceneShown(undefined);
    setGfxTrace(undefined);
    setOption("ship_directions", false);
});

/** One tick at sea, without the player's keys. */
function tick(): void {
    fleet_ai_tick();
    sea_player_move();
    g.time_tick = (g.time_tick + 1) % 72;
    sea_view_redraw();
}

/** Another fleet at this place, on its way to a port. */
function another(id: number, at: { readonly x: number; readonly y: number }, port: number, sails = true): Fleet {
    const fleet = fleet_ptr(id);
    Object.assign(fleet, { x: at.x, y: at.y, heading: 2, flags: FleetFlag.active, mission: Order.go_home });
    Object.assign(fleet.ships(0), { status: 0x10, ship: id, sailors: 100, turn: 100, power: 80 });
    ship_ptr(id).flags = sails ? HAS_SAILS : 0;
    set_place(destination(fleet), port_ptr(port));
    forget_route(fleet);
    return fleet;
}

/** The hero has a ship with enough sailors. */
function man_the_ship(): void {
    Object.assign(g.hero_fleet.ships(0), { status: 0x10, ship: 0, sailors: 100, turn: 100, power: 80 });
    Object.assign(ship_ptr(0), { type: 3, flags: HAS_SAILS });
    Object.assign(supply_ptr(0), { load: 0, helm: 100, captain: 0 });
}

const spritesOf = (run: () => void): MaskedSprite[] => {
    const drawn: DrawOp[] = [];
    setGfxTrace((op) => void drawn.push(op));
    run();
    setGfxTrace(undefined);
    return drawn.filter((op): op is MaskedSprite => op.kind === "maskedSprite");
};

/** The colours of a ship of the battles as they are in the file: 0 to 7, or undefined where one sees through. Another way to read them than the option's. */
function battleShip(set: number, facing: number): (number | undefined)[] {
    const at = 0x1A00 + 0x280 * (6 * set + facing), file = gameFile("HDAT.PUT");
    const bits = (offset: number): string => file[at + offset]!.toString(2).padStart(8, "0");
    const rows = Array.from({ length: SHIP }, (_, y) => Array.from({ length: 4 }, (__, byte) => {
        const mask = bits(4 * y + byte), planes = [2, 1, 0].map((plane) => bits(0x80 + 16 * y + 4 * byte + plane));
        return [...mask].map((hole, x) => (hole === "1" ? undefined : parseInt(planes.map((plane) => plane[x]).join(""), 2)));
    }));
    return rows.flat(2);
}

test("a ship steered by hand looks where it is steered; the diagonal ones are those of the battles", () => {
    setOption("ship_directions", true);
    go_to(MID_ATLANTIC, 5, 17);
    man_the_ship();
    for (const sails of [true, false]) {
        ship_ptr(0).flags = sails ? HAS_SAILS : 0;
        for (let heading = 0; heading < 8; heading++) {
            g.hero_fleet.heading = heading;
            g.time_tick = 30;
            const [sprite, ...more] = spritesOf(sea_view_redraw);
            assert.equal(more.length, 0);
            const [hero] = shown;
            assert.equal(hero!.direction, heading);
            assert.equal(sprite!.ours !== undefined, heading % 2 === 1, "the game's own pictures for north, east, south and west");
            if (heading % 2 === 1) {
                const colours = battleShip(sails ? 0 : 2, [1, 2, 4, 5][heading >> 1]!);
                const [left, top] = [VIEW.x + 16 * (hero!.column - g.view_x), VIEW.y + 16 * (hero!.row - g.view_y)];
                const wrong = colours.findIndex((colour, i) => colour !== undefined && screen.get(left + i % SHIP, top + Math.floor(i / SHIP)) !== colour);
                assert.equal(wrong, -1, `heading ${heading}, sails ${sails}: another colour at ${wrong}`);
            }
        }
    }
});

test("the two pictures of a diagonal ship differ a little, and others have their own colours", () => {
    for (const sails of [true, false]) {
        const all = [true, false].flatMap((is_hero) => [1, 3, 5, 7].map((direction) => [0, 1].map((step) => diagonal_ship(is_hero, sails, direction, step))));
        for (const [first, second] of all) {
            const different = first!.filter((byte, i) => byte !== second![i]).length;
            assert.ok(different > 10 && different < first!.length * 0.95, `${different} bytes`);
        }
        assert.equal(new Set(all.flat().map((picture) => picture.join())).size, 16);
    }
});

/** The hero sails from the middle of the Atlantic to a port, with a dozen others around him. How often do the pictures turn, and what is in memory at the end? */
function voyage(on: boolean, ticks: number): { readonly turns: number; readonly drawn: number; readonly memory: Uint8Array; readonly screens: Uint8Array[] } {
    start_at_sea();
    setOption("ship_directions", on);
    go_to(MID_ATLANTIC, 5, 17);
    man_the_ship();
    nav_mark_nodes(() => true);
    const hero = g.hero_fleet, last = new Map<number, string>(), screens: Uint8Array[] = [];
    for (let id = 1; id <= 12; id++) {
        another(id, { x: hero.x + id - 6, y: hero.y + (id % 2 === 0 ? 5 : -5) }, id % 2 === 0 ? 30 : 28, id % 3 !== 0); // not in his way, or he would be asked what to do
    }
    set_place(destination(hero), port_ptr(31)); // north by northeast
    forget_route(hero);
    hero.mission = Order.go_home;
    g.sea_state = (g.sea_state & ~SeaState.anchored) | SeaState.to_destination;
    g.wind = 2 << 3 | 5;
    let turns = 0, drawn = 0;
    for (let i = 0; i < ticks; i++) {
        tick();
        for (const { id, pose, direction } of shown) {
            const now = String(direction ?? pose);
            turns += last.has(id) && last.get(id) !== now ? 1 : 0;
            drawn++;
            last.set(id, now);
        }
        screens.push(screen.readCopy());
    }
    return { turns, drawn, memory: ram.readCopy(0, 0xA0000), screens };
}

test("the ships turn less often than in the original, and nothing in the game differs", () => {
    const [off, on] = [voyage(false, 200), voyage(true, 200)];
    assert.ok(off.turns > 40, `${off.turns} and ${on.turns} turns in ${off.drawn} pictures`);
    assert.ok(on.turns < off.turns / 2, `${on.turns} turns, not less than half of ${off.turns}`);
    assert.equal(on.drawn, off.drawn);
    assert.equal(on.memory.findIndex((byte, i) => byte !== off.memory[i]), -1, "the same memory");
    const is_outside = (i: number): boolean => i % SCREEN_W < VIEW.x || i % SCREEN_W >= VIEW.x + VIEW.size;
    assert.ok(on.screens.every((pixels, n) => pixels.every((color, i) => color === off.screens[n]![i] || !is_outside(i))), "the same panels");
    assert.ok(on.screens.some((pixels, i) => pixels.some((color, k) => color !== off.screens[i]![k])));
});

test("a fleet on its way points where its line leads, though its heading changes; at most a neighbour of its heading", () => {
    setOption("ship_directions", true);
    go_to(MID_ATLANTIC, 5, 17);
    const { x, y } = g.hero_fleet;
    const fleet = another(5, { x: x - 6, y: y - 3 }, 1);
    Object.assign(destination(fleet), { x: x + 34, y: y + 6 }); // 13 degrees south of east
    forget_route(fleet, true);
    const headings = new Set<number>(), directions = new Set<number>();
    for (let i = 0; i < 40; i++) {
        tick();
        const other = shown.find(({ id }) => id === 5);
        if (other) {
            headings.add(fleet.heading);
            directions.add(other.direction!);
            assert.ok([0, 1, 7].includes((other.direction! - fleet.heading) & 7));
        }
    }
    assert.deepEqual([...headings].sort(), [2, 3], "east and southeast by turns");
    assert.deepEqual([...directions], [2], "always east");
});

test("after a menu the ships are drawn with the same pictures; and the picture can be made from what was drawn", () => {
    setOption("ship_directions", true);
    go_to(MID_ATLANTIC, 5, 17);
    man_the_ship();
    const { x, y } = g.hero_fleet;
    for (let id = 1; id < 9; id++) {
        const fleet = another(id, { x: x + id - 4, y: y - 5 }, 1, id % 2 === 0);
        fleet.mission = Order.trade;
        fleet.heading = id - 1;
        fleet.route.flags = 0x40; // no way yet: the ship points where it goes
    }
    g.hero_fleet.heading = 3;
    const pointed = (sprites: readonly MaskedSprite[]): unknown[] => sprites.map(({ x: left, y: top, ours, source }) => [left, top, ours ? Buffer.from(ours).toString("hex") : source]);
    const first = spritesOf(sea_view_redraw);
    assert.equal(first.length, 9);
    assert.equal(first.filter(({ ours }) => ours).length, 5);
    assert.deepEqual(pointed(spritesOf(sea_draw_fleets_again)), pointed(first));
    const replay = new TraceReplay();
    setGfxTrace(replay.draw);
    sea_draw_fleets_again();
    setGfxTrace(undefined);
    assert.equal(replay.difference(), undefined);
});
