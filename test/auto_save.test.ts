// Option `auto_save` (decomp repo, docs/port/autosave.md): when a game is saved by itself, and where. That the file is right, and that the voyage is the same with it, is compared with the original
// in the decomp repo's tools/port/tests/auto_save.py.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { G, g } from "../src/game/gen/globals.ts";
import { ID_NONE, SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, STATE_BASE } from "../src/game/gen/limits.ts";
import { timer_wait } from "../src/game/kl/timer/timer.ts";
import { dos } from "../src/game/machine/dos.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { LiveHost } from "../src/game/machine/live_host.ts";
import { ram } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { save_automatically } from "../src/game/main_exe/core/auto_save.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { game_init_runtime_state } from "../src/game/main_exe/core/newgame.ts";
import { save_load_menu, SaveMenu } from "../src/game/main_exe/core/save.ts";
import type { SavedGame } from "../src/game/main_exe/live_game.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { ownSavesInAutoSlots, readSaveFile, SAVE_FILE } from "../src/game/shared/save_file.ts";
import { autoSaves, describeOwnSaves } from "../src/shell/auto_save.ts";
import { describeSaves } from "../src/shell/saves.ts";
import { withHeroAtHarbor } from "./at_sea.ts";
import { gameFile } from "./dos-state.ts";
import { playOn } from "./fresh-process.ts";
import { startGame } from "./game-state.ts";
import { Player, start } from "./live-player.ts";
import { Enough, gameAtSea, type LiveEnd, liveGame, playUntil, STREET, toStreet } from "./live-walk.ts";
import { Typist } from "./typist.ts";

const [ENTER, ESC, UP, DOWN, RIGHT, F4] = [0x1C0D, 0x011B, 0x4800, 0x5000, 0x4D00, 0x3E00] as const;
const MINUTE = 60_000, TUNIS = 5, HARBOR = 3;

afterEach(() => {
    setOption("auto_save", false);
    setOption("any_key_lost", false);
    setFocusChanged(undefined);
    setGameListener(undefined);
    dos.onSaved = null;
});

// ------------------------------------------------------------ the five minutes
/** The game waits for so long, at the player's speed. */
function pass(player: Player, ms: number): void {
    for (const end = player.real + ms; player.real < end;) {
        timer_wait(60);
    }
}
/** Minutes until the next save is due, to a second. */
function minutesUntilDue(player: Player, live: LiveHost): number {
    const from = player.real;
    while (!live.saveDue) {
        timer_wait(60);
        assert.ok(player.real < from + 60 * MINUTE, "never");
    }
    return Math.round((player.real - from) / MINUTE * 60) / 60;
}

test("a save is due at the start, and then 5 minutes of real time after the last one, at any speed", () => {
    for (const speed of [1, 4]) {
        const player = new Player();
        player.speed = speed;
        const { live } = start(player);
        assert.equal(host.saveDue, true);
        pass(player, MINUTE);
        host.setSaveDue(false);
        assert.ok(Math.abs(minutesUntilDue(player, live) - 5) < 0.04, `at speed ${speed}`);
        pass(player, 10 * MINUTE);
        assert.equal(live.log.length, 1, "it's said only once");
    }
});

test("only time in which the game runs counts", () => {
    const player = new Player();
    const { live } = start(player);
    host.setSaveDue(false);
    player.plan({ at: player.real + 2 * MINUTE, speed: 0 }, { at: player.real + 32 * MINUTE, speed: 1 }); // the page is hidden or asks something
    assert.ok(Math.abs(minutesUntilDue(player, live) - 35) < 0.04, "30 minutes don't count");

    host.setSaveDue(false);
    pass(player, 2 * MINUTE);
    live.timeStands = () => true; // 0 at sea: the game runs, but the time in it doesn't
    pass(player, 20 * MINUTE);
    assert.equal(live.saveDue, false);
    live.timeStands = () => false;
    assert.ok(Math.abs(minutesUntilDue(player, live) - 3) < 0.04, "those 20 minutes don't count");

    host.setSaveDue(false);
    player.real += 60 * MINUTE; // the PC was asleep
    assert.ok(Math.abs(minutesUntilDue(player, live) - 5) < 0.04);
});

test("that the time is over is an input: played again, the game learns it at the same read", () => {
    const player = new Player();
    const play = (): number[] => {
        const reads: number[] = [];
        for (let i = 0; i < 400; i++) {
            if (host.saveDue) {
                reads.push(live.reads);
                host.setSaveDue(false);
            }
            timer_wait(60);
        }
        return reads;
    };
    let { live } = start(player);
    const first = play(), { log, reads } = live;
    assert.equal(first.length, 2);
    ({ live } = start(new Player()));
    live.playAgain(log, reads);
    assert.deepEqual(play(), first);
});

test("whoever goes back to a moment before the last save waits as long for the next one: what was saved stays saved", () => {
    const { live, player } = start();
    timer_wait(60);
    const before = live.save();
    host.setSaveDue(false);
    pass(player, 2 * MINUTE);
    live.goBack(before);
    assert.equal(live.saveDue, false);
    assert.deepEqual(live.log.map(({ input }) => input), [{ saveDue: false }], "a replay of the session does the same");
    assert.ok(Math.abs(minutesUntilDue(player, live) - 3) < 0.04);
});

// ------------------------------------------------------------ the slots
/** A host that says when a save is due. */
class Host extends Typist {
    public saveDue = true;
    public setSaveDue(due: boolean): void {
        this.saveDue = due;
    }
}
const marks = (): readonly number[] => [9, 10].map((number) => dos.contents(SAVE_FILE)![1 + 15 * (number - 1) + 14]!);
const gold_in = (number: number): number => new DataView(dos.contents(SAVE_FILE)!.buffer).getUint32(SAVE_HEADER_SIZE + (number - 1) * SAVE_SLOT_SIZE + G.gold - STATE_BASE, true);

/** Someone who saves or loads in the menu. */
function menu(mode: 0 | 1, slot: number, device = new Host([...Array<number>(slot - 1).fill(DOWN), ENTER, ENTER])): Host {
    host.attach(device);
    assert.equal(save_load_menu(mode), mode);
    return device;
}
/** The hero leaves a port, with so much gold. Returns in which slot that was saved; 0: in none. */
function departs(gold: number, device = new Host([])): number {
    let slot = 0;
    setGameListener((event: GameEvent) => {
        if (event.kind === "gameSaved") {
            assert.equal(event.automatic, true);
            slot = event.slot + 1;
        }
    });
    g.gold = gold;
    host.attach(device);
    save_automatically();
    setGameListener(undefined);
    assert.equal(slot === 0 ? gold : gold_in(slot), gold);
    return slot;
}

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.cur_port = g.prev_port = TUNIS;
    game_set_hero_record_ptrs();
    game_init_runtime_state();
});

test("9 and 10 by turns, and after one of them was loaded the other one", () => {
    const saved: string[] = [];
    dos.onSaved = (name) => saved.push(name);
    assert.equal(departs(1), 0, "the option is off");
    setOption("auto_save", true);
    assert.deepEqual([departs(1), departs(2), departs(3)], [9, 10, 9]);
    assert.deepEqual(marks(), [3, 1]);
    const device = new Host([]);
    device.saveDue = false;
    assert.equal(departs(4, device), 0, "too early");
    assert.equal(saved.length, 3);

    assert.equal(menu(SaveMenu.load, 10).saveDue, false, "5 minutes from here: this one is the last automatic save now");
    assert.equal(g.gold, 2);
    assert.deepEqual(marks(), [1, 3]);
    assert.equal(departs(5), 9, "so the one that he has gone back to stays");
    menu(SaveMenu.load, 9);
    assert.equal(saved.length, 5, "it was the last one already, so nothing has to be written");

    menu(SaveMenu.save, 3);
    assert.equal(menu(SaveMenu.load, 3).saveDue, false, "after his own saved game, too, 5 minutes");
    assert.deepEqual([departs(6), departs(7)], [10, 9], "his own don't count");
});

test("an empty one of the two comes first", () => {
    setOption("auto_save", true);
    assert.deepEqual([departs(1), departs(2)], [9, 10]);
    const empty = (slot: number): void => { // as the DOS game has never done it, but a file can be brought along like that
        const file = dos.contents(SAVE_FILE)!.slice();
        file[1 + 15 * (slot - 1)] = 0;
        dos.replace(SAVE_FILE, file);
    };
    empty(9);
    assert.equal(departs(3), 9, "10 was the last one, but 9 is empty");
    empty(9);
    assert.equal(departs(4), 9, "now 9 was the last one, and it is empty again");
    assert.equal(departs(5), 10);
});

test("without the option loading one changes nothing in the file", () => {
    setOption("auto_save", true);
    departs(1);
    departs(2);
    setOption("auto_save", false);
    const before = dos.contents(SAVE_FILE)!.slice();
    menu(SaveMenu.load, 9);
    assert.deepEqual(dos.contents(SAVE_FILE), before);
});

test("the running game stays as it is, byte by byte", () => {
    setOption("auto_save", true);
    Object.assign(g.date, { year: 30, month: 11, day: 8, tick: 40 });
    Object.assign(g.resume_date, { year: 22, month: 1, day: 2, tick: 3 });
    const before = ram.readCopy(0, 0xA0000), { nextHandle: _, ...files } = dos.save();
    assert.equal(departs(g.gold), 9);
    assert.deepEqual(ram.readCopy(0, 0xA0000), before);
    assert.deepEqual(dos.save().open, files.open);
    assert.equal((readSaveFile(dos.contents(SAVE_FILE)!) as { date: string }[])[0]!.date, "Dec/ 9/1531", "the saved one goes on from today");
});

test("Save shows 9 and 10 in grey: neither Enter nor anything else chooses them, and a screen reader says so; Load offers them", () => {
    setOption("auto_save", true);
    setOption("any_key_lost", true);
    departs(1);
    const heard: string[] = [];
    setFocusChanged((focus) => focus && heard.push(`${focus.label?.text ?? "?"}${focus.enabled ? "" : " (grey)"}`));
    host.attach(new Host([UP, ENTER, UP, ENTER, UP, ENTER, ENTER]));
    assert.equal(save_load_menu(SaveMenu.save), 0);
    assert.deepEqual(heard.slice(1, 4), ["10, empty (grey)", `9: ${saves()[1]!.date}, Joao, Tunis, automatic (grey)`, "8, empty"]);
    assert.deepEqual(saves().map(({ number, automatic }) => [number, automatic]), [[8, false], [9, true]]);
    assert.equal(g.menu_disabled_mask, 0);
    // no answer to the question: the list is there again, with the same two in grey
    host.attach(new Host([UP, UP, UP, ENTER, RIGHT, ENTER, UP, ENTER, ESC]));
    save_load_menu(SaveMenu.save);
    assert.equal(saves().length, 2);

    heard.length = 0;
    g.gold = 99;
    menu(SaveMenu.load, 9);
    assert.equal(g.gold, 1);
    assert.ok(!heard.join().includes("grey"));

    setOption("auto_save", false);
    menu(SaveMenu.save, 9);
    assert.deepEqual(marks(), [0, 0], "his own now");
});
const saves = () => readSaveFile(dos.contents(SAVE_FILE)!) as Exclude<ReturnType<typeof readSaveFile>, string>;

test("the page: on, unless there is a saved game of his own; what he has chosen counts", () => {
    assert.equal(autoSaves({}, undefined), true);
    assert.equal(autoSaves({}, dos.contents(SAVE_FILE)), true);
    setOption("auto_save", true);
    departs(1);
    assert.equal(autoSaves({}, dos.contents(SAVE_FILE)), true);
    assert.match(describeSaves(dos.contents(SAVE_FILE)!), /^1 saved game \(9: Joao in Tunis, \w+\/..\/1522, automatic\)$/);
    setOption("auto_save", false);
    menu(SaveMenu.save, 10);
    const file = dos.contents(SAVE_FILE)!;
    assert.deepEqual(ownSavesInAutoSlots(file), [10]);
    assert.match(describeOwnSaves(file)!, /^10: Joao in Tunis, \w+\/..\/1522$/);
    assert.deepEqual([autoSaves({}, file), autoSaves({ autoSave: true }, file), autoSaves({ autoSave: false }, undefined)], [false, true, false]);
    const broken = file.slice();
    broken[1] = 0x41; // the first line says that there is a game
    assert.equal(describeOwnSaves(broken), "10", "also if the rest can't be read");
});

test("a click on a grey slot does nothing either", () => {
    const player = toStreet(new Player()), clicked: (readonly [cursor: number, menu: number, window: number])[] = [];
    [F4, UP, ENTER, DOWN, ENTER].forEach((key, i) => player.plan({ at: STREET + 800 * i, input: { key } })); // Navigation > Options > Save
    const slot = (number: number): readonly [x: number, y: number] => [300, 96 + 16 * (number - 1) + 8], list = STREET + 5000;
    player.click(list, ...slot(9)).click(list + 1500, ...slot(10)).click(list + 3000, ...slot(8)).plan({ at: list + 4500, input: { key: ENTER } }); // the last: YES
    const { game } = liveGame(player, undefined, true);
    setOption("auto_save", true);
    let next = list - 100;
    const saved: number[] = [];
    setGameListener((event) => void (event.kind === "gameSaved" && saved.push(event.slot + 1)));
    player.onPublish = () => {
        if (player.real > next) {
            clicked.push([g.menu_cursor, g.menu_count, g.window_stack_top]);
            next += 1500;
        }
        if (player.real > list + 6000) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    const [before, nine, ten, eight] = clicked as [typeof clicked[0], typeof clicked[0], typeof clicked[0], typeof clicked[0]];
    assert.deepEqual([before[0], nine[0], ten[0]], [0, 8, 9], "the cursor goes there");
    assert.deepEqual([nine.slice(1), ten.slice(1)], [before.slice(1), before.slice(1)], "and no question comes");
    assert.notDeepEqual(eight.slice(1), before.slice(1));
    assert.deepEqual(saved, [8]);
});

// ------------------------------------------------------------ a whole game
test("a departure, the voyage, and back to the street; also when the page is closed between", () => {
    setOption("auto_save", true);
    const HARBOR_OPENS = 3000;
    /** Loads the game in this slot from the title menu. He is in the street 7 seconds later. */
    const loading = (slot: number): Player => {
        const player = new Player();
        [ENTER, ...Array<number>(slot - 1).fill(DOWN), ENTER, ENTER].forEach((key, i) => player.plan({ at: 2000 + 700 * i, input: { key } }));
        return player;
    };
    /** Up, into the Harbor; Sail, YES. */
    const sails = (player: Player, at: number): Player => player.plan({ at, input: { key: UP } }, { at: at + HARBOR_OPENS, input: { key: ENTER } }, { at: at + 2 * HARBOR_OPENS, input: { key: ENTER } });
    const here = (): object => ({ port: g.cur_port, food: g.supplies(0).food, place: [g.town_view_x, g.town_view_y, g.town_player_x, g.town_player_y], date: [g.date.month, g.date.day, g.time_tick] });

    const player = sails(loading(1), 12_000).plan({ at: 11_000, input: { saveDue: true } }); // as if he had played for 5 minutes since he loaded it
    const inPort = withHeroAtHarbor(gameAtSea(), 0, TUNIS, gameFile("ZA_DAT.DAT"));
    setOption("auto_save", true);
    const { game, live } = liveGame(player, inPort);
    let street: object | undefined, kept: SavedGame | undefined;
    const written: number[] = [];
    dos.onSaved = () => written.push(player.real);
    player.onPublish = () => {
        if (player.real > 11_500) {
            street ??= here();
        }
        if (written.length === 1) {
            kept ??= structuredClone(game.save()!); // he has just left; the last moment to go on from is still in the street
        }
    };
    let last: SavedGame | undefined;
    playUntil(game, () => game.start(), () => {
        last = game.save();
        assert.ok(player.real < 60_000, "he is still in port");
        return g.cur_port === ID_NONE && player.real > 30_000;
    });
    assert.equal(written.length, 1);
    assert.equal(live.saveDue, false);
    assert.ok(live.played > 8000 && live.played < 15_000, `${live.played} ms since`);
    assert.equal(kept!.snapshot.from, "town");
    assert.equal(kept!.snapshot.device.saveDue, true);

    // the page was closed there: another process saves the same game once more on the way, and the next save is as far away
    const later: SavedGame = { ...kept!, inputs: live.inputsAfter(kept!.snapshot.device.reads), reads: live.reads, played: last!.played };
    const { last: again } = playOn<LiveEnd>("live", later, live.reads);
    const ofGame = ({ snapshot: { parts, ...rest } }: SavedGame): object => ({ ...rest, parts: { ...parts, dos: undefined } }); // the file itself doesn't go on with the game, see LiveGame.continue
    assert.ok(isDeepStrictEqual(ofGame(again!), ofGame(last!))); // a list of the differences in 2 MB would take for ever
    assert.equal(again!.played, last!.played);

    // back to the street, where everything is as it was before
    const file = dos.contents(SAVE_FILE)!;
    const { game: second, live: secondHost } = liveGame(loading(9), file);
    dos.onSaved = () => assert.fail("nothing to write");
    playUntil(second, () => second.start(), () => secondHost.now > 18 * 1_193_182);
    assert.deepEqual(here(), street);
    assert.equal(secondHost.saveDue, false);

    // and he can go in again: the town's doors are read anew, as after the menu Save
    const doors: number[] = [];
    setGameListener((event) => event.kind === "buildingEntered" && doors.push(event.building));
    const goes_in = loading(9).plan({ at: 13_000, input: { key: UP } });
    goes_in.onPublish = () => {
        if (doors.length > 0 || goes_in.real > 20_000) {
            throw new Enough(); // inside a building there is no moment to go on from, so the game is stopped here
        }
    };
    const { game: third } = liveGame(goes_in, dos.contents(SAVE_FILE)!);
    assert.throws(() => third.start(), Enough);
    setGameListener(undefined);
    assert.deepEqual(doors, [HARBOR]);
});
