// The mouse in a live game: the driver, when the game hears of the mouse, and a player without a keyboard. That the game does with it what the original does is shown by the recorded
// sessions (golden_sessions.test.ts) and the comparison tests (decomp repo).
import assert from "node:assert/strict";
import { test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { host, Io } from "../src/game/machine/host.ts";
import { CLOCKS_PER_SECOND } from "../src/game/machine/clock.ts";
import { InputLog, unpack } from "../src/game/machine/input_log.ts";
import { Mouse } from "../src/game/machine/mouse.ts";
import type { SavedGame } from "../src/game/main_exe/live_game.ts";
import { decode, ELSEWHERE, encode, type Input, InputRing, mousePlace } from "../src/game/shared/input_ring.ts";
import { Timings } from "../src/game/shared/timings.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { playOn } from "./fresh-process.ts";
import { Player, start } from "./live-player.ts";
import { type LiveEnd, liveGame, playUntil } from "./live-walk.ts";

const ENTER = 0x1C0D, SPACE = 0x3920;
const at = (x: number, y: number, buttons: u8 = 0): Input => ({ x: x as u16, y: y as u16, buttons });
/** The same when the mouse has come over the picture or left it. */
const jump = (x: number, y: number, buttons: u8 = 0): Input => ({ ...at(x, y, buttons), jumps: true });
/** The last pixel of the game's picture, where the pointer is while there is no mouse over it. */
const RESTING: Input = jump(639, 439);

test("the driver: limits, steps, and how far the mouse has moved", () => {
    const mouse = new Mouse();
    assert.deepEqual(mouse.answer(0x00, 0, 0), { buttons: 3, x: 0, y: 0 });
    mouse.answer(0x08, 40, 439);
    mouse.moveTo(630, 100);
    mouse.moveTo(700, 20); // beyond both limits: the pointer stays, the way counts
    assert.deepEqual([mouse.x, mouse.y], [639, 40]);
    assert.deepEqual(mouse.answer(0x0B, 0, 0), { buttons: 0, x: (630 - 320) + (700 - 630), y: -2 * (240 - 100) - 2 * (100 - 20) });
    assert.deepEqual(mouse.answer(0x0B, 0, 0), { buttons: 0, x: 0, y: 0 });
    mouse.answer(0x0F, 12, 12);
    mouse.moveTo(639 - 5, 40 + 5);
    assert.deepEqual(mouse.answer(0x0B, 0, 0), { buttons: 0, x: -7, y: 7 }, "7.5 steps, rounded toward 0; the rest is lost");
    assert.equal(mouse.takeNews(), false, "nobody has asked for it");
    mouse.answer(0x0C, 1, 0x2FAC);
    mouse.moveTo(10, 50);
    assert.deepEqual([mouse.takeNews(), mouse.takeNews()], [true, false]);
    mouse.answer(0x04, 5000, 0xFFFF);
    assert.deepEqual([mouse.x, mouse.y, mouse.takeNews()], [639, 40, false], "the game has moved it itself");
    mouse.press(2);
    const copy = new Mouse();
    copy.restore(structuredClone(mouse.save()));
    assert.deepEqual([copy.save(), copy.buttons], [mouse.save(), 2]);
    mouse.answer(0x00, 0, 0);
    mouse.moveTo(0, 0);
    assert.equal(mouse.takeNews(), false, "after a reset the game isn't told any more");
});

test("the ring and the log keep every kind of input", () => {
    const inputs: Input[] = [at(0, 0), jump(639, 479, 2), at(639, 479, 3), at(320, 240, 1), { key: 0xFFFF }, { key: ENTER, repeat: true }, { key: ENTER, arrows: 0x0F }, { option: "leap_year", value: true }];
    const ring = new InputRing();
    inputs.forEach((input) => ring.send(input));
    assert.deepEqual(inputs.map(() => ring.take()), inputs);
    assert.deepEqual(inputs.map(encode).map(decode), inputs);

    const log = new InputLog(), many = Array.from({ length: 5000 }, (_, i) => ({ read: 3 * i, irq0: i, input: inputs[i % inputs.length]! }));
    many.forEach((entry) => log.push(entry));
    assert.deepEqual(unpack(log.after()), many);
    assert.deepEqual(unpack(log.after(3 * 4990)), many.slice(4991));
    log.goBackTo(3 * 100 + 1);
    log.removeLastKey();
    const kept = many.slice(0, 101), last = kept.findLastIndex(({ input }) => "key" in input);
    assert.deepEqual(unpack(log.after()), kept.filter((_, i) => i !== last));

    assert.equal(ring.mouseAt, undefined);
    ring.mouseTo(0);
    assert.equal(ring.mouseAt, 0);
    ring.mouseTo(ELSEWHERE);
    assert.equal(ring.mouseAt, ELSEWHERE);
    assert.equal(ring.wait(1), false, "a mouse that moves doesn't wake the Worker");
});

test("the game hears of a movement at its next question, not at a port, and only of the last place; buttons keep their turn among the keys", () => {
    const { player, live } = start(new Player(), true);
    const told: string[] = [];
    host.mouseMoved = (x, y) => told.push(`${x} ${y}`);
    host.mouse(0x0C, 1, 0x2FAC);
    player.plan({ at: 0, mouse: [10, 20] }, { at: 0, mouse: [30, 40] });
    host.io(Io.pit);
    assert.deepEqual(told, []);
    host.key(1);
    assert.deepEqual(told, ["30 80"]);
    assert.deepEqual(host.mouse(0x03), { ...host.mouse(0x03), x: 30, y: 80, buttons: 0 });
    player.plan({ at: 0, input: { key: ENTER } }, { at: 0, mouse: [50, 60, 1] }, { at: 0, input: { key: SPACE } });
    assert.equal(host.mouse(0x03).buttons, 1);
    assert.deepEqual([host.key(0), host.key(0)], [ENTER, SPACE]);
    assert.deepEqual(live.log.map(({ input }) => input), [jump(30, 80), { key: ENTER }, at(50, 100, 1), { key: SPACE }]);

    // waiting for the button to be released takes no work, and a key read waits with a pointer that moves
    player.plan({ at: player.real + 500, mouse: [50, 60, 0] }, { at: player.real + 600, mouse: [51, 61] }, { at: player.real + 700, input: { key: ENTER } });
    const { reads } = live;
    while (host.mouse(0x03).buttons !== 0) { /* as mouse_any_button */ }
    assert.ok(live.reads - reads < 200, `${live.reads - reads} questions`);
    assert.equal(host.key(0), ENTER);
    assert.equal(told.at(-1), "51 101");
});

test("without a mouse the game has no driver, whatever the page sends", () => {
    const { player, live } = start();
    player.plan({ at: 0, mouse: [10, 20, 1] }, { at: 0, input: { key: ENTER } });
    assert.equal(host.hasMouse, false);
    assert.equal(host.key(0), ENTER);
    assert.deepEqual(live.log.map(({ input }) => input), [{ key: ENTER }]);
    assert.equal("mouse" in live.save(), false);
});

test("a new game without a keyboard, a walk with the button held, and the game goes on from there as well as from its beginning", () => {
    const player = new Player();
    const { game, live } = liveGame(player, undefined, true);
    // New Game, Joao, YES, his name and his family's with the key Enter, YES
    const items = [1, 0, 0, 1, 1, 0];
    let next = 0;
    player.onPublish = () => {
        if (next < items.length && player.real > 2000 + 1500 * next) {
            const { left, right, top, bottom } = g.menu_hit_rects(items[next++]!);
            player.click(player.real + 10, (left + right) >> 1, (top + bottom) >> 1);
        }
        assert.ok(player.real < 60_000, "he never came to the street");
    };
    const places = new Set<number>();
    let from: SavedGame | undefined, pressed = false;
    playUntil(game, () => game.start(), () => {
        places.add(g.town_view_x + g.town_player_x);
        if (!from) {
            from = game.lastGame;
            const t = player.real;
            player.plan({ at: t + 500, mouse: [300, 200] }, { at: t + 600, mouse: [200, 200] }, { at: t + 800, mouse: [200, 200, 1] }, { at: t + 3000, mouse: [210, 205] }, { at: t + 4000, mouse: [210, 205, 0] });
        }
        pressed ||= live.save().mouse!.buttons === 1;
        return pressed && live.save().mouse!.buttons === 0;
    });
    assert.ok(places.size > 8, `he walked to ${places.size} places`);
    const last = game.save()!, log = live.log, { reads } = live;
    assert.deepEqual(playOn<LiveEnd>("live", { inputs: log, reads, mouse: true }, reads), { last }, "from the start of the program, with the log alone");
    assert.deepEqual(playOn<LiveEnd>("live", { ...from!, inputs: live.inputsAfter(from!.reads), reads }, reads), { last }, "from the first moment in the street, in another process");
});

test("whoever goes back has no button pressed", () => {
    const { player, live } = start(new Player(), true);
    player.plan({ at: 0, mouse: [100, 100, 1] });
    assert.equal(host.mouse(0x03).buttons, 1);
    const state = live.save();
    host.key(1);
    live.goBack(state);
    assert.equal(host.mouse(0x03).buttons, 0);
    assert.deepEqual(live.log.map(({ input }) => input), [jump(100, 140, 1), at(100, 140)]);
    player.mouseAt = mousePlace(5, 6);
    assert.deepEqual([host.mouse(0x03).x, host.mouse(0x03).y], [5, 6]);
});

test("what waits until a click is over isn't late for the timing strip", () => {
    const timings = new Timings(), { player } = start(new Player(), true, timings);
    const taken = (ms: number): number[] => {
        for (const end = player.real + ms; player.real < end;) {
            host.key(1);
        }
        return timings.take().flatMap((timing) => (timing.kind === "key" ? [timing.number] : []));
    };
    Object.defineProperty(player, "taken", { get: () => ++taking });
    let taking = 0;
    player.plan({ at: 0, mouse: [10, 20, 1] }, { at: 0, mouse: [10, 20, 0] }, { at: 10, mouse: [10, 20, 2] }, { at: 10, mouse: [10, 20, 0] }, { at: 600, input: { key: ENTER } });
    assert.deepEqual(taken(500), [1], "the first click, not the second one, which had to wait");
    assert.deepEqual(taken(500), [2], "the key");
});

test("a click is long enough for the game to notice, and its place is where it was", () => {
    const { player, live } = start(new Player(), true);
    /** Asks for buttons and place until `ms` later; what was new, and after how many milliseconds. */
    const changes = (ms: number): string[] => {
        const found: string[] = [], from = live.now;
        for (let last = ""; live.now < from + ms * CLOCKS_PER_SECOND / 1000;) {
            const { x, y, buttons } = host.mouse(0x03), now = `${buttons} at ${x} ${y}`;
            if (now !== last) {
                found.push(`${now} after ${Math.round((live.now - from) * 1000 / CLOCKS_PER_SECOND / 10) * 10}`);
                last = now;
            }
        }
        return found;
    };
    // a tap, then the mouse is elsewhere and a key is pressed, all before the game asks once
    player.plan({ at: 0, mouse: [10, 20, 1] }, { at: 0, mouse: [10, 20, 0] }, { at: 0, mouse: [300, 200] }, { at: 0, input: { key: ENTER } });
    assert.deepEqual(changes(150), ["1 at 10 60 after 0"]);
    assert.equal(host.key(1), 0, "the key comes after the click");
    assert.deepEqual(changes(200), ["1 at 10 60 after 0", "0 at 10 60 after 50", "0 at 300 240 after 100"]);
    assert.equal(host.key(0), ENTER);

    // two taps: the game sees both, with a pause
    player.plan({ at: 0, mouse: [300, 200, 1] }, { at: 0, mouse: [300, 200, 0] }, { at: 0, mouse: [300, 200, 2] }, { at: 0, mouse: [300, 200, 0] });
    assert.deepEqual(changes(600), ["1 at 300 240 after 0", "0 at 300 240 after 200", "2 at 300 240 after 250", "0 at 300 240 after 450"]);

    // a long press isn't longer, and the pointer moves meanwhile
    const now = player.real;
    player.plan({ at: now, mouse: [300, 200, 1] }, { at: now + 100, mouse: [310, 200] }, { at: now + 400, mouse: [310, 200, 0] });
    assert.deepEqual(changes(500).map((change) => change.replace(/ after .*/, "")), ["1 at 300 240", "1 at 310 240", "0 at 310 240"]);
});

test("a quick finger: the game sees where it took hold of something, and where it let go", () => {
    const { player, live } = start(new Player(), true);
    /** The places and buttons that a game sees that asks for nothing but the mouse, for so many milliseconds, each with the time since the first one, in hundredths of a second. */
    const seen = (ms: number): string[] => {
        const found: string[] = [], from = live.now;
        for (let last = ""; live.now < from + ms * CLOCKS_PER_SECOND / 1000;) {
            const { y, buttons } = host.mouse(0x03), now = `${buttons} at ${y - 40}`;
            if (now !== last) {
                found.push(`${now}, ${Math.round((live.now - from) * 100 / CLOCKS_PER_SECOND)}`);
                last = now;
            }
        }
        return found;
    };
    const down = (y: number, buttons?: u8): [number, number, u8?] => (buttons === undefined ? [100, y] : [100, y, buttons]);
    player.plan({ at: 0, mouse: down(100, 1) }, { at: 0, mouse: down(112) }, { at: 20, mouse: down(140) }, { at: 40, mouse: down(180) }, { at: 50, mouse: down(200, 0) });
    assert.deepEqual(seen(400), ["1 at 100, 0", "1 at 112, 1", "1 at 140, 3", "1 at 180, 5", "1 at 200, 6", "0 at 200, 7"], "a drag ends when the finger goes up");
    player.plan({ at: player.real, mouse: down(200, 1) }, { at: player.real + 50, mouse: down(203, 0) });
    assert.deepEqual(seen(400), ["1 at 200, 0", "1 at 203, 20", "0 at 203, 21"], "a click that shakes lasts as long as any other");
});

test("the pointer goes to its corner when the mouse leaves the picture; neither that nor coming back is a movement", () => {
    const { player, live } = start(new Player(), true);
    const told: string[] = [];
    host.mouseMoved = (x, y) => told.push(`${x} ${y}`);
    host.mouse(0x0C, 1, 0x2FAC);
    host.mouse(0x0F, 8, 8);
    const asks = (): (number | string)[] => {
        const { x, y } = host.mouse(0x03), moved = host.mouse(0x0B);
        return [`${x} ${y}`, moved.x, moved.y];
    };
    player.mouseAt = mousePlace(100, 100);
    assert.deepEqual(asks(), ["100 100", 0, 0]);
    player.mouseAt = mousePlace(110, 95);
    assert.deepEqual(asks(), ["110 95", 10, -5]);
    player.mouseAt = ELSEWHERE;
    assert.deepEqual(asks(), ["639 439", 0, 0]);
    player.mouseAt = mousePlace(5, 6);
    assert.deepEqual(asks(), ["5 6", 0, 0]);
    assert.deepEqual(told, ["100 100", "110 95", "639 439", "5 6"], "but the game hears of all of them, and draws the pointer there");
    assert.deepEqual(live.log.map(({ input }) => input), [jump(100, 100), at(110, 95), RESTING, jump(5, 6)]);
});

test("a list that is scrolled with the mouse waits: a row for a click, then 30 in a second", () => {
    const { player, live } = start(new Player(), true);
    player.plan({ at: 0, mouse: [10, 20, 1] }, { at: 1000, mouse: [10, 20, 0] });
    const rows: number[] = [];
    while (host.mouse(0x03).buttons !== 0) {
        rows.push(Math.round(live.now * 1000 / CLOCKS_PER_SECOND));
        host.scrolled();
    }
    assert.ok(rows[0]! < 5 && Math.abs(rows[1]! - 350) < 5 && Math.abs(rows.length - 1 - 650 / 34) < 2, rows.join(" "));
    const before = live.now;
    host.scrolled(); // the button is up
    assert.equal(live.now, before);
});

test("a game that was kept while a button was pressed goes on with none, also from the log", () => {
    const { player, live } = start(new Player(), true);
    const state = live.save();
    player.plan({ at: 0, mouse: [100, 100, 1] });
    while (live.reads < 50) {
        host.mouse(0x03);
    }
    const inputs = live.inputsAfter(state.reads), { reads } = live;
    const { live: later } = start(new Player(), true);
    later.restore(state);
    let done = false;
    later.playAgain(inputs, reads, () => (done = true));
    const pressed = new Set<number>();
    while (later.reads < reads + 5) {
        pressed.add(host.mouse(0x03).buttons);
    }
    assert.deepEqual([[...pressed], host.mouse(0x03).buttons, done], [[1, 0], 0, true]);
});
