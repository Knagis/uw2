// Who speaks, for those who draw or read aloud in their own way; what a visit to a building reports.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { NOBLE_KING_FIRST } from "../src/game/gen/limits.ts";
import { text_puts } from "../src/game/kl/text/console.ts";
import { setStandIn } from "../src/game/machine/exit.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { gfxContext, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { type Device, host } from "../src/game/machine/host.ts";
import type { Speaker } from "../src/game/machine/speakers.ts";
import { setTextShown, textOrigin } from "../src/game/machine/text_trace.ts";
import { crew_say_first_mate_first, Post } from "../src/game/main_exe/core/crew.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { text_print_message } from "../src/game/main_exe/core/messages.ts";
import { fame_ptr, noble_ptr, person_ptr, port_ptr, waitress_ptr } from "../src/game/main_exe/core/tables.ts";
import { town_enter_building, town_entry_refused } from "../src/game/main_exe/port/doors.ts";
import { Building, town_load_entrances, town_load_map } from "../src/game/main_exe/port/town.ts";
import { dialog_vendor_say, ui_named_panel_open, ui_person_say, ui_ruler_panel_open, ui_ruler_say, ui_talk_message } from "../src/game/main_exe/ui/talk.ts";
import { ui_open_window, ui_window_close } from "../src/game/main_exe/ui/window.ts";
import { startGame } from "./game-state.ts";

const ENTER = 0x1C0D;
/** Somebody who presses Enter again and again, after a few looks. A countdown gets smaller with each look at it. */
function impatient(): Device {
    let [looks, retrace, countdown] = [0, 0, 0];
    return {
        key: (ah) => {
            if (ah === 0) {
                looks = 0;
                return ENTER;
            }
            return ah === 1 && ++looks > 8 ? ENTER : 0;
        },
        sound: (ax, bx) => {
            countdown = ax & 0xFF ? bx : Math.max(0, countdown - 1);
            return countdown;
        },
        io: () => (retrace ^= 8),
    };
}
const HERO = 3, MATE = 77, NOBODY = 0xFF;

beforeEach(() => {
    startGame();
    host.attach(impatient());
    g.hero_id = HERO;
    game_set_hero_record_ptrs();
    for (let i = 0; i < 30; i++) {
        g.set_mate_roster(i, NOBODY);
    }
    g.set_mate_roster(4, MATE);
    person_ptr(MATE).post = Post.bookkeeper;
});
afterEach(() => {
    setGfxTrace(undefined);
    setTextShown(undefined);
    setGameListener(undefined);
    setStandIn(undefined);
});

/** Who says each text while `run` runs: [first letters, speaker]. */
function spoken(run: () => void): [string, Speaker | undefined][] {
    const heard: [string, Speaker | undefined][] = [];
    setTextShown(({ text }) => heard.push([text.slice(0, 9), gfxContext.current?.speaker]));
    run();
    setTextShown(undefined);
    return heard;
}

test("what is written into somebody's window is said by him, until the window is closed", () => {
    const heard = spoken(() => {
        assert.equal(crew_say_first_mate_first(), MATE);
        text_print_message(839);
        ui_open_window(0, 0, 39, 144, 0); // on top of it, for something else
        text_print_message(765);
        ui_window_close();
        text_print_message(841);
        ui_window_close();
        ui_open_window(20, 192, 39, 144, 0); // in the same place, as large
        text_print_message(765);
    });
    const mate: Speaker = { who: "mate", person: MATE };
    assert.deepEqual(heard, [["Commodore", mate], ["It's clos", undefined], ["Arrgh, we", mate], ["It's clos", undefined]]);
});

test("the hero, a sailor, a stranger, the vendor, a barmaid and a king", () => {
    const say = (): void => text_puts(G.str_adventure);
    const king = noble_ptr(NOBLE_KING_FIRST).name, waitress = waitress_ptr(5).name;
    const speakers = spoken(() => {
        for (const person of [HERO, 50, NOBODY]) {
            ui_person_say(person);
            say();
            dialog_vendor_say(845); // the vendor says something while the window is open
            say();
            ui_window_close();
        }
        ui_named_panel_open(12, waitress);
        ui_talk_message(842);
        ui_window_close();
        ui_ruler_panel_open(30, king);
        ui_person_say(HERO);
        ui_ruler_say(842);
    }).map(([, speaker]) => speaker);
    const [hero, sailor, stranger, vendor]: Speaker[] = [{ who: "hero", person: HERO }, { who: "person", person: 50 }, { who: "stranger" }, { who: "vendor" }];
    const named: Speaker = { who: "named", face: 12, name: { kind: "name", of: "waitress", id: 5, field: "name" } };
    const ruler: Speaker = { who: "ruler", face: 30, name: textOrigin(king).source };
    assert.deepEqual(speakers, [hero, vendor, hero, sailor, vendor, sailor, stranger, vendor, stranger, named, named, ruler, ruler]);
});

/** The hero stands at the door of a building of Lisbon, which belongs to a nation that likes him this much. */
function at_door(building: number, friendship: number): void {
    g.cur_port = 0;
    town_load_entrances();
    town_load_map();
    const door = g.building_entrances.e(building);
    [g.town_view_x, g.town_view_y, g.town_player_x, g.town_player_y] = [0, 0, door.x, door.y];
    g.time_tick = 30;
    fame_ptr(HERO).set_nation_fame(port_ptr(0).flags & 7, friendship);
}

test("a visit: the context of everything that is drawn, and the event", () => {
    const events: GameEvent[] = [];
    setGameListener((event) => events.push(event));
    snr_open_files();
    g.options &= ~0x40; // no story of his own
    setStandIn(() => 0); // inside nothing happens
    at_door(Building.market, 100);
    const contexts = new Set<string>();
    setGfxTrace(() => contexts.add(`${gfxContext.current?.scene} ${gfxContext.current?.["building"]} ${gfxContext.current?.["port"]}`));
    assert.notEqual(town_enter_building(), 0);
    assert.deepEqual([...contexts], [`building ${Building.market} 0`, "town undefined 0"]);
    assert.deepEqual(events.map(({ time, ...event }) => event), [{ kind: "buildingEntered", port: 0, building: Building.market }]);
});

test("robbed at the door, and escaped", () => {
    const events: GameEvent[] = [];
    setGameListener((event) => events.push(event));
    at_door(Building.market, 0);
    const nation = 5;
    for (const swordplay of [0, 100]) {
        g.gold = 1001;
        person_ptr(HERO).swordplay = swordplay;
        person_ptr(HERO).battle_level = 60;
        g.rand_state = 1;
        town_entry_refused(nation, fame_ptr(HERO));
        assert.equal(g.gold, swordplay === 0 ? 251 : 1001);
    }
    assert.deepEqual(events.map(({ time, ...event }) => event), [false, true].map((escaped) => (
        { kind: "chasedAtDoor", port: 0, nation, escaped, gold: escaped ? 0 : 750 })));
});
