// What the game's thread did when, in memory that it shares with the page, for the timing strip (src/shell/timing_strip.ts). It is always written: that
// costs a few numbers per picture. The page reads the newest ones whenever it wants; what it doesn't read in time is written over.

/** From waking up to going to sleep again: one tick of the game's work, about 58 a second. All in milliseconds. */
export interface Work {
    readonly kind: "work";
    /** When the Worker woke up (see `now`). */
    readonly at: number;
    /** The game's own code. */
    readonly game: number;
    /** Passing on what it did: picture, sound, the game to be kept. */
    readonly show: number;
    /** So much later than asked for it woke up from the sleep after that. */
    readonly late: number;
}

/** The game's thread has got a key. */
export interface KeyArrived {
    readonly kind: "key";
    readonly at: number;
    /** The number of the input: InputRing.sent after it was sent. */
    readonly number: number;
}

/** The game looked whether the hero walks on (town_loop, about 7.5 times a second). */
export interface Step {
    readonly kind: "step";
    readonly at: number;
    readonly walks: boolean;
}

export type Timing = Work | KeyArrived | Step;

const KINDS = ["work", "key", "step"] as const;
const ROOM = 1024;
/** The kind, `at`, and up to three more. */
const NUMBERS = 5;

export class Timings {
    public readonly memory: SharedArrayBuffer;
    /** Entries written so far. */
    readonly #count: Int32Array;
    readonly #numbers: Float64Array;
    #read = 0;

    /** The page calls it without memory and gives the new memory to the Worker. */
    public constructor(memory = new SharedArrayBuffer(8 + ROOM * NUMBERS * 8)) {
        this.memory = memory;
        this.#count = new Int32Array(memory, 0, 1);
        this.#numbers = new Float64Array(memory, 8);
    }

    /** Milliseconds, the same on the page and in the Worker. */
    public static now(): number {
        return performance.timeOrigin + performance.now();
    }

    // ------------------------------------------------------------ the Worker
    public work(at: number, game: number, show: number, late: number): void {
        this.#write(0, at, game, show, late);
    }
    public key(number: number): void {
        this.#write(1, Timings.now(), number);
    }
    public step(walks: boolean): void {
        this.#write(2, Timings.now(), walks ? 1 : 0);
    }

    #write(...numbers: number[]): void {
        const count = Atomics.load(this.#count, 0);
        this.#numbers.set(numbers, count % ROOM * NUMBERS);
        Atomics.store(this.#count, 0, count + 1);
    }

    // ------------------------------------------------------------ the page
    /** What has been written since the last call, the oldest first. */
    public take(): Timing[] {
        const count = Atomics.load(this.#count, 0);
        const taken: Timing[] = [];
        for (let i = Math.max(this.#read, count - ROOM / 2); i < count; i++) { // the older half may be written over just now
            const start = i % ROOM * NUMBERS;
            const [kind, at, a, b, c] = this.#numbers.subarray(start, start + NUMBERS) as unknown as [number, number, number, number, number];
            switch (KINDS[kind]) {
                case "work":
                    taken.push({ kind: "work", at, game: a, show: b, late: c });
                    break;
                case "key":
                    taken.push({ kind: "key", at, number: a });
                    break;
                default:
                    taken.push({ kind: "step", at, walks: a === 1 });
            }
        }
        this.#read = count;
        return taken;
    }
}
