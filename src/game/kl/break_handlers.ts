// What the PC does on Ctrl+Break and after a disk error. The game's own handlers ignore Ctrl+Break, and after a disk error ask to press
// Enter and try again. In the port neither can happen, so these functions only keep the PC's table of interrupts as it was.
import { ram } from "../machine/mem.ts";
import type { u16 } from "../x86/int.ts";
import { C, CODE } from "./gfx/code_segment.ts";

/** Interrupt number, where its old handler is kept, the game's own handler. */
const HANDLERS: readonly (readonly [number, u16, u16])[] = [
    [0x23, C.old_break_handler, 0x3EB0],
    [0x24, C.old_disk_error_handler, 0x3F0F],
];

/** @addr 0000:1626 */
export function sys_install_break_handlers(): void {
    for (const [int, kept_at, handler] of HANDLERS) {
        ram.wr16(CODE, kept_at, ram.rd16(0, int * 4));
        ram.wr16(CODE, kept_at + 2, ram.rd16(0, int * 4 + 2));
        ram.wr16(0, int * 4, handler);
        ram.wr16(0, int * 4 + 2, CODE);
    }
}

/** Before the program ends. @addr 0000:165A */
export function sys_restore_break_handlers(): void {
    for (const [int, kept_at] of HANDLERS) {
        ram.wr16(0, int * 4, ram.rd16(CODE, kept_at));
        ram.wr16(0, int * 4 + 2, ram.rd16(CODE, kept_at + 2));
    }
}
