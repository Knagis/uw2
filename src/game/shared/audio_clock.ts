// The time that has passed in the loudspeaker. Its clock and the PC's are never equally fast, so a game that keeps to the PC's
// clock would slowly run away from its sound. The audio thread counts in shared memory what it has played, the page says whether
// it runs at all, and the game takes its real time from here.

// The shared words.
const PERIOD = 0; // written by the page: 0 = no sound now, else the number of the start it runs since
const RATE = 1; // by the page: frames per second
const FRAMES = 2; // by the audio thread: frames played so far; starts again from negative numbers when it is full
const WORDS = 3;

const SECOND = 1000;
/** The game runs at most this much faster or slower to stay with the sound. Nobody notices 0.2 %. */
const MOST = 0.002;
/** If the clocks are this many milliseconds apart, the sound has stumbled. That time isn't made up, they go on from there. */
const STUMBLED = 20;

export class AudioClock {
    readonly #words: Int32Array<SharedArrayBuffer>;
    readonly #system: () => number;

    // only used by the page
    #periods = 0;

    // only used by the game
    #time = 0;
    #systemBefore: number | undefined;
    /** How much faster than the PC's clock the time runs: 0.001 = one millisecond per second. */
    #faster = 0;
    #period = 0;
    #framesBefore = 0;
    /** Milliseconds played in this period. */
    #played = 0;
    /** The most that #played was ahead of #time in the running second, and what it should be. */
    #ahead = -Infinity;
    #normal: number | undefined;
    #nextCheck = 0;

    /** The page calls it without memory and gives the new memory to the others. `system`: the PC's clock in milliseconds. */
    public constructor(memory?: SharedArrayBuffer, system = () => performance.now()) {
        this.#words = new Int32Array(memory ?? new SharedArrayBuffer(WORDS * 4));
        this.#system = system;
    }

    public get memory(): SharedArrayBuffer {
        return this.#words.buffer;
    }

    // ------------------------------------------------------------ the page
    public setRunning(on: boolean, rate: number): void {
        if (on === (this.period !== 0)) {
            return;
        }
        Atomics.store(this.#words, RATE, rate);
        Atomics.store(this.#words, PERIOD, on ? ++this.#periods : 0);
    }

    // ------------------------------------------------------------ the audio thread
    public addFrames(frames: number): void {
        Atomics.add(this.#words, FRAMES, frames);
    }

    // ------------------------------------------------------------ the game
    /** 0 = no sound now. Every time the sound starts or goes on, this is a new number. */
    public get period(): number {
        return Atomics.load(this.#words, PERIOD);
    }

    /**
     * Milliseconds, from any start. Runs like the PC's clock, and while there is sound, at the speed of the sound. It never jumps.
     */
    public readonly now = (): number => {
        const system = this.#system();
        this.#time += (system - (this.#systemBefore ?? system)) * (1 + this.#faster);
        this.#systemBefore = system;
        const period = this.period;
        if (period !== this.#period) {
            this.#period = period;
            this.#framesBefore = Atomics.load(this.#words, FRAMES);
            this.#played = 0;
            this.#faster = 0;
            this.#normal = undefined;
            this.#startSecond(system);
        } else if (period !== 0) {
            this.#compare(system);
        }
        return this.#time;
    };

    #startSecond(system: number): void {
        this.#ahead = -Infinity;
        this.#nextCheck = system + SECOND;
    }

    /**
     * The audio thread works in bursts, and we see each one a little late. Both make the sound seem to be behind, never ahead, so
     * the largest value of a second is the right one.
     */
    #compare(system: number): void {
        const frames = Atomics.load(this.#words, FRAMES);
        if (frames !== this.#framesBefore) {
            this.#played += ((frames - this.#framesBefore) | 0) * SECOND / Atomics.load(this.#words, RATE);
            this.#framesBefore = frames;
            this.#ahead = Math.max(this.#ahead, this.#played - this.#time);
        }
        if (system < this.#nextCheck || this.#ahead === -Infinity) {
            return;
        }
        const error = this.#ahead - (this.#normal ?? this.#ahead);
        if (this.#normal === undefined || Math.abs(error) > STUMBLED) {
            this.#normal = this.#ahead;
            this.#faster = 0;
        } else {
            this.#faster = Math.min(Math.max(error / SECOND, -MOST), MOST);
        }
        this.#startSecond(system);
    }
}
