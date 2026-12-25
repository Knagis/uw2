// Colour cycling: colours 8..15 change by themselves, from the timer interrupt (shimmering water, the hero selection).
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { host } from "../../machine/host.ts";
import { ds, ram } from "../../machine/mem.ts";
import { u16 } from "../../x86/int.ts";
import { C, CODE } from "../gfx/code_segment.ts";
import { vga_set_dac_color } from "./dac.ts";

/** Where the PC keeps the address of the INT 1Ch handler. */
const VECTOR_1C = 0x1C * 4;
const ISR_OFFSET = 0x3F84;

/**
 * Starts cycling. `table`: `frames` near pointers to 8 colours each (0x0GRB); every `period` + 1 timer ticks (1/18.2 s) the next one
 * is shown, beginning with the second. Does nothing while a cycle is already running.
 * @addr 0000:16BE
 */
export function pal_cycle_start(table: u16, frames: u16, period: u16): void {
    if (ram.rd8(CODE, C.pal_cycle_on) !== 0) {
        return;
    }
    gfxTrace?.({ kind: "paletteCycle", running: true, frames, period });
    ram.wr16(CODE, C.pal_cycle_seg, ds.number);
    ram.wr16(CODE, C.pal_cycle_table, table);
    ram.wr16(CODE, C.pal_cycle_frames, frames);
    ram.wr16(CODE, C.pal_cycle_period, period);
    ram.wr16(CODE, C.pal_cycle_countdown, period);
    ram.wr16(CODE, C.pal_cycle_frame, 0);
    ram.wr16(CODE, C.pal_cycle_old_vector, ram.rd16(0, VECTOR_1C));
    ram.wr16(CODE, C.pal_cycle_old_vector + 2, ram.rd16(0, VECTOR_1C + 2));
    ram.wr16(0, VECTOR_1C, ISR_OFFSET);
    ram.wr16(0, VECTOR_1C + 2, CODE);
    ram.wr8(CODE, C.pal_cycle_on, 1);
    pal_cycle_attach();
}

/** Stops cycling, if it is running. The colours stay as they are. @addr 0000:1713 */
export function gfx_palette_cycle_unhook(): void {
    if (ram.rd8(CODE, C.pal_cycle_on) !== 1) {
        return;
    }
    gfxTrace?.({ kind: "paletteCycle", running: false, frames: 0, period: 0 });
    ram.wr16(0, VECTOR_1C, ram.rd16(CODE, C.pal_cycle_old_vector));
    ram.wr16(0, VECTOR_1C + 2, ram.rd16(CODE, C.pal_cycle_old_vector + 2));
    ram.wr8(CODE, C.pal_cycle_on, 0);
    pal_cycle_attach();
}

/** Makes host.int1c agree with the game's memory. Also needed after memory was restored from a snapshot. */
export function pal_cycle_attach(): void {
    host.int1c = ram.rd8(CODE, C.pal_cycle_on) !== 0 ? gfx_palette_cycle_isr : null;
}

/**
 * The INT 1Ch handler: counts down, then shows the next 8 colours. The original goes on to the handler that was there before; the
 * PC's own one does nothing.
 * @addr 0000:3F84
 */
export function gfx_palette_cycle_isr(): void {
    const countdown = ram.rd16(CODE, C.pal_cycle_countdown);
    if (countdown !== 0) {
        ram.wr16(CODE, C.pal_cycle_countdown, u16(countdown - 1));
        return;
    }
    ram.wr16(CODE, C.pal_cycle_countdown, ram.rd16(CODE, C.pal_cycle_period));

    const seg = ram.rd16(CODE, C.pal_cycle_seg);
    const next = u16(ram.rd16(CODE, C.pal_cycle_frame) + 1);
    const frame = next === ram.rd16(CODE, C.pal_cycle_frames) ? 0 : next;
    ram.wr16(CODE, C.pal_cycle_frame, frame);
    const colors = ram.rd16(seg, ram.rd16(CODE, C.pal_cycle_table) + u16(frame * 2));
    for (let i = 0; i < 8; i++) {
        vga_set_dac_color(8 + i, ram.rd16(seg, colors + i * 2));
    }
}
