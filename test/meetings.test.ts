// Other fleets and ports, seen from the sea: option view_speed, and what listeners hear when the hero arrives in a port.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { PersonId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, FLEETS, ID_NONE, MATES_MOST } from "../src/game/gen/limits.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { fleet_ptr, person_ptr, ship_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { SHIP } from "../src/game/main_exe/port/ships.ts";
import { fleet_calc_speed } from "../src/game/main_exe/sea/fleet_speed.ts";
import { sea_view_fleet_window } from "../src/game/main_exe/sea/fleet_window.ts";
import { port_arrive } from "../src/game/main_exe/sea/port_call.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const [ENTER, ESC, RIGHT] = [0x1C0D, 0x011B, 0x4D00] as const;
const HERO = 3, OTHER: PersonId = 60, THEIR_FLEET = 12;
const NORTH = 0, STRENGTH = 5;

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = HERO;
    game_set_hero_record_ptrs();
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, ID_NONE);
    }
});
afterEach(() => {
    setOption("view_speed", false);
    setGameListener(undefined);
    setTextShown(undefined);
});

/** What View says about the speed of a fleet to the right of the hero's. */
function speed_in_view(): string {
    const said: string[] = [];
    setTextShown(({ text }) => said.push(text));
    host.attach(new Player([RIGHT, RIGHT, ENTER, ENTER, ESC]));
    sea_view_fleet_window();
    return said.find((text) => /knots|anchor/.test(text)) ?? "";
}

test("option view_speed: View shows how fast a fleet sails", () => {
    for (let i = 0; i < FLEETS.count; i++) {
        fleet_ptr(i).flags = 0;
    }
    Object.assign(g.hero_fleet, { x: 60, y: 320 });
    [g.view_x, g.view_y] = [49, 309];
    const fleet = fleet_ptr(THEIR_FLEET);
    Object.assign(fleet, { x: 62, y: 320, flags: 1, admiral: OTHER, heading: NORTH });
    Object.assign(person_ptr(OTHER), { fleet: THEIR_FLEET, sea_level: 20, seamanship: 80 });
    for (let i = 0; i < FLEET_SHIPS; i++) {
        Object.assign(fleet.ships(i), { status: i === 0 ? SHIP : 0, turn: 80, power: 80, ship: 0 });
    }
    ship_ptr(0).flags = 0x10; // sails, no oars
    g.wind = NORTH << 3 | STRENGTH;
    g.current = 0;
    const knots = fleet_calc_speed(NORTH, STRENGTH, fleet, 0, 0) >> 1;
    assert.ok(knots > 1);
    assert.match(speed_in_view(), /anchor/);
    setOption("view_speed", true);
    assert.ok(speed_in_view().includes(`${knots} knots`), speed_in_view());
});

test("events: the hero and a mate reach a higher level when they arrive", () => {
    const MATE: PersonId = 77;
    g.set_mate_roster(0, MATE);
    person_ptr(MATE).post = Post.first_mate;
    for (const person of [HERO, MATE]) {
        Object.assign(person_ptr(person), { sea_level: 1, sea_exp: 0 });
    }
    g.days_at_sea = 9; // 162 points: 30 for level 2, 120 for level 3
    g.cur_port = 0;
    const events: object[] = [];
    setGameListener(({ time: _, ...event }: GameEvent) => events.push(event));
    host.attach(new Player([ENTER, ENTER]));
    port_arrive();
    assert.deepEqual(events, [
        { kind: "levelGained", person: HERO, skill: "navigation", level: 3 }, { kind: "levelGained", person: MATE, skill: "navigation", level: 3 },
    ]);
});
