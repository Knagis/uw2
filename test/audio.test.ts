// The way from the sound driver to the samples. The measure is the one chip of the PC, played offline from the same writes; that
// this is right, the first test shows with the C version of the emulator.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { EFFECTS, type EffectId, SONGS } from "../src/game/machine/fmdrv/sounds.ts";
import { ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { AudioThread, Game, OneChip, oneByOne, perInterrupt, RATE, run, type Run, type Write } from "./audio-thread.ts";

const file = (name: string): Uint8Array => readFileSync(resolve(import.meta.dirname, "../game", name));
const BANK = 0x7000;
ram.attach(new ArrayBuffer(RAM_SIZE));
loadMainResources(file("MAIN.EXE"));
ram.write(BANK << 4, file("D2.MML"));

const SECOND = 58; // pictures
const ALL_EFFECTS = Object.keys(EFFECTS) as EffectId[];
/** When the sound starts, its volume rises from silence. After so many frames it is full. */
const FADE_IN = 1200;

function start(rate = RATE): { thread: AudioThread; game: Game } {
    const thread = new AudioThread(rate);
    const game = new Game(thread, BANK);
    thread.setRunning(true);
    return { thread, game };
}

/** Is it a write to one of the two effect channels? */
const isEffect = ([, register]: Write): boolean =>
    [0xA4, 0xA5, 0xB4, 0xB5, 0xC4, 0xC5].includes(register) ||
    [0x20, 0x40, 0x60, 0x80, 0xE0].some((group) => [0x09, 0x0C, 0x0A, 0x0D].includes(register - group));

interface Wanted {
    readonly rate?: number;
    /** Leave out the other writes. */
    readonly only?: (write: Write) => boolean;
    readonly change?: (write: Write) => Write;
    readonly frameOf?: (interrupt: number) => number;
}

/** What one chip plays until frame `to` if it starts with the first batch of this run. The samples before it are missing. */
function oneChip(game: Game, first: Run, to: number, { rate = RATE, only = () => true, change = (write) => write, frameOf = first.frameOf }: Wanted = {}): Int16Array {
    const chip = new OneChip(rate);
    chip.setRegisters(game.registersAt(first.interrupts));
    const writes = game.writes.filter(([time]) => time > first.interrupts).map(([time, register, value]): Write => [frameOf(time), register, value]);
    return chip.render(oneByOne(writes).filter(only).map(change), first.start, to);
}

function assertSame(thread: AudioThread, first: Run, wanted: Int16Array, skip = FADE_IN): void {
    const actual = thread.samples.subarray(first.start);
    assert.equal(actual.length, wanted.length);
    const at = actual.findIndex((sample, i) => i >= skip && sample !== wanted[i]);
    assert.equal(at, -1, `sample ${at} after the start: ${actual[at]} instead of ${wanted[at]}`);
}

const loudest = (samples: Int16Array): number => samples.reduce((most, sample) => Math.max(most, Math.abs(sample)), 0);

/** Correlation: 1 = the same curve, 0 = nothing in common. */
function likeness(a: Int16Array, b: Int16Array): number {
    const product = (x: Int16Array, y: Int16Array): number => x.reduce((sum, value, i) => sum + value * y[i]!, 0);
    return product(a, b) / Math.sqrt(product(a, a) * product(b, b));
}

/** Delays that look random, up to so many milliseconds. */
const jitter = (most: number) => (n: number): number => (n * 7919 % 101) / 100 * most;

const REFERENCE = resolve(homedir(), "uw2/work/nuked/ref");
test("one chip gives the samples of the C version", { skip: existsSync(REFERENCE) ? false : `nothing in ${REFERENCE}` }, () => {
    for (const name of readdirSync(REFERENCE).filter((name) => name.endsWith(".opl"))) {
        const log = readFileSync(resolve(REFERENCE, name)); // decomp repo, tools/audio/opl_log.py
        const writes: Write[] = [];
        for (let at = 24; at < log.length; at += 6) {
            writes.push([Math.trunc(log.readUInt32LE(at) * perInterrupt()), log[at + 4]!, log[at + 5]!]);
        }
        const samples = readFileSync(resolve(REFERENCE, name.replace(".opl", ".s16")));
        const count = Math.min(samples.length / 2, 4 * RATE);
        const actual = new OneChip().render(writes, 0, count); // all writes of an interrupt at once
        assert.ok(Buffer.from(actual.buffer).equals(samples.subarray(0, 2 * count)), name);
    }
});

test("every song with an effect over it: the same samples as from one chip", () => {
    for (const song of Object.keys(SONGS).map(Number)) {
        const { thread, game } = start();
        const first = run(thread, game, 3);
        game.playSong(song);
        run(thread, game, SECOND);
        game.playEffect(ALL_EFFECTS[song % ALL_EFFECTS.length]!);
        run(thread, game, SECOND);
        assertSame(thread, first, oneChip(game, first, thread.frame));
        assert.ok(loudest(thread.samples) > 1000, `song ${song} is heard`);
    }
});

test("a long song, and pictures that come irregularly", () => {
    const { thread, game } = start();
    game.playSong(2);
    const first = run(thread, game, 15 * SECOND, jitter(14));
    const { late, shifts, batches } = thread.stats();
    assert.deepEqual({ late, shifts, batches }, { late: 0, shifts: 0, batches: 15 * SECOND - 1 });
    assertSame(thread, first, oneChip(game, first, thread.frame));
});

/** One batch made by hand. */
function send(thread: AudioThread, interrupts: number, writes: [register: number, value: number][], registers?: Uint8Array): void {
    const data = Uint32Array.from(writes.flatMap(([register, value]) => [interrupts, register << 8 | value]));
    thread.port.postMessage({ interrupts, speed: 1, musicSpeed: 1, writes: data, registers });
}

test("whatever is written, two chips give the samples of one", () => {
    let seed = 1;
    const random = (below: number): number => {
        seed = (Math.imul(seed, 0x41C64E6D) + 0x3039) >>> 0;
        return (seed >>> 8) % below;
    };
    const operators = [0x20, 0x40, 0x60, 0x80, 0xE0].flatMap((group) => Array.from({ length: 22 }, (_, i) => group + i));
    const channels = [0xA0, 0xB0, 0xC0].flatMap((group) => Array.from({ length: 9 }, (_, i) => group + i));
    const registers = [...operators, ...channels, 0xBD, 0x08];
    for (let round = 0; round < 10; round++) {
        const thread = new AudioThread(), chip = new OneChip();
        chip.setRegisters(new Uint8Array(256));
        const all: Write[] = [];
        send(thread, 0, [], new Uint8Array(256));
        send(thread, 5, [[0x01, 0x20]]);
        const { longestDelay } = thread.stats();
        const shift = Math.round(longestDelay * RATE / 1000) - Math.trunc(5 * perInterrupt());
        const frameOf = (interrupt: number): number => Math.trunc(interrupt * perInterrupt()) + shift;
        all.push([frameOf(5), 0x01, 0x20]);
        for (let interrupts = 10; interrupts < 600; interrupts += 5) {
            const writes = Array.from({ length: 12 }, (): [number, number] => {
                const register = registers[random(registers.length)]!;
                // not so loud that the drums bring the music's chip to its limit
                return [register, register >= 0x40 && register < 0x56 ? random(256) | 0x10 : random(256)];
            });
            thread.playTo(Math.trunc((interrupts - 5) * perInterrupt()));
            send(thread, interrupts, writes);
            all.push(...writes.map(([register, value]): Write => [frameOf(interrupts), register, value]));
        }
        const wanted = chip.render(oneByOne(all), 0, thread.frame);
        assert.equal(thread.samples.findIndex((sample, i) => sample !== wanted[i]), -1, `round ${round}`);
        assert.ok(loudest(wanted) > 3000);
    }
});

test("new registers start a note anew, but leave one alone that they don't change", () => {
    // a voice like a plucked string: after a second nothing is left of it, even if the key stays down
    const pluck = new Uint8Array(256);
    pluck.set([0x00, 0x00], 0x20);
    for (const [register, value] of [[0x40, 0x3F], [0x43, 0], [0x60, 0xF6], [0x63, 0xF6], [0x80, 0xFF], [0x83, 0xFF], [0xA0, 0x41], [0xB0, 0x32]] as const) {
        pluck[register] = value;
    }
    const other = pluck.slice();
    other[0xA0] = 0x81;
    const loudestAfter = (registers: Uint8Array): number => {
        const thread = new AudioThread();
        send(thread, 0, [], pluck);
        for (let interrupts = 5; interrupts < 900; interrupts += 5) {
            thread.playTo(Math.trunc(interrupts * perInterrupt()));
            send(thread, interrupts, []);
        }
        assert.ok(loudest(thread.samples) > 1000);
        const before = thread.frame;
        send(thread, 900, [], registers);
        thread.playTo(before + 0.1 * RATE);
        return loudest(thread.samples.subarray(before));
    };
    const same = loudestAfter(pluck), changed = loudestAfter(other);
    assert.ok(same < 10, `same registers: ${same}`);
    assert.ok(changed > 1000, `changed registers: ${changed}`);
});

test("a note that begins when the last one ends gets its own attack", () => {
    const { thread, game } = start();
    game.playSong(13); // almost every fourth note is like this
    const first = run(thread, game, 8 * SECOND);
    const writes = game.writes.map(([time, register, value]): Write => [first.frameOf(time), register, value]);
    const loudness = (samples: Int16Array): number => Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
    assert.ok(loudness(thread.samples) > 1.2 * loudness(new OneChip().render(writes, 0, thread.frame)));
});

test("after a stall the sound goes on in time, only later", () => {
    const { thread, game } = start();
    game.playSong(2);
    const first = run(thread, game, 3 * SECOND);
    const { interrupts } = game;
    thread.playTo(thread.frame + 0.2 * RATE); // the last notes sound on
    const second = run(thread, game, 3 * SECOND);
    assert.ok(second.frameOf(0) > first.frameOf(0) + 0.1 * RATE);
    const frameOf = (interrupt: number): number => (interrupt <= interrupts ? first : second).frameOf(interrupt);
    assertSame(thread, first, oneChip(game, first, thread.frame, { frameOf }));
});

test("the sound starts late: what plays already is heard", () => {
    const thread = new AudioThread();
    const game = new Game(thread, BANK);
    game.playSong(1);
    for (let i = 0; i < 10 * SECOND; i++) {
        game.picture();
    }
    assert.equal(thread.port.sent, 0, "nothing is sent while there is no sound");
    thread.setRunning(true);
    const first = run(thread, game, 5 * SECOND);
    assert.ok(loudest(thread.samples.subarray(first.start, first.start + 0.1 * RATE)) > 300);
    assertSame(thread, first, oneChip(game, first, thread.frame));
});

test("the sound is suspended while the game goes on", () => {
    const { thread, game } = start();
    game.playSong(3);
    run(thread, game, 2 * SECOND);
    thread.setRunning(false); // the browser asks for no more samples now
    const { sent } = thread.port;
    for (let i = 0; i < 5 * SECOND; i++) {
        game.picture();
    }
    assert.equal(thread.port.sent, sent);
    thread.setRunning(true);
    const before = thread.frame;
    run(thread, game, 2 * SECOND);
    assert.equal(thread.stats().late, 0);
    assert.ok(loudest(thread.samples.subarray(before, before + 0.2 * RATE)) > 300);
});

test("a pause: the notes fade out at once, and go on afterwards", () => {
    const { thread, game } = start();
    game.playSong(3);
    run(thread, game, 2 * SECOND);
    game.speed = 0;
    game.picture(0);
    const paused = thread.frame;
    thread.playTo(paused + 5 * RATE);
    assert.equal(loudest(thread.samples.subarray(paused + 0.2 * RATE)), 0);
    thread.stats();
    game.speed = 1;
    const resumed = run(thread, game, 2 * SECOND);
    const { late, shifts } = thread.stats();
    assert.deepEqual({ late, shifts }, { late: 0, shifts: 0 });
    assert.ok(loudest(thread.samples.subarray(resumed.start, resumed.start + 0.2 * RATE)) > 300);
});

test("without news from the game the last notes stop after half a second", () => {
    const { thread, game } = start();
    game.playSong(3);
    run(thread, game, 2 * SECOND);
    const stopped = thread.frame;
    thread.playTo(stopped + RATE);
    const samples = thread.samples;
    assert.ok(loudest(samples.subarray(stopped, stopped + 0.4 * RATE)) > 300);
    assert.equal(loudest(samples.subarray(stopped + 0.7 * RATE)), 0);
});

test("double speed: every write in half the time", () => {
    const { thread, game } = start();
    game.speed = 2;
    game.picture(0); // the speed counts from here on
    game.playSong(5);
    const first = { ...run(thread, game, 8 * SECOND), interrupts: 0 };
    assertSame(thread, first, oneChip(game, first, thread.frame));
    assert.ok(loudest(thread.samples) > 1000);
});

test("the speed changes in the middle of a song", () => {
    const { thread, game } = start();
    game.playSong(5);
    const first = run(thread, game, 2 * SECOND);
    let before = first;
    const parts = [first];
    for (const speed of [2, 1]) {
        game.speed = speed;
        const next = run(thread, game, 2 * SECOND);
        assert.equal(next.frameOf(next.interrupts), before.frameOf(next.interrupts), "this moment stays");
        parts.push(next);
        before = next;
    }
    // what still waits when a new speed arrives gets the new times too
    const frameOf = (interrupt: number): number => parts.reduce((frame, part) =>
        frame >= part.start ? Math.max(part.frameOf(interrupt), part.start) : frame, Infinity);
    assertSame(thread, first, oneChip(game, first, thread.frame, { frameOf }));
});

test("at four times the speed only the effects are heard", () => {
    const { thread, game } = start();
    game.speed = 4;
    game.picture(0);
    game.playSong(5);
    const first = { ...run(thread, game, 4 * SECOND), interrupts: 0 };
    assert.equal(loudest(thread.samples), 0);
    game.playEffect("cannon");
    run(thread, game, 4 * SECOND);
    assertSame(thread, first, oneChip(game, first, thread.frame, { only: isEffect }));
    assert.ok(loudest(thread.samples) > 1000);
});

test("music and effects have their own volumes", () => {
    const play = (music: number, effects: number): { thread: AudioThread; game: Game; first: Run } => {
        const { thread, game } = start();
        thread.tell({ volumes: { music, effects } });
        const first = run(thread, game, 3);
        game.playSong(14);
        game.playEffect("storm");
        run(thread, game, 3 * SECOND);
        return { thread, game, first };
    };
    const isMusic = (write: Write): boolean => !isEffect(write);
    for (const [music, effects, only] of [[1, 0, isMusic], [0, 1, isEffect]] as const) {
        const { thread, game, first } = play(music, effects);
        assertSame(thread, first, oneChip(game, first, thread.frame, { only }));
    }
    const { thread, game, first } = play(0.5, 0);
    assertSame(thread, first, oneChip(game, first, thread.frame, { only: isMusic }).map((sample) => Math.trunc(sample / 2)));
});

test("single channels can be left out, and come back with the note that plays", () => {
    const { thread, game } = start();
    thread.tell({ muted: [1, 2, 3] });
    const first = run(thread, game, 1);
    game.playSong(4);
    run(thread, game, 4 * SECOND);
    const KEYS = [0xB1, 0xB2, 0xB3];
    assertSame(thread, first, oneChip(game, first, thread.frame, { change: ([at, register, value]) => [at, register, KEYS.includes(register) ? value & 0x1F : value] }));
    assert.ok(loudest(thread.samples) > 500);

    const between = (from: number): number => loudest(thread.samples.subarray(from));
    thread.tell({ muted: [0, 1, 2, 3] });
    run(thread, game, 3 * SECOND); // the last note fades out
    const silentFrom = thread.frame;
    run(thread, game, 2 * SECOND);
    assert.ok(between(silentFrom) < 20, `${between(silentFrom)}`);
    thread.tell({ muted: [] });
    const heardFrom = thread.frame;
    run(thread, game, SECOND);
    assert.ok(between(heardFrom) > 500);
});

test("a driver that goes on from a saved state brings its sound along", () => {
    const { thread, game } = start();
    game.playSong(1);
    run(thread, game, 3 * SECOND);
    const saved = game.driver.save();
    const { interrupts } = game, written = game.writes.length;
    game.playSong(12);
    run(thread, game, SECOND);
    game.driver.restore(saved);
    game.interrupts = interrupts;
    game.writes.length = written;
    const first = run(thread, game, 3 * SECOND);

    // not the very same samples, because the chip doesn't start from nothing: its envelopes have another rhythm
    const actual = thread.samples.subarray(first.start), wanted = oneChip(game, first, thread.frame);
    assert.ok(likeness(actual, wanted) > 0.95, `likeness ${likeness(actual, wanted)}`);
});

test("a browser that can't play the chip's rate: the emulator resamples", () => {
    const { thread, game } = start(48000);
    game.playSong(2);
    game.playEffect("storm");
    const first = run(thread, game, 3 * SECOND);
    const wanted = oneChip(game, first, thread.frame, { rate: 48000 });
    const actual = thread.samples.subarray(first.start);
    const most = actual.reduce((largest, sample, i) => (i < FADE_IN ? largest : Math.max(largest, Math.abs(sample - wanted[i]!))), 0);
    assert.ok(most <= 1, `differs by ${most}`); // each chip rounds by itself
    assert.ok(loudest(thread.samples) > 1000);
});
