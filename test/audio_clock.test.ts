import assert from "node:assert/strict";
import { test } from "node:test";
import { Player } from "../src/audio/player.ts";
import { timer_wait } from "../src/game/kl/timer/timer.ts";
import { CLOCKS_PER_SECOND } from "../src/game/machine/clock.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { host } from "../src/game/machine/host.ts";
import { LiveHost } from "../src/game/machine/live_host.ts";
import { hurry, take_time } from "../src/game/machine/pace.ts";
import { ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { AudioClock } from "../src/game/shared/audio_clock.ts";
import { type AudioBatch, AudioLink } from "../src/game/shared/audio_link.ts";

const RATE = 49716;
const BURST = 512;

/** A PC and its sound card, whose clock is a little faster or slower. Times are milliseconds of the PC's clock. */
class SoundCard {
    public time = 1000;
    /** 0.0003 = 0.3 milliseconds per second too fast. */
    public tooFast = 0;
    public readonly clock: AudioClock;
    /** Hears about every burst. */
    public onBurst = (_frames: number): void => {};
    /** Frames played, with fractions, and how many of them are counted. */
    #frames = 0;
    #counted = 0;

    public constructor() {
        this.clock = new AudioClock(undefined, () => this.time);
    }
    public get milliseconds(): number {
        return this.#frames * 1000 / RATE;
    }
    /** Time passes. A `broken` sound card plays nothing. */
    public pass(milliseconds: number, broken = false): void {
        this.time += milliseconds;
        if (this.clock.period !== 0 && !broken) {
            this.#frames += milliseconds * RATE / 1000 * (1 + this.tooFast);
            const late = this.time % 3000 < 40 ? 0.018 * RATE : 0; // now and then the audio thread is held up for a moment
            while (this.#counted + BURST <= this.#frames - late) {
                this.#counted += BURST;
                this.clock.addFrames(BURST);
                this.onBurst(BURST);
            }
        }
    }
}

/** Looks at the clock like a game, about 58 times a second. Checks that the time never jumps. Returns the last time. */
function play(card: SoundCard, seconds: number, broken = false): number {
    let before = card.clock.now();
    for (let passed = 0, n = 0; passed < seconds * 1000; n++) {
        const step = 13 + n * 31 % 9;
        card.pass(step, broken);
        passed += step;
        const now = card.clock.now();
        assert.ok(Math.abs(now - before - step) <= 0.0021 * step, `${now - before} ms instead of ${step}`);
        before = now;
    }
    return before;
}

test("without sound, time runs like the PC's clock", () => {
    const card = new SoundCard();
    const before = card.clock.now();
    assert.equal(Math.round(play(card, 60) - before), Math.round(card.time - 1000));
});

for (const tooFast of [0.0003, -0.0003]) {
    test(`with sound, time keeps to the sound card that is ${tooFast * 1e6} millionths too fast`, () => {
        const card = new SoundCard();
        card.tooFast = tooFast;
        play(card, 5);
        card.clock.setRunning(true, RATE);
        play(card, 10);
        const ahead = card.milliseconds - card.clock.now();
        play(card, 1800); // the clocks go apart by half a second
        const error = card.milliseconds - card.clock.now() - ahead;
        assert.ok(Math.abs(error) < 6, `${error} ms`);
    });
}

test("time never jumps when the sound starts, stops, goes on or stumbles", () => {
    const card = new SoundCard();
    card.tooFast = 0.0002;
    for (let i = 0; i < 5; i++) {
        card.clock.setRunning(true, RATE);
        play(card, 7.3);
        play(card, 0.4, true);
        const from = card.time, before = card.clock.now();
        const passed = play(card, 10) - before;
        assert.ok(Math.abs(passed - (card.time - from)) < 8, "the time that is lost in the sound isn't made up");
        card.clock.setRunning(false, RATE);
        play(card, 20);
    }
});

test("the counter of the frames may overflow", () => {
    const card = new SoundCard();
    card.clock.setRunning(true, RATE);
    card.clock.addFrames(0x7FFFFFFF - 20 * RATE);
    play(card, 60);
    const ahead = card.milliseconds - card.clock.now();
    play(card, 60);
    assert.ok(Math.abs(card.milliseconds - card.clock.now() - ahead) < 6);
});

/** A game that waits for 20 minutes, with the real line to the audio thread. How often was the sound interrupted? `hurries`: it runs 4 times as fast every other moment. */
function shiftsInTwentyMinutes(coupled: boolean, hurries = false): { late: number; shifts: number } {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    const card = new SoundCard();
    card.tooFast = 0.0003;
    const player = new Player(RATE, []);
    const out = new Float32Array(BURST);
    card.onBurst = () => player.play(out);

    const port = { postMessage: (batch: AudioBatch) => player.receive(batch) } as unknown as MessagePort;
    const link = new AudioLink(port, card.clock.memory, () => card.time);
    const live: LiveHost = new LiveHost({
        sound: new Fmdrv(link),
        input: {
            speed: 1,
            take: () => undefined,
            wait: (milliseconds) => {
                card.pass(milliseconds + card.time % 0.7); // it never wakes up exactly on time
                return false;
            },
        },
        publish: () => link.flush(live.irq0, live.speed),
        realTime: coupled ? link.realTime : () => card.time,
    });
    host.attach(live);
    timer_wait(60);
    card.clock.setRunning(true, RATE);
    timer_wait(600);
    player.takeStats();
    while (live.now < 1200 * CLOCKS_PER_SECOND) {
        if (hurries) {
            timer_wait(30);
            hurry(4, () => {
                timer_wait(120);
                take_time(() => timer_wait(30));
                timer_wait(60);
            });
        } else {
            timer_wait(600);
        }
    }
    const { late, shifts } = player.takeStats();
    return { late, shifts };
}

test("a game that keeps to this clock never loses its sound", () => {
    assert.deepEqual(shiftsInTwentyMinutes(true), { late: 0, shifts: 0 });
    assert.ok(shiftsInTwentyMinutes(false).shifts > 0, "it would otherwise");
});

test("nor does one that hurries again and again", () => {
    assert.deepEqual(shiftsInTwentyMinutes(true, true), { late: 0, shifts: 0 });
});
