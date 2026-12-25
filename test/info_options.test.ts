import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g, G } from "../src/game/gen/globals.ts";
import { CARGO_PLACES, ID_NONE, INVENTORY_SIZE, SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, STATE_BASE, STATE_SIZE } from "../src/game/gen/limits.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { ORIGINAL_FONT, set_text_font } from "../src/game/kl/text/font.ts";
import { PixelFont } from "../src/game/kl/text/pixel_font.ts";
import { assets } from "../src/game/machine/assets.ts";
import { dos } from "../src/game/machine/dos.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { type DrawContext, gfxContext, type MapCell, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ds, ram } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { type Scene, setSceneShown } from "../src/game/machine/scene_trace.ts";
import { setStatePatches } from "../src/game/machine/state_image.ts";
import { setTextShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { save_load_menu, SaveMenu } from "../src/game/main_exe/core/save.ts";
import { discovery_ptr, item_ptr, person_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { game_init_runtime_state } from "../src/game/main_exe/core/newgame.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { item_cmd_menu, item_draw_info, item_equip, item_use_pocket_watch } from "../src/game/main_exe/port/items.ts";
import { journal_show } from "../src/game/main_exe/port/journal_window.ts";
import { town_load_entrances, town_load_map } from "../src/game/main_exe/port/town.ts";
import { item_use_treasure_map, port_map_view } from "../src/game/main_exe/sea/map_views.ts";
import { sea_draw_side_panel } from "../src/game/main_exe/sea/side_panels.ts";
import { ui_set_default_bar_colors } from "../src/game/main_exe/ui/bars.ts";
import { options_settings_screen } from "../src/game/main_exe/ui/settings_screen.ts";
import { startGame } from "./game-state.ts";
import { Player, Typist } from "./typist.ts";

const [ENTER, ESC, DOWN, RIGHT] = [0x1C0D, 0x011B, 0x5000, 0x4D00] as const;
const BALM = 42;

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    game_set_hero_record_ptrs();
    game_init_runtime_state();
});
afterEach(() => {
    setOption("pocket_watch_time", false);
    setOption("last_item_again", false);
    setOption("equip_extra_key", false);
    setOption("any_key_lost", false);
    setOption("nominal_speed_sails", false);
    setGfxTrace(undefined);
    setTextShown(undefined);
    setFocusChanged(undefined);
    setGameListener(undefined);
    setSceneShown(undefined);
    setStatePatches([]);
    set_text_font(ORIGINAL_FONT);
    dos.onSaved = null;
});

/** A key that the game would lose would never be pressed again, so every one counts. */
const careful = (): void => setOption("any_key_lost", true);

/** The texts that appear while someone types. */
function read(keys: readonly number[], run: () => void): TextShown[] {
    const shown: TextShown[] = [];
    host.attach(new Typist(keys));
    setTextShown((text) => shown.push(text));
    run();
    setTextShown(undefined);
    return shown;
}

/** What a screen reader says while someone types. */
function labels(keys: readonly number[], run: () => void): string[] {
    const said: string[] = [];
    host.attach(new Typist(keys));
    setFocusChanged((focus) => focus && said.push(focus.label?.text ?? "?"));
    run();
    setFocusChanged(undefined);
    return said;
}

function carry(...items: number[]): void {
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        g.set_inventory(i, items[i] ?? ID_NONE);
    }
}

test("the Pocket Watch is wrong as in the original, or right with the option", () => {
    const watch = (tick: number): string => {
        g.time_tick = tick;
        return read([ENTER], item_use_pocket_watch)[0]!.text;
    };
    assert.deepEqual([0, 1, 23, 24, 32, 36, 71].map(watch), ["12:00 AM", "12:30 AM", " 7:60 AM", " 8:00 PM", "10:60 PM", "12:00 PM", "11:60 PM"]);
    setOption("pocket_watch_time", true);
    assert.deepEqual([0, 1, 23, 24, 32, 35, 36, 71].map(watch), ["12:00 AM", "12:20 AM", " 7:40 AM", " 8:00 AM", "10:40 AM", "11:40 AM", "12:00 PM", "11:40 PM"]);
});

test("option equip_extra_key: after YES the question goes away without another key", () => {
    const SWORD = 10, WORN = 0x10;
    /** Puts it on, and returns how many keys the game has taken. */
    const taken = (): number => {
        const player = new Player([ENTER, ENTER, ENTER]);
        host.attach(player);
        item_ptr(SWORD).kind &= ~WORN;
        carry(SWORD);
        item_equip(SWORD);
        assert.ok(item_ptr(SWORD).kind & WORN);
        assert.equal(g.window_stack_top, 0);
        return player.taken;
    };
    assert.equal(taken(), 2);
    setOption("equip_extra_key", true);
    assert.equal(taken(), 1);
});

test("the last item can be used again from the empty list, but not with the option", () => {
    const uses = (keys: readonly number[]): [number, GameEvent[]] => {
        carry(BALM);
        const events: GameEvent[] = [];
        setGameListener((event) => events.push(event));
        const shown = read(keys, item_cmd_menu);
        return [shown.filter(({ source }) => source?.kind === "message" && source.number === 374).length, events];
    };
    const [USE, CLOSE] = [[ENTER, DOWN, ENTER], ENTER]; // the item, then Use; the message
    const [twice, events] = uses([...USE, CLOSE, ...USE, CLOSE, ESC]);
    assert.equal(twice, 2);
    assert.deepEqual(events.map(({ time: _, ...event }) => event), [{ kind: "itemUsedUp", item: BALM }]);
    setOption("last_item_again", true);
    assert.equal(uses([...USE, CLOSE])[0], 1); // and then the menu is over without Esc
});

test("a game is saved and loaded again: the file, the events, and the place for data fixes", () => {
    const files: [string, Uint8Array][] = [];
    const events: string[] = [];
    dos.onSaved = (name, data) => files.push([name, data]);
    setGameListener((event) => events.push("slot" in event ? `${event.kind} ${event.slot}` : event.kind));
    setStatePatches([{ id: "rich", sources: ["save"], apply: () => (g.gold = 777) }]);
    Object.assign(g.date, { year: 30, month: 11, day: 8, tick: 40 });
    g.gold = 123;
    g.cur_port = g.prev_port = 5;
    const YES = ENTER;
    host.attach(new Typist([DOWN, DOWN, ENTER, YES]));
    assert.equal(save_load_menu(SaveMenu.save), 0);

    assert.deepEqual(files.map(([name]) => name), ["KOUKAI2.DAT"]);
    const file = files[0]![1];
    assert.equal(Buffer.from(file.subarray(1 + 2 * 15, 1 + 2 * 15 + 11)).toString(), "Dec/ 9/1531");
    assert.deepEqual([...file.subarray(1 + 2 * 15 + 11, 1 + 3 * 15)], [0, 5, g.hero_id, 0]);
    const slot = file.subarray(SAVE_HEADER_SIZE + 2 * SAVE_SLOT_SIZE);
    assert.deepEqual(slot.slice(0, STATE_SIZE), ds.readCopy(STATE_BASE, STATE_SIZE));

    g.gold = 5;
    g.date.year = 22;
    host.attach(new Typist([DOWN, DOWN, ENTER, YES]));
    assert.equal(save_load_menu(SaveMenu.load), 1);
    assert.equal(g.gold, 777, "the patch");
    assert.equal(g.resume_date.year, 30);
    assert.deepEqual(events, ["gameSaved 2", "gameLoaded 2"]);
    assert.equal(files.length, 1, "loading writes nothing");
});

test("a screen reader hears the settings with their values, and the buttons of the journal", () => {
    g.options |= 1;
    g.scroll_range = 9;
    const settings = labels([ENTER, DOWN, DOWN, DOWN, RIGHT, ENTER, ESC], options_settings_screen);
    assert.deepEqual(settings, [
        "Graphics Delay: on", "Graphics Delay: off", "BGM: on", "Mouse Delay: 2 of 4, less", "Scroll Range: 9 of 10, less", "Scroll Range: 9 of 10, more",
        "Scroll Range: 10 of 10, more",
    ].map((text) => text.replace("2 of 4", `${g.mouse_sensitivity} of 4`)));

    const log = mem_get_seg(g.log_buffer_handle);
    for (let i = 0; i < 5; i++) {
        [(21 * 12 + i) * 31, 9, i].forEach((word, k) => ram.wr16(log, 16 * i + 2 * k, word)); // found port i in the month i
    }
    ram.wr16(log, 16 * 5, 0xFFFF);
    assert.deepEqual(labels([ENTER, ENTER, ESC], journal_show), ["Previous Page", "Next Page", "Previous Page"]);
});

test("texts say where they come from: an item's description, an event in the journal", () => {
    const card = read([], () => item_draw_info(2, 1));
    assert.deepEqual(card.find(({ source }) => source?.kind === "file")!.source, { kind: "file", file: "ITEM.MES", from: 2 * 0xAC });
    const title = card.find(({ text }) => text.startsWith("Long Sword"))!;
    assert.deepEqual(title.args.map((arg) => (typeof arg === "number" ? arg : arg.source)), [
        { kind: "name", of: "item", id: 2, field: "name" }, { kind: "literal", address: g.item_type_name_ptrs(0) },
    ]);
    assert.deepEqual(title.source, { kind: "literal", address: G.fmt_item_title });
});

test("a map says what it shows: the place in the world, and the tile that each piece was made from", () => {
    const scenes: Scene[] = [];
    const cells: { context: DrawContext; from: unknown }[] = [];
    setSceneShown((scene) => scenes.push(scene));
    setGfxTrace((op) => {
        const context = gfxContext.current;
        if (op.kind === "blit" && context?.["cell"]) {
            cells.push({ context, from: assets.find(op.source.seg, op.source.off, 32)?.asset });
        }
    });
    g.cur_port = 0;
    const place = discovery_ptr(item_ptr(80).stat = 17);
    careful();
    host.attach(new Typist([ENTER]));
    item_use_treasure_map(80);
    const map = scenes[0]!;
    assert.ok(map.scene === "treasure_map");
    assert.equal(cells.length, 48 * 48);
    const cell = cells[0]!.context["cell"] as MapCell;
    assert.deepEqual([cell.column, cell.row], [map.left % 2160, map.top]);
    const at = cells.map(({ context }) => context["cell"] as MapCell).find(({ column, row }) => column === place.x && row === place.y)!;
    assert.equal(at.tile, 124, "the cross is there");
    const small = cells[0]!.from as { kind: string; tile: { asset: unknown; from: number } };
    assert.equal(small.kind, "shrunk");
    assert.deepEqual(small.tile.asset, { kind: "ls11", file: "DATA1.LZW", entry: 11, limit: 0 });
    assert.equal(small.tile.from, cell.tile * 0x80);
});

test("with a narrow font, the names on the port map stay in the middle and in their frames", () => {
    careful();
    g.cur_port = 0;
    town_load_entrances();
    town_load_map();
    Object.assign(g, { town_view_x: 30, town_view_y: 30, town_player_x: 10, town_player_y: 10 });
    const middles = (letter: number): Map<string, number> => new Map(read([ENTER], port_map_view).map(({ text, x }) => [text, x + text.length * letter / 2]));
    const wide = middles(8);
    set_text_font(new PixelFont((code) => (code >= 0x20 && code < 0x80 ? { width: 5, rows: new Array<number>(16).fill(0b11110) } : undefined)));
    const narrow = middles(5);
    assert.ok(wide.size > 3 && narrow.size >= wide.size);
    for (const [name, middle] of wide) {
        assert.ok(Math.abs(narrow.get(name)! - middle) <= 8, `${name}: ${narrow.get(name)}, not ${middle}`);
    }
});

test("the slowest ship at sea: found with the type of the ship as in the original, or with its sails", () => {
    g.cur_port = ID_NONE;
    g.wind = 0;
    g.hero_fleet.heading = 0;
    ui_set_default_bar_colors();
    for (const slot of [0, 1]) {
        Object.assign(ship_slot_ptr(slot), { ship: slot, status: 0x10, sailors: 50, power: 10 * (slot + 1), turn: 0, guns: 0, durability: 100 });
        Object.assign(ship_ptr(slot), { type: slot, max_sailors: 50 });
        Object.assign(ship_type_ptr(slot), { min_sailors: 50, capacity: 1000, sail_kind: 1 - slot });
        Object.assign(supply_ptr(slot), { captain: 10 + slot, helm: 10, lookout: 0, water: 0, food: 0, lumber: 0, shot: 0 });
        for (let i = 0; i < CARGO_PLACES; i++) {
            supply_ptr(slot).set_cargo_qty(i, 0);
        }
        Object.assign(person_ptr(10 + slot), { sea_level: 0, seamanship: 75 });
    }
    // by the type, the first ship has bad sails; by the kind of its sails, the second one
    g.set_wind_sail_table(0, 1);
    g.set_wind_sail_table(1, 10);
    /** Power of the ship that the panel shows: the bar's length in pixels. */
    const power = (): number => {
        let length = 0;
        setGfxTrace((op) => void (op.kind === "fill" && op.y === 40 + 96 + 2 && op.color === g.bar_fill_color && (length = op.w)));
        sea_draw_side_panel();
        return length;
    };
    assert.equal(power(), 5);
    setOption("nominal_speed_sails", true);
    assert.equal(power(), 10);
});
