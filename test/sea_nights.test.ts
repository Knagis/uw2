// What the comparison with the original can't show of weather, nights, events and the lookout at sea: what listeners are told, and the options. The rest: decomp repo,
// tools/port/tests/sea_weather.py, sea_nights.py, sea_sights.py.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { ItemId, PersonId, ShipSlotId } from "../src/game/gen/ids.ts";
import { DISCOVERIES, FLEET_SHIPS, ID_NONE, MATES_MOST, PORTS } from "../src/game/gen/limits.ts";
import { setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { Ending } from "../src/game/main_exe/core/ending.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { discovery_ptr, item_ptr, person_ptr, port_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { opt, type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { item_use_balm, item_use_instrument } from "../src/game/main_exe/port/items.ts";
import { sea_fog_effect, sea_storm_effect } from "../src/game/main_exe/sea/bad_weather.ts";
import { sea_crew_check_game_over, sea_rats_check, sea_scurvy_daily } from "../src/game/main_exe/sea/illness.ts";
import { sea_lookout_tick } from "../src/game/main_exe/sea/lookout.ts";
import { sea_event_dispatch, SeaEvent } from "../src/game/main_exe/sea/sea_events.ts";
import { sea_missing_ship_check } from "../src/game/main_exe/sea/ships_lost.ts";
import { STAYS_TODAY, Weather } from "../src/game/main_exe/sea/sea_state.ts";
import { sea_storm_start } from "../src/game/main_exe/sea/weather.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const ENTER = 0x1C0D, ESC = 0x011B;
const SHIP = 0x10, MIXED_FACE = 0xC000;
const DROWNS: PersonId = 81, IN_A_STORY: PersonId = 85;
const NAMES = ["Anna", "Bona", "Carla", "Dora"];

/** The hero at sea with three ships: his own, one of somebody from a story, and one of somebody special to nobody. The numbers of the ships aren't those of their places. */
beforeEach(() => {
    startGame();
    g.hero_id = 0;
    newgame_init();
    g.rand_state = 4711;
    g.cur_port = ID_NONE;
    Object.assign(g.hero_fleet, { x: 60, y: 320 });
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, [IN_A_STORY, DROWNS][i] ?? ID_NONE);
    }
    for (let slot: ShipSlotId = 0; slot < FLEET_SHIPS; slot++) {
        Object.assign(ship_slot_ptr(slot), { status: slot < 3 ? SHIP : 0, ship: slot + 1, sailors: 100, durability: 100, max_durability: 100 });
        Object.assign(supply_ptr(slot), { captain: [0, IN_A_STORY, DROWNS][slot] ?? ID_NONE, morale: 100, water: 1000, food: 1000 });
        Object.assign(ship_ptr(slot + 1), { type: slot + 2 });
    }
    NAMES.forEach((name, ship) => ds.write(ship_ptr(ship).name, Buffer.from(`${name}\0`)));
    Object.assign(person_ptr(IN_A_STORY), { portrait: 5, post: Post.first_mate, luck: 0 });
    Object.assign(person_ptr(DROWNS), { portrait: MIXED_FACE | 5, post: Post.captain, luck: 0 });
});
afterEach(() => {
    for (const id of Object.keys(opt) as OptionId[]) {
        setOption(id, false);
    }
    setGameListener(undefined);
    setTextShown(undefined);
});

/** What listeners are told meanwhile, and the texts that appear while somebody presses these keys, or Enter. */
function watch(run: () => void, ...keys: number[]): { readonly told: object[]; readonly text: string } {
    const told: object[] = [], texts: string[] = [];
    host.attach(new Player(keys.length > 0 ? keys : [ENTER, ENTER, ENTER, ENTER]));
    setGameListener(({ time: _, ...event }) => told.push(event));
    setTextShown(({ text }) => texts.push(text));
    run();
    setGameListener(undefined);
    setTextShown(undefined);
    return { told, text: texts.join("") };
}

/** The random numbers with which it does what is wanted. */
function with_luck(run: () => void, is_it: () => boolean): { readonly told: object[]; readonly text: string } {
    const before = g.rand_state;
    for (let seed = before; seed < before + 5000; seed++) {
        g.rand_state = seed;
        const seen = watch(run);
        if (is_it()) {
            return seen;
        }
    }
    return assert.fail("it never happens");
}

test("events: a storm begins and ends", () => {
    g.wind = 3;
    g.balm_days = 0;
    assert.deepEqual(watch(sea_storm_start).told, [{ kind: "weatherBegan", weather: "storm" }]);
    assert.deepEqual(watch(item_use_balm).told, [{ kind: "weatherEnded", weather: "storm" }]);
    assert.deepEqual(watch(item_use_balm).told, []);
    g.weather = Weather.fog; // not in an area of fog
    assert.deepEqual(watch(sea_fog_effect).told, [{ kind: "weatherEnded", weather: "fog" }]);
});

test("events: ships sink in a storm, and the game ends with the hero's own", () => {
    g.weather = Weather.storm | STAYS_TODAY;
    ship_slot_ptr(1).durability = ship_slot_ptr(2).durability = 1;
    const { told, text } = watch(sea_storm_effect);
    assert.deepEqual(told, [
        { kind: "shipLost", cause: "storm", captain_lost: false, captain: IN_A_STORY, name: "Carla", type: 3 },
        { kind: "shipLost", cause: "storm", captain_lost: true, captain: DROWNS, name: "Dora", type: 4 },
    ]);
    assert.match(text, /Carla was wrecked.*miraculously rescued.*Dora was wrecked/s);
    ship_slot_ptr(0).durability = 1;
    assert.deepEqual(watch(sea_storm_effect).told, []);
    assert.equal(g.exit_code, Ending.storm);
});

test("option missing_ship_name: a mate names the ship that is missing", () => {
    const missing = (): { told: object[]; text: string } => with_luck(sea_missing_ship_check, () => ship_slot_ptr(2).status === 0);
    const { told, text } = missing();
    assert.deepEqual(told, [{ kind: "shipLost", cause: "missing", captain_lost: true, captain: DROWNS, name: "Dora", type: 4 }]);
    assert.match(text, /Carla is missing/);

    Object.assign(ship_slot_ptr(2), { status: SHIP, ship: 3 });
    supply_ptr(2).captain = DROWNS;
    ship_ptr(3).type = 4;
    setOption("missing_ship_name", true);
    assert.match(missing().text, /Dora is missing/);
});

test("events: rats, scurvy, and nobody is left", () => {
    g.hero.luck = 0;
    g.days_at_sea = 100;
    assert.deepEqual(with_luck(sea_rats_check, () => (g.weather & 0x10) !== 0).told, [{ kind: "ratsCame" }]);
    for (const person of [0, IN_A_STORY, DROWNS]) {
        person_ptr(person).knowledge = 0;
    }
    const { told } = with_luck(sea_scurvy_daily, () => (g.weather & 0x20) !== 0);
    const left = [0, 1, 2].map((slot) => ship_slot_ptr(slot).sailors);
    assert.deepEqual(told, [{ kind: "scurvyCame" }, { kind: "sailorsLost", sailors: 300 - left[0]! - left[1]! - left[2]! }]);
    for (let slot = 0; slot < 3; slot++) {
        ship_slot_ptr(slot).sailors = 0;
    }
    assert.deepEqual(watch(sea_scurvy_daily).told, []);
    assert.match(watch(sea_crew_check_game_over).text, /lost our entire crew/);
    assert.equal(g.exit_code, Ending.crew_lost);
});

test("option trade_in_record: the record of a ship that has vanished is free again", () => {
    const type_left = (): number => {
        const before = ds.readCopy(0, 0xC000);
        watch(() => sea_event_dispatch(SeaEvent.vanishing_ship));
        const { type } = ship_ptr(3);
        ds.write(0, before);
        return type;
    };
    assert.equal(type_left(), 4);
    setOption("trade_in_record", true);
    assert.equal(type_left(), ID_NONE);
});

test("option instrument_without_mates: a hero without Celestial Navigation and without mates tries it himself", () => {
    const [SEXTANT, NAVIGATOR]: readonly [ItemId, PersonId] = [21, DROWNS];
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, ID_NONE);
    }
    g.hero.skills = 0;
    person_ptr(NAVIGATOR).skills = 0x10;
    g.set_list_result(0, NAVIGATOR); // from the last list
    const measures = (...keys: number[]): string => {
        g.rand_state = 4711;
        return watch(() => item_use_instrument(item_ptr(SEXTANT)), ...keys).text;
    };
    const guess = /I'll just have to try it myself, then\./;
    const [right, esc] = [measures(ENTER, ENTER, ENTER), measures(ENTER, ESC, ENTER, ENTER)];
    assert.ok(!guess.test(right) && guess.test(esc), "Enter in an empty list is somebody who isn't there");
    setOption("instrument_without_mates", true);
    const alone = measures(ENTER, ENTER);
    assert.ok(guess.test(alone) && !/Please select a mate/.test(alone), alone);
    g.set_mate_roster(0, NAVIGATOR);
    assert.match(measures(ENTER, ENTER, ENTER), /Please select a mate.*Dora/, "with mates as before");
});

test("events: something strange happens; a ship vanishes", () => {
    const { told, text } = watch(() => sea_event_dispatch(SeaEvent.vanishing_ship));
    assert.deepEqual(told, [
        { kind: "shipLost", cause: "vanished", captain_lost: false, captain: DROWNS, name: "Dora", type: 4 }, { kind: "metAtSea", what: SeaEvent.vanishing_ship },
    ]);
    assert.match(text, /Aaaah! Commodore, look at the sea!.*one of the ships had vanished/s);
    ship_slot_ptr(1).status = 0;
    assert.deepEqual(watch(() => sea_event_dispatch(SeaEvent.whales)), { told: [], text: "" }); // only the hero's own ship is left
});

test("option storm_sound_lost: the storm is heard again after something strange has happened", () => {
    /** Presses Enter and writes down which voices the sound driver gets. */
    class Listener extends Player {
        public readonly voices: number[] = [];
        public override sound(ax = 0, bx = 0, dx = 0): number {
            if (ax >>> 8 === 5 && dx !== 0) {
                this.voices.push(dx);
            }
            return super.sound(ax, bx);
        }
    }
    const sounds = (weather: number): number[] => {
        const listener = new Listener([ENTER, ENTER, ENTER]);
        host.attach(listener);
        g.weather = weather;
        sea_event_dispatch(SeaEvent.manta_ray);
        return listener.voices;
    };
    g.fmdrv_present = 1;
    const [scream, storm] = [g.fmvoice_scream.p, g.fmvoice_storm.p];
    assert.deepEqual(sounds(Weather.storm), [scream, scream]);
    setOption("storm_sound_lost", true);
    assert.deepEqual(sounds(Weather.storm), [scream, scream, storm]);
    assert.deepEqual(sounds(Weather.calm), [scream, scream]);
});

test("events: the lookout sees a port, then a village", () => {
    g.view_x = 48;
    g.view_y = 308;
    const close = { x: 61, y: 321 };
    for (let port = 0; port < PORTS.count; port++) {
        port_ptr(port).flags |= 0x10;
    }
    for (let place = 0; place < DISCOVERIES.count; place++) {
        discovery_ptr(place).flags |= 0x40;
    }
    Object.assign(port_ptr(20), close).flags &= ~0x10;
    Object.assign(discovery_ptr(30), close).flags = 0;
    assert.deepEqual(watch(sea_lookout_tick).told, [{ kind: "portSighted", port: 20 }]);
    assert.deepEqual(watch(sea_lookout_tick).told, [{ kind: "villageSighted", discovery: 30 }]);
    assert.deepEqual(watch(sea_lookout_tick), { told: [], text: "" });
});
