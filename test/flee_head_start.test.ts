// Option `flee_head_start`: after the hero has fled or given up, nobody attacks him for a day, and whoever he got away from looks for him in vain. Battles in the running game.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { ENCOUNTER } from "../scripts/bot/battle.ts";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, save } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId } from "../src/game/gen/ids.ts";
import { FLEETS, SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, SAVE_SLOTS } from "../src/game/gen/limits.ts";
import { head_start } from "../src/game/main_exe/battle/head_start.ts";
import { fame_ptr, fleet_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import type { OptionId } from "../src/game/main_exe/options.ts";
import { destination, Order, set_place } from "../src/game/main_exe/world/fleets.ts";
import { HEAD_START } from "../src/game/shared/rules.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, options_off } from "./bot_game.ts";
import { goes_to_sea } from "./guild_game.ts";

afterEach(options_off);

const OPTION: readonly OptionId[] = ["flee_head_start"], FILE = SAVE_HEADER_SIZE + SAVE_SLOTS * SAVE_SLOT_SIZE;
const PIRATE: FleetId = 65, OTHER: FleetId = 66, DAY = 72, MORNING = 20, ACTIVE = 1;
const FLEE = 1, SURRENDER = 2;

/** Only these fleets are left, on the hero's tile, and hunt him; he can always flee. It's morning. */
function are_hunting(mission: u8, ...hunters: readonly FleetId[]): void {
    fame_ptr(g.hero_id).title = 1;
    g.hero.luck = 150 as u8;
    g.time_tick = MORNING as u8;
    for (let id = 0; id < FLEETS.count; id++) {
        if (id !== g.hero.fleet && !hunters.includes(id as FleetId)) {
            fleet_ptr(id as FleetId).flags &= ~ACTIVE;
        }
    }
    for (const id of hunters) {
        const fleet = fleet_ptr(id);
        Object.assign(fleet, { x: g.hero_fleet.x, y: g.hero_fleet.y, flags: ACTIVE, mission, target: g.hero_id });
        set_place(destination(fleet), g.hero_fleet);
    }
}
/** So many steps of the time at anchor. Returns in which of them somebody attacked; the hero does `what` each time. */
function* waits(h: Hands, steps: number, what: number): Script<number[]> {
    const attacks: number[] = [];
    for (let step = 0, before = g.time_tick; step < steps; before = g.time_tick) {
        if (h.sees_menu(ENCOUNTER)) {
            attacks.push(step);
            yield* h.choose(ENCOUNTER, what);
        } else {
            yield* h.interrupt(h);
        }
        step += (g.time_tick - before + DAY) % DAY;
    }
    return attacks;
}
/** When he is attacked in two days. */
function attacks(options: readonly OptionId[], what: number, mission: u8, ...hunters: readonly FleetId[]): number[] {
    let when: number[] = [];
    game(options, function* (h) {
        yield* goes_to_sea(h);
        are_hunting(mission, ...hunters);
        when = yield* waits(h, 2 * DAY, what);
    });
    return when;
}

test("one that never gives up: in the original at every step until evening, with the option once a day, also after giving up", () => {
    for (const what of [FLEE, SURRENDER]) {
        const original = attacks([], what, Order.hunt_for_good, PIRATE), option = attacks(OPTION, what, Order.hunt_for_good, PIRATE);
        assert.ok(original.length > 20, original.join());
        assert.equal(option.length, 2, option.join());
        assert.ok(option[1]! - option[0]! >= HEAD_START);
    }
});

test("a second one doesn't attack either", () => {
    const option = attacks(OPTION, FLEE, Order.hunt_for_good, PIRATE, OTHER);
    assert.ok(option.length <= 3 && option.every((step, i) => i === 0 || step - option[i - 1]! >= HEAD_START), option.join());
});

test("the hunter stays where he is, and one that has given up sails home", () => {
    game(OPTION, function* (h) {
        yield* goes_to_sea(h);
        are_hunting(Order.hunt_for_good, PIRATE);
        const fleet = fleet_ptr(PIRATE), place = [fleet.x, fleet.y];
        assert.equal((yield* waits(h, 1, FLEE)).length, 1);
        g.hero_fleet.x = (g.hero_fleet.x + 5) as u16;
        yield* waits(h, HEAD_START / 2, FLEE);
        assert.deepEqual([fleet.x, fleet.y], place);
        assert.ok(head_start.counts && head_start.has_lost_him(PIRATE) && !head_start.has_lost_him(OTHER));
        fleet.mission = Order.go_home;
        set_place(destination(fleet), port_ptr(fleet.home_port));
        yield* waits(h, 10, FLEE);
        assert.notDeepEqual([fleet.x, fleet.y], place);
    });
});

test("a saved game keeps what is left of the day, and a wrong block is left out", () => {
    let kept: unknown;
    const file = game(OPTION, function* (h) {
        head_start.begins(PIRATE);
        head_start.passes();
        yield* save(h, 2);
    });
    const extras = readExtras(file.subarray(FILE))!, good = extras[3]!.flee_head_start as Readonly<Record<string, unknown>>;
    assert.deepEqual(good, { v: 1, left: HEAD_START - 1, from: PIRATE });
    for (const [block, left] of [[good, HEAD_START - 1], [{ ...good, left: 0 }, undefined], [{ ...good, left: 73 }, undefined], [{ ...good, from: 70 }, undefined], [{ ...good, v: 2 }, undefined], [null, undefined]] as const) {
        game(OPTION, function* () {
            kept = head_start.save()?.left;
        }, { file: Uint8Array.from([...file.subarray(0, FILE), ...writeExtras({ 3: { ...extras[3]!, flee_head_start: block } })]), slot: 2 });
        assert.equal(kept, left, JSON.stringify(block));
    }
    assert.equal(game([], function* (h) {
        head_start.begins(PIRATE);
        yield* save(h, 2);
    }).length, FILE, "with the option off nothing");
});
