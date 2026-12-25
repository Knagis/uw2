// What the player has done in a session, and when, so that it can be played again. The mouse moves up to 60 times a second for hours, so the entries are numbers in one array.
import { decode, encode, type Input } from "../shared/input_ring.ts";

/** An input and when the game got it: during its read number `read`, after `irq0` timer interrupts. */
export interface LoggedInput {
    readonly read: number;
    readonly irq0: number;
    readonly input: Input;
}

/** Entries as numbers, three for each: read, irq0, and the input as in the ring. An hour with the mouse can have 200,000 entries, so they leave the Worker like this. */
export type PackedInputs = Float64Array<ArrayBuffer>;

const SIZE = 3;

const entry_of = (numbers: PackedInputs, n: number): LoggedInput => {
    const [read, irq0, input] = numbers.subarray(n * SIZE, (n + 1) * SIZE) as unknown as [number, number, number];
    return { read, irq0, input: decode(input) };
};

export const unpack = (numbers: PackedInputs): LoggedInput[] => Array.from({ length: numbers.length / SIZE }, (_, n) => entry_of(numbers, n));

export class InputLog {
    #numbers: PackedInputs = new Float64Array(SIZE * 1024);
    #count = 0;

    public get length(): number {
        return this.#count;
    }

    public push({ read, irq0, input }: LoggedInput): void {
        if (this.#numbers.length === this.#count * SIZE) {
            const longer = new Float64Array(this.#numbers.length * 2);
            longer.set(this.#numbers);
            this.#numbers = longer;
        }
        this.#numbers.set([read, irq0, encode(input)], this.#count * SIZE);
        this.#count++;
    }

    /** Those that came after this read; all without it. In order. `unpack` makes them readable. */
    public after(read = -1): PackedInputs {
        let first = this.#count;
        while (first > 0 && this.#numbers[(first - 1) * SIZE]! > read) {
            first--;
        }
        return this.#numbers.slice(first * SIZE, this.#count * SIZE);
    }

    /** Forgets what came after this read. */
    public goBackTo(read: number): void {
        while (this.#count > 0 && this.#numbers[(this.#count - 1) * SIZE]! > read) {
            this.#count--;
        }
    }

    /** Forgets the last key. */
    public removeLastKey(): void {
        for (let n = this.#count - 1; n >= 0; n--) {
            if ("key" in entry_of(this.#numbers, n).input) {
                this.#numbers.copyWithin(n * SIZE, (n + 1) * SIZE, this.#count * SIZE);
                this.#count--;
                return;
            }
        }
    }
}
