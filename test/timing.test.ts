// The timing strip's numbers: what the Worker writes down, and what the page makes of it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { timer_wait } from "../src/game/kl/timer/timer.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { host } from "../src/game/machine/host.ts";
import { LiveHost } from "../src/game/machine/live_host.ts";
import { type Timing, Timings } from "../src/game/shared/timings.ts";
import { type Hiccup, TimingLog } from "../src/shell/timing_log.ts";
import { Player } from "./live-player.ts";

const LEFT = 0x4B00;
const texts = (log: TimingLog): string[] => log.hiccups.map(({ text }) => text());
const reasons = (log: TimingLog): Hiccup["why"][] => log.hiccups.map(({ why }) => why);

test("the page gets what the Worker has written, once, and the newest if it was too much", () => {
    const worker = new Timings();
    const page = new Timings(worker.memory);
    assert.deepEqual(page.take(), []);
    worker.work(1000, 2, 0.5, 0.25);
    worker.key(7);
    worker.step(true);
    worker.step(false);
    const [work, key, walks, stands] = page.take() as [Timing, Timing, Timing, Timing];
    assert.deepEqual(work, { kind: "work", at: 1000, game: 2, show: 0.5, late: 0.25 });
    assert.ok(key.kind === "key" && key.number === 7 && Math.abs(key.at - Timings.now()) < 1000);
    assert.deepEqual([walks, stands].map((step) => step.kind === "step" && step.walks), [true, false]);
    assert.deepEqual(page.take(), []);
    for (let at = 0; at < 5000; at++) {
        worker.work(at, 0, 0, 0);
    }
    const newest = page.take();
    assert.equal(newest.at(-1)!.at, 4999);
    assert.ok(newest.length >= 300 && newest.every(({ at }, i) => at === newest[0]!.at + i), `${newest.length} in a row`);
});

test("the game's thread writes down each tick, and nothing while it stands still", () => {
    const timings = new Timings(), player = new Player();
    const live = new LiveHost({ sound: new Fmdrv(), input: player, publish: () => player.published.push(player.real), realTime: () => player.real, timings });
    host.attach(live);
    player.plan({ at: 400, input: { key: LEFT } });
    timer_wait(60);
    const all = timings.take(), works = all.filter(({ kind }) => kind === "work");
    assert.equal(works.length, player.published.length);
    assert.ok(works.every((work) => work.kind === "work" && work.game >= 0 && work.show >= 0 && work.late >= 0));
    assert.equal(all.filter(({ kind }) => kind === "key").length, 1);
});

test("everything in time: no complaints", () => {
    const log = new TimingLog();
    log.hold(950, LEFT);
    log.key({ at: 950, heard: 951, repeat: false }, 1);
    log.receive([{ kind: "key", at: 952, number: 1 }]);
    for (let i = 0; i < 100; i++) {
        log.receive([{ kind: "work", at: 1000 + 17 * i, game: 3, show: 1, late: 2 }]);
        log.frame({ at: 1000 + 16.7 * i, gap: 16.7, own: 0.2 });
    }
    log.receive([1000, 1134, 1268].map((at) => ({ kind: "step", at, walks: true })));
    assert.deepEqual(texts(log), []);
    assert.deepEqual(log.summary(), [
        "Game: 4.0 ms (at most 4.0) for a tick, there is room for 17. Woken late by 2.0 ms (at most 2.0)",
        "Page: 17 ms (at most 17) from picture to picture. Its own work 0.2 ms (at most 0.2)",
        "Keys: 1.0 ms (at most 1.0) to the page, 1.0 ms (at most 1.0) on to the game. A step every 134 ms (at most 134)",
    ]);
});

test("whose fault it was", () => {
    const log = new TimingLog();
    log.receive([{ kind: "work", at: 1000, game: 20, show: 4, late: 0 }]);
    log.receive([{ kind: "work", at: 1100, game: 1, show: 1, late: 15 }]);
    log.frame({ at: 1300, gap: 83, own: 0.1 });
    log.key({ at: 1400, heard: 1440, repeat: false }, 1);
    log.key({ at: 1500, heard: 1501, repeat: true }, 2);
    log.receive([{ kind: "key", at: 1441, number: 1 }, { kind: "key", at: 1541, number: 2 }, { kind: "key", at: 1600, number: 99 }]);
    assert.deepEqual(reasons(log), ["game", "thread", "page", "key", "key"]);
    assert.match(texts(log).join("\n"), /worked 24 ms on one tick: 20 its own code, 4.0 .*\n.*woken 15 ms late.*\n.*no new picture for 83 ms\n.*40 ms after it was pressed\n.*took a key 40 ms after/);
    log.forget(61_200);
    assert.deepEqual([log.hiccups.length, log.works.length, log.keys.length], [3, 0, 0]); // only those of the last minute
});

test("while another window is in use, nothing counts", () => {
    const log = new TimingLog();
    const gap = (at: number): void => log.frame({ at, gap: 100, own: 0 });
    log.focus(0, true);
    gap(1000);
    log.focus(1950, false);
    gap(2000); // the window lost the focus in the middle of it
    gap(3000);
    log.focus(3500, true);
    gap(3700); // it has just come back
    gap(4200);
    log.receive([{ kind: "work", at: 3000, game: 30, show: 0, late: 0 }, { kind: "work", at: 5000, game: 30, show: 0, late: 0 }]); // heard of later
    assert.deepEqual(log.hiccups.map(({ unfocused }) => unfocused), [false, true, true, true, false, true, false]);
    log.focus(6000, false);
    log.forget(60_000);
    assert.equal(log.hadFocus(59_000), false, "it still is");
});

test("the hero stands with a key held: one complaint for each time", () => {
    const log = new TimingLog();
    const steps = (from: number, walks: string): void => log.receive([...walks].map((one, i) => ({ kind: "step", at: from + 133 * i, walks: one === "1" })));
    log.hold(990, LEFT);
    steps(1000, "100011");
    log.hold(1700, 0);
    steps(1798, "000");
    log.hold(2300, LEFT);
    steps(2330, "10001");
    assert.deepEqual(texts(log), Array(2).fill("the hero stood for 399 ms with an arrow key held: the keyboard hadn't sent it again yet"));
});
