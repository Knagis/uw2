// Option `journal_jobs`: the jobs of the Guild and the missions of a ruler in the journal. The people talk as in the original (the story script and the Guild are compared with it in the
// decomp repo), and the original shows these entries (journal.py, part `jobs`); here: when they are written, with which numbers, and that a job's entry stays.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { LOG_SIZE } from "../src/game/gen/limits.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { host } from "../src/game/machine/host.ts";
import { ram } from "../src/game/machine/mem.ts";
import { plainText, setTextShown } from "../src/game/machine/text_trace.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { journal_job_agreed } from "../src/game/main_exe/core/job_journal.ts";
import { journal_add_entry, LogKind } from "../src/game/main_exe/core/journal.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { fleet_ptr, person_ptr, ship_ptr, ship_slot_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { guild_cmd_job_assignment } from "../src/game/main_exe/port/guild.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { job_terms } from "../src/game/main_exe/port/job_terms.ts";
import { journal_show } from "../src/game/main_exe/port/journal_window.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { snr_dispatch_shared } from "../src/game/main_exe/story/stories.ts";
import { ui_set_default_bar_colors } from "../src/game/main_exe/ui/bars.ts";
import type { u16 } from "../src/game/x86/int.ts";
import { text_at } from "./bot_game.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const ENTER = 0x1C0D, ESC = 0x011B;
const LISBON = 0, VENICE = 13;
const BEFORE_THE_RULER = 0x15;
const Offer = { transport: 0, buy: 1, letter: 2, pirates: 3, debt: 4 } as const;
const MISSION_FLAGS = 2, INVITED = 2; // story flags 16 to 23: flag 17
const SHIP = 0x10; // ship_slot_t.status

/** What people say, and what the journal says, while `run` runs with this answer to everything. */
function said(answer: number, run: () => void): string[] {
    const texts: string[] = [];
    host.attach(new Player(Array<number>(400).fill(answer))); // every key goes on where somebody speaks: Enter is YES, Esc NO
    setTextShown(({ text }) => texts.push(text));
    run();
    setTextShown(undefined);
    return texts;
}
const yes = (run: () => void): string[] => said(ENTER, run);
const no = (run: () => void): string[] => said(ESC, run);

/** The entries of the journal: kind and four values. */
function journal(): number[][] {
    const seg = mem_get_seg(g.log_buffer_handle);
    const entries: number[][] = [];
    for (let at = 0; at < LOG_SIZE && ram.rd16(seg, at) !== 0xFFFF; at += 16) {
        entries.push([1, 2, 3, 4, 5].map((word) => ram.rd16(seg, at + 2 * word)));
    }
    return entries;
}
/** The sentences of the journal, as the player reads them. */
const read_journal = (): string[] => no(journal_show).filter((text) => !/^\s*\d+\/\d+\/\d+\s*$|^(Previous|Next) Page$|^\.$/.test(text));

beforeEach(() => {
    startGame();
    host.attach(new Player([]));
    ui_set_default_bar_colors();
    newgame_init();
    g.options &= ~1; // no animations
    snr_open_files();
    const seg = mem_get_seg(g.log_buffer_handle);
    ram.write(seg << 4, new Uint8Array(LOG_SIZE).fill(0xFF));
    g.cur_port = LISBON;
    // a ship with room for goods
    Object.assign(ship_slot_ptr(0), { sailors: 20, durability: 60, max_durability: 60, ship: 0, status: SHIP });
    ship_ptr(0).max_cargo = 400;
    setOption("journal_jobs", true);
});
afterEach(() => {
    setOption("journal_jobs", false);
    setTextShown(undefined);
});

/** In the Guild of this port the hero takes the job that is offered first: one of Offer. */
function take(offer: number, port = LISBON): string[] {
    g.cur_port = port;
    g.set_snr_shared_vars(0, offer);
    return yes(guild_cmd_job_assignment);
}
/** He enters this building of this port, and the stories run there with this answer. */
function enter(port: number, building: number, answer = ENTER): string[] {
    g.cur_port = port;
    return said(answer, () => snr_dispatch_shared(port, building));
}
/** So many days pass, without anything else. */
function wait(days: number): void {
    for (let i = 0; i < days; i++) {
        g.date.day += 1;
        if (g.date.day >= 30) {
            [g.date.day, g.date.month] = [0, g.date.month + 1];
        }
    }
}
const numbers = (text: string): number[] => [...text.matchAll(/\d+/g)].map(([n]) => Number(n));

test("a letter: in the journal as the Old Guild Worker has said it, and then how it ended", () => {
    const offer = take(Offer.letter).join(" ");
    const [to, months] = [job.target, job.months];
    assert.deepEqual(journal(), [[LogKind.job_letter, to, months, 0, 0]]);
    const [agreed] = read_journal();
    const [, port] = /^Agreed to take a letter to the guild in (\w+) within 1 month\.$/.exec(agreed!) ?? [];
    assert.match(offer, new RegExp(`Guild in the port of ${port}\\?\\s+It has to be there within 1 month\\.`));

    enter(to, Building.guild);
    enter(LISBON, Building.guild);
    assert.equal(job.chapter, 0, "paid");
    assert.deepEqual(read_journal().slice(1), ["Completed a mission to deliver letter."]);
});

test("a letter that comes late, one that never comes, and one that is given up", () => {
    const ending = (play: () => void): string => {
        ram.write(mem_get_seg(g.log_buffer_handle) << 4, new Uint8Array(LOG_SIZE).fill(0xFF));
        take(Offer.letter);
        play();
        assert.equal(job.chapter, 0);
        return read_journal().at(-1)!;
    };
    assert.equal(ending(() => {
        const to = job.target;
        wait(40);
        enter(to, Building.guild);
        enter(LISBON, Building.guild);
    }), "Completed a mission to deliver letter, though it was late.");
    assert.equal(ending(() => {
        wait(40);
        enter(LISBON, Building.guild);
    }), "Couldn't complete the mission to deliver letter in time.");
    assert.equal(ending(() => enter(LISBON, Building.guild)), "Turned down a mission to deliver letter.");
});

test("pirates: as many and in as many months as the Guild has said", () => {
    const offer = take(Offer.pirates).join(" ");
    assert.deepEqual(journal(), [[LogKind.job_pirates, job.months, job.amount, 0, 0]]);
    const [agreed] = read_journal();
    assert.equal(agreed, "Agreed to defeat 1 pirate within 1 month.");
    assert.match(offer, /get rid of 1 pirate.* within 1 month/);
    g.set_snr_shared_vars(19, 0); // all beaten
    enter(LISBON, Building.guild);
    assert.equal(read_journal().at(-1), "Completed a mission to defeat pirates.");
});

test("a pirate of the option `guild_jobs` by his name, as long as he is in his record", () => {
    const pirate = person_ptr(fleet_ptr(61).admiral);
    job.set({ kind: Job.pirates, port: LISBON, target: fleet_ptr(61).admiral, amount: 1, months: 3 as u16 });
    g.snr_shared.section = Job.pirates;
    job_terms.agree({ kind: Job.pirates, port: LISBON, about: fleet_ptr(61).admiral, payment: 10_000, pirate: { fleet: 61, face: pirate.portrait, beaten: 0 } });
    journal_job_agreed(Job.pirates, 0);
    assert.deepEqual(journal(), [[LogKind.job_pirates, 3, 1, fleet_ptr(61).admiral, pirate.portrait]]);
    assert.equal(read_journal()[0], `Agreed to defeat ${text_at(pirate.given_name)} ${text_at(pirate.family_name)} within 3 months.`);
    pirate.portrait = (pirate.portrait ^ 1) as u16;
    assert.equal(read_journal()[0], "Agreed to defeat 1 pirate within 3 months.");
    job_terms.forget();
});

test("goods to transport: in the journal when the trader has loaded them, not in the Guild", () => {
    take(Offer.transport);
    assert.deepEqual(journal(), [], "the trader hasn't said yet what it is");
    const origin = job.port;
    const offer = enter(origin, Building.market).join(" ");
    const [lots, goods, to, months] = [job.amount, job.subject, job.target, job.months];
    assert.deepEqual(journal(), [[LogKind.job_goods, to, goods, months, lots]]);
    const [agreed] = read_journal();
    const [, said_lots, said_goods, said_port] = /Will you transport (\d+) lots of (.+) to (\w+) within/.exec(offer) ?? [];
    assert.equal(agreed, `Agreed to transport ${said_lots} ${said_goods} to ${said_port} within ${months} month${months === 1 ? "" : "s"}.`);
    assert.equal(Number(said_lots), lots);

    enter(to, Building.market);
    enter(origin, Building.market);
    assert.equal(job.chapter, 0, "paid");
    assert.equal(read_journal().at(-1), "Completed a mission to transport goods.");
});

test("goods that the trader offers and the hero refuses: turned down", () => {
    take(Offer.transport);
    enter(job.port, Building.market, ESC);
    assert.equal(job.chapter, 0);
    assert.deepEqual(read_journal(), ["Turned down a mission to transport goods."]);
});

test("goods to buy: when the trader has paid the advance", () => {
    take(Offer.buy);
    const offer = enter(job.port, Building.market).join(" ");
    const [agreed] = read_journal();
    assert.match(agreed!, /^Agreed to bring \d+ .+ within 1 month\.$/);
    assert.deepEqual(numbers(agreed!), [job.amount, 1]);
    assert.ok(offer.includes(`bring me ${job.amount} lots`), offer);
    wait(40);
    enter(job.port, Building.market);
    assert.equal(read_journal().at(-1), "Couldn't complete the mission to buy goods in time.");
});

test("a debt: when the bank of Venice has named the debtor, and the money spent", () => {
    take(Offer.debt);
    assert.deepEqual(journal(), []);
    const offer = enter(VENICE, Building.bank).join(" ");
    const debtor = job.target;
    assert.deepEqual(journal(), [[LogKind.job_debt, debtor, debtor, job.months, 0]]);
    const [agreed] = read_journal();
    const [, name] = /His name is (\w+ \w+)/.exec(offer) ?? [];
    assert.equal(agreed, `Agreed to collect a debt from ${name} within 1 month.`);
    g.set_snr_shared_vars(18, 0); // he has collected it
    g.gold = 0 as typeof g.gold;
    enter(VENICE, Building.bank);
    assert.equal(read_journal().at(-1), "Did collect debt, but spent the money collected.");
});

/** The ruler of the hero's nation offers him this mission in the audience. */
function audience(chapter: number, answer: number): string[] {
    g.snr_shared.section = chapter;
    g.snr_shared.subsection = 0;
    g.set_snr_shared_flags(MISSION_FLAGS, INVITED);
    enter(LISBON, Building.palace);
    return enter(LISBON, BEFORE_THE_RULER, answer);
}

test("missions of a ruler: what he has ordered, and when it's refused", () => {
    const treaty = audience(8, ENTER).join(" ");
    assert.equal(job.chapter, 8);
    const nation = job.subject;
    assert.ok(treaty.includes(["with Portugal", "with Spain", "with the Ottoman Empire", "with England", "Governor-General of Italy", "Dutch Governor-General"][nation]!), treaty);
    assert.deepEqual(read_journal(), [`Ordered to act as an envoy and conclude a treaty with ${plainText(g.nation_names(nation))}.`]);

    g.snr_shared.section = 0;
    audience(12, ESC);
    assert.equal(job.chapter, 0);
    assert.equal(read_journal().at(-1), "Declined an imperial order.");
});

test("the documents for another ruler name him, which the original can't", () => {
    audience(7, ENTER);
    const ruler = ["King Manuel of Portugal", "King Carlos of Spain", "Suleiman II the Magnificent of the Ottoman Empire", "King Henry the VIII of Britain",
        "the Governor-General of Italy", "the Governor-General of Holland"][job.subject]!;
    assert.deepEqual(read_journal(), ["Ordered to deliver a letter to", ` ${ruler}`]);
    setOption("journal_jobs", false);
    assert.match(read_journal()[1]!, /^Did you know that .* is looking for you\?$/);
});

test("without the option nothing is written", () => {
    setOption("journal_jobs", false);
    take(Offer.letter);
    take(Offer.transport);
    enter(job.port, Building.market);
    assert.deepEqual(journal(), []);
});

test("while a job goes on, its entry stays in a full journal, and the next oldest one goes", () => {
    take(Offer.letter);
    for (let i = 1; i < 48; i++) {
        journal_add_entry(LogKind.port_found, i, 0, 0, 0);
    }
    assert.equal(journal()[0]![0], LogKind.job_letter);
    journal_add_entry(LogKind.port_found, 48, 0, 0, 0);
    assert.equal(journal()[0]![0], LogKind.job_letter);
    assert.deepEqual(journal().slice(1, 3).map(([, port]) => port), [2, 3]);
    assert.equal(journal().length, 48);

    setOption("journal_jobs", false);
    journal_add_entry(LogKind.port_found, 49, 0, 0, 0);
    assert.equal(journal()[0]![0], LogKind.port_found, "the original lets the oldest go");
});

test("a job that is over can go", () => {
    take(Offer.letter);
    for (let i = 1; i < 48; i++) {
        journal_add_entry(LogKind.port_found, i, 0, 0, 0);
    }
    g.snr_shared.section = 0;
    journal_add_entry(LogKind.port_found, 48, 0, 0, 0);
    assert.equal(journal()[0]![0], LogKind.port_found);
});
