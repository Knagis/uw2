// What the tests of option `guild_jobs` have in common: how well known the hero is, what the Guild has for him today, and the way into it. The game comes from bot_game.ts.
import assert from "node:assert/strict";
import { TURN } from "../scripts/bot/battle.ts";
import { recruit } from "../scripts/bot/crew.ts";
import type { Script } from "../scripts/bot/game.ts";
import type { Hands } from "../scripts/bot/hands.ts";
import { barrels, set_sail, supply } from "../scripts/bot/harbor.ts";
import { g } from "../src/game/gen/globals.ts";
import type { PersonId } from "../src/game/gen/ids.ts";
import type { ShipSlot } from "../src/game/gen/types.ts";
import { fame_ptr, fleet_ptr, person_ptr } from "../src/game/main_exe/core/tables.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { STEPS } from "../src/game/shared/rules.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { listen } from "./bot_game.ts";

export const GUILD_MENU = 1, JOB_ASSIGNMENT = 0;
export const NOON = 36; // in steps of 20 minutes

/** From so much fame on the hero has this level. */
export const fame_of = (level: number): number => STEPS[level - 1]!.fame;
/** Enough for the highest one. */
export const TOP = fame_of(STEPS.length);
/** What is left of so much fame for whoever gives a job up, and for whoever is too late. */
export const given_up = (fame: number): number => fame - Math.floor(fame / 10);
export const too_late = (fame: number): number => fame - Math.floor(fame / 5);

/** With so much fame and no title his ruler waits for him, and then the original's script draws no jobs for the Guild. */
export function has_fame(trade: number, title = 0): void {
    fame_ptr(g.hero_id).trade = trade as u16;
    fame_ptr(g.hero_id).title = title as u8;
}
/** The Guild's three jobs of today, as the script counts them (one less than Job), and the seeds of the port's own. */
export function has_offers(offers: readonly number[], seeds: readonly number[] = [4277, 43190, 31128]): void {
    for (let i = 0; i < 3; i++) {
        g.set_snr_shared_vars(i as u16, offers[i] as u16);
        g.set_snr_shared_vars((i + 3) as u16, seeds[i] as u16);
    }
}
/** So many seeds, as different as those that the script draws. */
export function some_seeds(count: number): u16[] {
    let state = 1;
    return Array.from({ length: count }, () => {
        state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
        return (state >>> 16 & 0x7FFF) as u16;
    });
}
export function* into(h: Hands, building: number): Script {
    yield* h.leave();
    g.time_tick = NOON as u8;
    assert.ok(yield* h.enter(building));
}
export const into_guild = (h: Hands): Script => into(h, Building.guild);
/** Out of the port with the first ship. */
export function* goes_to_sea(h: Hands): Script {
    yield* into(h, Building.pub);
    yield* recruit(h, [{ slot: 0, sailors: 20 }]);
    yield* into(h, Building.harbor);
    yield* supply(h, [{ slot: 0, water: 10, food: 10 }]);
    assert.ok(barrels(0).water > 0);
    yield* set_sail(h);
    yield* h.until((question) => question.kind === "sea");
}

const IN_PORT = 0x10; // fleet_t.flags
const F4 = 0x3E00, NAVIGATION = 29, BATTLE = 6;
/** At sea, by day: the hero attacks this commander, who is beside him. As soon as it's his turn, `ends` decides how the battle ends: it gets the enemy's flagship and returns the outcome. Returns what is said then. */
export function* fights(h: Hands, enemy: PersonId, ends: (flagship: ShipSlot) => number): Script<string> {
    g.time_tick = NOON as u8;
    const fleet = fleet_ptr(person_ptr(enemy).fleet);
    [fleet.x, fleet.y, fleet.flags] = [(g.hero_fleet.x + 1) as u16, g.hero_fleet.y, (fleet.flags & ~IN_PORT) as u8];
    yield* h.answer({ key: F4 });
    yield* h.choose(NAVIGATION, BATTLE);
    assert.ok(h.now.kind === "menu" && (yield* h.choose_in_list(h.now.list!, enemy)));
    yield* h.until(() => h.sees_yes_no);
    yield* h.say(true);
    yield* h.until(() => h.sees_menu(TURN));
    g.battle_outcome = ends([0, 1].map((side) => g.battle_sides(side)).find(({ commander }) => commander === enemy)!.flagship.slot) as u8;
    const hears = listen();
    yield* h.until((question) => question.kind === "sea");
    return hears();
}
