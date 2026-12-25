// Someone who uses the menus, for tests without a recording.
import assert from "node:assert/strict";
import type { Device, Io } from "../src/game/machine/host.ts";

/** Someone at the keyboard, who looks a few times before he presses the next key. Every look at the clock takes a tick. */
export class Typist implements Device {
    readonly #keys: number[];
    #looks = 0;
    #ticks = 0;

    public constructor(keys: readonly number[]) {
        this.#keys = [...keys];
    }
    public key(ah: number): number {
        const next = this.#keys[0];
        if (next === undefined || (ah === 1 && ++this.#looks < 8)) {
            return 0;
        }
        if (ah === 0) {
            this.#keys.shift();
            this.#looks = 0;
        }
        return next;
    }
    /** Only the countdown of the sound driver: 0xF101 starts it, 0xF100 asks for it. */
    public sound(ax: number, bx: number): number {
        if (ax === 0xF101) {
            this.#ticks = bx;
        }
        return ax === 0xF100 && this.#ticks > 0 ? --this.#ticks : 0;
    }
    public io(_what: Io): number {
        return 0;
    }
}

/** Someone at the keyboard who counts the keys that the game takes, and complains if it wants more than he has. */
export class Player extends Typist {
    public taken = 0;
    #in_vain = 0;
    #countdown = 0;
    /** The sound driver's clock: it is set to a time, and gets smaller with each look at it. */
    public override sound(ax = 0, bx = 0): number {
        return (this.#countdown = ax & 0xFF ? bx : Math.max(0, this.#countdown - 1));
    }
    public override key(ah: number): number {
        const key = super.key(ah);
        this.taken += ah === 0 && key !== 0 ? 1 : 0;
        this.#in_vain = key === 0 ? this.#in_vain + 1 : 0;
        assert.ok(this.#in_vain < 500, `the game waits for a key after ${this.taken}`);
        return key;
    }
}
