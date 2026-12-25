import assert from "node:assert/strict";
import { test } from "node:test";
import { Clock, CLOCKS_PER_IRQ0, CLOCKS_PER_SECOND, NOON, Pacer } from "../src/game/machine/clock.ts";
import { KeyBuffer } from "../src/game/machine/kbd.ts";

/** Lets time pass in steps of this many clocks. Returns the numbers of the interrupts that the BIOS gets. */
function run(clock: Clock, seconds: number, step: number): number[] {
    const bios = [];
    for (const end = clock.now + seconds * CLOCKS_PER_SECOND; clock.now < end;) {
        clock.advance(step);
        while (clock.takeIrq0()) {
            if (clock.atBiosTick) {
                bios.push(clock.irq0);
            }
        }
    }
    return bios;
}

test("291.3 timer interrupts a second, every 16th for the BIOS, from the first on", () => {
    const clock = new Clock();
    const bios = run(clock, 10, 100);
    assert.equal(clock.irq0, 2913);
    assert.deepEqual(bios.slice(0, 3), [1, 17, 33]); // as in the recordings: INT 1Ch at interrupts 865, 881, ... = 1 mod 16
    assert.equal(bios.length, 183);
    assert.equal(clock.biosTicks(), NOON + 183);
    assert.equal(clock.dosTime(), 12 * 3600 * 100 + 1003); // 183 ticks of 0.0549 s, and noon is between two ticks
});

test("interrupts come neither early nor twice", () => {
    const clock = new Clock();
    clock.advance(CLOCKS_PER_IRQ0 - 1);
    assert.equal(clock.takeIrq0(), false);
    clock.advance(1);
    assert.equal(clock.takeIrq0(), true);
    assert.equal(clock.takeIrq0(), false);
    clock.skipToIrq0();
    assert.equal(clock.now, 2 * CLOCKS_PER_IRQ0);
    clock.advance(3 * CLOCKS_PER_IRQ0);
    clock.skipToIrq0(); // time never goes back
    assert.equal(clock.now, 5 * CLOCKS_PER_IRQ0);
});

test("the BIOS counts from 0 again at midnight", () => {
    const clock = new Clock(0x1800AF);
    assert.equal(clock.biosTicks(), 0x1800AF);
    clock.advance(CLOCKS_PER_IRQ0);
    clock.takeIrq0();
    assert.equal(clock.biosTicks(), 0);
    assert.equal(clock.dosTime(), 0);
});

test("the retrace: 60 a second, 45/525 of the time; bit 0 changes with every read", () => {
    const clock = new Clock();
    let retrace = 0, begins = 0, before = false;
    for (let i = 0; i < 119_318; i++) {
        const status = clock.retraceStatus();
        const now = (status & 8) !== 0;
        assert.equal(status & 1, now || i % 2 === 0 ? 1 : 0);
        retrace += now ? 1 : 0;
        begins += now && !before ? 1 : 0;
        before = now;
        clock.advance(10);
    }
    assert.equal(begins, 60);
    assert.ok(Math.abs(retrace / 119_318 - 45 / 525) < 0.001);
});

test("the timer chip counts down to the next interrupt", () => {
    const clock = new Clock();
    assert.equal(clock.pitCounter(), 0xFF);
    clock.advance(1);
    assert.equal(clock.pitCounter(), 0xFE);
    clock.advance(0x7FFF);
    assert.equal(clock.port61(), 0x20);
    clock.advance(0x8000);
    assert.equal(clock.port61(), 0);
});

test("the clock continues the same after restore", () => {
    const clock = new Clock(123);
    run(clock, 1.234, 77);
    clock.retraceStatus();
    const saved = JSON.stringify(clock.save());
    const go = (of: Clock) => [run(of, 0.5, 31), of.now, of.irq0, of.biosTicks(), of.pitCounter(), ...[1, 2, 3].map(() => {
        of.advance(5000); // not every time in the retrace
        return of.retraceStatus();
    })];
    const first = go(clock);
    clock.restore(JSON.parse(saved));
    assert.deepEqual(go(clock), first);
    const other = new Clock();
    other.restore(JSON.parse(saved));
    assert.deepEqual(go(other), first);
});

test("pacing: how far the game is ahead, at any speed", () => {
    let real = 1000;
    const pacer = new Pacer(() => real);
    assert.equal(pacer.aheadBy(CLOCKS_PER_SECOND), 1000);
    real += 990;
    assert.equal(Math.round(pacer.aheadBy(CLOCKS_PER_SECOND)), 10);
    pacer.start(CLOCKS_PER_SECOND, 4);
    assert.equal(pacer.aheadBy(2 * CLOCKS_PER_SECOND), 250);
    pacer.start(CLOCKS_PER_SECOND, 0);
    assert.equal(pacer.aheadBy(CLOCKS_PER_SECOND), Infinity);
});

test("pacing: time lost in a long stall is not made up", () => {
    let real = 0;
    const pacer = new Pacer(() => real);
    real = 30;
    assert.equal(pacer.aheadBy(0), -30); // a small delay is
    real = 60_000;
    assert.equal(pacer.aheadBy(0), 0);
    assert.equal(pacer.aheadBy(CLOCKS_PER_SECOND), 1000);
});

test("the keyboard buffer holds 15 keys, in order", () => {
    const keys = new KeyBuffer();
    for (let i = 1; i <= 20; i++) {
        keys.press(i);
    }
    assert.equal(keys.peek(), 1);
    const saved = JSON.stringify(keys.save());
    assert.deepEqual(Array.from({ length: 16 }, () => keys.take()), [...Array.from({ length: 15 }, (_, i) => i + 1), undefined]);
    assert.equal(keys.peek(), 0);
    keys.restore(JSON.parse(saved));
    keys.take();
    assert.equal(keys.peek(), 2);
});
