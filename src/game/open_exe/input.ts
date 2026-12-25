// The intro's keys and its waits that a key can end (decomp repo, docs/re/open_end.md section 3, "Skipping"). OPEN.EXE has its own copies of
// a few of the library's key functions, which differ a little from MAIN.EXE's.
import { og } from "../gen/open_globals.ts";
import { dos_disk_reset } from "../kl/fileio/file.ts";
import { kbd_flush, kbd_read, Key } from "../kl/input/kbd.ts";
import { mouse_buttons } from "../kl/input/mouse.ts";
import { timer_get, timer_set } from "../kl/timer/timer.ts";
import { opt } from "../main_exe/options.ts";
import { input_poll, input_wait_release } from "../main_exe/ui/input.ts";
import { u16, u8 } from "../x86/int.ts";
import { pal_fade_step_open } from "./palette.ts";

/** What OPEN's key function gives for the keys without a character, by scan code. Any other one is 0xFF. */
const BY_SCAN_CODE: Readonly<Record<number, u8>> = {
    0x3B: Key.f1,
    0x3C: Key.f2,
    0x3D: Key.f3,
    0x3E: Key.f4,
    0x47: 0x3E, // Home; MAIN has these two codes on PgDn and PgUp
    0x48: Key.up,
    0x4B: Key.left,
    0x4D: Key.right,
    0x4F: 0x3F, // End
    0x50: Key.down,
    0x53: Key.del,
};
const SPACE = 0x20;
/** What mouse_buttons says for one button. */
const LEFT_BUTTON = 0x81, RIGHT_BUTTON = 0x82; // not a table size

/** Waits for a key. Its character, or one of KOEI's codes; unlike MAIN's, Space is Enter. @addr OPEN:0000:38A5 */
export function kbd_get_game_key_open(): u8 {
    const key = kbd_read();
    if (key >= 0x100) {
        return BY_SCAN_CODE[key & 0xFF] ?? Key.other;
    }
    return key === SPACE ? Key.enter : u8(key);
}

/** Waits for a key like kbd_get_game_key_open, then throws away everything typed after it. @addr OPEN:0000:3934 */
export function kbd_get_key_flush_open(): u8 {
    const key = kbd_get_game_key_open();
    kbd_flush();
    return key;
}

/** The intro is over at once, by option `intro_one_key`: open_main goes on with open_exit. */
export class IntroSkipped extends Error {
    public constructor() {
        super("the player has skipped the intro");
    }
}

/**
 * The next key or click, without waiting: 0 = none. Unlike MAIN's, both mouse buttons count as Enter. Option `intro_one_key`: any of them ends the intro.
 * @addr OPEN:0000:4D5E
 */
export function input_get_key_or_click_open(): u8 {
    let key: u8 = 0;
    switch (input_poll()) {
        case 1: {
            const buttons = mouse_buttons();
            key = buttons === LEFT_BUTTON || buttons === RIGHT_BUTTON ? Key.enter : 0;
            break;
        }
        case 2:
            key = kbd_get_key_flush_open();
            break;
        default:
    }
    if (key !== 0 && opt.intro_one_key) {
        throw new IntroSkipped();
    }
    return key;
}

/** timer_set(timer_get() + ticks): the countdown goes on for so much longer. @addr OPEN:0000:4608 */
export function timer_add(ticks: u16): void {
    timer_set(u16(timer_get() + ticks));
}

/** Unlike MAIN's, it adds the ticks to what is left of the countdown, and waits until it is over. @addr OPEN:0000:461F */
export function timer_wait_open(ticks: u16): void {
    timer_add(ticks);
    while (timer_get() !== 0) {
        // the device lets time pass inside the read
    }
}

/** timer_set(0), and DS:0044 = 0. @addr OPEN:0000:45F8 */
export function op_timer_reset(): void {
    timer_set(0);
    og.timer_word = 0;
}

/** The rest of the intro is skipped, after the scene that runs now. @addr OPEN:0000:4DC0 */
export function op_request_skip(): void {
    og.skip = 1;
}

/** Until the countdown is over: Enter, Space or a click skip the rest. */
function poll_skip(): void {
    do {
        const key = input_get_key_or_click_open();
        if (key === Key.enter || key === SPACE) { // Space has become Enter already
            op_request_skip();
        }
    } while (timer_get() !== 0);
}

/** Until the countdown is over: Esc skips the rest. During the logos. */
function poll_esc(): void {
    do {
        if (input_get_key_or_click_open() === Key.esc) {
            op_request_skip();
        }
    } while (timer_get() !== 0);
}

/**
 * Keys and clicks from before don't count: what the player presses while a scene is unpacked or drawn is lost. Option `intro_one_key`: it isn't, but
 * ends the intro.
 */
export function op_forget_input(): void {
    if (opt.intro_one_key && input_poll() !== 0) {
        throw new IntroSkipped();
    }
    dos_disk_reset();
    kbd_flush();
    input_wait_release();
}

/** Waits until the countdown is over: Enter, Space or a click skip the rest of the intro, but this wait goes on to its end. @addr OPEN:0000:4DC7 */
export function op_poll_skip(): void {
    poll_skip();
}

/** Waits so many ticks, see op_poll_skip; keys from before don't count. @addr OPEN:0000:4DEB */
export function op_wait_skippable(ticks: u16): void {
    op_forget_input();
    timer_add(ticks);
    poll_skip();
}

/** Fades to a palette, with a wait of so many ticks after each step, see op_wait_skippable. @addr OPEN:0000:4E27 */
export function op_fade_to_skippable(ticks: u16, palette: u16): void {
    op_forget_input();
    while (pal_fade_step_open(palette) !== 0) {
        timer_add(ticks);
        poll_skip();
    }
}

/** op_poll_skip during the logos, where only Esc skips. @addr OPEN:0000:4E72 */
export function op_poll_esc(): void {
    poll_esc();
}

/** Waits so many ticks; Esc skips the rest of the intro; keys from before don't count. @addr OPEN:0000:4E8F */
export function op_wait_esc(ticks: u16): void {
    op_forget_input();
    timer_add(ticks);
    poll_esc();
}
