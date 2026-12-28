// Option `merchant_gives_up_fame` (decomp repo, docs/port/more_fixes.md): a merchant who gives up without a battle brings Piracy Fame only once a month, also in a game that has been saved meanwhile.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, save } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, PersonId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, FLEETS_PER_NATION, SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, SAVE_SLOTS } from "../src/game/gen/limits.ts";
import { merchants_given_up } from "../src/game/main_exe/battle/given_up.ts";
import { Outcome } from "../src/game/main_exe/battle/units.ts";
import { fame_ptr, fleet_ptr } from "../src/game/main_exe/core/tables.ts";
import type { OptionId } from "../src/game/main_exe/options.ts";
import { fleet_recalc_strength } from "../src/game/main_exe/port/ships.ts";
import { is_merchant } from "../src/game/main_exe/world/fleets.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, options_off } from "./bot_game.ts";
import { fights, goes_to_sea, NOON } from "./guild_game.ts";

afterEach(options_off);

const FILE = SAVE_HEADER_SIZE + SAVE_SLOTS * SAVE_SLOT_SIZE;
const OPTION: readonly OptionId[] = ["merchant_gives_up_fame"];
const F4 = 0x3E00, NAVIGATION = 29, BATTLE = 6;

/** Merchants of Spain with one ship each, which is about to sink. */
function merchants(): readonly FleetId[] {
    const ids = Array.from({ length: FLEETS_PER_NATION }, (_, i): FleetId => FLEETS_PER_NATION + i).filter((id) => is_merchant(id) && fleet_ptr(id).admiral < 120);
    for (const id of ids) {
        for (let i = 1; i < FLEET_SHIPS; i++) {
            fleet_ptr(id).ships(i).status = 0;
        }
        fleet_ptr(id).ships(0).durability = 5;
        fleet_recalc_strength(fleet_ptr(id));
    }
    return ids;
}
/** The hero attacks this fleet, which gives up. Returns the fame that he gets. */
function* robs(h: Hands, id: FleetId): Script<number> {
    const fame = fame_ptr(g.hero_id), fleet = fleet_ptr(id), before = fame.piracy;
    g.time_tick = NOON as u8;
    [fleet.x, fleet.y, fleet.flags] = [(g.hero_fleet.x + 1) as u16, g.hero_fleet.y, 1 as u8];
    yield* h.answer({ key: F4 });
    yield* h.choose(NAVIGATION, BATTLE);
    assert.ok(h.now.kind === "menu" && (yield* h.choose_in_list(h.now.list!, fleet.admiral as PersonId)));
    for (let i = 0; i < 2; i++) { // "Shall we attack?", and "we'll give you whatever you want"
        yield* h.until(() => h.sees_yes_no);
        yield* h.say(true);
    }
    yield* h.until((question) => question.kind === "sea");
    assert.equal(g.battle_outcome, Outcome.enemy_left);
    return fame.piracy - before;
}
/** The hero sets sail, and somewhere there are merchants for him. */
function* at_sea(h: Hands): Script<readonly FleetId[]> {
    yield* goes_to_sea(h);
    return merchants();
}

/** Who brings fame, one after the other. */
const robbed = (options: readonly OptionId[]): readonly boolean[] => {
    const has_fame: boolean[] = [];
    game(options, function* (h) {
        const [one, other] = yield* at_sea(h);
        for (const id of [one, one, other, one] as FleetId[]) {
            has_fame.push((yield* robs(h, id)) >= 200);
        }
        g.date.month = (g.date.month % 12 + 1) as u8;
        has_fame.push((yield* robs(h, one!)) >= 200);
    });
    return has_fame;
};

test("off: a merchant gives up as often as you like, and it's fame each time; on: once a month", () => {
    assert.deepEqual(robbed([]), [true, true, true, true, true]);
    assert.deepEqual(robbed(OPTION), [true, false, true, false, true]);
});
test("an enemy who flees from a battle brings fame each time", () => {
    game(OPTION, function* (h) {
        const [one] = yield* at_sea(h), fame = fame_ptr(g.hero_id);
        yield* robs(h, one!);
        fleet_ptr(one!).ships(0).durability = 60; // now he fights
        fleet_recalc_strength(fleet_ptr(one!));
        const before = fame.piracy;
        yield* fights(h, fleet_ptr(one!).admiral as PersonId, () => Outcome.enemy_left);
        assert.ok(fame.piracy >= before + 200);
    });
});

// ------------------------------------------------------------ saved games
/** In slot 3: a game in which one of the merchants has given up this month. */
const saved = (options: readonly OptionId[]): Uint8Array => game(options, function* (h) {
    merchants_given_up.gives_up(merchants()[0]!);
    yield* save(h, 2);
});
const now = (): object => {
    const { year, month } = g.date;
    return { year, month };
};

test("a saved game keeps who has given up this month; the slots are the original's, and with the option off nothing of ours is in the file", () => {
    const file = saved(OPTION), kept = readExtras(file.subarray(FILE))![3]!.merchant_gives_up_fame;
    game(OPTION, function* (h) {
        const [one, other] = yield* at_sea(h);
        assert.deepEqual(kept, { v: 1, ...now(), fleets: [one] });
        assert.equal(yield* robs(h, one!), 0);
        assert.ok((yield* robs(h, other!)) >= 200);
    }, { file, slot: 2 });
    game(OPTION, function* () {
        assert.equal(merchants_given_up.save(), null, "the game in slot 1 is from before");
    }, { file });
    assert.equal(saved([]).length, FILE);
    assert.equal(game(OPTION, (h) => save(h, 2)).length, FILE, "nobody has given up, nothing to keep");
});
test("a wrong block is left out", () => {
    const file = saved(OPTION), extras = readExtras(file.subarray(FILE))!, good = extras[3]!.merchant_gives_up_fame as Readonly<Record<string, unknown>>;
    for (const [nonsense, fleets] of [
        [{ ...good, fleets: [7, 60, -1, "2", 1.5, null] }, [7]], [{ ...good, fleets: 7 }, undefined], [{ ...good, v: 2 }, undefined], [{ ...good, month: 13 }, undefined],
        [{ ...good, year: "22" }, undefined], [null, undefined], [[7], undefined],
    ] as const) {
        game(OPTION, function* () {
            assert.deepEqual(merchants_given_up.save()?.fleets, fleets, JSON.stringify(nonsense));
        }, { file: Uint8Array.from([...file.subarray(0, FILE), ...writeExtras({ 3: { ...extras[3]!, merchant_gives_up_fame: nonsense } })]), slot: 2 });
    }
});
