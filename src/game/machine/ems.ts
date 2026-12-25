// Expanded memory (EMS 4.0, INT 67h), as in the test emulator (decomp repo, tools/emu/ems.py): 4 MB in pages of 16 KB. Four of
// them can be seen at a time, in the 64 KB page frame at segment E000.
//
// The page frame is ordinary memory here. Mapping a page saves the one that was there and copies the new one in.
import { u16, type u8 } from "../x86/int.ts";
import { assets, type Piece } from "./assets.ts";
import { ram } from "./mem.ts";

export const PAGE_SIZE = 0x4000;
const FRAME_SEG = 0xE000;
const WINDOWS = 4;
const TOTAL_PAGES = 256;
const DRIVER_SEG = 0xC800;
const DRIVER_NAME = "\0\0\0\0\0\0\0\0\0\0EMMXXXX0\xCF"; // at offset 10, where programs look for it; then its INT 67h handler, an IRET
const INT_67 = 0x67 * 4;

/** What the driver answers: 0, or what went wrong. */
export const EmsStatus = {
    ok: 0,
    noSuchHandle: 0x83,
    notEnoughPages: 0x88,
    noPagesWanted: 0x89,
    noSuchPage: 0x8A,
    noSuchWindow: 0x8B,
} as const;
export type EmsStatus = (typeof EmsStatus)[keyof typeof EmsStatus];

/** 16 KB that the game can't see at the moment. While a page is mapped, its data is in the page frame and this is out of date. */
interface Page {
    data: Uint8Array;
    assets: readonly Piece[];
}

/** Plain data. The page frame itself belongs to `ram`. */
export interface EmsState {
    readonly handles: readonly (readonly [u16, readonly Readonly<Page>[]])[];
    /** For each window: handle and page number, or null. */
    readonly mapped: readonly (readonly [u16, u16] | null)[];
}

const windowAddress = (window: number): number => (FRAME_SEG << 4) + window * PAGE_SIZE;

class Ems {
    /** Segment of the page frame. */
    public readonly frame: u16 = FRAME_SEG;
    /** Segment of each window, in the order of their numbers. */
    public readonly windows: readonly u16[] = Array.from({ length: WINDOWS }, (_, i) => windowAddress(i) >> 4);
    public readonly totalPages: u16 = TOTAL_PAGES;

    #handles = new Map<u16, Page[]>();
    #mapped: (readonly [u16, u16] | null)[] = [null, null, null, null];

    /** Put the driver into memory, with all pages free. */
    public install(): void {
        ram.write(DRIVER_SEG << 4, Uint8Array.from(DRIVER_NAME, (c) => c.charCodeAt(0)));
        ram.wr16(0, INT_67, DRIVER_NAME.length - 1);
        ram.wr16(0, INT_67 + 2, DRIVER_SEG);
        this.#handles.clear();
        this.#mapped.fill(null);
    }

    public get freePages(): u16 {
        return TOTAL_PAGES - [...this.#handles.values()].reduce((sum, pages) => sum + pages.length, 0);
    }

    /** AH=43h. The new pages are empty. Returns the handle. */
    public alloc(pages: u16): { status: EmsStatus; handle?: u16 } {
        if (pages > this.freePages) {
            return { status: EmsStatus.notEnoughPages };
        }
        if (pages === 0) {
            return { status: EmsStatus.noPagesWanted };
        }
        let handle = 1;
        while (this.#handles.has(handle)) {
            handle++;
        }
        this.#handles.set(handle, Array.from({ length: pages }, () => ({ data: new Uint8Array(PAGE_SIZE), assets: [] })));
        return { status: EmsStatus.ok, handle };
    }

    /** AH=44h: show a page in a window. Page FFFFh: the window is no longer used. */
    public map(handle: u16, window: u8, page: u16): EmsStatus {
        if (window >= WINDOWS) {
            return EmsStatus.noSuchWindow;
        }
        if (page === 0xFFFF) {
            this.#putBack(window);
            this.#mapped[window] = null;
            return EmsStatus.ok;
        }
        const pages = this.#handles.get(handle);
        if (!pages) {
            return EmsStatus.noSuchHandle;
        }
        if (page >= pages.length) {
            return EmsStatus.noSuchPage;
        }
        const shows = (w: number): boolean => this.#mapped[w]?.[0] === handle && this.#mapped[w]?.[1] === page;
        if (shows(window)) {
            return EmsStatus.ok;
        }
        this.#putBack(window);
        for (let other = 0; other < WINDOWS; other++) {
            if (other !== window && shows(other)) {
                this.#putBack(other); // in two windows at once: from here on the copies go their own ways, unlike real EMS
            }
        }
        ram.write(windowAddress(window), pages[page]!.data);
        assets.put(windowAddress(window), PAGE_SIZE, pages[page]!.assets);
        this.#mapped[window] = [handle, page];
        return EmsStatus.ok;
    }

    /** A word at an even offset of a page, without showing the page in a window: the game notices nothing. 0 if there is no such page. */
    public peek16(handle: u16, page: u16, offset: u16): u16 {
        const window = this.#mapped.findIndex((m) => m?.[0] === handle && m[1] === page);
        if (window >= 0) {
            return ram.rd16(windowAddress(window) >> 4, offset);
        }
        const data = this.#handles.get(handle)?.[page]?.data;
        return data ? u16(data[offset]! | data[offset + 1]! << 8) : 0;
    }

    /** Save what is in a window to the page it belongs to. */
    #putBack(window: number): void {
        const mapped = this.#mapped[window];
        const page = mapped && this.#handles.get(mapped[0])?.[mapped[1]];
        if (page) {
            page.data = ram.readCopy(windowAddress(window), PAGE_SIZE);
            page.assets = assets.take(windowAddress(window), PAGE_SIZE);
        }
    }

    /** AH=45h. Its windows keep showing the old contents. */
    public free(handle: u16): EmsStatus {
        if (!this.#handles.delete(handle)) {
            return EmsStatus.noSuchHandle;
        }
        this.#mapped = this.#mapped.map((m) => (m?.[0] === handle ? null : m));
        return EmsStatus.ok;
    }

    public save(): EmsState {
        return {
            handles: [...this.#handles].map(([handle, pages]) => [handle, pages.map((page) => ({ ...page }))]),
            mapped: [...this.#mapped],
        };
    }
    public restore(state: EmsState): void {
        this.#handles = new Map(state.handles.map(([handle, pages]) => [handle, pages.map((page) => ({ ...page }))]));
        this.#mapped = [...state.mapped];
    }
}

export const ems = new Ems();
