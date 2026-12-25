// Keyboard input below the menus (core.md section 4).
import { host } from "../../machine/host.ts";
import { ram } from "../../machine/mem.ts";
import { type s16, type u16, u8 } from "../../x86/int.ts";

/** Key codes as the menus get them: ASCII, and KOEI's own codes for the keys without a character. */
export const Key = {
    backspace: 0x08,
    enter: 0x0D,
    esc: 0x1B,
    /** On the number pad it cancels, like Esc. */
    zero: 0x30,
    f1: 0x16,
    f2: 0x14,
    f3: 0x02,
    f4: 0x19,
    up: 0x1E,
    down: 0x1F,
    left: 0x1D,
    right: 0x1C,
    page_up: 0x3F,
    page_down: 0x3E,
    del: 0x7F,
    /** Any other key without a character. */
    other: 0xFF,
} as const;

/** Scan codes of the keys without a character. */
const BY_SCAN_CODE: Readonly<Record<number, u8>> = {
    0x3B: Key.f1,
    0x3C: Key.f2,
    0x3D: Key.f3,
    0x3E: Key.f4,
    0x48: Key.up,
    0x49: Key.page_up,
    0x4B: Key.left,
    0x4D: Key.right,
    0x50: Key.down,
    0x51: Key.page_down,
    0x53: Key.del,
};

/** Is a key waiting? Also switches NumLock on, so the number pad types digits. @addr 0000:2A7F */
export function kbd_hit(): s16 {
    ram.wr8(0x40, 0x17, ram.rd8(0x40, 0x17) | 0x20);
    return host.key(1) !== 0 ? 1 : 0;
}

/** @unsaved only looked at right after a key was read */
let scan_code: u8 = 0;
/** Which key was read last, by its place on the keyboard: the number pad has other codes than the numbers above the letters. The original throws it away. */
export const last_scan_code = (): u8 => scan_code;

/** Waits for a key. ASCII keys give their character; others (arrows, F1, ...) 0x100 + scan code. @addr 0000:2A99 */
export function kbd_read(): u16 {
    const key = host.key(0);
    scan_code = u8(key >> 8);
    return (key & 0xFF) === 0 ? 0x100 | (key >> 8) : key & 0xFF;
}

/** The same as kbd_hit, for callers in C. @addr 0000:3FE8 */
export function kbd_hit_c(): s16 {
    return kbd_hit();
}

/** Throws away all waiting keys. @addr 0000:3FEE */
export function kbd_flush(): void {
    while (kbd_hit()) {
        kbd_read();
    }
}

/** Waits for a key. Its character, or one of the codes in `Key`. @addr 0000:4005 */
export function kbd_get_game_key(): u8 {
    const key = kbd_read();
    return key < 0x100 ? u8(key) : BY_SCAN_CODE[key & 0xFF] ?? Key.other;
}

/** Waits for a key like kbd_get_game_key, then throws away everything typed after it. @addr 0000:4087 */
export function kbd_get_key_flush(): u8 {
    const key = kbd_get_game_key();
    const scan = scan_code;
    kbd_flush();
    scan_code = scan; // last_scan_code: the key that is returned, not one that was thrown away
    return key;
}
