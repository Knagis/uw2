// What the comparison with the original can't show in the menus Fleet and Crew: options, events, labels and contexts. The rest: decomp repo, tools/port/tests/
// fleet_cards.py, fleet_menu.py, crew_menu.py.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { FLEET_SHIPS, ID_NONE, MATES_MOST } from "../src/game/gen/limits.ts";
import { ORIGINAL_FONT, set_text_font } from "../src/game/kl/text/font.ts";
import { PixelFont } from "../src/game/kl/text/pixel_font.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { type DrawContext, gfxContext, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { setTextShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { game_init_runtime_state } from "../src/game/main_exe/core/newgame.ts";
import { person_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import {
    cmd_assign_officer, cmd_draw_officer_names, cmd_order_rations, cmd_set_ship_captain, crew_panel, crew_transfer_confirm_dismiss, crew_wages_list,
} from "../src/game/main_exe/port/crew_menu.ts";
import { sailors_at_work } from "../src/game/main_exe/port/crew_split.ts";
import { cmd_confirm_scrap_ship } from "../src/game/main_exe/port/fleet_menu.ts";
import { fleet_show_formation } from "../src/game/main_exe/port/fleet_view.ts";
import { redraw_whole_view, with_crew_list } from "../src/game/main_exe/port/panel_menus.ts";
import { town_load_entrances, town_load_map } from "../src/game/main_exe/port/town.ts";
import { u16 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";
import { Typist } from "./typist.ts";

const [ENTER, ESC, RIGHT, DOWN] = [0x1C0D, 0x011B, 0x4D00, 0x5000] as const;
const typed = (text: string): number[] => [...text].map((char) => 0x0200 | char.charCodeAt(0));
/** Two captains and two others. */
const [ANNA, BEN, CARL, DORA] = [10, 11, 12, 13] as const;

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    game_set_hero_record_ptrs();
    game_init_runtime_state();
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, [ANNA, BEN, CARL, DORA][i] ?? ID_NONE);
    }
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const status = slot < 3 ? 0x10 : 0;
        Object.assign(ship_slot_ptr(slot), { ship: slot, status, sailors: 20, durability: 50, max_durability: 60, power: 40 + slot, turn: 70 + slot, guns: 0 });
        Object.assign(ship_ptr(slot), { type: slot, max_sailors: 50, max_cargo: 100 });
        Object.assign(supply_ptr(slot), { captain: slot < 3 ? [g.hero_id, ANNA, BEN][slot]! : ID_NONE, helm: 30, lookout: 20, load: 0 });
    }
    g.hero.post = Post.commodore;
    for (const [mate, post] of [[ANNA, Post.captain], [BEN, Post.captain], [CARL, Post.bookkeeper], [DORA, Post.navigator]] as const) {
        Object.assign(person_ptr(mate), { post, loyalty: 50, sea_level: 0, seamanship: 75 });
    }
});
afterEach(() => {
    setOption("crew_split_rounding", false);
    setOption("ship_table_left", false);
    setOption("wages_in_tens", false);
    setOption("nominal_speed_sails", false);
    setGfxTrace(undefined);
    setTextShown(undefined);
    setFocusChanged(undefined);
    setGameListener(undefined);
    set_text_font(ORIGINAL_FONT);
});

/** The texts that appear while someone types. */
function read(keys: readonly number[], run: () => void): TextShown[] {
    const shown: TextShown[] = [];
    host.attach(new Typist(keys));
    setTextShown((text) => shown.push(text));
    run();
    setTextShown(undefined);
    return shown;
}

/** What happens meanwhile. */
function events(keys: readonly number[], run: () => void): object[] {
    const seen: GameEvent[] = [];
    host.attach(new Typist(keys));
    setGameListener((event) => seen.push(event));
    run();
    setGameListener(undefined);
    return seen.map(({ time: _, ...event }) => event);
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

test("a raise of 9 gold makes a mate more loyal for nothing, but not with the option", () => {
    const CARLS_PLACE = 2;
    const raise_to = (gold: number): [number, number, object[]] => {
        g.set_mate_wages(CARLS_PLACE, 10);
        person_ptr(CARL).loyalty = 50;
        const happened = events([...typed(String(gold)), ENTER, ENTER], () => crew_wages_list(CARL));
        return [10 * g.mate_wages(CARLS_PLACE), person_ptr(CARL).loyalty, happened];
    };
    const raised = [{ kind: "wagesRaised", mate: CARL, wages: 150 }];
    assert.deepEqual(raise_to(109), [100, 51, []]);
    assert.deepEqual(raise_to(159), [150, 61, raised]);
    setOption("wages_in_tens", true);
    assert.deepEqual(raise_to(109), [100, 50, []]);
    assert.deepEqual(raise_to(159), [150, 60, raised]);
});

test("the slowest ship in Fleet Info: found with the type of the ship as in the original, or with its sails", () => {
    g.wind = 0;
    g.hero_fleet.heading = 0;
    for (const slot of [0, 1, 2]) {
        Object.assign(ship_type_ptr(slot), { min_sailors: 200, capacity: 1000, sail_kind: 2 - slot });
        g.set_wind_sail_table(slot, 4 + 2 * slot);
    }
    Object.assign(g.hero, { sea_level: 0, seamanship: 75 });
    /** Tacking of the ship that the panel shows. */
    const tacking = (): number => {
        const text = read([ENTER], () => fleet_show_formation(g.hero.fleet)).find(({ text: line }) => line.startsWith("Tacking"))!.text;
        return Number(/\d+/.exec(text)![0]);
    };
    assert.equal(tacking(), 70);
    setOption("nominal_speed_sails", true);
    assert.equal(tacking(), 72);
});

test("Fleet Info says which ship of which fleet each picture is", () => {
    const pictures: (DrawContext | undefined)[] = [];
    setGfxTrace((op) => {
        if (op.kind === "pictureDecode") {
            pictures.push(gfxContext.current);
        }
    });
    host.attach(new Typist([ENTER]));
    fleet_show_formation(g.hero.fleet);
    assert.deepEqual(pictures, [0, 1, 2].map((place) => ({ scene: "fleet info", fleet: g.hero.fleet, place })));
});

test("events: a ship scrapped, captains changed, a duty, sailors sent away", () => {
    const YES = ENTER, NO = [RIGHT, ENTER];
    assert.deepEqual(events(NO, () => cmd_confirm_scrap_ship(1)), []);
    const [scrapped] = events([YES], () => cmd_confirm_scrap_ship(2)) as { kind: string; type: number; name: string }[];
    assert.deepEqual([scrapped!.kind, scrapped!.type, typeof scrapped!.name], ["shipScrapped", 2, "string"]);

    assert.deepEqual(events([], () => cmd_set_ship_captain(1, ANNA)), [], "she is the captain already");
    const places_changed = [{ kind: "captainChanged", ship: 1, captain: g.hero_id }, { kind: "captainChanged", ship: 0, captain: ANNA }];
    assert.deepEqual(events([], () => cmd_set_ship_captain(1, g.hero_id)), places_changed);
    assert.deepEqual(events([], () => cmd_set_ship_captain(0, DORA)), [{ kind: "captainChanged", ship: 0, captain: DORA }]);
    assert.deepEqual([ANNA, DORA].map((mate) => person_ptr(mate).post), [Post.navigator, Post.captain]);

    g.duty_first_mate = ID_NONE;
    assert.deepEqual(events([ENTER, ENTER], () => cmd_assign_officer(0)), [{ kind: "dutyAssigned", mate: ANNA, post: Post.first_mate }]);
    assert.deepEqual(events([ENTER, ENTER], () => cmd_assign_officer(0)), [], "again");

    g.crew_dismiss_count = 12;
    assert.deepEqual(events(NO, () => crew_transfer_confirm_dismiss()), []);
    assert.deepEqual(events([YES], () => crew_transfer_confirm_dismiss()), [{ kind: "sailorsDismissed", sailors: 12 }]);
});

test("a screen reader hears what the buttons of Assign Crew and Rations are for, and the percentages", () => {
    assert.deepEqual(labels([ENTER, RIGHT, DOWN, ENTER, ESC], () => crew_panel(0)), [
        "Navigation: 30 %, less", "Navigation: 29 %, less", "Navigation: 29 %, more", "Lookout: 21 %, more", "Lookout: 22 %, more",
    ]);
    [g.water_ration, g.food_ration] = [100, 60];
    g.menu_cursor = 0; // the cursor begins where it was in the last menu
    assert.deepEqual(labels([RIGHT, ENTER, DOWN, ENTER, ESC], cmd_order_rations), [
        "Water: 100 %, less", "Water: 100 %, more", "Water: 100 %, more", "Food: 60 %, more", "Food: 61 %, more",
    ]);
});

test("option crew_split_rounding: nobody is shown where the share is 0 %, and nobody is missing", () => {
    const [ship, supply] = [ship_slot_ptr(0), supply_ptr(0)];
    const split = (sailors: number, helm: number, lookout: number): number[] => {
        Object.assign(supply, { helm, lookout });
        ship.sailors = u16(sailors);
        const { helm: steer, lookout: look, combat } = sailors_at_work(ship.sailors, supply);
        return [steer, look, combat];
    };
    const shown = (): string[] => {
        const texts: string[] = [];
        setTextShown(({ text }) => texts.push(text.trim()));
        host.attach(new Typist([ESC]));
        crew_panel(0);
        setTextShown(undefined);
        return texts.filter((text) => text.includes("%"));
    };
    assert.deepEqual(split(16, 74, 26), [11, 4, 1]);
    const original = shown();
    setOption("crew_split_rounding", true);
    assert.deepEqual(split(16, 74, 26), [12, 4, 0]);
    assert.deepEqual([original.map((text) => Number.parseInt(text, 10)), shown().map((text) => Number.parseInt(text, 10))], [[11, 4, 1], [12, 4, 0]]);
    assert.deepEqual([split(1, 50, 25), split(3, 34, 33), split(400, 0, 0), split(0, 50, 25)], [[0, 0, 1], [1, 1, 1], [0, 0, 400], [0, 0, 0]]);
    for (const sailors of [1, 2, 5, 16, 33, 99, 101, 250]) {
        for (let helm = 0; helm <= 100; helm += 3) {
            for (let lookout = 0; lookout <= 100 - helm; lookout += 7) {
                const men = split(sailors, helm, lookout), shares = [helm, lookout, 100 - helm - lookout];
                assert.equal(men.reduce((sum, n) => sum + n), sailors);
                assert.ok(men.every((n, i) => Math.abs(n - shares[i]! * sailors / 100) < (men[0] === 0 ? 2 : 1) && (shares[i] !== 0 || n === 0)), `${sailors} ${helm} ${lookout}: ${men}`);
                assert.ok(men[0]! > 0 || helm * sailors < 100, "such a ship can't sail");
            }
        }
    }
});

test("with a narrow font, the names in Change Job Duty are still filled up to the same column", () => {
    [g.duty_first_mate, g.duty_bookkeeper, g.duty_navigator] = [ANNA, CARL, ID_NONE];
    /** Where the last blank of each row ends, in pixels. */
    const ends = (width: number): number[] => {
        const rows = new Map<number, number>();
        for (const { x, y, text } of read([], cmd_draw_officer_names)) {
            rows.set(y, Math.max(rows.get(y) ?? 0, x + text.length * width));
        }
        return [...rows.values()];
    };
    assert.deepEqual(ends(8), [408, 408, 408]);
    set_text_font(new PixelFont((code) => (code >= 0x20 && code < 0x80 ? { width: 6, rows: new Array<number>(16).fill(0b111110) } : undefined)));
    for (const end of ends(6)) {
        assert.ok(end > 408 - 6 && end <= 408, String(end));
    }
});

test("option ship_table_left: the table of the ships goes away with what has shown it", () => {
    g.cur_port = g.prev_port = 0;
    town_load_entrances();
    town_load_map();
    redraw_whole_view();
    const town = Buffer.from(screen.readCopy());
    let table: Buffer | undefined;
    const show = (): Buffer => {
        with_crew_list(() => (table = Buffer.from(screen.readCopy())));
        return Buffer.from(screen.readCopy());
    };
    assert.ok(show().equals(table!) && !table!.equals(town), "in the original it stays");
    setOption("ship_table_left", true);
    assert.ok(show().equals(town));
});
