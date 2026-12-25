// The graphics card as the game uses it: 640 x 480 pixels with one colour number (0..15) each, the registers that say what a
// write does to a pixel, and the palette that turns the numbers into colours. The picture is the only verified one; everything
// else (scaling, HD) is made from it or beside it.
//
// The original stores a pixel's colour number as one bit in each of four "planes", 8 pixels per byte. Here a pixel is one number,
// and "plane n" only means bit n of it. Drawing functions use coordinates; how the pixels are stored is known only in this file.
import type { s16, u32, u8 } from "../x86/int.ts";

export const SCREEN_W = 640;
export const SCREEN_H = 480;
/** The game's 400 rows start here; above and below stay black. Its own y = 0 is this row. */
export const GAME_Y = 40;
export const GAME_H = 400;

/** The game's row y in the whole picture. */
export const gameRow = (y: number): number => y + GAME_Y;
/** First pixel of a column of 8 pixels: many functions count x and the width in columns. */
export const columnX = (x_col: number): number => x_col * 8;

/** The card has room for 819 rows; only the first 480 are shown. Positions wrap at its end, as on the original. */
const MEMORY = 0x80000;

/** How a written colour meets the one on the screen, bit by bit. The numbers are the VGA's own. */
export const Op = { copy: 0, and: 1, or: 2, xor: 3 } as const;
export type Op = (typeof Op)[keyof typeof Op];

/**
 * What a write does to a pixel. The values stay from one drawing function to the next. Most functions begin with vga_reset_gc,
 * but gfx_put_sprite_masked and gfx_restore_cmd_button draw with whatever the last one left.
 */
class Registers {
    public op: Op = Op.copy;
    /** Which of 8 neighbouring pixels a write changes: 0x80 = the leftmost, 0xFF = all. */
    public bitMask: u8 = 0xFF;
    /** 0..15: every write uses this colour, whatever it is given. -1: off. */
    public fixedColor: s16 = -1;
    /** Is a byte from the processor the colour of 8 pixels (VGA write mode 2), or one bit for each of them? See writeByte. */
    public byteIsColor = false;
    /**
     * Which bits of the colour number a write changes. Every function sets this before it writes, so what is left here never
     * matters.
     */
    public planes: u8 = 15;
    /** The plane that vga_select_plane chose for reading. Set before every use, like `planes`. */
    public readPlane: u8 = 0;
    /** Colour of the edge around the picture. */
    public border: u8 = 0;
    /**
     * Which of the registers above was chosen last, with the card's own number: 3 `op`, 4 `readPlane`, 5 `byteIsColor`, 8 `bitMask`. Only right where one of them isn't plain:
     * mouse_event_handler brings back this one and leaves the others plain.
     */
    public chosen: u8 = 8;
    /**
     * The 8 pixels that were read last, as fromPlanes gives them. The card mixes them with what is written while `op` or `bitMask` isn't plain, so it's only right where a function leaves one
     * of these behind, and for the pixels that count then.
     */
    public latch: u32 = 0;

    /** Is a written pixel simply the new colour, in the bits that `planes` allows? */
    public isPlain(): boolean {
        return this.op === Op.copy && this.bitMask === 0xFF && this.fixedColor < 0;
    }

    public save(): RegisterValues {
        return { ...this };
    }
    public restore(values: RegisterValues): void {
        Object.assign(this, values);
    }
}
export type RegisterValues = Omit<Registers, "isPlain" | "save" | "restore">;

export const vga = new Registers();

/** For every byte: its 8 bits as 8 hexadecimal digits 0 or 1. 0xA1 → 0x10100001. */
const SPREAD = Uint32Array.from({ length: 256 }, (_, byte) => parseInt(byte.toString(2), 16));

/**
 * The colours of 8 pixels from one byte per plane. Eight colours are passed as one number: 4 bits each, the leftmost on top.
 */
export function fromPlanes(plane0: u8, plane1: u8, plane2: u8, plane3: u8): u32 {
    return ((SPREAD[plane0]! | (SPREAD[plane1]! << 1) | (SPREAD[plane2]! << 2) | (SPREAD[plane3]! << 3)) >>> 0) as u32;
}

/** The colours of 8 pixels from one bit each: `color` where the bit is 1, else `background`. */
export function fromBits(bits: u8, color: u8, background: u8 = 0): u32 {
    return (SPREAD[bits]! * (color & 15) + SPREAD[bits ^ 0xFF]! * (background & 15)) as u32;
}

/** x and y count from the corner of the whole picture, so the game's own y needs GAME_Y added. */
class Screen {
    readonly #memory = new Uint8Array(MEMORY);

    public get(x: number, y: number): u8 {
        return this.#memory[(y * SCREEN_W + x) & (MEMORY - 1)] as u8;
    }

    /**
     * Write one pixel under the rules in `vga`: `planes` limits the colour bits, `op` combines, `bitMask` picks the pixels. All
     * drawing ends here. `latch` is the old colour that `op` and `bitMask` use; only a function that writes without having read
     * the same byte just before has to give it.
     */
    public put(x: number, y: number, color: number, latch: number = this.get(x, y)): void {
        let value = vga.fixedColor >= 0 ? vga.fixedColor : color;
        switch (vga.op) {
            case Op.and:
                value &= latch;
                break;
            case Op.or:
                value |= latch;
                break;
            case Op.xor:
                value ^= latch;
                break;
            default:
        }
        if ((vga.bitMask & (0x80 >> (x & 7))) === 0) {
            value = latch;
        }
        this.#memory[(y * SCREEN_W + x) & (MEMORY - 1)] = (this.get(x, y) & ~vga.planes) | (value & vga.planes);
    }

    /** Write 8 pixels like put, x a multiple of 8. The colours come from fromPlanes or fromBits. */
    public put8(x: number, y: number, colors: u32): void {
        if (vga.isPlain() && vga.planes === 15) { // the usual case, only faster
            const at = (y * SCREEN_W + x) & (MEMORY - 1);
            for (let i = 0; i < 8; i++) {
                this.#memory[at + i] = (colors >>> (28 - 4 * i)) & 15;
            }
            return;
        }
        for (let i = 0; i < 8; i++) {
            this.put(x + i, y, (colors >>> (28 - 4 * i)) & 15);
        }
    }

    /** The colours of 8 pixels, x a multiple of 8, like fromPlanes. */
    public read8(x: number, y: number): u32 {
        let colors = 0;
        for (let i = 0; i < 8; i++) {
            colors = (colors << 4) | this.get(x + i, y);
        }
        return (colors >>> 0) as u32;
    }

    /** One plane of 8 pixels, x a multiple of 8: a bit for each, the leftmost on top. */
    public readPlane(x: number, y: number, plane: number): u8 {
        let bits = 0;
        for (let i = 0; i < 8; i++) {
            bits = (bits << 1) | ((this.get(x + i, y) >> plane) & 1);
        }
        return bits as u8;
    }

    /**
     * What the processor's write of one byte does, x a multiple of 8: normally one bit for each of 8 pixels, in all chosen planes.
     * `latch`: the 8 pixels that were read last, if not the same ones (see put).
     */
    public writeByte(x: number, y: number, byte: u8, latch: u32 = this.read8(x, y)): void {
        for (let i = 0; i < 8; i++) {
            const color = vga.byteIsColor ? byte & 15 : byte & (0x80 >> i) ? 15 : 0;
            this.put(x + i, y, color, (latch >>> (28 - 4 * i)) & 15);
        }
    }

    /** A copy of the visible pixels, row by row. */
    public readCopy(): Uint8Array {
        return this.#memory.slice(0, SCREEN_W * SCREEN_H);
    }
    /** The same into an array that is there already; as much as it has room for, also of what isn't shown. */
    public copyTo(target: Uint8Array): void {
        target.set(this.#memory.subarray(0, target.length));
    }
    /** Replace the visible pixels. */
    public write(pixels: Uint8Array): void {
        this.#memory.set(pixels);
    }

    /** All of the card's memory, also the part that isn't shown. */
    public save(): Uint8Array {
        return this.#memory.slice();
    }
    public restore(memory: Uint8Array): void {
        this.#memory.set(memory);
    }
}

/** The palette chip: 256 colours of red, green and blue, 0..63 each. The game uses the first 16: colour number n is entry n. */
class Dac {
    readonly #levels = new Uint8Array(256 * 3);

    public setColor(index: u8, red: u8, green: u8, blue: u8): void {
        this.#levels.set([red & 63, green & 63, blue & 63], index * 3);
    }

    public readCopy(): Uint8Array {
        return this.#levels.slice();
    }
    public write(levels: Uint8Array): void {
        this.#levels.set(levels);
    }
}

export const screen = new Screen();
export const dac = new Dac();

/** Everything the graphics card remembers, as plain data. */
export interface VgaState {
    readonly registers: RegisterValues;
    readonly memory: Uint8Array;
    readonly palette: Uint8Array;
}

export function saveVga(): VgaState {
    return { registers: vga.save(), memory: screen.save(), palette: dac.readCopy() };
}
export function restoreVga(state: VgaState): void {
    vga.restore(state.registers);
    screen.restore(state.memory);
    dac.write(state.palette);
}
