// DOS's memory blocks (INT 21h 48h, 49h, 4Ah): the first gap that is large enough. Addresses are the test emulator's. Real DOS
// puts a 16-byte header before each block, so its blocks lie a little further apart.
import type { u16 } from "../x86/int.ts";
import { assets } from "./assets.ts";

const TOP_SEG = 0xA000; // end of the 640 KB

/** Plain data. */
export interface DosMemoryState {
    readonly start: u16;
    /** Segment and size (in paragraphs of 16 bytes) of each block. */
    readonly blocks: readonly (readonly [u16, u16])[];
}

/** Sizes are in paragraphs of 16 bytes. Methods return undefined where DOS reports an error. */
class DosMemory {
    #start: u16 = TOP_SEG;
    #blocks = new Map<u16, u16>();

    /** All memory from this segment on is free. */
    public reset(start: u16): void {
        this.#start = start;
        this.#blocks.clear();
    }

    /** AH=48h. Returns the block's segment. */
    public alloc(size: u16): u16 | undefined {
        let seg = this.#start;
        for (const [other, otherSize] of [...this.#sorted(), [TOP_SEG, 0] as const]) {
            if (other > seg && other - seg >= size) {
                this.#blocks.set(seg, size);
                assets.forget(seg, 0, size * 16);
                return seg;
            }
            seg = Math.max(seg, other + otherSize);
        }
        return undefined;
    }

    /** AH=49h */
    public free(seg: u16): true | undefined {
        return this.#blocks.delete(seg) || undefined;
    }

    /** AH=4Ah. A block can only grow into free memory right behind it. */
    public resize(seg: u16, size: u16): true | undefined {
        const next = this.#sorted().find(([other]) => other > seg)?.[0] ?? TOP_SEG;
        if (!this.#blocks.has(seg) || seg + size > next) {
            return undefined;
        }
        this.#blocks.set(seg, size);
        return true;
    }

    #sorted(): [u16, u16][] {
        return [...this.#blocks].sort(([a], [b]) => a - b);
    }

    public save(): DosMemoryState {
        return { start: this.#start, blocks: [...this.#blocks] };
    }
    public restore(state: DosMemoryState): void {
        this.#start = state.start;
        this.#blocks = new Map(state.blocks);
    }
}

export const dosMemory = new DosMemory();
