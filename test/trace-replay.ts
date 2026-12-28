// Draws the same picture a second time, only from the reported drawing operations (src/game/machine/gfx_trace.ts) and the memory
// they point at. If it differs from the real screen, an operation is missing or wrong. This is what an HD renderer will have to
// do, so it must not use any of the drawing code.
import { type Address, type Blit, type CopyRect, type DrawOp, type Glyph, type MaskedSprite, type Tile, WINDOW_SHADOW, type WindowFrame } from "../src/game/machine/gfx_trace.ts";
import { G } from "../src/game/gen/globals.ts";
import { ds, ram } from "../src/game/machine/mem.ts";
import { dac, Op, screen, SCREEN_W } from "../src/game/machine/vga.ts";
import type { u8 } from "../src/game/x86/int.ts";

/** Positions wrap at the end of the video memory. */
const MEMORY = 0x80000;

/** Used again for every replay: a test makes thousands, and arrays of this size keep the garbage collector busy. */
const drawn = Buffer.alloc(MEMORY), shown = Buffer.alloc(MEMORY);

/** Only one at a time. */
export class TraceReplay {
    readonly #pixels = drawn;
    readonly #palette = dac.readCopy();
    /** Operations whose result can't be worked out from the operation alone; their area is taken as it is. */
    readonly #accepted: DrawOp[] = [];

    public constructor() {
        screen.copyTo(drawn);
    }

    /** Give this to setGfxTrace. */
    public readonly draw = (op: DrawOp): void => {
        switch (op.kind) {
            case "fill":
                if (op.wipeStep === undefined) {
                    this.#each(op, (_x, _y, old) => (old & ~op.planes) | (op.color & op.planes));
                } else {
                    const step = op.wipeStep;
                    this.#each(op, (x, y, old) => ((x & 15) === (step ^ (y & 1 ? 8 : 7)) ? op.color : old));
                }
                break;
            case "xorRect":
                this.#each(op, (_x, _y, old) => old ^ op.color);
                break;
            case "blit":
                this.#blit(op);
                break;
            case "tile":
                this.#tile(op);
                break;
            case "copyRect":
                if (op.direction === "restore") {
                    this.#restore(op);
                }
                break;
            case "maskedSprite":
                this.#sprite(op);
                break;
            case "dacWrite":
                this.#palette.set([op.red, op.green, op.blue], op.index * 3);
                break;
            case "glyph":
                if (op.code >= 0x20 && op.code <= 0x7F) {
                    this.#glyph(op);
                } else {
                    this.#accepted.push(op);
                }
                break;
            case "window":
                this.#window(op);
                break;
            case "pictureDecode":
            case "cursor":
            case "planeCopy":
                this.#accepted.push(op);
                break;
            case "paletteCycle":
        }
    };

    /** What differs from the real screen, or undefined. */
    public difference(): string | undefined {
        const real = shown;
        screen.copyTo(shown);
        for (const op of this.#accepted) {
            if ("w" in op) {
                this.#each(op, (x, y) => real[op.y * SCREEN_W + y * SCREEN_W + op.x + x]!);
            }
        }
        const palette = dac.readCopy();
        if (Buffer.compare(real, this.#pixels) === 0 && Buffer.compare(palette, this.#palette) === 0) {
            return undefined;
        }
        let [wrong, first] = [0, -1];
        for (let at = 0; at < MEMORY; at++) {
            if (real[at] !== this.#pixels[at]) {
                wrong++;
                first = first < 0 ? at : first;
            }
        }
        if (wrong > 0) {
            return `the trace explains ${wrong} pixels wrongly, first (${first % SCREEN_W}, ${Math.floor(first / SCREEN_W)}): ${this.#pixels[first]}, screen ${real[first]}`;
        }
        const color = palette.findIndex((level, i) => level !== this.#palette[i]);
        return color < 0 ? undefined : `palette colour ${Math.floor(color / 3)} changed without a dacWrite`;
    }

    /** New colour for every pixel of the area; x and y count from its corner. */
    #each(area: { x: number; y: number; w: number; h: number }, color: (x: number, y: number, old: number) => number): void {
        for (let y = 0; y < area.h; y++) {
            for (let x = 0; x < area.w; x++) {
                const at = ((area.y + y) * SCREEN_W + area.x + x) & (MEMORY - 1);
                this.#pixels[at] = color(x, y, this.#pixels[at]!) & 15;
            }
        }
    }

    #blit(op: Blit): void {
        const bytes = { planar: 4, planar3: 3, mono: 1 }[op.format];
        this.#each(op, (x, y, old) => {
            const row = op.doubled ? y >> 1 : y;
            const bit = (n: number): number => bitAt(op.source, row * (op.w >> 3) * bytes + (x >> 3) * bytes + n, x);
            if (op.format === "mono") {
                if (op.op === Op.and) {
                    return bit(0) ? old : old & ~op.color!;
                }
                return bit(0) ? combine(op.op, op.color!, old) : op.background ?? old;
            }
            const color = bit(0) | (bit(1) << 1) | (bit(2) << 2) | (bytes === 4 ? bit(3) << 3 : 0);
            if (op.masked) {
                return color === 0 ? old : color;
            }
            return bytes === 4 ? combine(op.op, color, old) : (combine(op.op, color, old) & 7) | (old & 8);
        });
    }

    #tile(op: Tile): void {
        if (op.target) {
            return; // only memory changes, which the comparison checks anyway
        }
        this.#each(op, (x, y) => {
            const [tx, ty] = op.size === 8 ? [(op.x + x) & 7, (op.y + y) & 7] : [x, y];
            return planes((n) => bitAt(op.source, op.size === 8 ? ty * 4 + n : n * 32 + ty * 2 + (tx >> 3), tx));
        });
    }

    /** Characters of the original font. */
    #glyph(op: Glyph): void {
        const font = (y: number): number => (y >= 0 && y < 16 ? ds.rd8(G.font_8x16 + op.code * 16 + y) : 0);
        const row = (y: number): number => {
            const bits = font(y);
            const spill = op.endBold && y % 2 === 0 && (font(y + 1) & 0x80) !== 0 ? 1 : 0;
            return op.bold ? ((bits | (bits << 1)) & 0xFF) | spill : bits;
        };
        // the shadow: what leaves an even row on the right comes in again on the left of the next one
        const shadow = (y: number): number => (row(y - 2) >> 1) | (y & 1 ? (row(y - 3) & 1) << 7 : 0);
        this.#each(op, (x, y, old) => {
            const is = (bits: number): boolean => (bits & (0x80 >> x)) !== 0;
            if (!op.shadow) {
                return is(row(y)) === (op.op !== Op.and) ? combine(op.op, op.op === Op.and ? ~op.color : op.color, old) : op.background ?? old;
            }
            if (is(row(y))) {
                return op.color;
            }
            return op.h === 17 ? (is(shadow(y)) ? combine(op.op, op.op === Op.and ? 15 : 0, old) : op.op === Op.and ? old : op.background ?? old) : old;
        });
    }

    #window(op: WindowFrame): void {
        const shadow = op.shadow ? WINDOW_SHADOW : 0;
        const [w, h] = [op.w - shadow, op.h - shadow];
        const part = (at: number, size: number): number => (at < 8 ? 0 : at >= size - 8 ? 2 : 1);
        // the number of each piece, from the top left to the bottom right; edges begin behind the corners
        const edge = 4 + 4 * op.style;
        const pieces = [[0, edge, 1], [edge + 1, undefined, edge + 2], [2, edge + 3, 3]];
        this.#each(op, (x, y, old) => {
            if (x >= w || y >= h) {
                return x >= shadow && y >= shadow && (op.x + x + op.y + y) % 2 === 1 ? 0 : old;
            }
            const piece = pieces[part(y, h)]![part(x, w)];
            return piece === undefined ? 7 : planes((n) => bitAt(op.source, piece * 32 + (y & 7) * 4 + n, x));
        });
    }

    #restore(op: CopyRect): void {
        this.#each(op, (x, y) => {
            const inRow = (n: number): number => (op.format === "planar" ? (x >> 3) * 4 + n : n * (op.w >> 3) + (x >> 3));
            return planes((n) => bitAt(op.memory, (y * op.w) / 2 + inRow(n), x));
        });
    }

    #sprite(op: MaskedSprite): void {
        this.#each(op, (x, y, old) => {
            const word = (n: number): number => {
                const at = y * 16 + (x >> 4) * 8 + n * 2 + ((x >> 3) & 1);
                return op.ours ? (op.ours[at]! >> (7 - (x & 7))) & 1 : bitAt(op.source, at, x);
            };
            return (word(0) ? old : 0) | word(1) | (word(2) << 1) | (word(3) << 2);
        });
    }
}

/** The bit for pixel x in the byte at this offset from the address. */
const bitAt = (from: Address, offset: number, x: number): number => (ram.rd8(from.seg, from.off + offset) >> (7 - (x & 7))) & 1;

const planes = (bit: (plane: number) => number): number => bit(0) | (bit(1) << 1) | (bit(2) << 2) | (bit(3) << 3);

function combine(op: Op, color: number, old: number): number {
    switch (op) {
        case Op.copy:
            return color;
        case Op.and:
            return color & old;
        case Op.or:
            return color | old;
        case Op.xor:
            return color ^ old;
    }
}

/** The same operation for TraceReplay.draw: a tile in place of which an option has drawn `pixels` becomes one fill for each pixel. */
export function withoutPixels(op: DrawOp): DrawOp[] {
    if (op.kind !== "tile" || !op.pixels) {
        return [op];
    }
    return Array.from(op.pixels, (color, i): DrawOp => ({ kind: "fill", x: op.x + i % op.w, y: op.y + Math.floor(i / op.w), w: 1, h: 1, color: color as u8, planes: 15 }));
}
