// The original's stack, used only for locals whose address the game takes (buffers passed as pointers). SS = DS, so
// such a pointer is an ordinary DS offset. Ordinary locals are JavaScript variables.
import { assets } from "./assets.ts";
import { ds } from "./mem.ts";
import type { u16 } from "../x86/int.ts";

const TOP: u16 = 0xFF8E; // MAIN_EXE.md, C runtime startup

class Stack {
    #sp: u16 = TOP;

    public withBuffer<T>(size: number, body: (p: u16) => T): T {
        const saved = this.#sp;
        const p = this.#sp = (saved - size) & 0xFFFE;
        try {
            return body(p);
        } finally {
            assets.forget(ds.number, p, size);
            this.#sp = saved;
        }
    }
    /** Comparison tests begin where the original's stack pointer is. */
    public beginAt(sp: u16): void {
        this.#sp = sp;
    }
}

/** @unsaved a game that goes on from a snapshot calls its functions anew, and each takes the same buffers again, which still have their contents (core/resume.ts) */
export const stack = new Stack();

/** Run `body` with a buffer of `size` bytes on the stack; it's gone afterwards. Not cleared, as in C. */
export function withBuffer<T>(size: number, body: (p: u16) => T): T {
    return stack.withBuffer(size, body);
}

/** A pointer in a local variable that a function moves on: C's `char **`. */
export interface PointerVar {
    p: u16;
}
