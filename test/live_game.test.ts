// The game as the Worker runs it (main_exe/live_game.ts): a player walks through Lisbon, goes back to the street, and goes on later.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { dos } from "../src/game/machine/dos.ts";
import { NotPorted, setStandIn } from "../src/game/machine/exit.ts";
import type { GameEvent } from "../src/game/machine/game_events.ts";
import { setGameListener } from "../src/game/machine/game_events.ts";
import type { LiveHost } from "../src/game/machine/live_host.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { speakers } from "../src/game/machine/speakers.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { ram } from "../src/game/machine/mem.ts";
import type { LiveGame, SavedGame } from "../src/game/main_exe/live_game.ts";
import { opt, setOption } from "../src/game/main_exe/options.ts";
import type { TownScene } from "../src/game/main_exe/port/town_scene.ts";
import { playOn } from "./fresh-process.ts";
import { Enough, gameAtSea, LEAVES, type LiveEnd, liveGame, MISSING, nothingAtSea, type Picture, pictureNow, playUntil, STREET, toSea, toStreet } from "./live-walk.ts";
import { Player } from "./live-player.ts";

const UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00, SPACE = 0x3920, ENTER = 0x1C0D, ESC = 0x011B;
const F1 = 0x3B00, F2 = 0x3C00, F3 = 0x3D00, F4 = 0x3E00;

afterEach(() => {
    setStandIn(undefined);
    setSceneShown(undefined);
    setGameListener(undefined);
    setFocusChanged(undefined);
    setOption("leap_year", false);
    setOption("menu_keys", false);
    setOption("town_any_key_walks", false);
});

/** Someone who walks around, from `from` to `to` (milliseconds), without going into a building. */
function walk(player: Player, from: number, to: number): void {
    for (let at = from, i = 0; at < to; at += 30 + (i * 7919) % 400, i++) {
        const key = [LEFT, LEFT, DOWN, RIGHT, SPACE][(i * 31 >> 3) % 5]!;
        player.plan({ at, input: i % 40 === 39 ? { option: "leap_year", value: i % 80 === 39 } : { key } });
    }
}

test("standing and walking, every picture takes as long as in the recorded sessions: 39 timer interrupts, 134 ms", () => {
    const player = toStreet(new Player());
    const { game, live } = liveGame(player);
    const times: number[] = [];
    const places = new Set<number>();
    for (let at = STREET + 2000; at < STREET + 6000; at += 33) {
        player.plan({ at, input: { key: LEFT } }); // held down
    }
    playUntil(game, () => game.start(), () => {
        times.push(live.irq0);
        places.add(g.town_view_x + g.town_player_x);
        return times.length === 60;
    });
    assert.deepEqual(new Set(times.slice(1).map((time, i) => time - times[i]!)), new Set([39]));
    assert.ok(places.size > 10, `he only came to ${places.size} places`);
});

/** At how many of these moments, one per step, he was somewhere else than before. */
function stepsOf(player: Player, to: number): { readonly steps: boolean[]; readonly log: LiveHost["log"]; readonly last: SavedGame; readonly reads: number } {
    const { game, live } = liveGame(player);
    const places: number[] = [];
    playUntil(game, () => game.start(), () => {
        places.push(g.town_view_x + g.town_player_x);
        return player.real > to;
    });
    return { steps: places.slice(1).map((at, i) => at !== places[i]), log: live.log, last: game.save()!, reads: live.reads };
}

test("while a direction is held the hero walks on, without a pause and not a step too far", () => {
    for (const ms of [50, 600, 1500, 3000]) {
        const { steps, log, last, reads } = stepsOf(toStreet(new Player()).hold(LEFT, STREET + 1000, STREET + 1000 + ms), STREET + 5000);
        const first = steps.indexOf(true), end = steps.lastIndexOf(true) + 1;
        assert.ok(steps.slice(first, end).every((walked) => walked), `he stops on the way: ${steps.map(Number).join("")}`);
        assert.ok(Math.abs((end - first) - Math.max(ms / 134, 1)) <= 1, `${end - first} steps in ${ms} ms`);
        assert.ok(log.every(({ input }) => "option" in input || !("repeat" in input)));
        assert.deepEqual(playOn<LiveEnd>("live", { inputs: log, reads }, reads), { last }, "the log has all that is needed to play it again");
    }
});

test("with the repeated keys alone he stands still after the first step, as on a PC", () => {
    const player = toStreet(new Player()).plan({ at: STREET + 1000, input: { key: LEFT } });
    for (let at = STREET + 1500; at < STREET + 2500; at += 33) {
        player.plan({ at, input: { key: LEFT } });
    }
    const { steps } = stepsOf(player, STREET + 5000);
    assert.match(steps.map(Number).join(""), /^0+1000?1{7,9}0+$/);
});

test("in a menu a held key comes as the keyboard repeats it", () => {
    const player = toStreet(new Player()).hold(LEFT, STREET + 500, STREET + 1500).plan({ at: STREET + 2000, input: { key: F3 } }).hold(DOWN, STREET + 3000, STREET + 3600);
    const { game, live } = liveGame(player);
    player.onPublish = () => {
        if (player.real > STREET + 4000) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    const downs = live.log.filter(({ input }) => "key" in input && input.key === DOWN);
    assert.equal(downs.length, 1 + 1 + 4, "the first one is from the title menu");
});

/** Presses these keys in the street, one every 400 ms. Returns what the cursor was on after each of them; "": no menu is open. */
function menusWith(keys: readonly number[]): string[] {
    const player = toStreet(new Player());
    keys.forEach((key, i) => player.plan({ at: STREET + 400 * (i + 1), input: { key } }));
    const { game } = liveGame(player);
    let on = "";
    setFocusChanged((focus) => {
        on = focus?.label?.text ?? "";
    });
    const seen: string[] = [];
    player.onPublish = () => {
        if (player.real > STREET + 400 * (seen.length + 2) - 20) {
            seen.push(on);
        }
        if (seen.length === keys.length) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    return seen;
}

test("F1 to F4 close their menu again and go from one to another", () => {
    setOption("menu_keys", true);
    assert.deepEqual(menusWith([F1, F1, F1, F2, F3, F4, F4]), ["Fleet Info", "", "Fleet Info", "Change Captain", "Mate Info", "Auto Sail", ""]);
    assert.deepEqual(menusWith([F4, UP, ENTER, F4]), ["Auto Sail", "Options", "Settings", ""], "also out of a menu in the menu");
    assert.deepEqual(menusWith([F4, UP, ENTER, F2, DOWN, ESC]), ["Auto Sail", "Options", "Settings", "Change Captain", "Change Job Duty", ""]);
    assert.deepEqual(menusWith([F2, F2, F2, ESC, F3, 0x5230]), ["Change Captain", "", "Change Captain", "", "Mate Info", ""]);
    assert.deepEqual(menusWith([F3, ENTER, F3, F1, ESC, ESC]).slice(1), ["Joao Franco", "Joao Franco", "Joao Franco", "Mate Info", ""], "not in the list of a menu");
});

test("a key that isn't for walking: one more step, or none with the option", () => {
    const stepsWith = (...keys: number[]): number => {
        const player = toStreet(new Player());
        keys.forEach((key, i) => player.plan({ at: STREET + 400 * (i + 1), input: { key } }));
        return stepsOf(player, STREET + 400 * (keys.length + 2)).steps.filter((walked) => walked).length;
    };
    const [others, arrows] = [[LEFT, ESC, SPACE, F1, ESC, 0x1E61], [LEFT, 0x4B34, RIGHT, 0x4D36]];
    assert.deepEqual([stepsWith(...others), stepsWith(...arrows), stepsWith(ESC, SPACE)], [1 + 4, 4, 0], "as in the original: before the first arrow he has no direction");
    setOption("town_any_key_walks", true);
    assert.deepEqual([stepsWith(...others), stepsWith(...arrows), stepsWith(ESC, SPACE)], [1, 4, 0]);
});

test("without the option only Esc closes these menus", () => {
    assert.deepEqual(menusWith([F1, F1, F2, DOWN, ESC]), ["Fleet Info", "Fleet Info", "Fleet Info", "Ship Info", ""]);
});

test("a saved game goes on in another process, and is the same as if it had never been interrupted", () => {
    const player = toStreet(new Player());
    const { game, live } = liveGame(player);
    walk(player, STREET + 500, STREET + 20_000);
    const saved: SavedGame[] = [];
    const save = [STREET + 3000, STREET + 12_345, STREET + 19_900];
    player.onPublish = () => {
        if (player.real >= save[0]!) {
            save.shift();
            saved.push(game.save()!);
        }
    };
    let last: SavedGame | undefined;
    playUntil(game, () => game.start(), () => {
        last = game.save();
        return player.real > STREET + 24_000;
    });
    assert.equal(saved.length, 3);
    assert.ok(saved.every(({ snapshot, reads }) => reads > snapshot.device.reads), "saved between two resumable points");
    assert.ok(saved.some(({ inputs }) => inputs.length > 0), "with something that the player did since");

    // the last one without anything new; the others with all that the player did later
    const later = saved.map((s, i): SavedGame => i === 2 ? s : { ...s, inputs: live.inputsAfter(s.snapshot.device.reads), reads: live.reads });
    for (const from of later) {
        assert.deepEqual(playOn<LiveEnd>("live", from, live.reads), { last });
    }
});

test("back to the street in a new Worker", () => {
    const { game } = liveGame(toSea(toStreet(new Player()), STREET + 950), gameAtSea());
    nothingAtSea();
    const before = untilNotPorted(game, () => game.start());
    const { snapshot } = structuredClone(game.save()!);

    const again = liveGame(new Player().plan({ at: 500, input: { key: LEFT } }));
    playUntil(again.game, () => again.game.goBack(snapshot), () => again.player.real > 1000);
    assert.deepEqual(place(), [before[0], before[1], before[2]! - 1, before[3]]);
});

/**
 * Plays until the game comes to something that isn't ported. If that never happens, the test must not go on for ever. Returns where the hero was in the street for the
 * last time.
 */
function untilNotPorted(game: LiveGame, run: () => never): number[] {
    let steps = 0;
    let last: number[] = [];
    assert.throws(() => playUntil(game, run, () => {
        last = place();
        return ++steps > 500;
    }), (e) => e instanceof NotPorted && (assert.equal(e.addr, MISSING), true));
    return last;
}
const place = (): number[] => [g.town_view_x, g.town_view_y, g.town_player_x, g.town_player_y];

test("from something that isn't ported, back to the street", () => {
    const saves = gameAtSea();
    const player = toStreet(new Player());
    const { game, live } = liveGame(player, saves);
    nothingAtSea();
    assert.equal(game.canGoBack, false);
    assert.equal(game.save(), undefined);
    player.plan({ at: STREET + 700, input: { key: LEFT } });
    toSea(player, STREET + 1000);
    const before = untilNotPorted(game, () => game.start());
    assert.equal(game.canGoBack, true);
    const { snapshot } = game.save()!;

    // while the page says so, the player presses more keys and switches an option on
    player.plan({ at: player.real, input: { key: UP } }, { at: player.real, input: { option: "leap_year", value: true } });
    player.plan({ at: player.real + 500, input: { key: LEFT } }, { at: player.real + 1000, input: { key: LEFT } });
    let first: number[] | undefined;
    const from = player.real;
    playUntil(game, () => game.goBack(), () => {
        first ??= place();
        return player.real > from + 2000;
    });
    assert.deepEqual(first, before);
    assert.deepEqual(place(), [...before.slice(0, 2), before[2]! - 2, before[3]]);
    assert.ok(opt.leap_year, "the option stays");
    assert.ok(game.save()!.snapshot.device.clock.irq0 > snapshot.device.clock.irq0);

    // the same again. The key comes just before the game looks for the next one, so it waits in the snapshot. It must not come back
    const there = player.real;
    player.plan({ at: there + 500, input: { key: RIGHT } }, { at: there + 1000, input: { key: RIGHT } });
    playUntil(game, () => game.goBack(), () => player.real > there + 1500);
    toSea(player, player.real + 80);
    untilNotPorted(game, () => game.goBack());
    assert.deepEqual(game.save()!.snapshot.device.keys, [LEAVES]);
    const since = player.real;
    playUntil(game, () => game.goBack(), () => player.real > since + 1000);

    // all of it once more from the start of the program, with the log
    const last = game.save();
    assert.ok(live.log.every(({ input }) => !("key" in input) || input.key !== LEAVES), "forgotten keys are not in the log");
    const { last: again } = playOn<LiveEnd>("live", { inputs: live.log, reads: live.reads }, live.reads, saves, true);
    const without_time = (saved?: SavedGame): object => ({ ...saved, played: undefined }); // the player's time since the last automatic save or load: not the same when played again
    assert.deepEqual(without_time(again), without_time(last));
});

test("a game that is kept in the middle of a story, or left there", () => {
    const player = toStreet(new Player());
    const { game } = liveGame(player);
    const said: string[] = [];
    setTextShown(({ text }) => void said.push(text));
    player.plan({ at: STREET + 1000, input: { key: UP } }, { at: STREET + 4000, input: { key: ENTER } }); // the Harbor, where somebody tells him two things
    const until = (real: number): void => {
        player.onPublish = () => {
            if (player.real > real) {
                throw new Enough();
            }
        };
    };
    until(STREET + 5000);
    assert.throws(() => game.start(), Enough);
    setTextShown(undefined);
    assert.ok(said.some((text) => text.startsWith("Master Joao, whenever you have a problem")) && said.at(-1)!.startsWith("The pub owner, Carlotta"), said.at(-1));
    assert.notEqual(g.snr_panel_count, 0);

    const kept = structuredClone(game.save()!);
    assert.ok(kept.inputs.length > 0, "Enter came since the last moment in the street");
    assert.deepEqual(playOn<Picture>("picture", kept), pictureNow());

    // back to the street: the story hasn't begun
    const from = player.real;
    player.onPublish = undefined;
    player.plan({ at: from + 500, input: { key: LEFT } });
    playUntil(game, () => game.goBack(), () => player.real > from + 1000);
    assert.deepEqual([g.snr_panel_count, g.window_stack_top, speakers.current], [0, 0, undefined]);
});

test("what is saved stays saved: KOUKAI2.DAT doesn't go back with the game", () => {
    const save = (byte: number): void => { // as the game does it
        ram.wr8(0x9F00, 0, byte);
        const file = dos.open("C:KOUKAI2.DAT")!;
        dos.seek(file, 1000, 0);
        dos.write(file, 0x9F00, 0, 1);
        dos.close(file);
    };
    const saved = (): number => dos.contents("KOUKAI2.DAT")![1000]!;

    const player = toStreet(new Player()).plan({ at: STREET + 2000, input: { key: LEFT } }, { at: STREET + 2100, input: { key: UP } });
    const { game } = liveGame(player);
    let kept: SavedGame | undefined;
    player.onPublish = () => {
        if (player.real > STREET + 1000 && saved() === 0) {
            save(11);
        } else if (player.real > STREET + 1500 && saved() === 11) {
            save(22); // after the last snapshot
            kept = structuredClone(game.save()!);
        }
    };
    playUntil(game, () => game.start(), () => kept !== undefined);
    assert.equal(kept!.saveFile![1000], 11, "as it was at the time of the snapshot");
    player.onPublish = undefined;
    const from = player.real;
    playUntil(game, () => game.goBack(), () => player.real > from + 300);
    assert.equal(saved(), 22);

    // another Worker goes on, and the player has brought another file in the meantime
    const { game: again, player: later, live } = liveGame(new Player());
    save(33);
    dos.onSaved = () => assert.fail("playing again saves nothing");
    const during: number[] = [];
    later.work = 1; // so that there are pictures on the way
    playUntil(again, () => again.continue({ ...kept!, reads: kept!.reads + 1000 }), () => {
        during.push(live.playsAgain ? saved() : 0);
        return !live.playsAgain;
    });
    dos.onSaved = null;
    assert.deepEqual(new Set(during), new Set([11, 0]));
    assert.equal(saved(), 33);
});

test("the town as a scene with every picture, and the arrival as an event", () => {
    const player = toStreet(new Player());
    const { game } = liveGame(player);
    const scenes: TownScene[] = [];
    const events: GameEvent[] = [];
    setSceneShown((scene) => void (scene.scene === "town" && scenes.push(scene)));
    setGameListener((event) => events.push(event));
    player.plan({ at: STREET + 1000, input: { key: LEFT } }, { at: STREET + 1500, input: { key: LEFT } });
    let passes = 0;
    playUntil(game, () => game.start(), () => ++passes > 30);

    assert.deepEqual(events.map(({ kind }) => kind), ["titleMenu", "newGame", "portEntered"]);
    assert.deepEqual(events[2], { kind: "portEntered", port: 0, time: { year: 1522, month: 4, day: 16, tick: 24 } });
    assert.equal(scenes.length, 31, "one when he arrives, then one for each pass");
    const ticks = scenes.slice(1).map(({ tick }) => tick);
    assert.deepEqual(new Set(ticks.slice(1).map((tick, i) => tick - ticks[i]!)), new Set([39]));
    const columns = scenes.map(({ hero }) => hero.column).filter((x, i, all) => x !== all[i - 1]);
    assert.deepEqual(columns, [0, 1, 2].map((steps) => scenes[0]!.hero.column - steps));
    assert.ok(scenes.every(({ hero, actors }) => hero.shown && actors.length === 7));
});
