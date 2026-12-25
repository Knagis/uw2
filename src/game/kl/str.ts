// KOEI's string and memory helpers. Pointers are DS offsets; strings end with a 0 byte.
import { ds } from "../machine/mem.ts";
import { s16, u16, u8 } from "../x86/int.ts";

/** Difference of the first characters that differ. @addr 0000:49BE */
export function str_cmp(a: u16, b: u16): s16 {
    while (ds.rd8(a) !== 0 && ds.rd8(a) === ds.rd8(b)) {
        a++;
        b++;
    }
    return ds.rd8(a) - ds.rd8(b);
}

/** Copies in the direction that is safe when the areas overlap. Source first, as in the original. @addr 0000:49E0 */
export function mem_move(src: u16, dst: u16, count: u16): void {
    if (dst < src) {
        for (let i = 0; i < count; i++) {
            ds.wr8(dst + i, ds.rd8(src + i));
        }
    } else {
        for (let i: u16 = count; i > 0; i--) {
            ds.wr8(dst + i - 1, ds.rd8(src + i - 1));
        }
    }
}

/** @addr 0000:4A0E */
export function mem_fill(count: u16, value: u8, dst: u16): void {
    for (let i = 0; i < count; i++) {
        ds.wr8(dst + i, value);
    }
}

/** Returns dst. @addr 0000:4AF0 */
export function str_copy(dst: u16, src: u16): u16 {
    let p: u16 = dst;
    let c: u8;
    do {
        c = ds.rd8(src++);
        ds.wr8(p++, c);
    } while (c !== 0);
    return dst;
}

/** Returns dst. @addr 0000:4B08 */
export function str_append(dst: u16, src: u16): u16 {
    str_copy(u16(dst + str_len(dst)), src);
    return dst;
}

/** @addr 0000:4B28 */
export function str_len(s: u16): u16 {
    let n: u16 = 0;
    while (ds.rd8(s + n) !== 0) {
        n++;
    }
    return n;
}

/** a..z only. @addr 0000:4B37 */
export function chr_toupper(c: u8): u8 {
    return c >= 0x61 && c <= 0x7A ? u8(c - 0x20) : c;
}
