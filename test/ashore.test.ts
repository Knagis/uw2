// Going ashore: the options for the original's bugs and for the arrow keys, what listeners hear, and what a screen reader says about the places to choose from.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { DiscoveryId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, INVENTORY_SIZE, MATES_MOST } from "../src/game/gen/limits.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { ram } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { discovery_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { ui_show_discovery } from "../src/game/main_exe/port/discovery_card.ts";
import { SHIP } from "../src/game/main_exe/port/ships.ts";
import { shore_go_ashore } from "../src/game/main_exe/sea/ashore.ts";
import { SeaState } from "../src/game/main_exe/sea/sea_state.ts";
import { shore_village_plunder } from "../src/game/main_exe/sea/village.ts";
import type { u8 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const [ENTER, ESC, UP, DOWN, LEFT, RIGHT, FOUR, SIX] = [0x1C0D, 0x011B, 0x4800, 0x5000, 0x4B00, 0x4D00, 0x4B34, 0x4D36] as const;
const HERO = 3;
const [W, A, S, D, Z_AT_W] = [0x1177, 0x1E61, 0x1F73, 0x2064, 0x117A] as const;
const OPTIONS: readonly OptionId[] = ["arrow_keys_steer", "shore_plunder_charm", "ashore_after_card", "more_shortcuts"];
const LAND = 0x41;
const VILLAGE: DiscoveryId = 12; // an ordinary place of the game

let events: object[] = [];

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = HERO;
    game_set_hero_record_ptrs();
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, ID_NONE);
    }
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        Object.assign(ship_slot_ptr(slot), { status: slot < 1 ? SHIP : 0, sailors: 40, ship: 0 });
        Object.assign(supply_ptr(slot), { water: 100, food: 100, lumber: 10, shot: 0 });
    }
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        g.set_inventory(i, ID_NONE);
    }
    Object.assign(g.hero, { luck: 100, intuition: 100, swordplay: 80, battle_level: 10, charm: 80 });
    // far out at sea, but every tile is land
    Object.assign(g.hero_fleet, { x: 60, y: 320 });
    [g.view_x, g.view_y] = [49, 309];
    ram.write((g.tile_map >>> 16) * 16 + (g.tile_map & 0xFFFF), new Uint8Array(96 * 74).fill(LAND));
    g.sea_state = SeaState.anchored;
    events = [];
    setGameListener(({ time: _, ...event }: GameEvent) => events.push(event));
});
afterEach(() => {
    for (const option of OPTIONS) {
        setOption(option, false);
    }
    setGameListener(undefined);
    setFocusChanged(undefined);
});

/** Go Ashore with these keys: what the cursor was on, again and again until the place is chosen. */
function places(...keys: number[]): (string | undefined)[] {
    const seen: (string | undefined)[] = [];
    let choosing = true;
    setFocusChanged((focus) => {
        if (choosing) {
            seen.push(focus?.label?.text);
        }
        choosing &&= focus !== undefined;
    });
    g.menu_cursor = 3;
    host.attach(new Player([...keys, ESC]));
    shore_go_ashore();
    return seen.slice(0, -1);
}

test("the arrow keys choose the place for going ashore", () => {
    assert.deepEqual(places(UP, LEFT, DOWN, RIGHT, SIX, FOUR), ["right, lower", "below, right", "right, lower"]);
    setOption("arrow_keys_steer", true);
    assert.deepEqual(places(UP, UP, LEFT, LEFT, LEFT), ["right, lower", "right, upper", "above, right", "above, left", "left, upper"]);
    assert.deepEqual(places(RIGHT, DOWN, DOWN, LEFT, UP, UP, RIGHT), ["right, lower", "below, right", "below, left", "left, lower", "left, upper", "above, left"]);
    assert.deepEqual(places(SIX, FOUR), ["right, lower", "below, right", "right, lower"]);
    assert.deepEqual(places(W, A), ["right, lower"], "W, A, S and D are letters");
    setOption("more_shortcuts", true);
    assert.deepEqual(places(W, Z_AT_W, A, A, A), ["right, lower", "right, upper", "above, right", "above, left", "left, upper"], "with More shortcuts they are arrows, by their place");
    assert.deepEqual(places(S, S, A, W, D), places(DOWN, DOWN, LEFT, UP, RIGHT));
});

/** Plunders a village and leaves the food there. */
function plunder(charm: u8): u8 {
    g.hero.charm = charm;
    g.shown_discovery = VILLAGE;
    host.attach(new Player([ENTER, ENTER, ESC, ENTER]));
    shore_village_plunder();
    return g.hero.charm;
}

test("who has little charm can't lose any by plundering", () => {
    const charms: readonly u8[] = [0, 1, 2, 49, 50, 51, 52, 100];
    assert.deepEqual(charms.map(plunder), [254, 255, 0, 47, 50, 50, 50, 98]);
    setOption("shore_plunder_charm", true);
    assert.deepEqual(charms.map(plunder), [0, 1, 2, 49, 50, 50, 50, 98]);
});

test("a card doesn't move the party that waits ashore", () => {
    const after_card = (): DiscoveryId => {
        g.shown_discovery = ID_NONE;
        host.attach(new Player([ENTER]));
        ui_show_discovery(VILLAGE);
        return g.shown_discovery;
    };
    assert.equal(after_card(), VILLAGE);
    setOption("ashore_after_card", true);
    assert.equal(after_card(), ID_NONE);
});

/** Goes ashore to the right of the fleet. */
function go_ashore(...keys: number[]): void {
    g.menu_cursor = 3;
    host.attach(new Player([ENTER, ENTER, ...keys]));
    shore_go_ashore();
}

test("events: what the party does on open land", () => {
    const { flags } = discovery_ptr(VILLAGE);
    g.hero.luck = 101; // a spring for sure
    Object.assign(ship_slot_ptr(0), { durability: 1, max_durability: 100 });
    const three = "3".charCodeAt(0);
    go_ashore(
        DOWN, ENTER, ENTER, ENTER, three, ENTER, ESC, ESC, // Repair
        DOWN, DOWN, ENTER, ENTER, ENTER, three, ENTER, ESC, // Search
        ENTER, ENTER,
    );
    assert.deepEqual(events, [
        { kind: "landed", village: undefined }, { kind: "shipRepaired", ship: 0, value: 0, by: 15, lumber: 3 }, { kind: "waterLoaded", ship: 0, barrels: 3 },
    ]);
    assert.equal(g.sea_state, 0);

    events = [];
    Object.assign(discovery_ptr(VILLAGE), { x: 62, y: 321, item: 94, flags: 0xA4 });
    g.set_inventory(4, 84);
    go_ashore(DOWN, DOWN, ENTER, ENTER, DOWN, DOWN, DOWN, ENTER);
    assert.deepEqual(events, [{ kind: "landed", village: undefined }, { kind: "treasureFound", item: 94 }]);
    assert.equal(g.inventory(4), 94);
    discovery_ptr(VILLAGE).flags = flags;
});

test("events: what the party does in a village", () => {
    Object.assign(discovery_ptr(VILLAGE), { x: 62, y: 321, value: 10, flags: 0x43 });
    go_ashore(
        ENTER, ENTER, ENTER, // Search
        DOWN, ENTER, ENTER, ENTER, // Entertain
        DOWN, DOWN, ENTER, ENTER, ENTER, ESC, ENTER, // Plunder
        DOWN, DOWN, DOWN, DOWN, ENTER,
    );
    const { barrels, fought_back } = events.at(-1) as { barrels: number; fought_back: boolean };
    assert.deepEqual(events.filter((event) => (event as GameEvent).kind !== "sailorsLost"), [
        { kind: "landed", village: VILLAGE }, { kind: "discoveryFound", discovery: VILLAGE }, { kind: "villageEntertained", village: VILLAGE, friendliness: 5 },
        { kind: "villagePlundered", village: VILLAGE, barrels, fought_back },
    ]);
    assert.ok(barrels >= 20 && barrels <= 60);

    events = []; // the party waits there, so it doesn't land again
    host.attach(new Player([DOWN, DOWN, DOWN, ENTER, ENTER]));
    shore_go_ashore();
    assert.deepEqual(events, []);
});
