// Option `charting_needs_cartography` (decomp repo, docs/port/cartography.md) over a whole voyage. Each step of it is compared with a patched original in
// the decomp repo: tools/port/tests/sea_view.py (uncharted), maps.py (cartography), residence.py (contract_keeps).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { ID_NONE, INVENTORY_SIZE, MATES_MOST, PERSONS } from "../src/game/gen/limits.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ram } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { person_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { chart_cursor, nav_mark_charted_nodes, nav_show_charted_nodes, sea_view_recentre } from "../src/game/main_exe/sea/chart.ts";
import { chart_command } from "../src/game/main_exe/sea/map_views.ts";
import { sea_view_build } from "../src/game/main_exe/sea/sea_view.ts";
import { sea_load_fleet_sprites } from "../src/game/main_exe/sea/side_panels.ts";
import { worldmap_load_part } from "../src/game/main_exe/sea/world_map.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { nav_build_route, nav_nearest_node } from "../src/game/main_exe/world/navigation.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const OPTION: OptionId = "charting_needs_cartography";
const CARTOGRAPHY = 0x08, CELESTIAL_NAVIGATION = 0x10, MATE = 40, SABER = 7, QUADRANT = 20, SEXTANT = 21, THEODOLITE = 22;
const ENTER = 0x1C0D, M = 0x326D, ESC = 0x011B, RIGHT = 0x4D00, DOWN = 0x5000;
const ROWS = 45, BYTES = 12, NODES = 78;

/** A new game with Joao, in which nobody knows Cartography. He goes to sea at once. */
beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = 0;
    newgame_init();
    for (let i = 0; i < PERSONS.count; i++) {
        person_ptr(i).skills &= ~CARTOGRAPHY;
    }
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, ID_NONE);
    }
    g.cur_port = ID_NONE;
    g.map_part = 0xFF;
    sea_load_fleet_sprites();
});

afterEach(() => {
    ([OPTION, "wheel_position", "auto_sail_no_way", "map_scroll", "more_shortcuts"] as const).forEach((id) => setOption(id, false));
    setGfxTrace(undefined);
    setFocusChanged(undefined);
});

type Place = readonly [x: number, y: number];

/** The fleet comes to this place. */
function sail_to([x, y]: Place): void {
    Object.assign(g.hero_fleet, { x, y });
    sea_view_recentre();
    const part = Math.floor(x / 720);
    if (g.map_part !== part) {
        g.map_part = part;
        worldmap_load_part();
    }
    sea_view_build();
}

/** A navigation point: where it is, and the points beside it. */
function node(id: number): { readonly place: Place; readonly links: number[] } {
    const [seg, at] = [mem_get_seg(g.nav_graph_handle), 16 * id];
    return { place: [ram.rd16(seg, at) & 0x7FFF, ram.rd16(seg, at + 2)], links: [4, 6, 8, 10].map((i) => ram.rd16(seg, at + i)).filter((link) => link !== 0xFFFF) };
}
const nearest = ([x, y]: Place): number => {
    Object.assign(g.hero_fleet, { x, y });
    return nav_nearest_node(g.hero_fleet) & 0x7FFF;
};

/** The way over the navigation points from the one nearest to `from` to the one nearest to `to`, in steps of at most 10 tiles. */
function voyage(from: Place, to: Place): Place[] {
    const [start, goal] = [nearest(from), nearest(to)];
    const before = new Map<number, number>([[start, start]]);
    for (const id of before.keys()) { // the keys that come in the loop count, too
        for (const link of node(id).links) {
            if (!before.has(link)) {
                before.set(link, id);
            }
        }
    }
    const way = [node(goal).place];
    for (let id = goal; id !== start; ) {
        id = before.get(id)!;
        way.unshift(node(id).place);
    }
    return way.flatMap(([x, y], i) => {
        const [to_x, to_y] = way[i + 1] ?? [x, y];
        const steps = Math.max(1, Math.ceil(Math.max(Math.abs(to_x - x), Math.abs(to_y - y)) / 10));
        return Array.from({ length: steps }, (_, n): Place => [Math.round(x + ((to_x - x) * n) / steps), Math.round(y + ((to_y - y) * n) / steps)]);
    });
}

const LISBON: Place = [112, 358], GUINEA: Place = [200, 700], CAPE: Place = [420, 880];

interface Chart {
    readonly grid: string;
    readonly known: number;
    readonly unreported: number;
}
const chart = (): Chart => ({
    grid: Array.from({ length: ROWS * BYTES }, (_, i) => g.explored_grid(Math.floor(i / BYTES), i % BYTES).toString(16).padStart(2, "0")).join(""),
    known: g.chart_cells_known, unreported: g.chart_cells_unreported,
});
const bits = (grid: string): number => [...grid].reduce((n, digit) => n + [0, 1, 1, 2, 1, 2, 2, 3, 1, 2, 2, 3, 2, 3, 3, 4][parseInt(digit, 16)]!, 0);
const nodes = (): number[] => Array.from({ length: NODES }, (_, i) => g.nav_charted_bits(i));

test("nobody knows Cartography: the chart of the new game stays as it is; a chief navigator who does draws it until he goes, no other mate", () => {
    const out = voyage(LISBON, GUINEA), on = voyage(GUINEA, CAPE);
    const first = chart();
    out.forEach(sail_to);
    const original = chart();
    assert.ok(original.known > first.known + 20, "the original charts all of it");
    assert.equal(original.unreported, original.known - first.known);

    newgame_again();
    setOption(OPTION, true);
    out.forEach(sail_to);
    assert.deepEqual(chart(), first, "gray, nothing to report");

    g.set_mate_roster(7, MATE);
    person_ptr(MATE).skills |= CARTOGRAPHY;
    for (const post of [Post.captain, Post.first_mate, Post.bookkeeper, Post.navigator]) {
        person_ptr(MATE).post = post;
        on.forEach(sail_to);
        assert.deepEqual(chart(), first, `post ${post}`);
    }
    person_ptr(MATE).post = Post.chief_navigator;
    on.forEach(sail_to);
    const drawn = chart();
    assert.ok(drawn.known > first.known + 10, "the chief navigator draws");
    assert.equal(drawn.unreported, drawn.known - first.known);
    assert.equal(bits(drawn.grid), drawn.known);

    g.set_mate_roster(7, ID_NONE);
    out.toReversed().forEach(sail_to);
    assert.deepEqual(chart(), drawn, "he has left: nothing new, and nothing is lost");

    g.hero.skills |= CARTOGRAPHY;
    out.forEach(sail_to);
    [...on, ...out].forEach(sail_to);
    const [again, all] = [chart(), bits(drawn.grid)];
    assert.ok(again.known > all, "the hero has learned it: what he passes again is drawn");
    assert.equal(bits(again.grid), again.known);
    assert.equal(again.unreported, again.known - first.known);
});

/** The same new game once more, with everything that a voyage has changed as before. */
function newgame_again(): void {
    for (let row = 0; row < ROWS; row++) {
        for (let i = 0; i < BYTES; i++) {
            g.set_explored_grid(row, i, 0);
        }
    }
    for (let i = 0; i < NODES; i++) {
        g.set_nav_charted_bits(i, 0);
    }
    Object.assign(g, { chart_cells_known: 0, chart_cells_unreported: 0, window_block: 0xFFFF });
    newgame_init();
    g.cur_port = ID_NONE;
}

test("Auto Sail finds the same ways as in the original, through the gray areas, too", () => {
    const way = voyage(LISBON, CAPE);
    way.forEach(sail_to);
    nav_mark_charted_nodes(); // in the next port
    const original = nodes();
    newgame_again();
    const at_first = nodes();
    setOption(OPTION, true);
    setOption("auto_sail_no_way", true); // says whether there is a way
    way.forEach(sail_to);
    nav_mark_charted_nodes();
    assert.deepEqual(nodes(), original);
    assert.notDeepEqual(nodes(), at_first);

    const finds_way = (): boolean => {
        nav_show_charted_nodes();
        sail_to(LISBON);
        Object.assign(g.hero_fleet, { dest_x: CAPE[0], dest_y: CAPE[1] });
        g.hero_fleet.route.slot = 0;
        return nav_build_route(g.hero_fleet) === 1;
    };
    assert.ok(finds_way());
});

// ------------------------------------------------------------ the fleet's mark
/** Opens the world map, presses these keys (Esc closes it, if they don't): is the fleet marked, and in which cells has the frame been? */
function map(keys: readonly number[] = []): { readonly marked: boolean; readonly cells: number[] } {
    const FLEET_COLOR = 11, cells: number[] = [];
    let marked = false;
    host.attach(new Player(keys.includes(M) ? keys : [...keys, ESC]));
    setFocusChanged((focus) => focus && cells.push(focus.item));
    setGfxTrace((op) => (marked ||= op.kind === "xorRect" && op.color === FLEET_COLOR));
    chart_command();
    setGfxTrace(undefined);
    return { marked, cells };
}

/** The cell with the fleet: the overview begins 30 columns west of the map's edge. */
const fleet_cell = (): number => Math.floor(g.hero_fleet.y / 24) * 90 + (Math.floor(g.hero_fleet.x / 24) + 30) % 90;
const MIDDLE = 22 * 90 + 44;

test("at sea without an instrument, or if nobody knows Celestial Navigation, the map doesn't mark the fleet, and the frame begins where it was last", () => {
    const carries = (item: number): void => {
        for (let i = 0; i < INVENTORY_SIZE; i++) {
            g.set_inventory(i, i === 3 ? item : ID_NONE);
        }
    };
    /** Who knows it: the hero, his chief navigator, his first mate, who doesn't count, or nobody. */
    const knows = (who?: "hero" | "navigator" | "first mate"): void => {
        for (let i = 0; i < PERSONS.count; i++) {
            person_ptr(i).skills |= CELESTIAL_NAVIGATION; // everybody else does
        }
        g.set_mate_roster(4, MATE);
        g.hero.skills = who === "hero" ? CELESTIAL_NAVIGATION : CARTOGRAPHY;
        person_ptr(MATE).skills = who === "navigator" || who === "first mate" ? CELESTIAL_NAVIGATION : CARTOGRAPHY;
        person_ptr(MATE).post = who === "first mate" ? Post.first_mate : Post.chief_navigator;
    };
    g.snr_shared.spare = 0;
    sail_to([300, 500]);
    const shown = { marked: true, cells: [fleet_cell()] };
    carries(SABER);
    knows();
    assert.deepEqual(map(), shown, "the original");
    setOption(OPTION, true);
    chart_cursor.cell = undefined;
    assert.deepEqual(map([RIGHT, DOWN]), { marked: false, cells: [MIDDLE, MIDDLE + 1, MIDDLE + 91] });
    assert.deepEqual(map(), { marked: false, cells: [MIDDLE + 91] });
    for (const wheel of [true, false]) {
        setOption("wheel_position", wheel);
        for (const who of [undefined, "first mate", "hero", "navigator"] as const) {
            knows(who);
            for (const item of [SABER, QUADRANT, SEXTANT, THEODOLITE]) {
                carries(item);
                assert.equal(map().marked, (who === "hero" || who === "navigator") && item !== SABER, `${who} ${item}, wheel_position ${wheel}: it needn't be worn`);
                g.cur_port = 33;
                assert.equal(map().marked, true, "in a port");
                g.cur_port = ID_NONE;
            }
        }
    }
    assert.deepEqual(map([RIGHT]), { marked: true, cells: [fleet_cell(), fleet_cell() + 1] });
    g.set_mate_roster(4, ID_NONE);
    assert.deepEqual(map(), { marked: false, cells: [fleet_cell() + 1] }, "the chief navigator has gone");
    chart_cursor.cell = 44 * 90 + 10;
    assert.deepEqual(map().cells, [43 * 90 + 10], "the frame isn't half outside of the world, where the original can hang");
});

test("the frame is where the map of a place was, also if M has closed everything there", () => {
    for (const id of [OPTION, "wheel_position", "map_scroll", "more_shortcuts"] as const) {
        setOption(id, true);
    }
    g.snr_shared.spare = 0;
    sail_to([300, 500]);
    chart_cursor.cell = 12 * 90 + 40; // Europe
    assert.deepEqual(map([ENTER, RIGHT, DOWN, M]).cells, [12 * 90 + 40]);
    assert.deepEqual(map().cells, [13 * 90 + 41]);
});

test("a new game forgets where the frame was", () => {
    chart_cursor.cell = 1234;
    newgame_init();
    assert.equal(chart_cursor.cell, undefined);
});
