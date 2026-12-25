// Loads a DOS MZ executable into memory like DOS does: image + relocations. Its code is never executed; the port
// uses its data (initialised DGROUP, tables, fonts, texts) at the original addresses.
import { ram } from "./mem.ts";

/** Where DOS and the test emulator load the programs; the PSP sits right below. */
export const LOAD_SEG = 0x1000;

export interface Program {
    /** Segment of DGROUP in memory. */
    readonly dgroup: number;
    /** First segment after the program's image. */
    readonly endSeg: number;
}

export function loadMzResources(exe: Uint8Array, loadSeg = LOAD_SEG): Program {
    const { image, ...program } = readMz(exe, loadSeg);
    ram.write(loadSeg * 16, image);
    // the C startup code clears the uninitialised data; this clears the whole rest of DGROUP, so that nothing of the program before stays there
    const end = loadSeg * 16 + image.length;
    ram.write(end, new Uint8Array(Math.max(0, program.dgroup * 16 + 0x10000 - end)));
    return program;
}

/** The image as DOS would load it, without loading it. */
export function readMz(exe: Uint8Array, loadSeg = LOAD_SEG): Program & { readonly image: Uint8Array } {
    const v = new DataView(exe.buffer, exe.byteOffset, exe.byteLength);
    if (v.getUint16(0, true) !== 0x5A4D) {
        throw new Error("not an MZ executable");
    }
    const relocations = v.getUint16(0x06, true);
    const image = Uint8Array.from(exe.subarray(v.getUint16(0x08, true) * 16)); // a copy (slice() of a Node Buffer isn't one)
    const entry = v.getUint16(0x16, true) * 16 + v.getUint16(0x14, true);

    // each relocation points at a word that holds a segment number relative to the load address
    for (let i = 0, p = v.getUint16(0x18, true); i < relocations; i++, p += 4) {
        const at = v.getUint16(p + 2, true) * 16 + v.getUint16(p, true);
        const seg = (image[at]! | (image[at + 1]! << 8)) + loadSeg;
        image[at] = seg;
        image[at + 1] = seg >> 8;
    }

    // the C runtime's entry code says where DGROUP is: "mov di, DGROUP" (BF xx xx), already relocated
    const mov = image.indexOf(0xBF, entry);
    if (mov < 0 || mov >= entry + 0x20) {
        throw new Error("no DGROUP load at the entry point");
    }
    return { image, dgroup: image[mov + 1]! | (image[mov + 2]! << 8), endSeg: loadSeg + ((image.length + 15) >> 4) };
}
