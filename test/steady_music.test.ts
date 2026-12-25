// The music of a game that hurries (machine/steady_music.ts): it keeps its tempo, and afterwards goes on without a jump.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import type { AudioEvent, AudioListener } from "../src/game/machine/audio.ts";
import { registersOf } from "../src/game/machine/fmdrv/chip.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { EFFECTS } from "../src/game/machine/fmdrv/sounds.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { SteadyMusic } from "../src/game/machine/steady_music.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";

const file = (name: string): Uint8Array => readFileSync(resolve(import.meta.dirname, "../game", name));
const BANK = 0x7000, BATTLE = 16, REPEATS = 0x0401;
ram.attach(new ArrayBuffer(RAM_SIZE));
loadMainResources(file("MAIN.EXE"));
ram.write(BANK << 4, file("D2.MML"));

type Write = readonly [interrupts: number, register: number, value: number];

/** Writes down what reaches the chip. */
class Chip implements AudioListener {
    public writes: Write[] = [];
    public readonly registers = new Uint8Array(0x100);
    public write(interrupts: number, register: number, value: number): void {
        this.writes.push([interrupts, register, value]);
        this.registers[register] = value;
    }
    public event(_interrupts: number, _event: AudioEvent): void {}
    public restore(_interrupts: number, registers: ArrayLike<number>): void {
        this.registers.set(registers);
    }
}

const EFFECT_REGISTERS = [4, 5].flatMap(registersOf);
const isEffect = ([, register]: Write): boolean => EFFECT_REGISTERS.includes(register);

function battleMusic<T extends Fmdrv | SteadyMusic>(driver: T): T {
    driver.call(0x0000, 0, 0, BANK);
    driver.call(0x0100 | BATTLE, 0, 0);
    driver.call(REPEATS, 0, 0);
    return driver;
}

function cannon(driver: Fmdrv | SteadyMusic): void {
    driver.call(0x0500, 0, EFFECTS.cannon.voice, ds.number);
    driver.call(0x0600, 0, EFFECTS.cannon.note);
}

function play(driver: Fmdrv | SteadyMusic, interrupts: number): void {
    for (let i = 0; i < interrupts; i++) {
        driver.irq0();
    }
}

const BEFORE = 1000, HURRIES = 4 * 1500, AFTER = 1000;

/** A battle in which the game hurries for a while, with a shot in the middle of that. */
function hurriedBattle(): { chip: Chip; original: Chip; driver: SteadyMusic; game: Fmdrv; setTempo: (now: number) => void } {
    const chip = new Chip(), original = new Chip();
    let tempo = 1;
    const driver = battleMusic(new SteadyMusic(chip, () => tempo)), game = battleMusic(new Fmdrv(original));
    for (const each of [driver, game]) {
        play(each, BEFORE);
        tempo = 0.25;
        play(each, HURRIES / 2);
        cannon(each);
        play(each, HURRIES / 2);
        tempo = 1;
        play(each, AFTER);
    }
    return { chip, original, driver, game, setTempo: (now) => (tempo = now) };
}

test("while the game hurries, and after that, the song goes on in its own tempo", () => {
    const { chip } = hurriedBattle();
    const song = new Chip();
    play(battleMusic(new Fmdrv(song)), BEFORE + 1 + HURRIES / 4 + AFTER); // 1: the one in which the second driver begins
    const when = (interrupts: number): number => (interrupts <= BEFORE ? interrupts : BEFORE + 1 + Math.floor(Math.min(interrupts - BEFORE, HURRIES) / 4) + Math.max(interrupts - BEFORE - HURRIES, 0));
    const heard = chip.writes.filter((write) => !isEffect(write)).map(([interrupts, ...what]) => [when(interrupts), ...what]);
    const wanted = song.writes.filter((write) => !isEffect(write));
    assert.deepEqual(heard, wanted);
    assert.ok(heard.length > 400);
});

test("the effects come when the game wants them, and the game gets the same answers and the same state", () => {
    const { chip, original, driver, game } = hurriedBattle();
    assert.deepEqual(chip.writes.filter(isEffect), original.writes.filter(isEffect));
    assert.ok(chip.writes.some((write) => isEffect(write) && write[0] > BEFORE));
    assert.equal(driver.call(0x0300, 0, 0), game.call(0x0300, 0, 0));
    assert.deepEqual(driver.save(), game.save());
});

test("when the game does something about the music, its own song is heard again", () => {
    for (const call of [0x0100 | 21, 0x0200, 0x0214]) { // another song, silence, a fade
        const { chip, original, driver, game } = hurriedBattle();
        assert.notDeepEqual(chip.registers, original.registers);
        driver.call(call, 0, 0);
        game.call(call, 0, 0);
        assert.deepEqual(chip.registers, original.registers);
        const from = original.writes.length, heard = chip.writes.length;
        for (const each of [driver, game]) {
            play(each, 600);
        }
        assert.deepEqual(chip.writes.slice(heard), original.writes.slice(from));
    }
});

test("going back to a saved moment, and a song that ends by itself, lead back to the game's own music, too", () => {
    const { chip, original, driver, game, setTempo } = hurriedBattle();
    driver.restore(game.save());
    assert.deepEqual(chip.registers, original.registers);
    setTempo(0.25);
    play(driver, 400);
    play(game, 400);
    assert.notDeepEqual(chip.registers, original.registers);
    for (const each of [driver, game]) {
        each.call(0x0400, 0, 0); // it ends after this time
    }
    play(driver, 400);
    play(game, 400);
    for (let i = 0; i < 100_000 && (game.call(0x0300, 0, 0) & 0xFF) !== 0; i++) {
        play(driver, 1);
        play(game, 1);
    }
    play(driver, 1);
    play(game, 1);
    assert.deepEqual([driver.call(0x0300, 0, 0), chip.registers], [game.call(0x0300, 0, 0), original.registers]);
});

test("without hurry nothing is different", () => {
    const chip = new Chip(), original = new Chip();
    for (const driver of [battleMusic(new SteadyMusic(chip, () => 1)), battleMusic(new Fmdrv(original))]) {
        play(driver, 500);
        cannon(driver);
        play(driver, 500);
    }
    assert.deepEqual(chip.writes, original.writes);
});
