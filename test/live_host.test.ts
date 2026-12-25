import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, test } from "node:test";
import { Worker } from "node:worker_threads";
import { kbd_hit, Key } from "../src/game/kl/input/kbd.ts";
import { timer_wait, timer_wait_or_key } from "../src/game/kl/timer/timer.ts";
import { CLOCKS_PER_SECOND } from "../src/game/machine/clock.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { host, Io } from "../src/game/machine/host.ts";
import { LiveHost } from "../src/game/machine/live_host.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { opt, setOption } from "../src/game/main_exe/options.ts";
import { type Input, InputRing } from "../src/game/shared/input_ring.ts";
import { Player, start } from "./live-player.ts";

const SONG_DATA = readFileSync(resolve(import.meta.dirname, "../game/D2.MML"));
const SONGS = 0x7000; // its segment
const ENTER = 0x1C0D, SPACE = 0x3920, UP = 0x4800;

const seconds = (live: LiveHost): number => live.now / CLOCKS_PER_SECOND;
const about = (actual: number, expected: number, tolerance: number): void =>
    assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not about ${expected}`);

beforeEach(() => {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    ram.attachSegment(ds, 0x4000);
    ram.write(SONGS << 4, SONG_DATA);
    setOption("leap_year", false);
});

test("timer_wait(60) takes 0.994 s, in virtual and in real time", () => {
    const { player, live } = start();
    timer_wait(60);
    about(seconds(live), 0.994, 0.004);
    about(player.real, 994, 20);
    assert.ok(live.reads < 400, "a wait skips to the next interrupt instead of spinning");
    assert.ok(player.published.length > 50 && player.published.length < 62, `${player.published.length} pictures`);
});

test("music fades out in 1.36 s, and the game skips that wait too", () => {
    const { live, driver } = start();
    host.sound(0x0000, 0, 0, SONGS);
    host.sound(0x0101);
    timer_wait(60);
    assert.equal(driver.save().song, 1);
    const { reads } = live, before = seconds(live);
    host.sound(0x0214);
    while ((host.sound(0x0300) & 0xFF) !== 0) {
        // as in snd_play_music
    }
    about(seconds(live) - before, 1.361, 0.006); // the original's ten fades in the recordings: 1.356 to 1.366 s
    assert.ok(live.reads - reads < 420);
});

test("a menu polls the keyboard about as often as the original", () => {
    const { live } = start();
    while (seconds(live) < 1) {
        kbd_hit();
    }
    about(live.reads, 41_985 / 0.5, 2000); // core.md section 6: the title menu's polls in 0.5 s
});

test("speed changes the real time only, not what the game gets", () => {
    const play = (speed: number): { real: number; answers: string } => {
        const player = new Player();
        player.speed = speed;
        const { live } = start(player);
        const answers = [];
        for (let i = 1; i < 20; i++) {
            timer_wait(i);
            answers.push(live.now, live.reads, host.io(Io.retrace));
        }
        return { real: player.real, answers: answers.join() };
    };
    const normal = play(1), fast = play(4);
    assert.equal(fast.answers, normal.answers);
    about(fast.real, normal.real / 4, 20);
});

test("after a long stall the game goes on at its normal speed", () => {
    const { player } = start();
    timer_wait(60);
    player.real += 60_000; // the tab was hidden
    const resumed = player.real;
    timer_wait(60);
    about(player.real - resumed, 994, 20);
});

test("with the late timers of Windows, the browser's pictures wake the game in time", () => {
    for (const pictureEvery of [0, 1000 / 144, 1000 / 75, 1000 / 60, 1000 / 50]) {
        const player = new Player();
        player.timerStep = 15.625;
        player.pictureEvery = pictureEvery;
        const { live } = start(player);
        timer_wait(120);
        about(player.real, 1990, 35);
        about(1000 * seconds(live), 1990, 5);
        const gaps = player.published.slice(3).map((at, i) => at - player.published[i + 2]!), longest = Math.max(...gaps);
        if (pictureEvery === 0) {
            assert.ok(longest > 25, `without them it would be in time: ${longest.toFixed(1)} ms`);
            continue;
        }
        assert.ok(longest < Math.max(20.1, 1.5 * pictureEvery), `${pictureEvery.toFixed(1)}: one picture came after ${longest.toFixed(1)} ms`);
        const pictures = gaps.map((gap) => gap / pictureEvery);
        assert.ok(pictures.every((n) => Math.abs(n - Math.round(n)) < 0.01), "always at a picture of the browser");
    }
});

test("a slow PC: the game runs late, but still shows its pictures", () => {
    const player = new Player();
    player.work = 2;
    const { live } = start(player);
    while (player.real < 2000) {
        host.sound(0xF101, 60);
        host.sound(0xF100);
        host.sound(0xF100);
    }
    assert.ok(seconds(live) < 1.8);
    assert.ok(player.published.length > 60 && player.published.length < 122, `${player.published.length} pictures`);
    assert.equal(player.slept.length, 0);
});

test("a key wakes the game and is there at once", () => {
    const { player, live } = start(new Player().plan({ at: 305, input: { key: ENTER } }));
    assert.equal(timer_wait_or_key(120), 1);
    about(player.real, 305, 4);
    about(seconds(live), 0.305, 0.02);
});

test("the game can ask whether an arrow key comes again because it is held", () => {
    const { live } = start(new Player().plan({ at: 100, input: { key: UP, arrows: 1 } }, { at: 600, input: { key: UP } }, { at: 700, input: { key: UP } }, { at: 900, input: { key: UP, arrows: 1 } }));
    const held = Array.from({ length: 4 }, () => {
        live.key(0);
        return live.arrowIsHeld;
    });
    assert.deepEqual(held, [false, true, true, false]);
});

test("waiting for a key without polling: INT 16h AH=0", () => {
    const { player, live } = start(new Player().plan({ at: 500, input: { key: UP } }, { at: 500, input: { key: SPACE } }));
    let ticks = 0;
    host.int1c = () => ticks++;
    assert.equal(host.key(0), UP);
    about(player.real, 500, 4);
    about(seconds(live), 0.5, 0.02);
    assert.equal(live.reads, 1);
    about(ticks, 9, 1);
    assert.equal(host.key(1), SPACE);
    assert.equal(host.key(1), SPACE);
    assert.equal(host.key(0), SPACE);
    assert.equal(host.key(1), 0);
});

test("INT 1Ch runs 18.2 times a second, between two reads, and its port reads cost nothing", () => {
    const { live } = start();
    let ticks = 0, inRead = false, nested = false;
    host.int1c = () => {
        ticks++;
        nested ||= !inRead;
        const { now, reads } = live;
        for (let i = 0; i < 32; i++) {
            host.io(Io.retrace);
        }
        assert.deepEqual([live.now, live.reads], [now, reads]);
    };
    while (seconds(live) < 10) {
        inRead = true;
        host.key(1);
        inRead = false;
    }
    assert.equal(ticks, 183);
    assert.equal(nested, false);
    host.int1c = () => host.key(1);
    assert.throws(() => timer_wait(10), /interrupt handler/);
});

test("an option changes at a read, not when the player switches it", () => {
    const { player } = start(new Player().plan({ at: 100, input: { option: "leap_year", value: true } }));
    host.key(1);
    player.real = 200;
    assert.equal(opt.leap_year, false);
    host.key(1);
    assert.equal(opt.leap_year, true);
});

test("speed 0 stands still until the player continues", () => {
    const keys = Array.from({ length: 30 }, (_, i) => ({ at: 5000 + i, input: { key: ENTER } })); // none of them lets time pass
    const { player, live } = start(new Player().plan({ at: 100, speed: 0 }, ...keys, { at: 9000, speed: 1 }));
    while (player.real < 9000) {
        host.sound(0xF101, 60);
        host.sound(0xF100);
    }
    about(seconds(live), 0.1, 0.03);
    assert.equal(host.key(1), ENTER);
    const { real } = player;
    timer_wait(60);
    about(player.real - real, 994, 20);
});

test("at speed 0 the game can be led on by single timer interrupts, and tells the page what it asks for", () => {
    const { player, live } = start(new Player().plan({ at: 100, speed: 0 }, { at: 200, steps: 1 }, { at: 300, steps: 5 }, { at: 400, input: { key: UP } }, { at: 500, speed: 1 }));
    const seen = new Map<number, number>();
    player.onPublish = () => seen.set(player.real, live.irq0);
    timer_wait(60);
    const [stopped, first, second, atKey] = [100, 200, 300, 400].map((at) => seen.get(at)!) as [number, number, number, number];
    assert.equal(first, stopped + 1);
    assert.equal(second, first + 5);
    assert.equal(atKey, second, "a key doesn't lead on, but the page is answered");
    about(player.real, 994 + 400 - 6 * 3.4, 20);
});

/** A little game that can be stopped between two rounds: everything it gets goes into its state. */
function round(state: { hash: number; keys: number[] }, i: number): void {
    const note = (n: number): void => {
        state.hash = (Math.imul(state.hash, 31) + n) | 0;
    };
    note(host.sound(0xF100));
    note(host.io(Io.biosTicks));
    note(timer_wait_or_key(i % 7));
    note(opt.leap_year ? 1 : 0);
    for (let k = 0; k < i % 5; k++) {
        note(host.key(1));
        note(host.io(Io.retrace));
        note(host.io(Io.pit));
        note(host.sound(0xF100));
    }
    if (i % 80 === 10) {
        host.sound(0x0100 | 1 + i % 22);
    } else if (i % 80 === 70) { // let it fade out, and wait until it is silent
        host.sound(0x0214);
        while ((host.sound(0x0300) & 0xFF) !== 0) {
            note(1);
        }
    }
    if (i % 50 === 49) {
        const key = host.key(0);
        note(key);
        state.keys.push(key);
    }
    timer_wait(2); // the keys pressed now wait for the next round
    host.sound(0xF101, 2);
    note(host.sound(0xF100));
}

test("a session can be taken back to any moment and played again", () => {
    const player = new Player();
    for (let at = 20, i = 0; at < 60_000; at += 10 + (i * 7919) % 400, i++) {
        player.plan({ at, input: i % 10 === 9 ? { option: "leap_year", value: i % 20 === 9 } : { key: i % 3 === 0 ? ENTER : 0x1E00 + 1 + i % 255 } });
    }
    const { live, driver } = start(player);
    host.sound(0x0000, 0, 0, SONGS);
    const state = { hash: 0, keys: [] as number[] };
    const beginning = JSON.stringify([state, live.save(), driver.save()]);
    let middle = "", middleRound = 0, middleRead = 0;
    for (let i = 0; i < 300; i++) {
        player.work = i % 11 === 0 ? 0.01 : 0; // the real time doesn't repeat
        if (i > 130 && !middle && live.save().keys.length > 0) { // with a key that was pressed but not read
            middle = JSON.stringify([state, live.save(), driver.save()]);
            middleRound = i;
            middleRead = live.reads;
        }
        round(state, i);
    }
    assert.notEqual(driver.save().song, 0, "there is music");
    const end = JSON.stringify([state, live.save(), driver.save()]);
    const { log, reads } = live;
    assert.ok(log.length > 20 && state.keys.length === 6 && log.some((entry) => "option" in entry.input), `${log.length} inputs`);

    for (const [from, saved] of [[middleRound, middle], [0, beginning]] as const) {
        for (const other of [false, true]) { // the same devices, or new ones (the game was closed in between)
            const again = other ? start() : { live, driver, player };
            host.attach(again.live);
            const [savedState, savedLive, savedDriver] = JSON.parse(saved);
            again.live.restore(savedLive);
            again.driver.restore(savedDriver);
            again.live.playAgain(log, reads);
            const { real } = again.player;
            again.player.work = 0;
            for (let i: number = from; i < 300; i++) {
                round(savedState, i);
            }
            assert.deepEqual([savedState, again.live.save(), again.driver.save()], JSON.parse(end));
            assert.equal(again.player.real, real, "without waiting");
            if (!other) {
                assert.deepEqual(live.log, log);
            }
        }
    }
    // a long one on a slow PC gives signs of life, but waits for nothing
    const slow = start(), [slowState, slowLive, slowSound] = JSON.parse(beginning);
    slow.live.restore(slowLive);
    slow.driver.restore(slowSound);
    let done = 0;
    slow.live.playAgain(log, reads, () => done++);
    slow.player.work = 0.1;
    for (let i = 0; i < 300; i++) {
        assert.equal(slow.live.playsAgain, true);
        round(slowState, i);
    }
    host.key(1);
    assert.deepEqual([done, slow.live.playsAgain, slow.player.slept.length], [1, false, 0]);
    assert.ok(Math.abs(slow.player.again - slow.player.real / 100) < slow.player.again / 10, `${slow.player.again} pictures in ${slow.player.real} ms`);
    // only to the middle
    const { live: half, driver: halfDriver, player: halfPlayer } = start();
    const [halfState, halfLive, halfSound] = JSON.parse(beginning);
    half.restore(halfLive);
    halfDriver.restore(halfSound);
    half.playAgain(log, middleRead);
    for (let i = 0; i < middleRound; i++) {
        round(halfState, i);
    }
    assert.deepEqual([halfState, half.save(), halfDriver.save()], JSON.parse(middle));
    assert.equal(halfPlayer.real, 0);
    timer_wait(60);
    about(halfPlayer.real, 994, 20);
    // and then it goes on with the player
    host.attach(live);
    const { real } = player;
    timer_wait(60);
    about(player.real - real, 994, 20);
});

test("playing a session again with another game fails instead of hanging", () => {
    const { live } = start();
    live.playAgain([{ read: 1, irq0: 0, input: { key: SPACE } }], 10);
    assert.equal(host.key(1), SPACE);
    assert.equal(host.key(0), SPACE);
    assert.throws(() => host.key(0), /different game/);
});

test("the ring between page and Worker: order, options, room", () => {
    const page = new InputRing();
    const worker = new InputRing(page.memory);
    assert.equal(worker.speed, 1);
    assert.equal(worker.take(), undefined);
    const inputs: Input[] = [{ key: ENTER }, { option: "leap_year", value: true }, { key: UP }, { option: "leap_year", value: false }, { key: 0xFFFF },
        { key: UP, repeat: true }, { key: UP, arrows: 0 }, { key: UP, repeat: true, arrows: 15 }];
    for (let round = 0; round < 40; round++) { // more than the ring's size
        for (const input of inputs) {
            assert.ok(page.send(input));
        }
        assert.deepEqual(inputs.map(() => worker.take()), inputs);
    }
    assert.equal(worker.take(), undefined);
    let sent = 0;
    while (page.send({ key: ENTER })) {
        sent++;
    }
    assert.equal(sent, 64);
    worker.take();
    assert.ok(page.send({ key: UP }));
    page.setSpeed(0.5);
    assert.equal(worker.speed, 0.5);
});

test("the ring knows repeated keys, what is held, and the number of each input", () => {
    const page = new InputRing();
    const worker = new InputRing(page.memory);
    page.send({ key: UP, repeat: true });
    page.send({ key: 0xFFFF, repeat: true });
    assert.equal(page.sent, 2);
    assert.deepEqual([worker.take(), worker.taken, worker.take(), worker.taken], [{ key: UP, repeat: true }, 1, { key: 0xFFFF, repeat: true }, 2]);
    assert.equal(worker.held, 0);
    page.hold(UP);
    assert.equal(worker.held, UP);
    page.hold(0);
    assert.equal(worker.held, 0);
});

test("what the diagnostics panel and the keeper ask for", () => {
    const page = new InputRing();
    const worker = new InputRing(page.memory);
    const woken = (): void => {
        worker.take();
        assert.equal(worker.wait(0), false);
    };
    assert.deepEqual([worker.watched, worker.takeStep(), worker.takeBack(), worker.keepAsked], [false, false, 0, 0]);
    page.watch(true);
    assert.equal(worker.wait(10_000), true);
    assert.equal(worker.watched, true);
    page.step(2);
    worker.pictureShown();
    assert.deepEqual([1, 2, 3].map(() => worker.takeStep()), [true, true, false]);
    page.step(100, true);
    assert.equal(worker.takeStep(), true);
    worker.pictureShown();
    assert.equal(worker.takeStep(), false, "only to the next picture");
    page.goBack(5);
    assert.deepEqual([worker.takeBack(), worker.takeBack()], [5, 0]);
    page.askToKeep();
    assert.equal(worker.keepAsked, 1);
    woken();
});

test("the ring wakes for what came after the last look, and only for that", () => {
    const page = new InputRing();
    const worker = new InputRing(page.memory);
    worker.take();
    assert.equal(worker.wait(1), false);
    page.send({ key: ENTER });
    assert.equal(worker.wait(10_000), true);
    assert.equal(worker.wait(1), false);
    page.setSpeed(2);
    worker.take();
    assert.equal(worker.wait(1), false);
});

test("a direction that only comes again because it is held doesn't wake the Worker, but is there at its next look", () => {
    const page = new InputRing();
    const worker = new InputRing(page.memory);
    worker.take();
    page.send({ key: UP, repeat: true });
    assert.equal(worker.wait(1), false);
    assert.deepEqual(worker.take(), { key: UP, repeat: true });
    page.send({ key: UP, repeat: true, arrows: 1 }); // of two arrows one is left: another heading at sea
    assert.equal(worker.wait(10_000), true);
    worker.take();
    page.send({ key: UP });
    assert.equal(worker.wait(10_000), true);
});

test("while the keyboard repeats a held direction, the game's pictures stay with the browser's", () => {
    const player = new Player().hold(UP, 100, 3000);
    player.pictureEvery = 1000 / 60;
    const { live } = start(player);
    while (player.real < 2900) { // the street with the graphics delay off: a step every 4 ticks
        live.stepDone();
        if (live.key(1) !== 0) {
            live.key(0);
        }
        timer_wait(4);
    }
    const shown = player.published.filter((at) => at > 700); // the keyboard repeats from 600 on
    assert.ok(shown.length > 100);
    const between = shown.filter((at) => Math.abs(at / player.pictureEvery - Math.round(at / player.pictureEvery)) > 0.01);
    assert.deepEqual(between.map((at) => at.toFixed(1)), [], "each at a picture of the browser, none in between");
});

test("a picture of the browser ends the sleep, but is nothing new", () => {
    const page = new InputRing();
    const worker = new InputRing(page.memory);
    page.pictureNow(16.667);
    assert.deepEqual([worker.pictures, worker.pictureEvery], [1, 16.667]);
    assert.equal(worker.take(), undefined);
    assert.equal(worker.wait(1), false);
});

test("a sleeping Worker gets a key at once", { timeout: 10_000 }, async () => {
    const ring = new InputRing();
    ring.setSpeed(0); // it sleeps until someone wakes it
    const worker = new Worker(new URL("live_worker.ts", import.meta.url), { workerData: ring.memory });
    const message = (): Promise<unknown> => new Promise((done, fail) => worker.once("message", done).once("error", fail));
    assert.equal(await message(), "waiting");
    await new Promise((done) => setTimeout(done, 200));
    const sent = performance.timeOrigin + performance.now();
    ring.setSpeed(1);
    ring.send({ key: ENTER });
    const { result, at } = await message() as { result: number; at: number };
    assert.equal(result, Key.enter);
    assert.ok(at - sent < 100, `after ${at - sent} ms`);
    await worker.terminate();
});
