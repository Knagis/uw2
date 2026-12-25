// Option `guild_jobs` (decomp repo, docs/port/guild_goods.md): letters that are paid where they go, by the way there.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, save } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { PortId } from "../src/game/gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { is_hidden } from "../src/game/main_exe/core/hidden_ports.ts";
import { LogKind } from "../src/game/main_exe/core/journal.ts";
import { fame_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { day_in_months, Job, job } from "../src/game/main_exe/port/job.ts";
import { drawn_letter, letter_terms, level_of_way, port_level } from "../src/game/main_exe/port/job_offers.ts";
import { job_terms } from "../src/game/main_exe/port/job_terms.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { agree, game, journal_entries, listen, move_to, options_off, port_called, port_name } from "./bot_game.ts";
import { GUILD_MENU, has_fame, has_offers, into_guild, JOB_ASSIGNMENT, NOON, TOP } from "./guild_game.ts";

afterEach(options_off);
const OPTION = ["guild_jobs"] as const;
const GIVEN_UP = 19, DONE = 20, LATE = 21, FAILED = 22; // in the journal
const LETTER = Job.letter - 1; // in the list of offers

const fame = (): number => fame_ptr(g.hero_id).trade;
/** Asks about the first letter in the list and says YES or NO. Returns what the Guild has said; the hero is still there. */
function* takes_letter(h: Hands, says_yes = true): Script<string> {
    yield* into_guild(h);
    has_offers([LETTER, LETTER, LETTER]);
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    const hears = listen();
    yield* h.answer({ item: 0 });
    yield* h.until(() => h.sees_yes_no);
    const says = hears();
    yield* h.say(says_yes);
    return says;
}
/** Job Assignment with a letter. Returns what the Guild asks. */
function* asks_about_letter(h: Hands, gives_up: boolean): Script<string> {
    yield* into_guild(h);
    const hears = listen();
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    yield* h.until(() => h.sees_yes_no);
    const says = hears();
    yield* h.say(gives_up);
    assert.ok(h.sees_menu(GUILD_MENU));
    assert.ok(!hears().includes("on a mission"), "what the original says in place of the question");
    return says;
}

test("where letters go: as far as the level says, to three different ports, and never to one that the story hides", () => {
    game(OPTION, function* () {
        has_fame(TOP);
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            move_to(port);
            const ways = ways_to_ports(), targets: PortId[] = [];
            for (let seed = 0; seed < 30; seed++) {
                const others = targets.slice(-2), letter = drawn_letter((seed * 977) as u16, ways, others);
                const nearest = level_of_way(Math.min(...ways.filter((_, id) => id !== port && !others.includes(id as PortId))) as u16);
                assert.ok(letter, port_name(port));
                const { target, payment, months, fame: reward } = letter, way = ways[target]!, level = level_of_way(way);
                assert.ok(target !== port && !is_hidden(target) && !others.includes(target));
                assert.ok(level <= port_level() || nearest > port_level(), port_name(port));
                assert.deepEqual({ payment, months, fame: reward }, letter_terms(way, Math.min(level, port_level()) as u16));
                assert.ok(months * 30 >= 2 * way / 10, "twice the way at 10 cells a day");
                targets.push(target);
            }
        }
        move_to(port_called("Istanbul"));
        const ways = ways_to_ports(), target_of = (seed: number): PortId => drawn_letter(seed as u16, ways, [])!.target, hidden = target_of(1);
        port_ptr(hidden).flags = (port_ptr(hidden).flags | 0x20) as u8;
        assert.ok(is_hidden(hidden) && Array.from({ length: 1000 }, (_, seed) => target_of(seed)).every((target) => target !== hidden));
    });
});

test("what they bring: gold for each day of the way", () => {
    assert.deepEqual([[5, 1], [28, 1], [29, 1], [80, 1], [90, 2], [160, 3], [300, 4], [450, 5]].map(([way, level]) => letter_terms(way as u16, level as u16)), [
        { months: 1, payment: 700, fame: 50 }, { months: 1, payment: 700, fame: 50 }, { months: 1, payment: 700, fame: 50 }, { months: 1, payment: 2000, fame: 50 },
        { months: 1, payment: 6700, fame: 100 }, { months: 2, payment: 20_000, fame: 200 },
        { months: 2, payment: 90_000, fame: 300 }, { months: 3, payment: 180_000, fame: 500 },
    ]);
});

test("taken, and paid at once by the Guild that gets it; then it has jobs of its own", () => {
    game([...OPTION, "journal_jobs"], function* (h) {
        has_fame(9000, 9);
        const says = yield* takes_letter(h), { target, months } = job, { payment } = job_terms.now!, name = port_name(target as PortId), reward = job.fame;
        assert.match(says, new RegExp(`I have a letter here for the Guild in the port of ${name}(\\.|, around .*\\.) .*If it's there within ${months} months?, they will pay you ${payment} gold\\. Will you take it\\?`));
        assert.deepEqual([job.chapter, job.kind, job.port, job.deadline], [Job.letter, Job.letter, g.cur_port, day_in_months(months as u16)]);
        assert.equal(g.snr_shared_vars(21 as u16), Math.min(payment, 32_767));
        const from = port_name(g.cur_port), gold = g.gold;
        yield* into_guild(h);
        move_to(port_called("Athens"));
        yield* into_guild(h);
        assert.deepEqual([job.chapter, g.gold], [Job.letter, gold], "nobody else wants it, and nobody asks about it");
        yield* h.leave();

        move_to(target as PortId);
        const hears = listen();
        has_offers([9, 9, 9]);
        job.set({ deadline: day_in_months(0) }); // the last day is not too late
        yield* into_guild(h);
        assert.match(hears(), new RegExp(`\\|Old Guild Worker\\| Oh, is this the letter from ${from}\\? Good work, I was waiting for this\\. .*\\|Old Guild Worker\\| Thank you very much\\. Here's your reward\\.`));
        assert.deepEqual([g.gold, fame(), job.chapter, job_terms.now], [gold + payment, 9000 + reward, 0, undefined]);
        assert.equal(g.snr_shared_vars(63 as u16), 1, "the hero's own story has to wait, as after everything that the script tells");
        assert.ok([0, 1, 2].every((i) => job.offer(i) === LETTER || (g.cur_port < 42 && job.offer(i) < 5)), "drawn for this Guild");
        assert.deepEqual(journal_entries().slice(-2), [[LogKind.job_letter, target, months, 0, 0], [LogKind.job_over, DONE, Job.letter, 0, 0]]);
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        assert.equal(h.items, 3, "the next jobs");
    });
});

test("the words of the offer: a port that he hasn't seen yet with its position, and one month or more", () => {
    game(OPTION, function* (h) {
        for (const [trade, known, words] of [
            [0, true, /^I have a letter here for the Guild in the port of ([A-Z][a-z .]*)\. \|Old Guild Worker\| If it's there within 1 month, they will pay you \d+ gold\. Will you take it\?$/],
            [TOP, false, /^I have a letter here for the Guild in the port of ([A-Z][a-z .]*), around \d+ ?@ ?[NS] \d+ ?@ ?[EW] ?\. \|Old Guild Worker\| If it's there within [2-5] months, they will pay you \d+ gold\. Will you take it\?$/],
        ] as const) {
            has_fame(trade);
            for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
                const record = port_ptr(port as PortId);
                record.flags = (known ? record.flags | 0x10 : record.flags & ~0x10) as u8;
            }
            const says = (yield* takes_letter(h, false)).replace(/^.*?\|Old Guild Worker\| /, "");
            assert.equal(words.exec(says)?.[1], port_name(job.target as PortId), says);
        }
    });
});

test("too late: half the gold and no fame", () => {
    game([...OPTION, "journal_jobs"], function* (h) {
        has_fame(700);
        yield* takes_letter(h);
        const { payment } = job_terms.now!, gold = g.gold;
        job.set({ deadline: (day_in_months(0) - 1) as u16 });
        yield* h.leave();
        move_to(job.target as PortId);
        const hears = listen();
        yield* into_guild(h);
        assert.match(hears(), /The letter from Istanbul\? You are late\. I can only pay you half of what was promised\./);
        assert.deepEqual([g.gold, fame(), job.chapter], [gold + Math.floor(payment / 2), 700, 0]);
        assert.deepEqual(journal_entries().at(-1), [LogKind.job_over, LATE, Job.letter, 0, 0]);
    });
});

test("NO in the Guild, and given up in another one: a tenth of the fame, after the deadline a fifth", () => {
    game([...OPTION, "journal_jobs"], function* (h) {
        has_fame(1000, 1);
        yield* takes_letter(h, false);
        assert.deepEqual([job.chapter, job_terms.now], [0, undefined]);
        yield* h.leave();
        yield* takes_letter(h);
        yield* h.leave();
        const istanbul = g.cur_port, name = port_name(job.target as PortId);
        move_to(port_called(name === "Athens" ? "Naples" : "Athens"));
        assert.match(yield* asks_about_letter(h, false), new RegExp(`\\|Old Guild Worker\\| The letter still hasn't made it to the port of ${name}, I see\\. .*Only \\d+ more days left\\. Maybe you want to admit your incompetence\\?`));
        assert.deepEqual([job.chapter, fame()], [Job.letter, 1000]);
        for (const [days, text] of [[0, "This is your last day, and you've only got a few hours left."], [1, "Only 1 more day left."], [2, "Only 2 more days left."]] as const) {
            job.set({ deadline: (day_in_months(0) + days) as u16 });
            assert.ok((yield* asks_about_letter(h, false)).includes(`|Old Guild Worker| ${text}`), text);
        }
        has_offers([9, 9, 9]);
        yield* asks_about_letter(h, true);
        assert.deepEqual([job.chapter, fame()], [0, 900]);
        assert.deepEqual(journal_entries().at(-1), [LogKind.job_over, GIVEN_UP, Job.letter, 0, 0]);
        assert.ok([0, 1, 2].every((i) => job.offer(i) < 5), "drawn for this Guild");
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        assert.equal(h.items, 3, "there are jobs again");
        yield* h.back_to(GUILD_MENU);

        yield* h.leave();
        move_to(istanbul);
        yield* takes_letter(h);
        job.set({ deadline: (day_in_months(0) - 1) as u16 });
        assert.match(yield* asks_about_letter(h, true), /Your letter for .* is overdue\. They will only pay you half for it now\. Do you want to give up\?/);
        assert.deepEqual([job.chapter, fame()], [0, 720]);
        assert.deepEqual(journal_entries().at(-1), [LogKind.job_over, FAILED, Job.letter, 0, 0]);
    });
});

test("saved and loaded, also with the option switched off; without our block the original's Guilds go on with it", () => {
    let payment = 0;
    const file = game(OPTION, function* (h) {
        has_fame(TOP);
        yield* takes_letter(h);
        ({ payment } = job_terms.now!);
        yield* h.leave();
        yield* save(h, 1);
    });
    game([], function* (h) {
        const gold = g.gold;
        move_to(job.target as PortId);
        yield* into_guild(h);
        assert.deepEqual([g.gold, job.chapter], [gold + payment, 0]);
    }, { file, slot: 1 });
    game(OPTION, function* (h) {
        const gold = g.gold, istanbul = g.cur_port, expected = Math.min(payment, 32_767);
        yield* h.leave();
        g.time_tick = NOON as u8;
        move_to(job.target as PortId);
        const hears = listen();
        agree(false);
        assert.equal(yield* h.enter(Building.guild), false);
        assert.match(hears(), /You can collect your payment at the port of Istanbul\./);
        move_to(istanbul);
        g.time_tick = NOON as u8;
        assert.equal(yield* h.enter(Building.guild), false);
        assert.match(hears(), /Thank you very much\. Here's your reward\./);
        assert.deepEqual([g.gold, job.chapter], [gold + expected, 0]);
    }, { file: file.slice(0, file.lastIndexOf(0x7B)), slot: 1 });
});
