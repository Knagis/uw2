// Option `royal_missions` (decomp repo, docs/port/royal_missions.md), away from the ruler: the month in which he leaves the hero in peace, the open Market, what a collector, a waitress and the journal know about
// the certain discovery, and saved games.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, save } from "../scripts/bot/hands.ts";
import { meet_ruler } from "../scripts/bot/palace.ts";
import { g } from "../src/game/gen/globals.ts";
import type { DiscoveryId, PortId } from "../src/game/gen/ids.ts";
import { DISCOVERIES, PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { is_hidden } from "../src/game/main_exe/core/hidden_ports.ts";
import { discovery_ptr, fame_ptr, port_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { collector_cmd_discovery, collector_cmd_rumor } from "../src/game/main_exe/port/collector.ts";
import { Job, job, Mission } from "../src/game/main_exe/port/job.ts";
import { palace_cmd_meet_ruler } from "../src/game/main_exe/port/palace.ts";
import { royal } from "../src/game/main_exe/port/royal_terms.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { waitress_job_info } from "../src/game/main_exe/port/waitress.ts";
import { ports_by_way } from "../src/game/main_exe/world/sea_distance.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, journal_entries, options_off, port_name } from "./bot_game.ts";
import { NOON, some_seeds } from "./guild_game.ts";
import { before_ruler, fame, GOES_ON, has_fame, has_mission, NO, OFFER, scene, YES } from "./ruler_game.ts";
import { at_home, FAME, is_asked, journal } from "./ruler_town.ts";

const ON = ["royal_missions", "journal_jobs"] as const, OFF = ["journal_jobs"] as const;
const HALF = [2250, 1500, 20_000] as const;
const FOUND = 0x20, REPORTED = 0x10, SIGHTED = 0x40, MISSING = 0x80; // discovery_t.flags
const FILE = 319_591; // KOUKAI2.DAT of the original: ten slots

afterEach(() => {
    options_off();
    setOption("royal_missions", false);
    setTextShown(undefined);
});

// ------------------------------------------------------------ in the town of his capital
/** Into another building and out again: then the script looks whether a mission is due. */
function* passes_time(h: Hands): Script {
    yield* h.leave();
    g.time_tick = NOON as u8;
    assert.ok(yield* h.enter(Building.pub));
    yield* h.leave();
}
const waits = (): boolean => (job.mission & Mission.waits) !== 0;

test("after the free refusal nobody looks for the hero until the next month; without the option at once", () => {
    for (const options of [ON, OFF]) {
        game(options, function* (h) {
            const is_on = options === ON;
            yield* is_asked(h, 1, false, Job.allied_ports);
            assert.deepEqual([fame()[0], has_mission()], [is_on ? 4500 : 2250, false]);
            has_fame(FAME);
            yield* passes_time(h);
            assert.equal(waits(), !is_on);
            assert.equal(journal_entries().length > 0, true);
            if (is_on) {
                yield* h.leave();
                g.time_tick = NOON as u8;
                assert.ok(yield* h.enter(Building.guild)); // it has its jobs meanwhile
                assert.equal(waits(), false);
                yield* h.leave();
                g.date.month = (g.date.month + 1) as u8;
                yield* passes_time(h);
                assert.equal(waits(), true);
            }
        });
    }
});

/** So many of the goods that the ruler wants are on board. */
function has_goods(amount: number): void {
    supply_ptr(0).set_cargo_goods(0, job.subject as u8);
    supply_ptr(0).set_cargo_qty(0, amount as u16);
}
const SULTAN = 0x1D; // the portrait
test("the Market of the capital is open while the ruler waits for goods of the port's own, and closed for those of the original", () => {
    for (const options of [ON, OFF]) {
        game(options, function* (h) {
            job.set({ ruler_face: 0 as u16 });
            yield* is_asked(h, 1, true, Job.royal_trade);
            assert.deepEqual([job.chapter, royal.mission?.kind], [Job.royal_trade, options === ON ? Job.royal_trade : undefined]);
            assert.equal(job.ruler_face, SULTAN);
            yield* h.leave();
            g.time_tick = NOON as u8;
            assert.equal(yield* h.enter(Building.market), options === ON);
        });
    }
});

test("a mission goes on after the option is switched off, and one of the original after it is switched on", () => {
    game(ON, function* (h) {
        yield* is_asked(h, 1, true, Job.royal_trade);
        const { mission } = royal, wanted = job.amount;
        assert.ok(mission?.kind === Job.royal_trade);
        setOption("royal_missions", false);
        has_goods(wanted);
        const gold = g.gold;
        yield* meet_ruler(h, false);
        assert.deepEqual([g.gold - gold, fame_ptr(g.hero_id).title, has_mission()], [Math.floor(wanted * mission.price / 2), 2, false]);
    });
    game(OFF, function* (h) {
        yield* is_asked(h, 1, true, Job.royal_trade);
        const wanted = job.amount;
        setOption("royal_missions", true);
        assert.equal(royal.mission, undefined);
        has_goods(wanted);
        const gold = g.gold;
        yield* meet_ruler(h, false);
        assert.deepEqual([g.gold, fame_ptr(g.hero_id).title, has_mission()], [gold, 2, false]);
        setOption("royal_missions", false);
    });
});

// ------------------------------------------------------------ the collector
const HIDDEN = 0x20; // port_t.flags
const REAL = 98; // the last two of the table aren't real ones
/** The hero has the mission to find a certain discovery, and stands before a collector. Returns its number. */
function wants_certain(seed = 5, title = 6, hides: (port: number) => boolean = () => false, exists: (id: number) => boolean = (id) => id % 2 === 0): DiscoveryId {
    setOption("royal_missions", true);
    before_ruler(Job.discoveries, OFFER);
    snr_open_files();
    royal.forget();
    has_fame(FAME);
    fame_ptr(g.hero_id).title = title as u8;
    g.set_snr_shared_vars(31 as u16, seed as u16);
    for (let id = 0; id < DISCOVERIES.count; id++) {
        discovery_ptr(id as DiscoveryId).flags = (id < REAL && exists(id) ? 0 : MISSING) as u8;
    }
    for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
        const { flags } = port_ptr(port as PortId);
        port_ptr(port as PortId).flags = (hides(port) ? flags | HIDDEN : flags & ~HIDDEN) as u8;
    }
    scene([YES], palace_cmd_meet_ruler);
    assert.ok(royal.mission?.kind === Job.discoveries);
    return royal.mission.about;
}
test("offering the wanted discovery to a collector: a warning, also with little fame; NO keeps it, YES brings gold but no fame, and the mission is over", () => {
    for (const [before, warning, after] of [
        [FAME, "It brings no fame here and costs half of yours: trade 4500 to 2250, piracy 3000 to 1500. Do you accept that?", HALF],
        [[500, 0, 20_000], "brings no fame here and costs half of yours: trade 500 to 250. Do you accept that?", [250, 0, 20_000]],
        [[0, 0, 20_000], "It brings no fame here and ends our mission. Do you accept that?", [0, 0, 20_000]],
    ] as const) {
        const id = wants_certain(), discovery = discovery_ptr(id);
        discovery.flags = FOUND as u8;
        has_fame(before);
        g.gold = 0 as typeof g.gold;
        const kept = scene([NO], collector_cmd_discovery);
        assert.ok(kept.questions[0]!.words.endsWith(warning), kept.questions[0]!.words);
        assert.equal(kept.questions[0]!.begins_at, 1);
        assert.deepEqual([g.gold, fame(), has_mission(), discovery.flags & REPORTED], [0, [...before], true, 0]);
        scene([YES], collector_cmd_discovery);
        assert.deepEqual([fame(), has_mission(), discovery.flags & REPORTED], [[...after], false, REPORTED]);
        assert.ok(g.gold > 0);
        assert.equal(royal.overlooked, undefined);
    }
});

test("another discovery is sold as always, without a word about the ruler", () => {
    const id = wants_certain(), other = discovery_ptr((id === 0 ? 2 : 0) as DiscoveryId);
    other.flags = FOUND as u8;
    scene([], collector_cmd_discovery);
    assert.deepEqual([fame()[2], has_mission(), other.flags & REPORTED], [20_000 + 8 * other.value, true, REPORTED]);
});

/** Rumor: what the collector says with this random number. */
function rumor(random: number): { readonly said: string; readonly rand: number } {
    g.rand_state = random;
    g.hero.luck = 50 as u8;
    const said = scene([], collector_cmd_rumor).last_words;
    return { said, rand: g.rand_state };
}
test("Rumor: for each of the 98 a part of the world and a port there that isn't hidden, always the same; no position, and the usual rumour after it unchanged", () => {
    const parts = new Set<string>();
    for (const [i, seed] of some_seeds(REAL).entries()) {
        const id = wants_certain(seed, 6, undefined, (one) => one === i);
        assert.equal(id, i);
        assert.ok(royal.mission?.kind === Job.discoveries);
        const { near } = royal.mission, now = rumor(1000 + i), again = rumor(1000 + i);
        const hint = /^(?:The )?([^?]+)\? It should be in ([^,]+), (not far from|but that's a long way from) ([^.]+)\. (.*)$/.exec(now.said);
        assert.ok(hint, now.said);
        assert.deepEqual([hint[4], now.said, is_hidden(near)], [port_name(near), again.said, false]);
        assert.doesNotMatch(now.said.slice(0, now.said.indexOf(hint[5]!)), /\d/);
        const nearest = ports_by_way(discovery_ptr(id)), place = nearest.findIndex(({ port }) => port === near);
        assert.ok(place >= 0 && place < 3 && nearest[place]!.way <= nearest[0]!.way + 50, `${id}`);
        assert.equal(hint[3] === "not far from", nearest[place]!.way <= 50);
        parts.add(hint[2]!);
        setOption("royal_missions", false);
        royal.forget();
        assert.deepEqual(rumor(1000 + i), { said: hint[5], rand: now.rand });
    }
    assert.ok(parts.size > 10, [...parts].join());
});

test("Rumor: a port that the story hides is never named", () => {
    for (const seed of some_seeds(60)) {
        wants_certain(seed, 6, (port) => port % 2 === 0);
        assert.ok(royal.mission?.kind === Job.discoveries);
        assert.equal(royal.mission.near % 2, 1);
        assert.doesNotMatch(rumor(5).said, new RegExp(`from ${port_name((royal.mission.near ^ 1) as PortId)}\\.`));
    }
});

test("Rumor: nothing about it once it is found, nor for a mission by points", () => {
    const id = wants_certain();
    discovery_ptr(id).flags = (FOUND | SIGHTED) as u8;
    assert.doesNotMatch(rumor(5).said, /It should be in/);
});

// ------------------------------------------------------------ the waitress and the journal
test("the waitress and the journal name the discovery; for one by points they say what they say in the original", () => {
    const id = wants_certain(), says = (): string => scene([], waitress_job_info).last_words;
    assert.match(says(), /Hmm, (the )?[A-Z].*\.\.\. If you have a contract with a collector, ask for rumors there\./);
    assert.ok(id < 98);
    setOption("royal_missions", false);
    royal.forget();
    assert.doesNotMatch(says(), /a contract with a collector/);
    game(ON, function* (h) {
        yield* is_asked(h, 5, true, Job.discoveries);
        assert.ok(royal.mission?.kind === Job.discoveries);
        assert.equal(journal_entries().at(-1)![2], royal.mission.about + 1);
    });
    for (const [is_on, words] of [[true, /Ordered to find (the )?[A-Z][^.]*\./], [false, /Ordered to discover novel things\./]] as const) { // the entry stays when the option goes off, but then it reads as in the original
        setOption("royal_missions", is_on);
        assert.match(journal(), words);
    }
    game(ON, function* (h) {
        yield* is_asked(h, 1, true, Job.discoveries);
        assert.deepEqual([royal.mission, journal_entries().at(-1)![2]], [undefined, 0]);
    });
});

// ------------------------------------------------------------ saved games
/** In slot 3: a game with this kind of mission, and a refusal that the ruler has overlooked. */
const saved = (kind: number, title: number): { readonly file: Uint8Array; readonly state: ReturnType<typeof royal.save>; readonly amount: number } => {
    let state: ReturnType<typeof royal.save> | undefined, amount = 0;
    const file = game(ON, function* (h) {
        yield* is_asked(h, title, false, Job.fleet);
        yield* is_asked(h, title, true, kind);
        state = royal.save();
        ({ amount } = job);
        yield* h.leave();
        yield* save(h, 2);
    });
    assert.ok(state?.mission && state.overlooked);
    return { file, state, amount };
};
test("a saved game keeps the mission and the free refusal, for each slot its own; also with the option off", () => {
    for (const [kind, title] of [[Job.royal_trade, 3], [Job.discoveries, 5]] as const) {
        const { file, state, amount } = saved(kind, title);
        for (const options of [ON, OFF]) {
            const again = game(options, function* (h) {
                assert.deepEqual([royal.save(), job.amount, job.chapter], [state, amount, kind]);
                yield* save(h, 4);
            }, { file, slot: 2 });
            game(ON, function* () {
                assert.deepEqual(royal.save(), state);
            }, { file: again, slot: 4 });
        }
        game(ON, function* () {
            assert.deepEqual(royal.save(), { mission: null, overlooked: null });
        }, { file });
        game(ON, function* (h) { // the slots alone, as the DOS game leaves them: the mission is one of the original
            assert.equal(royal.mission, undefined);
            at_home(title);
            assert.ok(yield* h.enter(Building.palace));
            yield* meet_ruler(h, false);
            assert.deepEqual([job.chapter, g.snr_shared.subsection], [kind, GOES_ON]);
        }, { file: file.slice(0, FILE), slot: 2 });
    }
    assert.equal(game(ON, function* (h) {
        yield* h.leave();
        yield* save(h, 2);
    }).length, FILE);
});

test("a block that doesn't look right is left out, and nothing breaks", () => {
    const { file, state } = saved(Job.discoveries, 5), slots = file.subarray(0, FILE), extras = readExtras(file.subarray(FILE))!, right = extras[3]!.royal_missions as { mission: object };
    assert.deepEqual(right, { v: 1, ...state });
    const year = state.overlooked!;
    for (const [block, mission, overlooked] of [
        [{ v: 2, ...state }, null, null], [null, null, null], [[], null, null], [{ v: 1 }, null, null],
        [{ v: 1, mission: { ...right.mission, about: 100 }, overlooked: year }, null, year], [{ v: 1, mission: { ...right.mission, near: 200 }, overlooked: { year: 5, month: 12 } }, null, null],
        [{ v: 1, mission: { kind: 6, about: 46, price: 5 } }, null, null], [{ v: 1, mission: { kind: 6, about: 1.5, price: 5 } }, null, null], [{ v: 1, mission: { kind: 9, about: 1, price: 5, near: 1 } }, null, null],
        [{ v: 1, mission: "x", overlooked: "y" }, null, null],
    ] as const) {
        game(ON, function* () {
            assert.deepEqual(royal.save(), { mission, overlooked }, JSON.stringify(block));
        }, { file: Uint8Array.from([...slots, ...writeExtras({ 3: { ...extras[3]!, royal_missions: block } })]), slot: 2 });
    }
});
