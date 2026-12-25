// Option `discovery_mission_left` (decomp repo, docs/port/options.md): the ruler asks for discoveries only if enough of them are left, and is content when there are none any more.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf } from "../scripts/bot/hands.ts";
import { capital, meet_ruler } from "../scripts/bot/palace.ts";
import { g } from "../src/game/gen/globals.ts";
import type { DiscoveryId, PortId } from "../src/game/gen/ids.ts";
import { DISCOVERIES } from "../src/game/gen/limits.ts";
import { LogKind } from "../src/game/main_exe/core/journal.ts";
import { discovery_ptr, fame_ptr } from "../src/game/main_exe/core/tables.ts";
import { Job, job, Mission } from "../src/game/main_exe/port/job.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import type { OptionId } from "../src/game/main_exe/options.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, journal_entries, listen, move_to, options_off, port_called } from "./bot_game.ts";
import { NOON } from "./guild_game.ts";

afterEach(options_off);
const OPTION = ["discovery_mission_left", "journal_jobs"] as const, WITHOUT = ["journal_jobs"] as const;
const MISSING = 0x80, FOUND = 0x20, REPORTED = 0x10; // discovery_t.flags
const DONE = 20; // in the journal
const OWN_STORY = 0x40; // g.options

/** The first discoveries of the game are worth so much and not reported, found or not; the others are reported, the last 50 aren't in this game but are worth a lot. All treasures are dug up there. */
function are_left(...values: readonly (readonly [points: number, found: boolean])[]): void {
    for (let id = 0; id < DISCOVERIES.count; id++) {
        const discovery = discovery_ptr(id as DiscoveryId), one = values[id];
        discovery.value = (one ? one[0] : 100) as u8;
        discovery.flags = (one ? (one[1] ? FOUND : 0) : id < 50 ? FOUND | REPORTED : MISSING | FOUND | REPORTED) as u8;
    }
}
const not_found = (...points: readonly number[]): (readonly [number, boolean])[] => points.map((value) => [value, false]);

/** Meet Ruler: he looks for the hero, who has this title, and wants discoveries, or a mission of this kind. Returns what he says. */
function* is_asked(h: Hands, title: number, says_yes = true, kind: number = Job.discoveries): Script<string> {
    yield* h.leave();
    move_to(capital() as PortId);
    g.time_tick = NOON as u8;
    fame_ptr(g.hero_id).title = title as u8;
    g.options = (g.options & ~OWN_STORY) as u8; // the hero's own doesn't let him into the Palace yet
    g.snr_shared.section = 0 as u8;
    g.snr_shared.subsection = 0 as u8;
    g.set_snr_shared_flags(2, (Mission.waits | Mission.invited) as u8);
    g.set_snr_shared_vars(30 as u16, kind as u16);
    assert.ok(yield* h.enter(Building.palace));
    const hears = listen();
    yield* meet_ruler(h, says_yes);
    return hears();
}
/** The hero is on such a mission, and sees the ruler again. Returns what he says. */
function* comes_back(h: Hands, gives_up = false): Script<string> {
    const hears = listen();
    yield* meet_ruler(h, gives_up);
    return hears();
}

const WANTS_DISCOVERIES = /I want you to travel the world and find rare things/, TREATY = /I would like to make a treaty with/, LETTER = /I need someone to take these documents to/, WANTS_TREASURE = /I want you to find me a treasure called/;

test("he asks for discoveries only if those that nobody has reported are worth 50, 100 or 150, by the hero's title", () => {
    for (const [title, needed, other] of [[0, 50, LETTER], [1, 50, LETTER], [2, 50, TREATY], [3, 100, TREATY], [5, 100, TREATY], [6, 150, TREATY], [8, 150, TREATY]] as const) {
        game(OPTION, function* (h) {
            are_left(...not_found(needed - 30, 30));
            assert.match(yield* is_asked(h, title), WANTS_DISCOVERIES, `${title}`);
            assert.deepEqual([job.chapter, job.amount], [Job.discoveries, needed]);

            are_left(...not_found(needed - 30, 29));
            const kind = title > 1 ? Job.treaty : Job.royal_letter;
            assert.match(yield* is_asked(h, title), other, `${title}`);
            assert.deepEqual([job.chapter, job.kind, g.snr_shared.subsection], [kind, kind, 2]);
            assert.equal(journal_entries().at(-1)![0], LogKind.order);
        });
    }
    game(WITHOUT, function* (h) {
        are_left();
        assert.match(yield* is_asked(h, 3), WANTS_DISCOVERIES);
        assert.equal(job.chapter, Job.discoveries);
    });
});

test("he wants a treasure in place of discoveries, whatever title the hero has, and the other way round; each by its own option", () => {
    const TREASURE = 91, PLACE = 70 as DiscoveryId;
    const one_treasure = (): void => {
        discovery_ptr(PLACE).item = TREASURE as u8;
        discovery_ptr(PLACE).flags = MISSING as u8;
    };
    for (const title of [0, 1, 2, 8]) {
        game(["discovery_mission_left"], function* (h) {
            are_left(...not_found(30));
            one_treasure();
            assert.match(yield* is_asked(h, title), WANTS_TREASURE);
            assert.deepEqual([job.chapter, job.kind, job.subject], [Job.treasure, Job.treasure, TREASURE]);
        });
        game(["treasure_search_ends"], function* (h) {
            are_left(...not_found(100, 50));
            assert.match(yield* is_asked(h, title, true, Job.treasure), WANTS_DISCOVERIES);
            assert.equal(job.chapter, Job.discoveries);
            are_left(...not_found(30));
            assert.match(yield* is_asked(h, title, true, Job.treasure), title > 1 ? TREATY : LETTER);
            one_treasure();
            assert.match(yield* is_asked(h, title, true, Job.treasure), WANTS_TREASURE);
        });
    }
});

test("found ones count as those that aren't, and the other mission can be refused as any", () => {
    game(OPTION, function* (h) {
        are_left([60, true], [40, false]);
        assert.match(yield* is_asked(h, 4), WANTS_DISCOVERIES);
        are_left([60, true], [39, false]);
        fame_ptr(g.hero_id).adventure = 5000 as u16;
        assert.match(yield* is_asked(h, 4, false), /You refuse to do my bidding/);
        assert.deepEqual([job.chapter, fame_ptr(g.hero_id).adventure], [0, 2500]);
    });
});

test("it is the mission that the script takes when all of the game's 50 are reported", () => {
    for (const [title, usual] of [[1, Job.royal_letter], [2, Job.treaty], [7, Job.treaty]] as const) {
        game([], function* (h) {
            are_left();
            const drawn = new Map<number, number>();
            for (let day = 0; day < 60; day++) {
                Object.assign(fame_ptr(g.hero_id), { trade: 0, piracy: 0, adventure: 50_000, title });
                g.hero.sea_exp = (100 + 7 * day) as typeof g.hero.sea_exp;
                move_to(port_called("Athens"));
                g.time_tick = NOON as u8;
                assert.ok(yield* h.enter(Building.market));
                yield* h.leave();
                drawn.set(job.next_mission, (drawn.get(job.next_mission) ?? 0) + 1);
            }
            assert.ok([...drawn.keys()].every((kind) => kind === Job.royal_letter || kind === Job.treaty), `${title}: ${[...drawn]}`);
            assert.ok(drawn.get(usual)! > 40, `${title}: ${[...drawn]}`); // one time in three one of the two
        });
    }
});

test("the mission goes on: one discovery at each visit; the last one that is left is enough", () => {
    game(OPTION, function* (h) {
        are_left([90, true], [10, true], [50, false]);
        yield* is_asked(h, 3);
        assert.match(yield* comes_back(h), /You discovered .*\? Nice work!.*still full of marvelous things/);
        assert.equal(job.amount, 10);
        job.set({ amount: 40 });
        assert.match(yield* comes_back(h), /Nice work!/);
        assert.deepEqual([job.chapter, job.amount], [Job.discoveries, 30]);
        assert.match(yield* comes_back(h), /You still haven't brought me anything/); // 50 points are left, but he hasn't found them
        discovery_ptr(2).flags = FOUND as u8;
        discovery_ptr(2).value = 20 as u8;
        const { title } = fame_ptr(g.hero_id), says = yield* comes_back(h);
        assert.match(says, /You discovered .*\?! That's fantastic! Please accept this title\. From this day forth, you shall be known as/);
        assert.deepEqual([job.chapter, fame_ptr(g.hero_id).title, discovery_ptr(2).flags & REPORTED], [0, title + 1, REPORTED]);
        assert.deepEqual(journal_entries().at(-1)!.slice(0, 2), [LogKind.order, DONE]);
        assert.ok(h.sees_menu(MenuOf.palace));
    });
});

test("another mission has nothing to do with it", () => {
    game(OPTION, function* (h) {
        are_left();
        yield* is_asked(h, 3);
        assert.deepEqual([job.chapter, g.snr_shared.subsection], [Job.treaty, 2]);
        assert.doesNotMatch(yield* comes_back(h), /nothing left in the world/);
        assert.deepEqual([job.chapter, fame_ptr(g.hero_id).title], [Job.treaty, 3]);
    });
});

test("nothing is left while the mission goes on: he is content, but only the ruler who has asked for it", () => {
    game(OPTION, function* (h) {
        are_left(...not_found(100));
        yield* is_asked(h, 3);
        discovery_ptr(0).flags = (FOUND | REPORTED) as u8; // the collector has it
        const fame = fame_ptr(g.hero_id), before = [fame.trade, fame.piracy, fame.adventure];
        yield* h.leave();
        move_to(port_called("Lisbon"));
        fame.title = 3 as u8;
        assert.ok(yield* h.enter(Building.palace));
        yield* comes_back(h);
        assert.equal(job.chapter, Job.discoveries);
        yield* h.leave();
        move_to(capital() as PortId);
        assert.ok(yield* h.enter(Building.palace));
        const hears = listen();
        yield* h.choose(MenuOf.palace, 0);
        assert.ok(h.sees_menu(MenuOf.palace), "he has nothing more to talk about");
        const says = hears();
        assert.match(says, /There is nothing left in the world to discover\?! That's fantastic! Please accept this title\. From this day forth, you shall be known as/);
        assert.deepEqual([job.chapter, g.snr_shared.subsection, fame.title, fame.trade, fame.piracy, fame.adventure], [0, 0, 4, ...before]);
        assert.deepEqual(journal_entries().at(-1)!.slice(0, 2), [LogKind.order, DONE], "as when the script ends it");
        assert.ok(h.sees_menu(MenuOf.palace));
    });
    game(WITHOUT, function* (h) {
        are_left(...not_found(100));
        yield* is_asked(h, 3);
        discovery_ptr(0).flags = (FOUND | REPORTED) as u8;
        assert.match(yield* comes_back(h), /You still haven't brought me anything/);
        assert.match(yield* comes_back(h, true), /Leave this place/);
        assert.deepEqual([job.chapter, fame_ptr(g.hero_id).title], [0, 3]);
    });
});

test("offered before, but the hero hasn't seen the ruler since: it is looked at again when he asks", () => {
    game(OPTION satisfies readonly OptionId[], function* (h) {
        are_left(...not_found(100));
        yield* is_asked(h, 3);
        g.snr_shared.subsection = 1 as u8; // as if his own story had come first
        are_left(...not_found(99));
        assert.match(yield* comes_back(h, true), TREATY);
        assert.equal(job.chapter, Job.treaty);
    });
});
