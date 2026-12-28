// What the game draws, as a stream of drawing operations for anyone who listens: an HD renderer that draws the same at a higher
// resolution, tests, a debugger (decomp repo, docs/port/architecture.md 12.1, G3 to G6 and G9). It is read-only: listeners
// never change what the game does, and the pixels in machine/vga.ts stay the only verified picture.
//
// Coordinates are those of the whole 640 x 480 picture (the game's area is y = 40..439). Where pixels come from memory, the
// address is given; what is stored there (which file, which picture) is looked up by address in machine/assets.ts.
import type { u16, u8 } from "../x86/int.ts";
import type { GraphPicture } from "./assets.ts";
import { type Speaker, speakers } from "./speakers.ts";
import type { Op } from "./vga.ts";

/** A far pointer. */
export interface Address {
    readonly seg: u16;
    readonly off: u16;
}

interface Area {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
}

/**
 * How the pixels of a picture are stored, always row by row:
 * - `planar`: 4 bytes for 8 pixels, one per plane (= bit of the colour number)
 * - `planar3`: 3 bytes for 8 pixels: colours 0..7; bit 3 of the colour on the screen stays
 * - `planarRows`: a row has all bytes of plane 0, then those of plane 1, 2 and 3
 * - `mono`: 1 byte for 8 pixels
 */
export type PixelFormat = "planar" | "planar3" | "planarRows" | "mono";

/** A picture from memory. */
export interface Blit extends Area {
    readonly kind: "blit";
    readonly source: Address;
    readonly format: Exclude<PixelFormat, "planarRows">;
    /**
     * How its colours meet those on the screen. A mono picture counts as `color` where a bit is 1, and changes nothing where it is
     * 0; only with `and` it's the other way round: where a bit is 0, the bits of `color` are taken out of the screen's colour.
     */
    readonly op: Op;
    /** Colour 0 is transparent. */
    readonly masked: boolean;
    /** Each row of the picture is drawn twice, so it covers h rows but has only h / 2. */
    readonly doubled: boolean;
    /** Mono: the colour of the 1 bits. */
    readonly color?: u8;
    /** Mono: the colour of the 0 bits, if they are drawn at all. */
    readonly background?: u8;
}

/** One tile, or an area filled with copies of it. */
export interface Tile extends Area {
    readonly kind: "tile";
    readonly source: Address;
    /**
     * 8: a pattern of 8 x 8 pixels that fills the area, aligned to the whole picture: its first row is where y is a multiple of 8. 4
     * bytes per row, one per plane.
     * 16: a single tile of 16 x 16. Plane 0 complete (2 bytes per row), then plane 1, 2 and 3.
     */
    readonly size: 8 | 16;
    /** A mask at source + 0x80, 2 bytes per row, says where this one is drawn: 0 = here, 1 = transparent. */
    readonly masked?: boolean;
    /** Not drawn on the screen but into this tile in memory; x and y are 0. */
    readonly target?: Address;
    /** Not the picture at `source` but this one in its place, w x h colours row by row: made by an option (`detailed_land`), so it isn't in the game's memory. */
    readonly pixels?: Uint8Array;
    /** A tile of the map view: which place of the map in memory this is, and the tile number there. */
    readonly cell?: MapCell;
}

/** A place on a map of tile numbers. */
export interface MapCell {
    readonly column: number;
    readonly row: number;
    readonly tile: u8;
}

export interface Fill extends Area {
    readonly kind: "fill";
    readonly color: u8;
    /** Which bits of the colour number change; 15 = all. */
    readonly planes: u8;
    /** Only a part of the area is filled: this step (0..15) of a 16-step wipe. */
    readonly wipeStep?: number;
}

/**
 * One character of a text. The area is all that may change: with a shadow it is 17 rows high, or 16 if there is no room for the last
 * one, and then the shadow is missing.
 */
export interface Glyph extends Area {
    readonly kind: "glyph";
    /** ASCII, mostly. What the font doesn't have looks like the character drawn before it (text_draw_glyph). */
    readonly code: u16;
    readonly color: u8;
    /** Colour of the rest of the area. Undefined: the picture behind it stays. */
    readonly background?: u8;
    /** How the colour meets the one on the screen, as in Blit. */
    readonly op: Op;
    readonly bold: boolean;
    /** Bold as END.EXE makes it: also an even row gets the first pixel of the row below at its right end. */
    readonly endBold?: boolean;
    /** A black shadow, one pixel to the right and two down. */
    readonly shadow: boolean;
}

/**
 * A window without its content: a frame, 8 pixels wide, and the white inside. A window that grows while it opens is reported at every
 * step, each time wider. One that isn't completely on the screen, or doesn't begin and end at a multiple of 8 rows (the game has
 * neither), is reported piece by piece, as tiles, blits and fills.
 */
export interface WindowFrame extends Area {
    readonly kind: "window";
    /** The pattern of the edges, 0..2. The corners are always the same. */
    readonly style: u16;
    /**
     * Every other pixel of a strip on the right and below becomes black. The area includes it, so the window itself is
     * WINDOW_SHADOW pixels smaller; the strip has the window's size and is moved by that much to the right and down.
     */
    readonly shadow: boolean;
    /**
     * 8 x 8 pixels for each piece, 4 bytes per row: corners top left, top right, bottom left, bottom right; then for each style the
     * edges top, left, right, bottom.
     */
    readonly source: Address;
}
/** Width of a window's shadow in pixels. */
export const WINDOW_SHADOW = 4;

/** A piece of the screen is kept in memory, or put back from there. The rows follow each other, w / 2 bytes each. */
export interface CopyRect extends Area {
    readonly kind: "copyRect";
    readonly direction: "save" | "restore";
    readonly memory: Address;
    readonly format: "planar" | "planarRows";
}

/** The colours of the area are combined with `color` by exclusive or. Doing it again brings the old picture back. */
export interface XorRect extends Area {
    readonly kind: "xorRect";
    readonly color: u8;
}

/** A sprite with a mask. Stored as 4 words for each 16 pixels: the mask (1 = transparent), then planes 0, 1 and 2. */
export interface MaskedSprite extends Area {
    readonly kind: "maskedSprite";
    readonly source: Address;
    /** Not the sprite at `source` but this one in its place, in the same form: made by an option (`ship_directions`), so it isn't in the game's memory. */
    readonly ours?: Uint8Array;
}

/** A packed picture is unpacked to the screen. It consists of groups of 4 pixels, so w is a multiple of 4. */
export interface PictureDecode extends Area {
    readonly kind: "pictureDecode";
    /** Undefined if the caller of gfx_graph_draw didn't say. */
    readonly picture: GraphPicture | undefined;
}

/** A palette entry changes, and with it everything on the screen in this colour. Levels are 0..63. */
export interface DacWrite {
    readonly kind: "dacWrite";
    readonly index: u8;
    readonly red: u8;
    readonly green: u8;
    readonly blue: u8;
}

/** Colours 8..15 start to cycle through `frames` sets of colours (then each step is also reported as 8 dacWrites), or stop. */
export interface PaletteCycle {
    readonly kind: "paletteCycle";
    readonly running: boolean;
    readonly frames: u16;
    /** Ticks of 1/18.2 s that a set stays, minus 1. */
    readonly period: u16;
}

/**
 * Bytes of single planes are written to the screen: the intro's dissolves, text panels, water and panorama (OPEN.EXE). The trace replay takes the area as it
 * is drawn.
 */
export interface PlaneCopy extends Area {
    readonly kind: "planeCopy";
    /** The planes that change, a bit for each. */
    readonly planes: u8;
    /** Where the bytes come from, 4 apart: one plane of a planar picture. Undefined: from the screen a column to the right, and for the last column from memory. */
    readonly source: Address | undefined;
    /** Only some bits of each byte, in a dither that changes from row to row, beginning with this one. Undefined: all of them. */
    readonly dither?: u8;
}

/** The mouse pointer is drawn or removed. */
export interface Cursor extends Area {
    readonly kind: "cursor";
    readonly visible: boolean;
}

export type DrawOp =
    | Blit | Tile | Fill | Glyph | WindowFrame | CopyRect | XorRect | MaskedSprite | PictureDecode | DacWrite | PaletteCycle | Cursor | PlaneCopy;
export type DrawListener = (op: DrawOp) => void;

/**
 * Called just before something is drawn, so the source and the screen are still as the drawing function finds them. While it's
 * undefined, `gfxTrace?.({ ... })` doesn't even build the operation.
 * @unsaved listeners don't belong to the game
 */
export let gfxTrace: DrawListener | undefined;

/** Listen to all drawing, or stop listening with undefined. */
export function setGfxTrace(listener: DrawListener | undefined): void {
    gfxTrace = listener;
}

/**
 * Reports `op`, then runs `draw` without further reports, except for the mouse pointer, which isn't a part of it. For a function that reports something as a whole but draws it with
 * functions that would report their parts.
 */
export function traceAsOne(op: () => DrawOp, draw: () => void): void {
    const listener = gfxTrace;
    listener?.(op());
    gfxTrace = listener && ((part) => {
        if (part.kind === "cursor") {
            listener(part);
        }
    });
    try {
        draw();
    } finally {
        gfxTrace = listener;
    }
}

/** What a scene knows about the things it draws: where in the world, which port, the weather, whose face, ... Plain data. */
export interface DrawContext {
    /** "town", "building", "sea", ... Undefined outside of them. */
    readonly scene?: string;
    /** If it belongs to what someone says: who that is. */
    readonly speaker?: Speaker;
    readonly [fact: string]: unknown;
}

/** The meaning of what is being drawn. Scenes push it, listeners read `current` when they get an operation. */
class ContextScope {
    #stack: DrawContext[] = [];

    /** The innermost context, and who speaks in the topmost window; undefined outside all scenes. */
    public get current(): DrawContext | undefined {
        const context = this.#stack.at(-1);
        const speaker = speakers.current;
        return speaker ? { speaker, ...context } : context;
    }
    public push(context: DrawContext): void {
        this.#stack.push(context);
    }
    public pop(): void {
        if (!this.#stack.pop()) {
            throw new Error("gfxContext.pop() without a push()");
        }
    }
    /** Adds these facts to the current context while `draw` runs. */
    public during<T>(facts: DrawContext, draw: () => T): T {
        this.push({ ...this.#stack.at(-1), ...facts });
        try {
            return draw();
        } finally {
            this.pop();
        }
    }

    public save(): DrawContext[] {
        return [...this.#stack];
    }
    public restore(stack: readonly DrawContext[]): void {
        this.#stack = [...stack];
    }
}

export const gfxContext = new ContextScope();
