// The outside world in a comparison test: answers the port's reads with what the original got, in the same order.
import { type Device, host, type Io, type MouseAnswer } from "../src/game/machine/host.ts";
import type { u16, u32, u8 } from "../src/game/x86/int.ts";

/** Channel, what was asked, answer, and how often that came one after another. `null`: the original ignores the answer. */
export type Read =
    | ["key", number, number, number] | ["fm", [number, number, number, number], number | null, number] | ["io", number, number, number]
    /** INT 33h: AX; the answer, or 0, CX, DX if it has none. */
    | ["mouse", number, [number, number, number], number]
    /** Not a read: before the next one the mouse driver has told the game that the mouse is at x, y. */
    | ["moved", [x: number, y: number], null, number];

/** The port asks for something after the last of the original's reads. */
export class NoMoreReads extends Error {}

export class TestDevice implements Device {
    public readonly hasMouse: boolean;
    /** Option `auto_save` saves at every departure. */
    public readonly saveDue = true;
    readonly #reads: Read[];
    /** The read that comes next: which entry, and how often it was read already. */
    #next = 0;
    #times = 0;
    /** Reads so far, and the numbers of reads before which `look` is called. */
    #done = 0;
    readonly #looks: readonly number[];
    readonly #look: ((reads: number) => void) | undefined;

    /** `look`: called before the read that comes after so many, for each number in `looks` (ascending). */
    public constructor(reads: Read[], hasMouse = false, looks: readonly number[] = [], look?: (reads: number) => void) {
        this.#reads = reads;
        this.hasMouse = hasMouse;
        this.#looks = looks;
        this.#look = look;
    }

    /** The mouse has moved since the last question. */
    #pass(): void {
        for (let next = this.#reads[this.#next]; next?.[0] === "moved"; next = this.#reads[this.#next]) {
            this.#next++;
            host.mouseMoved!(...next[1] as [u16, u16]);
        }
    }

    #answer(channel: "key" | "fm" | "io", asked: number, bx = 0, dx = 0, ds = 0): number {
        return this.#take(channel, asked, bx, dx, ds)[2] as number | null ?? 0;
    }

    #take(channel: Read[0], asked: number, bx = 0, dx = 0, ds = 0): Read {
        this.#pass();
        if (this.#look && this.#looks.includes(this.#done)) {
            this.#look(this.#done);
        }
        this.#done++;
        const read = this.#reads[this.#next];
        if (!read || read[0] !== channel || !(read[0] === "fm" ? isSame(read[1], asked, bx, dx, ds) : read[1] === asked) || (read[0] === "mouse" && isArgument(asked) && !isSame(read[2], 0, bx, dx))) {
            const number = this.#count(this.#next) + 1;
            const question = `${channel} ${(channel === "fm" ? [asked, bx, dx, ds] : channel === "mouse" ? [asked, bx, dx] : [asked]).map(hex).join(" ")}`;
            if (!read) {
                throw new NoMoreReads(`read #${number}: the port asks for ${question}, the original for nothing more`);
            }
            throw new Error(`read #${number}: the port asks for ${question}, the original for ${read[0]} ${[read[1], read[0] === "mouse" ? read[2].slice(1) : []].flat().map(hex).join(" ")}`);
        }
        if (++this.#times === read[3]) {
            this.#next++;
            this.#times = 0;
        }
        return read;
    }

    /** How many reads the port has made, if it has come to this entry. */
    #count(entry: number): number {
        return this.#reads.slice(0, entry).reduce((sum, read) => sum + read[3], this.#times);
    }

    public key(ah: u8): u16 {
        return this.#answer("key", ah) as u16;
    }
    public sound(ax: u16, bx: u16, dx: u16, ds: u16): u16 {
        // BX, DX and DS only count where the driver looks at them; the recording has 0 elsewhere
        return this.#answer("fm", ax, bx, dx, ds) as u16;
    }
    public io(what: Io): u32 {
        return this.#answer("io", what) as u32;
    }
    public mouse(ax: u16, cx: u16, dx: u16): MouseAnswer {
        const [buttons, x, y] = this.#take("mouse", ax, cx, dx)[2] as [u16, number, number];
        return { buttons, x, y };
    }

    /** Says so if the original read more than the port did. */
    public unread(): string | undefined {
        this.#pass();
        return this.#next < this.#reads.length ? `the port made ${this.#count(this.#next)} reads, the original ${this.#reads.reduce((sum, read) => sum + read[3], 0)}` : undefined;
    }
}

/** A function of the mouse driver that answers nothing: its arguments are recorded. */
const isArgument = (ax: number): boolean => ax !== 0x00 && ax !== 0x03 && ax !== 0x0B;
const isSame = (asked: readonly number[], ...now: number[]): boolean => asked.every((n, i) => n === now[i]);
const hex = (n: number): string => n.toString(16).padStart(4, "0");
