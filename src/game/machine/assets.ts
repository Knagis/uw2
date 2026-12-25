// What is where in memory: which file or archive entry each piece of memory was loaded from (decomp repo,
// docs/port/architecture.md 12.1 G2 and 12.4 R1). The game itself never asks. An HD renderer does: it gets a pointer to some
// pixels and wants to know which picture that is.
//
// Everything that loads or decodes calls `loaded` (or `onEntryDecoded`), which replaces what was known about that memory. So does
// game code that puts a picture together from several. Game code that changes loaded data calls `markModified`.
import type { u16 } from "../x86/int.ts";
import { ram } from "./mem.ts";
import type { TextOrigin } from "./text_trace.ts";

/** One entry of an LS11 archive. `limit`: the most bytes the game asked for, 0 = all. */
export interface ArchiveEntry {
    readonly kind: "ls11";
    readonly file: string;
    readonly entry: number;
    readonly limit: number;
}

/** One picture of a GRAPH file (GRAPH, GRAPH2 or EVENT0 to 6). They are unpacked straight to the screen and never in memory. */
export interface GraphPicture {
    readonly kind: "graph";
    readonly file: string;
    readonly record: number;
}

/** A face put together from five parts (kao_build_portrait). The parts come from one face set, 0..6; the numbers choose them. */
export interface Face {
    readonly kind: "face";
    readonly file: string;
    readonly set: number;
    /** 0..7, the top of the head */
    readonly hair: number;
    /** 0..7, with the clothes */
    readonly chin: number;
    /** 0..7 */
    readonly eyes: number;
    /** 0..3 */
    readonly nose: number;
    /** 0..7 */
    readonly mouth: number;
}

/** Several pictures on top of each other, the lowest first. Undefined: unknown. */
export interface Composed {
    readonly kind: "composed";
    readonly layers: readonly (Source | undefined)[];
}

/** A tile at half its size, for a map (gfx_shrink_tiles_8x8). */
export interface Shrunk {
    readonly kind: "shrunk";
    readonly tile: Source;
}

/** A text that was taken out of a file by its number, or filled in from a template; see noteText. */
export interface TextEntry extends TextOrigin {
    readonly kind: "text";
}

/** Where data came from. `file` is the name without a drive, "KAO.LZW". Kind "file": copied from a file as it is. */
export type Asset = { readonly kind: "file"; readonly file: string } | ArchiveEntry | GraphPicture | Face | Composed | Shrunk | TextEntry;

/** The answer to "what is at this address?" */
export interface Source {
    readonly asset: Asset;
    /** Where the data starts in the file, in the decoded entry or in the finished picture. */
    readonly from: number;
    /** The game has changed some of it since. */
    readonly modified: boolean;
}

/** A stretch of memory with one source. */
export interface Piece extends Source {
    /** Linear address. */
    readonly at: number;
    readonly size: number;
}

const end = (p: Piece): number => p.at + p.size;
const part = (p: Piece, from: number, to: number): Piece => ({ ...p, at: from, size: to - from, from: p.from + from - p.at });

/** They are plain data, so comparing their text is enough. */
const sameAsset = (a: Asset, b: Asset): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Does b continue a, in memory and in the source? */
const continues = (a: Piece, b: Piece): boolean =>
    end(a) === b.at && a.from + a.size === b.from && a.modified === b.modified && sameAsset(a.asset, b.asset);

/** The linear ranges [start, end, distance from the beginning] of a far pointer's data. Offsets wrap at 64 KB, so there can be two. */
function ranges(seg: u16, off: u16, size: number): [number, number, number][] {
    const base = seg << 4;
    const first = Math.min(size, 0x10000 - off);
    const all: [number, number, number][] = [[base + off, base + off + first, 0], [base, base + size - first, first]];
    return all.filter(([from, to]) => to > from);
}

class Assets {
    /** Sorted by address; they never overlap. */
    #pieces: Piece[] = [];

    /** Nothing is known about any memory, e.g. when a program starts. */
    public clear(): void {
        this.#pieces = [];
    }

    /** This memory has just been filled from `asset`, beginning at byte `from` of the file or the decoded entry. */
    public loaded(seg: u16, off: u16, size: number, asset: Asset, from = 0): void {
        for (const [at, to, skipped] of ranges(seg, off, size)) {
            this.#replace(at, to, [{ at, size: to - at, asset, from: from + skipped, modified: false }]);
        }
    }

    /** Game code has changed this memory: pixels flipped, drawn over, ... What isn't known to be loaded stays unknown. */
    public markModified(seg: u16, off: u16, size: number): void {
        for (const [at, to] of ranges(seg, off, size)) {
            this.#replace(at, to, this.#inside(at, to).map((p) => ({ ...p, modified: true })));
        }
    }

    /** This memory now holds something else. */
    public forget(seg: u16, off: u16, size: number): void {
        for (const [at, to] of ranges(seg, off, size)) {
            this.#replace(at, to, []);
        }
    }

    /** What these bytes were loaded from. Undefined if that's unknown or if they don't all come from the same data, in one piece. */
    public find(seg: u16, off: u16, size = 1): Source | undefined {
        const at = (seg << 4) + off;
        const pieces = this.#inside(at, at + size);
        const first = pieces[0];
        if (first?.at !== at) {
            return undefined;
        }
        let next = at;
        for (const p of pieces) {
            if (p.at !== next || p.from - first.from !== p.at - at || !sameAsset(p.asset, first.asset)) {
                return undefined;
            }
            next = end(p);
        }
        return next === at + size ? { asset: first.asset, from: first.from, modified: pieces.some((p) => p.modified) } : undefined;
    }

    /** For the EMS driver, which swaps memory: what is known about a range, with addresses counted from its start. */
    public take(at: number, size: number): Piece[] {
        return this.#inside(at, at + size).map((p) => ({ ...p, at: p.at - at }));
    }
    /** The opposite of `take`. */
    public put(at: number, size: number, pieces: readonly Piece[]): void {
        this.#replace(at, at + size, pieces.map((p) => ({ ...p, at: p.at + at })));
    }

    public save(): Piece[] {
        return [...this.#pieces]; // the pieces themselves never change
    }
    public restore(state: readonly Piece[]): void {
        this.#pieces = [...state];
    }

    /** Index of the first piece that ends after this address. */
    #first(at: number): number {
        let lo = 0;
        let hi = this.#pieces.length;
        while (lo < hi) {
            const middle = (lo + hi) >> 1;
            if (end(this.#pieces[middle]!) > at) {
                hi = middle;
            } else {
                lo = middle + 1;
            }
        }
        return lo;
    }

    /** The pieces between two addresses, cut off there. */
    #inside(from: number, to: number): Piece[] {
        const found: Piece[] = [];
        for (let i = this.#first(from); i < this.#pieces.length && this.#pieces[i]!.at < to; i++) {
            const p = this.#pieces[i]!;
            found.push(part(p, Math.max(p.at, from), Math.min(end(p), to)));
        }
        return found;
    }

    #replace(from: number, to: number, pieces: readonly Piece[]): void {
        const first = this.#first(from);
        let last = first;
        while (last < this.#pieces.length && this.#pieces[last]!.at < to) {
            last++;
        }
        const before = this.#pieces[first];
        const after = this.#pieces[last - 1];
        const all = [
            ...(first > 0 ? [this.#pieces[first - 1]!] : []),
            ...(before && before.at < from ? [part(before, before.at, from)] : []),
            ...pieces,
            ...(last > first && after && end(after) > to ? [part(after, to, end(after))] : []),
            ...(last < this.#pieces.length ? [this.#pieces[last]!] : []),
        ];
        // a file read in small steps stays one piece
        const joined: Piece[] = [];
        for (const p of all) {
            const previous = joined.at(-1);
            if (previous && continues(previous, p)) {
                joined[joined.length - 1] = { ...previous, size: previous.size + p.size };
            } else {
                joined.push(p);
            }
        }
        const start = Math.max(0, first - 1);
        this.#pieces.splice(start, Math.min(last + 1, this.#pieces.length) - start, ...joined);
    }
}

export const assets = new Assets();

/** A replacement for the decoded data of one archive entry. It can't be longer than the original's, which the buffers fit. */
export interface EntryPatch {
    readonly file: string;
    readonly entry: number;
    readonly data: Uint8Array;
}

/** The one place where single archive entries can be replaced later (docs/port/limits.md section 3). The 1:1 mode has no patches. */
const patches: readonly EntryPatch[] = [];

/** Every archive decoder calls this when it has written an entry's data to memory. */
export function onEntryDecoded(seg: u16, off: u16, size: number, entry: ArchiveEntry): void {
    const patch = patches.find((p) => p.file === entry.file && p.entry === entry.entry);
    patch?.data.subarray(0, size).forEach((value, i) => ram.wr8(seg, off + i, value));
    assets.loaded(seg, off, size, entry);
}
