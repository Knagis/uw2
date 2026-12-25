// Palettes and fades. A palette in memory has 16 colours of 3 bytes: blue, red, green, 0..15 each (formats.md, Palettes).
import { g, G } from "../../gen/globals.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { u16, u8 } from "../../x86/int.ts";
import { vga_set_identity_attr_palette } from "../gfx/registers.ts";
import { mem_fill } from "../str.ts";
import { timer_wait } from "../timer/timer.ts";
import { vga_set_dac_color } from "./dac.ts";

const COLORS = 16;
/** Bytes of a palette in memory. */
export const PALETTE_SIZE = COLORS * 3;

/** @addr 0000:97B6 */
export function pal_init_attr(): void {
    vga_set_identity_attr_palette();
}

/** The palette that pal_fade_to_target will show. Copies it; nothing changes on the screen yet. @addr 0000:97BC */
export function pal_set_target(pal: u16): void {
    for (let i = 0; i < PALETTE_SIZE; i++) {
        g.set_pal_target(i, ds.rd8(pal + i));
    }
}

/**
 * Moves every level of the shown palette one step towards `pal`, shows it and waits one tick (1/60 s). Returns 0 if there was
 * nothing to change. With g.pal_invert the levels are shown as 15 - level.
 * @addr 0000:97D7
 */
export function pal_fade_step(pal: u16): u16 {
    let changed: u16 = 0;
    for (let i = 0; i < PALETTE_SIZE; i++) {
        const [level, target] = [g.pal_current(i), ds.rd8(pal + i)];
        if (level !== target) {
            g.set_pal_current(i, u8(level < target ? level + 1 : level - 1));
            changed = 1;
        }
    }
    if (changed) {
        for (let i = 0; i < COLORS; i++) {
            const level = (n: u8): number => (g.pal_invert !== 0 ? 15 - g.pal_current(i * 3 + n) : g.pal_current(i * 3 + n));
            vga_set_dac_color(i, u16((level(2) << 8) | (level(1) << 4) | level(0)));
        }
        timer_wait(1);
    }
    return changed;
}

/** One pal_fade_step to the palette of pal_set_target. @addr 0000:9884 */
export function pal_fade_step_to_target(): u16 {
    return pal_fade_step(G.pal_target);
}

/** Fades to a palette, at most 15 steps. Does nothing when the game is about to end (g.exit_code). @addr 0000:988D */
export function pal_fade_to(pal: u16): void {
    if (g.exit_code === 0) {
        while (pal_fade_step(pal) !== 0) {
            // each step waits
        }
    }
}

/** Fades to the palette of pal_set_target. @addr 0000:98A7 */
export function pal_fade_to_target(): void {
    pal_fade_to(G.pal_target);
}

/** @addr 0000:98B1 */
export function pal_fade_to_black(): void {
    withBuffer(PALETTE_SIZE, (black: u16) => {
        mem_fill(PALETTE_SIZE, 0, black);
        pal_fade_to(black);
    });
}
