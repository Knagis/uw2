// The countdown that paces the game: the sound driver counts it down 60 times a second (sound.md section 2).
import { g } from "../../gen/globals.ts";
import { host } from "../../machine/host.ts";
import { mul16, type s16, u16, type u8 } from "../../x86/int.ts";
import { kbd_get_key_flush, kbd_hit_c, Key } from "../input/kbd.ts";
import { mouse_any_button } from "../input/mouse.ts";

/** Start counting down from this many ticks (1/60 s). @addr 0000:1678 */
export function timer_set(ticks: u16): void {
    host.sound(0xF101, ticks);
}

/** Ticks left. @addr 0000:1685 */
export function timer_get(): u16 {
    return host.sound(0xF100);
}

/** A second countdown, independent of the first. Never called. @addr 0000:168C */
export function timer2_set(ticks: u16): void {
    host.sound(0xF001, ticks);
}

/** Never called. @addr 0000:1699 */
export function timer2_get(): u16 {
    return host.sound(0xF000);
}

/** @addr 0000:57BE */
export function timer_wait(ticks: u16): void {
    timer_set(ticks);
    while (timer_get() !== 0) {
        // the device lets time pass inside the read
    }
}

/** Waits this many tenths of a second. @addr 0000:57D5 */
export function timer_wait_tenths(tenths: u16): void {
    timer_wait(u16(mul16(6, tenths)));
}

/** Waits `n` times as long as the player's display speed says: n x speed x 0.2 s. @addr 0000:57E7 */
export function timer_wait_scaled(n: u16): void {
    timer_wait_tenths(u16(mul16(g.display_speed, n) * 2));
}

/**
 * Waits until the time is over (returns 0), or until Enter, Esc, 0 or a mouse button (returns 1). Other keys are lost. `translated`: what a key counts as; not in the original, for options.
 * @addr 0000:57FD
 */
export function timer_wait_or_key(ticks: u16, translated: (key: u8) => u8 = (key) => key): s16 {
    timer_set(ticks);
    while (timer_get() !== 0) {
        if (kbd_hit_c()) {
            const key = translated(kbd_get_key_flush());
            if (key === Key.enter || key === Key.esc || key === Key.zero) {
                return 1;
            }
        }
        if (mouse_any_button()) {
            return 1;
        }
    }
    return 0;
}

/** timer_wait_or_key in tenths of a second. @addr 0000:5841 */
export function timer_wait_or_key_x6(tenths: u16, translated?: (key: u8) => u8): s16 {
    return timer_wait_or_key(u16(mul16(6, tenths)), translated);
}

/** timer_wait_scaled that a key ends early. The original never calls it. @addr 0000:5853 */
export function timer_wait_display_speed(n: u16): s16 {
    return timer_wait_or_key_x6(u16(mul16(g.display_speed, n) * 2));
}
