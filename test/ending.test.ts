// END.EXE as KOEI.COM starts it after MAIN.EXE (launcher.ts): each story's ending, from MAIN.EXE's game_ending, and a Duke's play from start to end,
// and the title menu comes again; options `ending_skip` and `book_page_wait`. The ending itself is compared with the original in the decomp repo's
// tools/port/tests/end_*.py, `book_page_wait` with an original without the cut in end_frame.py.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { EG, eg } from "../src/game/gen/end_globals.ts";
import { g } from "../src/game/gen/globals.ts";
import { after_main, type Programs } from "../src/game/launcher.ts";
import { ProgramExit } from "../src/game/machine/exit.ts";
import type { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import type { LoggedInput } from "../src/game/machine/input_log.ts";
import type { LiveHost } from "../src/game/machine/live_host.ts";
import { host } from "../src/game/machine/host.ts";
import { launcher } from "../src/game/machine/launcher.ts";
import { ds } from "../src/game/machine/mem.ts";
import { runningProgram } from "../src/game/machine/programs.ts";
import { dac, screen, SCREEN_H, SCREEN_W, vga } from "../src/game/machine/vga.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { pointer_now } from "../src/game/worker/page_pointer.ts";
import { game_ending } from "../src/game/main_exe/core/ending.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { game_init } from "../src/game/main_exe/core/main.ts";
import { gameFile } from "./dos-state.ts";
import { Enough, liveGame, playUntil } from "./live-walk.ts";
import { Player } from "./live-player.ts";

const ENTER = 0x1C0D, ESC = 0x011B;
/** The driver's functions: a countdown begins (a frame of END), the music stops at once. */
const COUNTDOWN = 0xF101, STOP_MUSIC = 0x0200;
const programs: Programs = { open: gameFile("OPEN.EXE"), main: gameFile("MAIN.EXE"), end: gameFile("END.EXE") };
const HEROES = ["Joao Franco", "Catalina Erantzo", "Otto Baynes", "Ernst VonBohr", "Pietro Conti", "Ali Vezas"];
const DUKE = 0x100;

/** What MAIN.EXE's game_ending leaves with KOEI.COM for a Duke: code 100h | hero, the nation, the check word, the name. */
function handOff(code: number, nation: number): void {
    const bytes = new Uint8Array(21);
    bytes.set(new TextEncoder().encode(HEROES[code & 0xFF]!));
    launcher.restore({ name: bytes, words: [code, nation, ((code << 7) | nation) ^ 0x1565, 0, 0, 0] });
}

/** MAIN.EXE from its start up to the end of hero `hero`'s story: game_ending tells KOEI.COM about it and ends MAIN.EXE with exit code 1. */
function storyEnds(hero: number): never {
    game_init();
    g.hero_id = hero;
    game_set_hero_record_ptrs();
    game_ending(hero);
    assert.fail("game_ending came back");
}

afterEach(() => {
    for (const option of ["ending_skip", "book_page_wait"] satisfies OptionId[]) {
        setOption(option, false);
    }
});

/** What END.EXE did. */
interface Run {
    /** The real time, in ms, when MAIN.EXE ran again and had drawn something. */
    readonly at: number;
    /** END's g_end_code and g_story_ending. */
    readonly code: number;
    readonly story: number;
    /** The book's animation has taken a step: its second picture comes next before the closing. */
    readonly book: boolean;
    /** The given name that END.EXE has. */
    readonly name: string;
    /** The log of the inputs, and the reads when MAIN.EXE ran again: up to there a replay plays END. */
    readonly log: readonly LoggedInput[];
    readonly reads: number;
    /** The timer interrupts when MAIN.EXE asked the sound driver for the first time. */
    readonly irq0: number;
    /** What END.EXE played and showed, by the game's time: each call of the sound driver (irq0, AX, BX, answer), and the picture whenever a countdown began (irq0, hash). */
    readonly heard: readonly number[];
    readonly seen: readonly number[];
    /** At the first call of MAIN.EXE: its picture, colours and registers; and what it played and showed then, as `heard` and `seen`, by the timer interrupts since. */
    readonly mainBegins: string;
    readonly mainHeard: readonly number[];
    readonly mainSeen: readonly number[];
    /** The states of the pointer that the page got while END ran (page_pointer.ts). */
    readonly pointers: ReadonlySet<string>;
}

/** How a run is played. */
interface Setup {
    /** There is a mouse. */
    readonly mouse?: boolean;
    /** Plays the inputs of an earlier run again, without waiting for the real time (LiveHost.playAgain), up to where MAIN.EXE begins. */
    readonly again?: Pick<Run, "log" | "reads">;
    /** Called at each picture while END.EXE runs, e.g. to plan inputs where it is. */
    readonly inEnd?: () => void;
    /** So many timer interrupts of MAIN.EXE at least, not only until it has drawn something. */
    readonly mainFor?: number;
}

/** A 32-bit hash of the picture and its colours. */
function pictureHash(pixels: Uint8Array): number {
    screen.copyTo(pixels);
    let hash = 0x811C9DC5;
    for (const word of new Uint32Array(pixels.buffer)) {
        hash = Math.imul(hash ^ word, 0x01000193);
    }
    for (const level of dac.readCopy().subarray(0, 48)) {
        hash = Math.imul(hash ^ level, 0x01000193);
    }
    return hash >>> 0;
}

/** Writes down what END.EXE asks the sound driver and shows, and how MAIN.EXE begins. */
interface Watched {
    /** END.EXE's, then MAIN.EXE's: by timer interrupts since it began. */
    readonly heard: number[];
    readonly seen: number[];
    readonly mainHeard: number[];
    readonly mainSeen: number[];
    main?: { readonly irq0: number; readonly reads: number; readonly begins: string };
}

/** The drawing registers that count when the next program begins; it chooses the plane that it reads itself. */
const REGISTERS = ["op", "bitMask", "fixedColor", "byteIsColor", "border", "planes", "chosen"] as const;

/** Writes down what END.EXE asks the sound driver and shows, how MAIN.EXE begins, and what MAIN.EXE does then. */
function watch(driver: Fmdrv, live: LiveHost): Watched {
    const watched: Watched = { heard: [], seen: [], mainHeard: [], mainSeen: [] }, call = driver.call.bind(driver), pixels = new Uint8Array(SCREEN_W * SCREEN_H);
    driver.call = (ax, bx, dx, ds) => {
        const program = runningProgram();
        if (program === "MAIN" && watched.heard.length > 0 && !watched.main) {
            const registers = vga.save(), black = screen.readCopy().every((pixel) => pixel === 0);
            const begins = JSON.stringify({ black, colours: [...dac.readCopy().subarray(0, 48)], registers: REGISTERS.map((name) => registers[name]) });
            watched.main = { irq0: live.irq0, reads: live.reads, begins };
        }
        const answer = call(ax, bx, dx, ds);
        const [heard, seen, since] = program === "END" ? [watched.heard, watched.seen, 0] : [watched.mainHeard, watched.mainSeen, watched.main?.irq0 ?? 0];
        heard.push(live.irq0 - since, ax, bx, answer);
        if (ax === COUNTDOWN) {
            seen.push(live.irq0 - since, pictureHash(pixels));
        }
        return answer;
    };
    return watched;
}

/** The name in END's DGROUP at `at`. */
function nameAt(at: number): string {
    let name = "";
    for (let c = ds.rd8(at); c !== 0; c = ds.rd8(at + name.length)) {
        name += String.fromCharCode(c);
    }
    return name;
}

/**
 * Plays END.EXE after MAIN.EXE's exit with code 1 until MAIN.EXE runs again and has drawn something: after the hand-off of handOff, or that `hero`'s
 * story ends in MAIN.EXE.
 */
function untilTitleMenu(player: Player, hero?: number, { mouse = false, again, inEnd, mainFor = 0 }: Setup = {}): Run {
    const { game, live, driver } = liveGame(player, undefined, mouse);
    const watched = watch(driver, live), pointers = new Set<string>();
    if (again) {
        live.playAgain(again.log, again.reads);
    }
    let [ended, code, story, book, name] = [false, -1, -1, false, ""];
    player.onPublish = () => {
        if (runningProgram() === "END") {
            [ended, code, story, name] = [true, eg.end_code, eg.story_ending, nameAt(EG.hero_given)];
            book ||= eg.hero_frame === 1 && eg.closing_frames === 0;
            pointers.add(pointer_now(false).state);
            inEnd?.();
        }
        const inMain = watched.main && host.irq0 - watched.main.irq0 >= mainFor;
        if ((ended || again) && inMain && runningProgram() === "MAIN" && screen.readCopy().some((pixel) => pixel !== 0)) {
            throw new Enough();
        }
        assert.ok(player.real < 400_000, "the ending goes on and on");
    };
    const run = (): never => {
        if (hero === undefined) {
            return after_main(new ProgramExit(1), programs)!();
        }
        try {
            return storyEnds(hero);
        } catch (e) {
            const next = e instanceof ProgramExit ? after_main(e, programs) : undefined;
            if (!next) {
                throw e;
            }
            return next();
        }
    };
    playUntil(game, run, () => false);
    assert.ok(ended || again, "END.EXE ran");
    assert.ok(watched.main, "MAIN.EXE runs again");
    const { irq0, reads, begins: mainBegins } = watched.main;
    const { heard, seen, mainHeard, mainSeen } = watched;
    return { at: player.real, code, story, book, name, log: live.log.filter((entry) => entry.read <= reads), reads, irq0, heard, seen, mainBegins, mainHeard, mainSeen, pointers };
}

/** Enter every 1.5 s: at the arrows of the dialogue and the epilogue, and at KOEI's logo; END doesn't wait elsewhere. */
function reader(): Player {
    const player = new Player();
    for (let at = 2_000; at < 300_000; at += 1_500) {
        player.plan({ at, input: { key: ENTER } });
    }
    return player;
}

for (const [hero, name] of HEROES.entries()) {
    test(`${name.split(" ")[0]}'s story ends in MAIN.EXE: END.EXE's dialogue, book and closing, and then the title menu`, () => {
        const run = untilTitleMenu(reader(), hero);
        assert.equal(run.code, hero);
        assert.equal(run.story, 1);
        assert.equal(run.name, name.split(" ")[0]);
        assert.ok(run.book, "the book's animation");
        // END lasts 214 to 232 s with Enter as soon as it waits (decomp repo, open_end.md section 4, "Found while porting the stories"); here Enter comes up to
        // 1.5 s later, and MAIN.EXE has its logo before
        assert.ok(run.at > 200_000 && run.at < 270_000, `the title menu at ${run.at} ms`);
    });
}

test("a Duke's ending plays, without the book, and then the title menu comes again", () => {
    handOff(DUKE | 1, 2); // MAIN.EXE's game_ending would first offer to save the game
    const run = untilTitleMenu(reader());
    assert.equal(run.code, 1);
    assert.equal(run.story, 0);
    assert.ok(!run.book, "no book");
    assert.ok(run.at > 100_000 && run.at < 200_000, `the title menu at ${run.at} ms`);
});

// ------------------------------------------------------------ option ending_skip
/** The same run from its log alone: without the questions, the pauses, and the keys and clicks that asked. */
const replayed = (run: Run, hero?: number, mouse = false): Run => untilTitleMenu(new Player(), hero, { mouse, again: run });

/** What END.EXE played and showed, as one thing to compare. */
const playedAndShown = ({ heard, seen, irq0 }: Run): readonly unknown[] => [heard.length, seen, irq0, heard];
/** The same, and the reads: a replay has them all at the same places. */
const sameReads = (run: Run): readonly unknown[] => [...playedAndShown(run), run.reads];

/** Inputs of the log that are keys or buttons. */
const keysAndButtons = (run: Run): readonly LoggedInput["input"][] => run.log.map(({ input }) => input).filter((input) => "key" in input || "x" in input);

/** Real ms at which END.EXE waits at an arrow of the Duke's dialogue (between the reader's Enters at 5 and 6.5 s; from 5.5 to 6 s at least), and a time in its closing (16 to 128 s). */
const AT_ARROW = 5_800, IN_CLOSING = 60_000;
/** MAIN.EXE's first 5 s are the same after an ending and after one that was skipped: its first so many pictures (at each countdown), and its music. */
const MAIN_FOR = 5 * 291, MAIN_PICTURES = 100;

test("option ending_skip: Esc at an arrow of the dialogue asks, and the game stands still; No goes on where it stood, Yes leads to the title menu at once", () => {
    setOption("ending_skip", true);
    handOff(DUKE | 1, 2);
    const player = reader().plan({ at: AT_ARROW, input: { key: ESC } }, { at: IN_CLOSING, input: { key: ESC } });
    player.skipAnswers.push({ skip: false, after: 3000 }, { skip: true, after: 2000 });
    const stood = new Set<number>();
    const run = untilTitleMenu(player, undefined, {
        inEnd: () => {
            if (player.speed === 0) {
                stood.add(host.irq0);
            }
        },
        mainFor: MAIN_FOR,
    });
    assert.equal(player.skipAsked, 2);
    assert.ok(stood.size >= 1 && stood.size <= 2, `the game stood still at ${[...stood]}`);
    assert.ok(!keysAndButtons(run).some((input) => "key" in input && input.key === ESC), "Esc didn't reach the game");
    assert.deepEqual(run.log.filter(({ input }) => "skip" in input).map(({ input }) => input), [{ skip: true }], "only Yes is in the log");
    assert.ok(run.at > IN_CLOSING + 2000 && run.at < IN_CLOSING + 10_000, `the title menu at ${run.at} ms`);

    const again = replayed(run);
    assert.deepEqual(sameReads(again), sameReads(run), "the same pictures and music as from the log alone, without the questions");
    assert.equal(again.mainBegins, run.mainBegins);

    handOff(DUKE | 1, 2);
    const ended = untilTitleMenu(reader(), undefined, { mainFor: MAIN_FOR });
    assert.equal(run.mainBegins, ended.mainBegins, "MAIN.EXE begins as after the ending's last click: a black screen, the same registers");
    // the driver's countdown has another phase then, as after a click at another moment: the same pictures and songs, a few interrupts earlier or later
    const pictures = (r: Run): readonly number[] => r.mainSeen.filter((_, i) => i % 2 === 1).slice(0, MAIN_PICTURES);
    const music = (r: Run): readonly number[] => r.mainHeard.flatMap((ax, i) => (i % 4 === 1 && ![0xF0, 0xF1, 0x03].includes(ax >> 8) ? [ax, r.mainHeard[i + 1]!] : []));
    assert.ok(pictures(run).length === MAIN_PICTURES && music(run).length >= 4, `${run.mainSeen.length / 2} pictures, ${music(run).length / 2} calls`);
    assert.deepEqual([pictures(run), music(run)], [pictures(ended), music(ended)], "and shows and plays the same");
    const stops = (r: Run): boolean => r.heard.some((ax, i) => i % 4 === 1 && ax === STOP_MUSIC);
    assert.deepEqual([stops(run), stops(ended)], [true, false], "the music stops at once, where the ending would fade it out");
    assert.ok(ended.irq0 > run.irq0 + 20 * 291, `the rest of the ending is skipped: MAIN.EXE at ${run.irq0}, else at ${ended.irq0}`);
});

test("option ending_skip: the right button asks in the book and in the closing of a story; the click never reaches the game, and the pointer stays hidden", () => {
    setOption("ending_skip", true);
    const player = reader();
    player.skipAnswers.push({ skip: false, after: 2500 }, { skip: true, after: 1000 });
    let [inBook, inClosing] = [false, false];
    const run = untilTitleMenu(player, 1, {
        mouse: true,
        inEnd: () => {
            if (!inBook && eg.hero_frame === 1 && eg.closing_frames === 0) {
                inBook = true;
                player.click(player.real + 300, 400, 200, 2);
            } else if (!inClosing && eg.closing_frames === 1) {
                inClosing = true;
                player.click(player.real + 3000, 400, 200, 2);
            }
        },
    });
    assert.ok(inBook && inClosing);
    assert.equal(player.skipAsked, 2);
    assert.ok(!keysAndButtons(run).some((input) => "x" in input && (input.buttons & 2) !== 0), "the right button didn't reach the game");
    assert.deepEqual([...run.pointers], ["hidden"], "END.EXE has no pointer of its own");
    assert.deepEqual(sameReads(replayed(run, 1, true)), sameReads(run), "the same pictures and music as from the log alone");
});

test("option ending_skip off: Esc and the right button go on at an arrow like Enter and a click, and nothing is asked", () => {
    handOff(DUKE | 1, 2);
    const without = untilTitleMenu(reader());
    const runs = [{ key: ENTER }, { key: ESC }].map((input) => {
        handOff(DUKE | 1, 2);
        const player = reader().plan({ at: AT_ARROW, input });
        const run = untilTitleMenu(player);
        assert.equal(player.skipAsked, 0);
        return run;
    });
    assert.notDeepEqual(playedAndShown(runs[0]!), playedAndShown(without), "END waits at an arrow there: a key goes on");
    assert.deepEqual(playedAndShown(runs[1]!), playedAndShown(runs[0]!), "Esc is a key like Enter");
    const clicks = [1, 2].map((button) => {
        handOff(DUKE | 1, 2);
        const player = reader().click(AT_ARROW, 400, 200, button as 1 | 2);
        const run = untilTitleMenu(player, undefined, { mouse: true });
        assert.equal(player.skipAsked, 0);
        return run;
    });
    assert.deepEqual(playedAndShown(clicks[1]!), playedAndShown(clicks[0]!), "the right button is a click like the left one");
    setOption("ending_skip", true); // in MAIN.EXE: as before
});

// ------------------------------------------------------------ option book_page_wait
/** The characters of each of the hero's five pages in the book (g_book_lines). */
function pageLengths(hero: number): number[] {
    return Array.from({ length: 5 }, (_, page) => Array.from({ length: 11 }, (_, line) => nameAt(eg.book_lines((hero * 5 + page) * 11 + line)).length).reduce((a, b) => a + b));
}

/** Countdowns of one tick: the book's waits (timer_wait_animate) are made of them. */
const ticks = ({ heard }: Run): number => heard.filter((ax, i) => i % 4 === 1 && ax === COUNTDOWN && heard[i + 1] === 1).length;

test("option book_page_wait: after each page of the book END waits 3 ticks for each character fewer than 336, not cut to a byte", () => {
    let pages: number[] = [];
    const cut = untilTitleMenu(reader(), 0, {
        inEnd: () => {
            pages = pages.length > 0 ? pages : pageLengths(0);
        },
    });
    setOption("book_page_wait", true);
    const full = untilTitleMenu(reader(), 0);
    assert.deepEqual(pages, [238, 176, 115, 158, 141]);
    const waits = pages.map((n) => (336 - n) * 3); // 5.0, 8.2, 11.4, 9.2 and 10.0 s at 5 timer interrupts a tick; cut: 0.7, 3.8, 2.6, 0.4 and 1.3 s
    assert.equal(ticks(full) - ticks(cut), waits.reduce((sum, wait) => sum + wait - (wait & 0xFF), 0));
    const longer = (full.irq0 - cut.irq0) / 291.3; // 35.2 s, and the reader's next Enter at KOEI's logo
    assert.ok(longer > 35 && longer < 37, `${longer} s longer`);
});
