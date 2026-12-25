// The outside world of a recorded session (decomp repo, docs/port/goldens.md): the game gets the same answers as the original
// did. The first read that differs from the original's ends the replay with its position.
//
// The recording has one list of reads per channel, each in order. How the channels were interleaved is only known where an
// interrupt or a checkpoint says so, and there it is checked.
import type { u16, u32, u8 } from "../x86/int.ts";
import { type Device, host, type Io, type MouseAnswer } from "./host.ts";
import type { SoundDriver } from "./sound_driver.ts";

// Equal reads in a row are one entry; the last number says how many.
/** AH; the key, or 0 = none. */
export type KeyRead = readonly [ah: number, value: number, count: number];
/** AH, AL, the argument (BX or DX), the answer (-1: the recorder doesn't know it), timer interrupts before the call. */
export type SoundCall = readonly [ah: number, al: number, argument: number, answer: number, irq0: number, count: number];
export type IoRead = readonly [what: number, value: number, count: number];
/** AX; for function 00 the number of buttons, for 03 the buttons, else 0; the answers in CX and DX, or the arguments if it has none. */
export type MouseRead = readonly [ax: number, buttons: number, x: number, y: number, count: number];
/** INT 1Ch ran after this many timer interrupts and reads of each channel. */
export type Interrupt = readonly [kind: "1c", irq0: number, key: number, fm: number, io: number, t: number, mouse?: number];
/** The mouse driver called the game's function for movement. `lost`: 1 if the game was just drawing the pointer itself, so that it did nothing. */
export type Movement = readonly [
    kind: "33", irq0: number, key: number, fm: number, io: number, t: number, mouse: number, ax: number, buttons: number, x: number, y: number, dx: number, dy: number, lost: number,
];

/** How many reads of each channel came before. */
export interface Position {
    readonly key: number;
    readonly fm: number;
    readonly io: number;
    /** Only in recordings with a mouse driver. */
    readonly mouse?: number;
}

/** A moment of the recording with fingerprints (SHA-1) of the original's state: goldens.md section 4.3. */
export interface Checkpoint {
    readonly i: number;
    readonly reason: string;
    readonly name?: string;
    readonly at: { readonly chan: "key" | "fm" | "mouse" | "call"; readonly n: number; readonly addr?: string };
    readonly pos: Position;
    readonly irq0: number;
    /** The part of DGROUP that a saved game contains. */
    readonly state: string;
    readonly globals: Readonly<Record<string, number>>;
    readonly screen: string;
    /** The 16 colours: red, green, blue, each 2 hex digits. */
    readonly palette: string;
    /** The writes to the sound chip since the checkpoint before. */
    readonly opl: { readonly n: number; readonly sha1: string };
}

export interface Recording {
    readonly key: readonly KeyRead[];
    readonly fm: readonly SoundCall[];
    readonly io: readonly IoRead[];
    /** Only with a mouse driver. */
    readonly mouse?: readonly MouseRead[];
    readonly async: readonly (Interrupt | Movement)[];
    readonly checkpoints: readonly Checkpoint[];
}

/** The port asked for something else than the original, or too early or too late. */
export class Desync extends Error {
    public readonly position: Position;

    public constructor(position: Position, what: string) {
        super(`${what} (after ${describePosition(position)})`);
        this.position = position;
    }
}

export const describePosition = ({ key, fm, io, mouse }: Position): string =>
    `${key} key reads, ${fm} sound calls, ${io} port reads${mouse === undefined ? "" : `, ${mouse} questions to the mouse driver`}`;

/** The game has made all the reads of the recording, and asks for more: the replay was successful. */
export class EndOfRecording extends Error {
    public constructor() {
        super("the recording ends here");
    }
}

/** One channel: its entries one by one. */
class Channel<T extends readonly [...unknown[], count: number]> {
    readonly #entries: readonly T[];
    #entry = 0;
    /** How often the current entry was used. */
    #used = 0;
    #reads = 0;

    public constructor(entries: readonly T[]) {
        this.#entries = entries;
    }

    /** Reads so far. */
    public get reads(): number {
        return this.#reads;
    }

    /** The next read; undefined after the last one. */
    public get next(): T | undefined {
        return this.#entries[this.#entry];
    }

    public advance(): void {
        this.#reads++;
        this.#used++;
        if (this.#used === this.next!.at(-1)) {
            this.#entry++;
            this.#used = 0;
        }
    }

    public seek(reads: number): void {
        this.#entry = this.#used = this.#reads = 0;
        while (this.#reads < reads) {
            const count = Math.min(this.next!.at(-1) as number, reads - this.#reads);
            this.#reads += count - 1;
            this.#used = count - 1;
            this.advance();
        }
    }
}

export interface ReplayState extends Position {
    irq0: number;
    interrupts: number;
    /** Calls of the game's function for the mouse. */
    movements: number;
    checkpoints: number;
    /** Checkpoints at function calls. */
    calls: number;
}

export interface ReplaySetup {
    readonly recording: Recording;
    /** With a driver, its answers must be the recorded ones. Without, the recording answers alone. */
    readonly sound?: SoundDriver;
    /** Called at each checkpoint inside the read, when the driver has had all its interrupts. Not for those at function calls. */
    readonly onCheckpoint?: (checkpoint: Checkpoint) => void;
    /**
     * Called for each checkpoint at a function call, at the next read after it. The game's state has changed since, but the driver has had just
     * the interrupts it had then.
     */
    readonly onCall?: (checkpoint: Checkpoint) => void;
}

export class ReplayHost implements Device {
    readonly #key: Channel<KeyRead>;
    readonly #fm: Channel<SoundCall>;
    readonly #io: Channel<IoRead>;
    /** Undefined: there is no mouse driver. */
    readonly #mouse: Channel<MouseRead> | undefined;
    readonly #interrupts: readonly Interrupt[];
    readonly #movements: readonly Movement[];
    readonly #checkpoints: readonly Checkpoint[];
    readonly #calls: readonly Checkpoint[];
    readonly #sound: SoundDriver | undefined;
    readonly #onCheckpoint: ((checkpoint: Checkpoint) => void) | undefined;
    readonly #onCall: ((checkpoint: Checkpoint) => void) | undefined;
    #irq0 = 0;
    #nextInterrupt = 0;
    #nextMovement = 0;
    #nextCheckpoint = 0;
    #nextCall = 0;

    public constructor({ recording, sound, onCheckpoint, onCall }: ReplaySetup) {
        this.#key = new Channel(recording.key);
        this.#fm = new Channel(recording.fm);
        this.#io = new Channel(recording.io);
        this.#mouse = recording.mouse && new Channel(recording.mouse);
        this.#interrupts = recording.async.filter((event): event is Interrupt => event[0] === "1c");
        this.#movements = recording.async.filter((event): event is Movement => event[0] === "33" && event.at(-1) === 0);
        this.#checkpoints = recording.checkpoints.filter((checkpoint) => checkpoint.at.chan !== "call");
        this.#calls = recording.checkpoints.filter((checkpoint) => checkpoint.at.chan === "call");
        this.#sound = sound;
        this.#onCheckpoint = onCheckpoint;
        this.#onCall = onCall;
    }

    public get position(): Position {
        return { key: this.#key.reads, fm: this.#fm.reads, io: this.#io.reads, ...(this.#mouse && { mouse: this.#mouse.reads }) };
    }
    /** Has the game made all reads of the recording? */
    public get atEnd(): boolean {
        return [this.#key, this.#fm, this.#io, this.#mouse].every((channel) => channel?.next === undefined);
    }
    /** Timer interrupts so far. */
    public get irq0(): number {
        return this.#irq0;
    }

    // ------------------------------------------------------------ the game's reads
    public key(ah: u8): u16 {
        const asked = `key read #${this.#key.reads}: the port calls INT 16h AH=${hex(ah, 2)}`;
        this.#passMovements();
        const read = this.#next(this.#key, asked);
        if (read[0] !== ah) {
            throw this.#desync(`${asked}, the original AH=${hex(read[0], 2)}`);
        }
        this.#checkpoint("key");
        this.#key.advance();
        return read[1] as u16;
    }

    public sound(ax: u16, bx: u16, dx: u16, ds: u16): u16 {
        const call = describeCall(ax, ax >= 0xF000 ? bx : dx);
        const asked = `sound call #${this.#fm.reads}: the port calls INT 66h ${call}`;
        this.#passMovements();
        const [ah, al, argument, result, irq0] = this.#next(this.#fm, asked);
        const original = describeCall(ah << 8 | al, argument);
        if (call !== original) {
            throw this.#desync(`${asked}, the original ${original}`);
        }
        this.#advanceDriver(irq0);
        this.#checkpoint("fm");
        const answer = this.#sound ? this.#sound.call(ax, bx, dx, ds) : Math.max(result, 0) as u16;
        if (result !== -1 && answer !== result) {
            throw this.#desync(`${asked}, and the port's sound driver answers ${hex(answer)}, the original's ${hex(result)}`);
        }
        this.#fm.advance();
        return answer;
    }

    public io(what: Io): u32 {
        const asked = `port read #${this.#io.reads}: the port reads ${hex(what)}`;
        const read = this.#next(this.#io, asked);
        if (read[0] !== what) {
            throw this.#desync(`${asked}, the original ${hex(read[0])}`);
        }
        this.#io.advance();
        return read[1] as u32;
    }

    public get hasMouse(): boolean {
        return this.#mouse !== undefined;
    }

    public mouse(ax: u16, cx: u16, dx: u16): MouseAnswer {
        const asked = `question #${this.#mouse!.reads} to the mouse driver: the port asks AX=${hex(ax)} CX=${hex(cx)} DX=${hex(dx)}`;
        this.#passMovements();
        const [original, buttons, x, y] = this.#next(this.#mouse!, asked);
        const answers = ax === 0x00 || ax === 0x03 || ax === 0x0B;
        if (original !== ax || (!answers && (x !== cx || y !== dx))) {
            throw this.#desync(`${asked}, the original AX=${hex(original)}${answers ? "" : ` CX=${hex(x)} DX=${hex(y)}`}`);
        }
        this.#checkpoint("mouse");
        this.#mouse!.advance();
        return { buttons: buttons as u16, x, y };
    }

    // ------------------------------------------------------------ what happens before a read is answered
    #next<T extends readonly [...unknown[], count: number]>(channel: Channel<T>, asked: string): T {
        this.#passCalls();
        this.#runInterrupts();
        const read = channel.next;
        if (!read) {
            if (this.atEnd) {
                throw new EndOfRecording();
            }
            throw this.#desync(`${asked}, the original makes no more of these, but still others`);
        }
        return read;
    }

    /** Runs the game's INT 1Ch handler where it ran in the original. Its own reads come back here. */
    #runInterrupts(): void {
        for (;;) {
            const interrupt = this.#interrupts[this.#nextInterrupt];
            if (!interrupt) {
                return;
            }
            const [, , key, fm, io, , mouse] = interrupt;
            if (!this.#hasReached({ key, fm, io, mouse }, `INT 1Ch #${this.#nextInterrupt}`)) {
                return;
            }
            if (!host.int1c) {
                throw this.#desync(`INT 1Ch #${this.#nextInterrupt}: the original runs its handler here, the port has none`);
            }
            this.#nextInterrupt++;
            host.int1c();
        }
    }

    /**
     * Calls the game's function for the mouse if the original's driver has done it since the last question. It may have been between two port reads, which doesn't matter: they are
     * no such question, see `mouseMoved` in host.ts.
     */
    #passMovements(): void {
        for (let next = this.#movements[this.#nextMovement]; next; next = this.#movements[this.#nextMovement]) {
            const [, , key, fm, , , mouse, , , x, y] = next;
            if (!this.#hasReached({ key, fm, io: this.#io.reads, mouse }, `movement #${this.#nextMovement} of the mouse`)) {
                return;
            }
            if (!host.mouseMoved) {
                throw this.#desync(`movement #${this.#nextMovement} of the mouse: the original's driver calls its function here, the port has none`);
            }
            this.#nextMovement++;
            host.mouseMoved(x as u16, y as u16);
        }
    }

    /** The checkpoints at function calls since the last read. */
    #passCalls(): void {
        for (let call = this.#calls[this.#nextCall]; call; call = this.#calls[this.#nextCall]) {
            if (!this.#hasReached(call.pos, `checkpoint #${call.i}`)) {
                return;
            }
            this.#nextCall++;
            this.#advanceDriver(call.irq0);
            this.#onCall?.(call);
        }
    }

    /** The checkpoints at this read. */
    #checkpoint(channel: "key" | "fm" | "mouse"): void {
        for (;;) {
            const checkpoint = this.#checkpoints[this.#nextCheckpoint];
            if (!checkpoint || !this.#hasReached(checkpoint.pos, `checkpoint #${checkpoint.i}`)) {
                return;
            }
            if (checkpoint.at.chan !== channel) {
                return; // it belongs to the next read of the other channel
            }
            this.#nextCheckpoint++;
            this.#advanceDriver(checkpoint.irq0);
            this.#onCheckpoint?.(checkpoint);
        }
    }

    /** Is the game exactly there? Throws if it has gone past it: then its reads come in another order than the original's. */
    #hasReached(there: Position, what: string): boolean {
        const here = this.position, [asked, before] = [here.mouse ?? 0, there.mouse ?? 0];
        if (here.key > there.key || here.fm > there.fm || here.io > there.io || asked > before) {
            throw this.#desync(`${what}: the port should have been here after ${describePosition(there)}, but makes its reads in another order`);
        }
        return here.key === there.key && here.fm === there.fm && here.io === there.io && asked === before;
    }

    #advanceDriver(irq0: number): void {
        while (this.#irq0 < irq0) {
            this.#irq0++;
            this.#sound?.irq0();
        }
    }

    #desync(what: string): Desync {
        return new Desync(this.position, what);
    }

    // ------------------------------------------------------------ snapshots
    /** The sound driver has its own state, and so has the palette cycle that uses INT 1Ch. */
    public save(): ReplayState {
        return { ...this.position, irq0: this.#irq0, interrupts: this.#nextInterrupt, movements: this.#nextMovement, checkpoints: this.#nextCheckpoint, calls: this.#nextCall };
    }
    public restore(state: ReplayState): void {
        this.#key.seek(state.key);
        this.#fm.seek(state.fm);
        this.#io.seek(state.io);
        this.#mouse?.seek(state.mouse ?? 0);
        this.#irq0 = state.irq0;
        this.#nextInterrupt = state.interrupts;
        this.#nextMovement = state.movements;
        this.#nextCheckpoint = state.checkpoints;
        this.#nextCall = state.calls;
    }
}

/**
 * A call of the sound driver without the parts that mean nothing. The original leaves junk there, and the recordings have it.
 * `argument` is BX or DX, whichever the call could use.
 */
function describeCall(ax: number, argument: number): string {
    switch (ax >> 8) {
        case 0x00: // song bank: DX
            return `AH=00h with ${hex(argument)}`;
        case 0x03: // what is playing?
            return "AH=03h";
        case 0x05: // voice: DX
            return `AX=${hex(ax)} with ${hex(argument)}`;
        case 0x06: // note, next song, volume, ...: DL
        case 0x08:
        case 0x09:
        case 0x80:
        case 0x81:
        case 0x82:
        case 0x83:
            return `AX=${hex(ax)} with ${hex(argument & 0xFF, 2)}`;
        case 0xF0: // countdown: BX, if it is set
        case 0xF1:
            return (ax & 0xFF) === 0 ? `AX=${hex(ax)}` : `AX=${hex(ax)} with ${hex(argument)}`;
        default:
            return `AX=${hex(ax)}`;
    }
}

const hex = (n: number, digits = 4): string => `${n.toString(16).toUpperCase().padStart(digits, "0")}h`;
