// The intro's fades. OPEN.EXE's pal_fade_step waits a tick also when nothing changes, and its pal_fade_to adds another one after each step, so its
// fades are slower than MAIN's.
import { G, g } from "../gen/globals.ts";
import { OG, og } from "../gen/open_globals.ts";
import { gfx_clear_screen } from "../kl/gfx/fill.ts";
import { vga_set_dac_color } from "../kl/pal/dac.ts";
import { ds } from "../machine/mem.ts";
import { mul16, u16, u8, urem16 } from "../x86/int.ts";
import { op_wait_esc, op_wait_skippable, timer_wait_open } from "./input.ts";

/** 16 colours of 3 levels 0..15: blue, red, green. */
const COLORS = 16, PALETTE_SIZE = 48;
/** pal_fade_step_uneven moves every 12th byte. */
const UNEVEN = 12;

/** One step towards the palette's level, 1 at most. Returns whether it has changed. */
function step_towards(current: u16, target: u16): boolean {
    const now = ds.rd8(current), want = ds.rd8(target);
    if (now === want) {
        return false;
    }
    ds.wr8(current, u8(now > want ? now - 1 : now + 1));
    return true;
}

/** Shows g.pal_current; inverted with g.pal_invert, which OPEN never sets. */
function show_palette(): void {
    for (let i: u16 = 0; i < COLORS; i++) {
        const level = (n: u16): u8 => {
            const value = g.pal_current(u16(mul16(i, 3) + n));
            return g.pal_invert !== 0 ? u8(15 - value) : value;
        };
        vga_set_dac_color(i, u16((level(2) << 8) | (level(1) << 4) | level(0)));
    }
}

/**
 * Moves every level of the shown palette one step towards `palette` and shows it. Unlike MAIN's, it always waits a tick, also when nothing changed.
 * Returns 1 if something changed.
 * @addr OPEN:0000:4BE8
 */
export function pal_fade_step_open(palette: u16): u16 {
    let changed = false;
    for (let i = 0; i < PALETTE_SIZE; i++) {
        changed = step_towards(u16(G.pal_current + i), u16(palette + i)) || changed;
    }
    if (changed) {
        show_palette();
    }
    timer_wait_open(1);
    return changed ? 1 : 0;
}

/** Fades to `palette`: a step and another tick, until nothing changes; no check of the exit code as in MAIN's. @addr OPEN:0000:4C97 */
export function pal_fade_to_open(palette: u16): void {
    while (pal_fade_step_open(palette) !== 0) {
        timer_wait_open(1);
    }
}

/** @addr OPEN:0000:4CB4 */
export function op_fade_to_main(): void {
    pal_fade_to_open(OG.pal_main);
}

/** @addr OPEN:0000:4CBD */
export function pal_fade_to_black_open(): void {
    pal_fade_to_open(OG.pal_black);
}

/**
 * A quarter of a step towards `palette`: each call moves the levels number n, n + 12, n + 24 and n + 36, with n going round from 0 to 11. Doesn't wait.
 * Shows all of the palette each time.
 * @addr OPEN:0000:4AAE
 */
export function pal_fade_step_uneven(palette: u16): void {
    const first = urem16(og.uneven_step, UNEVEN);
    for (let k = 0; k < PALETTE_SIZE; k += UNEVEN) {
        step_towards(u16(G.pal_current + first + k), u16(palette + first + k));
    }
    show_palette();
    og.uneven_step = u16(og.uneven_step + 1);
}

/** The KOEI logo: its red fades in with 4 ticks after each step, Esc skips; a second later the white text appears at once. @addr OPEN:0000:4F5C */
export function op_fade_in_koei(): void {
    while (pal_fade_step_open(OG.pal_koei_red) !== 0) {
        op_wait_esc(4);
    }
    op_wait_esc(60);
    while (pal_fade_step_open(OG.pal_koei) !== 0) {
        // each step waits
    }
}

/** To black with 4 ticks after each step; Esc skips. @addr OPEN:0000:4F87 */
export function op_fade_out_slowly(): void {
    while (pal_fade_step_open(OG.pal_black) !== 0) {
        op_wait_esc(4);
    }
}

/** To black with 4 ticks after each step, which Enter, Space or a click skip (op_wait_skippable); then the screen is cleared. @addr OPEN:0000:51E6 */
export function op_fade_out_clear(): void {
    while (pal_fade_step_open(OG.pal_black) !== 0) {
        op_wait_skippable(4);
    }
    gfx_clear_screen();
}

/** To black, a tick a step. @addr OPEN:0000:4F9E */
export function op_fade_out(): void {
    while (pal_fade_step_open(OG.pal_black) !== 0) {
        // each step waits
    }
}
