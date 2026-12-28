// Option `wind_reroll_every_tick`: a storm on the day on which a saved game goes on. The wind alone: world.test.ts.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import type { Hands } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import { ship_slot_ptr } from "../src/game/main_exe/core/tables.ts";
import type { OptionId } from "../src/game/main_exe/options.ts";
import { STAYS_TODAY, Weather } from "../src/game/main_exe/sea/sea_state.ts";
import { u8 } from "../src/game/x86/int.ts";
import { game, options_off } from "./bot_game.ts";
import { goes_to_sea } from "./guild_game.ts";

afterEach(options_off);

/** The steps of this day, from now to midnight, at which a storm damages the hero's ship. */
function* damaging_steps(h: Hands): Script<number[]> {
    const { day } = g.date, steps: number[] = [], ship = ship_slot_ptr(0);
    g.weather = Weather.storm | STAYS_TODAY;
    ship.max_durability = 250;
    ship.durability = u8(250);
    for (let before = ship.durability; ; before = ship.durability) {
        yield* h.answer(undefined);
        assert.equal(h.now.kind, "sea");
        if (g.date.day !== day) {
            return steps;
        }
        if (ship.durability < before) {
            steps.push(g.time_tick);
        }
    }
}

test("option wind_reroll_every_tick: a storm does its damage every four hours, also on the day of a loaded game", () => {
    for (const options of [[], ["wind_reroll_every_tick"]] as const satisfies readonly (readonly OptionId[])[]) {
        game(options, function* (h) {
            yield* goes_to_sea(h);
            const now = g.time_tick, every_step = Array.from({ length: 71 - now }, (_, i) => now + 1 + i), every_four_hours = [12, 24, 36, 48, 60].filter((step) => step > now);
            assert.ok(g.day_start_tick > 0 && every_four_hours.length > 0);
            assert.deepEqual(yield* damaging_steps(h), options.length === 0 ? every_step : every_four_hours);
            assert.equal(g.day_start_tick, 0);
            assert.deepEqual(yield* damaging_steps(h), [12, 24, 36, 48, 60], "the next day, in any case");
        });
    }
});
