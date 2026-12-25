import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import type { AudioEvent } from "../src/game/machine/audio.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { EFFECTS, type EffectId, SONGS } from "../src/game/machine/fmdrv/sounds.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { Log } from "./driver-runner.ts";

const game = (name: string): Uint8Array => readFileSync(resolve(import.meta.dirname, "../game", name));
const BANK = 0x7000;
const SECOND = 291; // timer interrupts

ram.attach(new ArrayBuffer(RAM_SIZE));
loadMainResources(game("MAIN.EXE"));
ram.write(BANK << 4, game("D2.MML"));

function start(): { log: Log; driver: Fmdrv } {
    const log = new Log();
    const driver = new Fmdrv(log);
    driver.call(0x0000, 0, 0, BANK);
    return { log, driver };
}

function wait(driver: Fmdrv, interrupts: number): void {
    for (let i = 0; i < interrupts; i++) {
        driver.irq0();
    }
}

function playEffect(driver: Fmdrv, id: EffectId): void {
    driver.call(0x0500, 0, EFFECTS[id].voice, ds.number);
    driver.call(0x0600, 0, EFFECTS[id].note);
}

const ofType = <T extends AudioEvent["type"]>(log: Log, type: T): Extract<AudioEvent, { type: T }>[] =>
    log.events.map(([, event]) => event).filter((event) => event.type === type) as Extract<AudioEvent, { type: T }>[];

/** [AH, AL, parameter, answer or -1, interrupt count, repetitions]: decomp repo, docs/port/goldens.md 3.2. */
type SoundCall = [number, number, number, number, number, number];

for (const session of ["lisbon", "sail", "load"]) {
    const folder = resolve(homedir(), "uw2/work/goldens", session);
    const skip = existsSync(folder) ? false : `no recording in ${folder}`;
    test(`the sound of the recorded session ${session}`, { skip }, () => {
        const unzip = (name: string): Buffer => gunzipSync(readFileSync(resolve(folder, name)));
        const calls = (JSON.parse(unzip("streams.json.gz").toString()) as { fm: SoundCall[] }).fm;
        const recorded = unzip("opl.bin.gz"); // interrupt count (4 bytes), time (8), register, value
        const log = new Log();
        const driver = new Fmdrv(log);
        log.takeWrites(); // the recording starts after the setup of the chip
        let now = 0;
        const waitUntil = (interrupts: number): void => {
            wait(driver, interrupts - now);
            now = interrupts;
        };

        for (const [ah, al, parameter, answer, interrupts, repetitions] of calls) {
            waitUntil(interrupts);
            for (let i = 0; i < repetitions; i++) {
                const segment = ah === 0x00 ? BANK : parameter === 0 ? 0 : ds.number;
                const got = driver.call((ah << 8) | al, parameter, parameter, segment);
                if (answer >= 0) {
                    assert.equal(got, answer, `answer to ${ah.toString(16)}h at interrupt ${interrupts}`);
                }
            }
        }
        waitUntil(recorded.readUInt32LE(recorded.length - 14));

        const writes = log.takeWrites();
        for (let i = 0; i < recorded.length / 14; i++) {
            const original = [recorded.readUInt32LE(14 * i), recorded[14 * i + 12], recorded[14 * i + 13]];
            const ours = writes.length >= 6 * i + 6 ? [writes.readUInt32LE(6 * i), writes[6 * i + 4], writes[6 * i + 5]] : undefined;
            assert.deepEqual(ours, original, `write ${i}: [interrupt, register, value]`);
        }
        assert.equal(writes.length / 6, recorded.length / 14, "number of writes");
    });
}

test("a driver restored from a saved state goes on exactly like the first one", () => {
    const { log, driver } = start();
    driver.call(0x0101, 0, 0);
    driver.call(0x0401, 0, 0);
    wait(driver, 5 * SECOND);
    playEffect(driver, "storm");
    driver.call(0xF101, 1000, 0);
    driver.call(0x0214, 0, 0); // in the middle of a fade
    wait(driver, 150);

    const saved = JSON.stringify(driver.save());
    const otherLog = new Log();
    const other = new Fmdrv(otherLog);
    other.restore(JSON.parse(saved) as ReturnType<Fmdrv["save"]>);
    const chip = new Array<number>(256).fill(0);
    const writes = log.takeWrites();
    for (let i = 0; i < writes.length; i += 6) {
        chip[writes[i + 4]!] = writes[i + 5]!;
    }
    assert.deepEqual(otherLog.registers, chip, "the registers for the new chip");

    const run = (d: Fmdrv, l: Log): unknown => {
        l.takeWrites();
        l.events.length = 0;
        wait(d, 2 * SECOND);
        const answers = [d.call(0x0300, 0, 0), d.call(0xF100, 0, 0)];
        d.call(0x0102, 0, 0);
        wait(d, 5 * SECOND);
        return { answers, events: l.events, writes: l.takeWrites().toString("hex"), state: d.save() };
    };
    const first = run(driver, log);
    assert.equal(JSON.stringify(JSON.parse(saved)), saved);
    assert.deepEqual(run(other, otherLog), first);
});

test("saving gives a copy: the driver doesn't change it, nor the other way round", () => {
    const { driver } = start();
    driver.call(0x0112, 0, 0);
    const saved = driver.save();
    const before = structuredClone(saved);
    wait(driver, SECOND);
    assert.deepEqual(saved, before);
    saved.song = 5;
    assert.equal(driver.call(0x0300, 0, 0), 0x12);
});

test("audio events of a song that plays once", () => {
    const { log, driver } = start();
    driver.call(0x010C, 0, 0); // the victory jingle
    driver.call(0x0400, 0, 0);
    wait(driver, 4 * SECOND);

    assert.deepEqual(ofType(log, "songStart"), [{ type: "songStart", song: 12, repeat: false }]);
    assert.deepEqual(ofType(log, "tempo").map((e) => e.bpm), [120, 128]);
    assert.deepEqual([...new Set(ofType(log, "voice").map((e) => e.voice))].sort(), [26, 29, 30]);
    assert.deepEqual(ofType(log, "songStop"), [{ type: "songStop", song: 12 }]);
    assert.equal(ofType(log, "loop").length, 0);
    assert.equal(log.events.at(-1)![1].type, "songStop");

    // every note that starts also ends before the next one on its channel, unless they are tied
    const playing = new Set<number>();
    for (const [, event] of log.events) {
        if (event.type === "noteOn") {
            assert.equal(playing.has(event.channel), event.tied);
            assert.equal(event.octave, Math.floor(event.note / 12));
            playing.add(event.channel);
        } else if (event.type === "noteOff") {
            assert.ok(playing.delete(event.channel));
        }
    }
    assert.ok(ofType(log, "noteOn").length > 20);
    assert.equal(playing.size, 0);
});

test("audio events of repeating, fading, and effects", () => {
    const { log, driver } = start();
    driver.call(0x010C, 0, 0);
    driver.call(0x0401, 0, 0);
    wait(driver, 7 * SECOND); // the jingle takes 2.8 seconds
    assert.deepEqual(ofType(log, "repeat"), [{ type: "repeat", on: true }]);
    assert.deepEqual(ofType(log, "loop").map((e) => [e.song, e.times]), [[12, 1], [12, 2]]);

    playEffect(driver, "cannon");
    playEffect(driver, "storm");
    driver.call(0x0214, 0, 0);
    wait(driver, 2 * SECOND);
    driver.call(0x0500, 0, 0, 0);
    driver.call(0x0700, 0, 0);
    assert.deepEqual(ofType(log, "fade"), [{ type: "fade", steps: 20 }]);
    assert.deepEqual(ofType(log, "songStop"), [{ type: "songStop", song: 12 }]);
    const effects = log.events.map(([, e]) => e).filter((e) => e.type === "effectStart" || e.type === "effectStop");
    assert.deepEqual(effects.map((e) => `${e.type} ${e.effect}`), ["effectStart cannon", "effectStop cannon", "effectStart storm", "effectStop storm"]);
});

test("every song of D2.MML is known, and no more", () => {
    const { log, driver } = start();
    for (let n = 1; n <= 22; n++) {
        driver.call(0x0100 | n, 0, 0);
    }
    assert.deepEqual(ofType(log, "songStart").map((e) => e.song), Object.keys(SONGS).map(Number));
});

test("functions that the port doesn't have say so", () => {
    const { driver } = start();
    assert.throws(() => driver.call(0x0900, 0, 0), /doesn't have function 9h/);
    assert.throws(() => driver.call(0x0000, 0, 0), /needs the segment/);
    assert.equal(driver.call(0x4000, 0, 0), 0x4000); // as the original: no such function
});
