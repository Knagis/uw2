// The game's logo for the welcome screen of the page, unpacked from the game's files as the intro does it (scenes.ts): "Uncharted Waters" with the water in its letters (scene 1) and
// "New Horizons" before the rising sun (scene 12), without the lines below it. The page calls this before a game runs: it uses the memory and the files of this thread.
import { OG } from "../gen/open_globals.ts";
import { ls11_decode_far_tracked, ls11_read_dict_at } from "../kl/ls11/ls11.ts";
import { assets } from "../machine/assets.ts";
import { dos } from "../machine/dos.ts";
import { ds, ram, RAM_SIZE } from "../machine/mem.ts";
import { loadMzResources } from "../machine/mz.ts";
import { u16, urem16 } from "../x86/int.ts";
import { op_decode_record, op_record_offset } from "./parts.ts";

/** The file with the intro's pictures. */
export const LOGO_FILES = ["OPEN.EXE", "OPGRAPH.LZW"] as const;

export interface LogoPicture {
    readonly width: number;
    readonly height: number;
    /** A colour number for each pixel; CLEAR: nothing is there. */
    readonly pixels: Uint8Array;
    /** Red, green and blue of the 16 colours, 0 to 63 as the VGA takes them. */
    readonly palette: Uint8Array;
}

/** Instead of a colour number. */
export const CLEAR = 0xFF;
/** Free memory behind the program: an unpacked part of OPGRAPH.LZW and two pictures. */
const PART_SEG = 0x5000, PICTURE_SEG = 0x6000, WATER_SEG = 0x7000;
/** Where the letters are in "Uncharted Waters": in the plane that the water leaves alone, the letters are the colours below 8. */
const LETTERS = 8;
/** The picture of the water moves up a row with each frame. In this one its colours are complete, and the letters aren't white yet. */
const WATER_FRAME = 89, WATER_ROW = 200, WATER_SIZE = 0xAF00;
/** Its last row is followed by the first one. */
const water_at = (at: u16): u16 => urem16(u16(at + WATER_ROW * WATER_FRAME), WATER_SIZE);

/** `exe`, `opgraph`: LOGO_FILES. */
export function logo_pictures(exe: Uint8Array, opgraph: Uint8Array): { readonly waters: LogoPicture; readonly horizons: LogoPicture } {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    ram.attachSegment(ds, loadMzResources(exe).dgroup);
    dos.attach([[LOGO_FILES[1], opgraph]]);
    try {
        const fd = dos.open(LOGO_FILES[1])!;
        ls11_read_dict_at(fd, OG.opgraph_dict);
        const load = (part: u16): void => void ls11_decode_far_tracked(fd, PART_SEG, 0, 0, part, OG.opgraph_dict);
        const unpack = (record: u16, seg: u16): void => void op_decode_record(PART_SEG, seg, op_record_offset(record, PART_SEG));
        load(1);
        unpack(0, PICTURE_SEG); // the letters
        unpack(1, WATER_SEG);
        const waters = picture(400, 224, OG.pal_water_blue, (at, plane) => (plane < 3 ? ram.rd8(WATER_SEG, water_at(at) + plane) : ram.rd8(PICTURE_SEG, at + plane)), (color) => color >= LETTERS);
        load(2);
        unpack(0, PICTURE_SEG);
        const horizons = picture(504, 256, OG.pal_title, (at, plane) => ram.rd8(PICTURE_SEG, at + plane), (color) => color === 0);
        return { waters, horizons };
    } finally {
        ram.attach(new ArrayBuffer(RAM_SIZE)); // nothing of the intro stays
        dos.closeAll();
        assets.clear();
    }
}

/** `byte`: that of a plane for 8 pixels; `at` counts 4 for each. `isClear`: of which colours nothing is to be seen. */
function picture(width: number, height: number, colors: number, byte: (at: u16, plane: number) => number, isClear: (color: number) => boolean): LogoPicture {
    const pixels = new Uint8Array(width * height);
    for (let i = 0; i < pixels.length; i++) {
        const at = (i >> 3) * 4, bit = 7 - (i & 7);
        let color = 0;
        for (let plane = 0; plane < 4; plane++) {
            color |= ((byte(u16(at), plane) >> bit) & 1) << plane;
        }
        pixels[i] = isClear(color) ? CLEAR : color;
    }
    const palette = new Uint8Array(3 * 16);
    for (let color = 0; color < 16; color++) {
        const [blue, red, green] = [0, 1, 2].map((part) => ds.rd8(colors + 3 * color + part) << 2); // OPEN.EXE keeps them in this order, with 16 levels
        palette.set([red!, green!, blue!], 3 * color);
    }
    return { width, height, pixels, palette };
}
