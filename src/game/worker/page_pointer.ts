// The mouse pointer for the page (decomp repo, docs/port/slice4/mouse.md section 3, way C). The game draws it into its picture, so there it comes behind the hand, and flickers at sea. The page
// gets the picture without it and shows the same pointer as its own. In the game's memory and on its screen nothing changes.
import { g } from "../gen/globals.ts";
import { C, CODE } from "../kl/gfx/code_segment.ts";
import { host } from "../machine/host.ts";
import { ram } from "../machine/mem.ts";
import { runningProgram } from "../machine/programs.ts";
import { type Pointer, POINTER_SIZE, type Tip, WIDTH } from "../shared/front_buffer.ts";

/** Bytes of a row on the screen, and in what the game has kept from behind the pointer; that has a row of each plane in turn. */
const PITCH = WIDTH / 8, KEPT = 4, PLANES = 4;

/** The points of the arrows that show a way, by their places in g.frame_gfx (g.mouse_picture): down left, down, down right, left, right, up left, up, up right. All others point with their corner. */
const TIPS: Readonly<Record<number, Tip>> = {
    0x2600: [3, 20], 0x2690: [12, 22], 0x2720: [20, 20], 0x27B0: [1, 12], 0x28D0: [22, 12], 0x2960: [3, 3], 0x29F0: [12, 1], 0x2A80: [20, 3],
};
const CORNER: Tip = [0, 0];

const bytes = (at: number, size: number): Uint8Array => ram.readCopy((CODE << 4) + at, size);

/**
 * Does MAIN.EXE draw its pointer, as far as the mouse is concerned? The intro and the endings have none, and their code segment has other things at its places: they
 * only use the mouse driver's, which they keep hidden (decomp repo, docs/re/open_end.md sections 3 and 4).
 */
const hasPointer = (): boolean => runningProgram() === "MAIN" && g.mouse_present !== 0;

/**
 * The pointer as the game shows it now. `inPicture`: the player wants it there. "none" only if the PC has no mouse; a program that has no pointer of its own (the intro, the endings,
 * MAIN.EXE before it has found the mouse) hides it.
 */
export function pointer_now(inPicture: boolean): Pointer {
    const shown = inPicture ? "in picture" : "shown";
    return {
        state: !host.hasMouse ? "none" : !hasPointer() || ram.rd8(CODE, C.pointer_on) === 0 ? "hidden" : shown,
        image: bytes(C.pointer_picture, 2 * 3 * POINTER_SIZE),
        hotSpot: g.mouse_offset,
        tip: TIPS[g.mouse_picture] ?? CORNER,
    };
}

/** Puts back what is behind the pointer, in a copy of the picture with one colour number per pixel. */
export function without_pointer(pixels: Uint8Array): void {
    if (!hasPointer() || ram.rd8(CODE, C.pointer_behind_kept) === 0) {
        return;
    }
    const kept = bytes(C.pointer_behind, POINTER_SIZE * PLANES * KEPT), at = ram.rd16(CODE, C.pointer_behind_at);
    for (let i = 0; i < POINTER_SIZE * KEPT; i++) {
        const row = Math.trunc(i / KEPT), column = i % KEPT, first = (at + row * PITCH + column) * 8;
        for (let bit = 0; bit < 8; bit++) {
            let color = 0;
            for (let plane = 0; plane < PLANES; plane++) {
                color |= ((kept[(row * PLANES + plane) * KEPT + column]! >> (7 - bit)) & 1) << plane;
            }
            pixels[first + bit] = color;
        }
    }
}
