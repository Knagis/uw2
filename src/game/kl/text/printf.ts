// KOEI's own printf (core.md section 4, text_vprintf).
import { ds } from "../../machine/mem.ts";
import { type PointerVar, withBuffer } from "../../machine/stack.ts";
import { noteText, plainText, type TextArg, textOrigin, textShown } from "../../machine/text_trace.ts";
import { columnX } from "../../machine/vga.ts";
import { opt } from "../../main_exe/options.ts";
import { mul16, s16, s32, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";
import { ldiv, lrem, uldiv } from "../../x86/longmath.ts";
import { chr_toupper } from "../str.ts";
import { text_puts, text_px } from "./console.ts";
import { text_font } from "./font.ts";
import { GAP, MAX_GAP } from "./pixel_font.ts";

const char = (c: string): u8 => u8(c.charCodeAt(0));
const [PERCENT, MINUS, DOT, ZERO, SPACE, LONG] = [char("%"), char("-"), char("."), char("0"), char(" "), char("l")] as const;
const is_digit = (c: u8): boolean => c >= ZERO && c <= ZERO + 9;

/** Reads a decimal number and moves `at` behind it. No digits: 0. @addr 0000:409F */
export function fmt_parse_dec(at: PointerVar): u16 {
    let n: u16 = 0;
    while (is_digit(ds.rd8(at.p))) {
        n = u16(mul16(n, 10) + ds.rd8(at.p) - ZERO);
        at.p = u16(at.p + 1);
    }
    return n;
}

function put(c: u8, out: PointerVar): void {
    ds.wr8(out.p, c);
    out.p = u16(out.p + 1);
}

/**
 * Writes a number in decimal digits and moves `out` behind it; returns how many. Only for v >= 0: any negative number becomes one wrong
 * character.
 * @addr 0000:40D4
 */
export function fmt_ltoa_rec(v: s32, out: PointerVar): s16 {
    if (v < 10) {
        put(u8(ZERO + v), out);
        return 1;
    }
    const before = fmt_ltoa_rec(ldiv(v, 10), out);
    fmt_ltoa_rec(lrem(v, 10), out);
    return s16(before + 1);
}

/** Like fmt_ltoa_rec, for 16 bits. @addr 0000:4132 */
export function fmt_utoa_rec(v: u16, out: PointerVar): s16 {
    if (v < 10) {
        put(u8(ZERO + v), out);
        return 1;
    }
    const before = fmt_utoa_rec(udiv16(v, 10), out);
    fmt_utoa_rec(urem16(v, 10), out);
    return s16(before + 1);
}

/** Like fmt_utoa_rec, with the wide digits of the Japanese font, two bytes each. Returns the number of bytes. @addr 0000:4177 */
export function fmt_utoa_sjis_rec(v: u16, out: PointerVar): s16 {
    if (v < 10) {
        put(0x82, out);
        put(u8(0x4F + v), out);
        return 2;
    }
    const before = fmt_utoa_sjis_rec(udiv16(v, 10), out);
    fmt_utoa_sjis_rec(urem16(v, 10), out);
    return s16(before + 2);
}

/** Fills up a field: as many `filler` as fit, and what is left (never anything with the original font) with a gap. */
function fill_up(pixels: number, filler: u8, out: PointerVar): void {
    const width = text_font.advance(filler);
    let left = pixels;
    for (; width > 0 && left >= width; left -= width) {
        put(filler, out);
    }
    if (left > 0) {
        put(u8(GAP + Math.min(left, MAX_GAP)), out);
    }
}

/** One `%...` of a template. */
interface Field {
    readonly to_left: boolean;
    readonly filler: u8;
    readonly columns: s16;
    /** Undefined: the whole string. */
    readonly precision: s16 | undefined;
    readonly long: boolean;
    /** As it stands there, and as a capital letter. */
    readonly char: u8;
    readonly letter: string;
}

/** Reads what follows a percent sign. */
function read_field(from: PointerVar): Field {
    const next = (): u8 => ds.rd8(from.p++);
    const to_left = ds.rd8(from.p) === MINUS;
    if (to_left) {
        next();
    }
    const filler = ds.rd8(from.p) === ZERO ? ZERO : SPACE;
    const columns = s16(fmt_parse_dec(from));
    let c = next();
    let precision: s16 | undefined;
    if (c === DOT) {
        precision = s16(fmt_parse_dec(from));
        c = next();
    }
    const long = c === LONG;
    if (long) {
        c = next();
    }
    return { to_left, filler, columns, precision, long, char: c, letter: String.fromCharCode(chr_toupper(c)) };
}

/** The number that a field makes of a raw value. */
function number_of({ letter, long }: Field, raw: number): number {
    switch (letter) {
        case "C":
            return u8(raw);
        case "U":
            return long ? u32(raw) : u16(raw);
        case "W":
            return u16(raw);
        default:
            return long ? s32(raw) : s16(raw);
    }
}

/** The same value for whoever listens to textShown. */
function text_arg(field: Field, raw: number): TextArg {
    return field.letter === "S" ? { text: plainText(u16(raw)), source: textOrigin(u16(raw)).source } : number_of(field, raw);
}

/** Writes a number as a string to `at`. */
function write_number({ letter, long }: Field, v: number, at: u16): void {
    const out: PointerVar = { p: at };
    if (letter === "C") {
        put(u8(v), out);
    } else if (letter === "W") {
        fmt_utoa_sjis_rec(u16(v), out);
    } else {
        if (v < 0) {
            put(MINUS, out);
        }
        const amount = Math.abs(v);
        if (!long) {
            fmt_utoa_rec(u16(amount), out);
        } else if (opt.printf_sign_padding && amount > 0x7FFFFFFF) {
            fmt_ltoa_rec(s32(uldiv(amount, 10)), out);
            fmt_ltoa_rec(s32(amount - uldiv(amount, 10) * 10), out);
        } else {
            fmt_ltoa_rec(s32(amount), out);
        }
    }
    put(0, out);
}

const TEXT_SIZE = 200; // nothing checks this: a longer text runs into the number buffer, and then it breaks the original
const NUMBER_SIZE = 22;

/**
 * Fills in a template and writes it with text_puts. `args` are the raw values in the order of the template: a number as it is (16 bits,
 * or 32 for an `l`), a string by its address.
 *
 * `%[-][0][width][.precision][l]letter`: d, h, z signed number, u unsigned, c character, s string, w number in wide Japanese digits.
 * Capital letters are the same; of any other letter only itself is written, so %% is a percent sign. `-`: to the left in the
 * field. `.precision` only cuts strings. Quirks:
 * - the zeros of a field come before the sign: 000-5 (option printf_sign_padding)
 * - a cut string still counts with its full length: `%-8.3s` of "Seville" gives "Sev "
 * - %lu of 2^31 or more is one wrong character (option printf_sign_padding)
 * @addr 0000:4231
 */
export function text_vprintf(args: readonly number[], fmt: u16): void {
    vprintf_with(args, fmt, text_puts);
}

/** text_vprintf, and END.EXE's copy of it, which writes the text with its own text_puts. */
export function vprintf_with(args: readonly number[], fmt: u16, puts: (s: u16) => void): void {
    // a translation would choose another template here, by textOrigin(fmt).source
    withBuffer(TEXT_SIZE + NUMBER_SIZE, (text: u16) => {
        const number = u16(text + TEXT_SIZE);
        const out: PointerVar = { p: text };
        const from: PointerVar = { p: fmt };
        const noted: TextArg[] = [];
        let used = 0;
        for (let c = ds.rd8(from.p++); c !== 0; c = ds.rd8(from.p++)) {
            if (c !== PERCENT) {
                put(c, out);
                continue;
            }
            const field = read_field(from);
            if (!"CDHSUWZ".includes(field.letter)) {
                put(field.char, out);
                continue;
            }
            const raw = args[used++];
            if (raw === undefined) {
                throw new Error(`"${plainText(fmt)}" needs more than ${args.length} values`);
            }
            if (field.letter === "S") {
                put_field(field, u16(raw), text_px(u16(raw)), out);
            } else {
                const v = number_of(field, raw);
                write_number(field, v, number);
                put_field(field, number, field.letter === "C" ? text_font.advance(u8(v)) : text_px(number), out);
            }
            if (textShown) {
                noted.push(text_arg(field, raw));
            }
        }
        put(0, out);
        if (textShown) {
            noteText(text, TEXT_SIZE, textOrigin(fmt).source, noted);
        }
        puts(text);
    });
}

/** Writes a string of this width in pixels into its field. */
function put_field({ to_left, filler, columns, precision, letter }: Field, s: u16, width: number, out: PointerVar): void {
    const free = columnX(columns) - width;
    let p = s;
    if (!to_left) {
        if (opt.printf_sign_padding && filler === ZERO && letter !== "S" && ds.rd8(p) === MINUS) {
            put(ds.rd8(p++), out);
        }
        fill_up(free, filler, out);
    }
    for (let i = 0; ds.rd8(p) !== 0; i++, p++) {
        if (letter !== "S" || precision === undefined || i < precision) {
            put(ds.rd8(p), out);
        }
    }
    if (to_left) {
        fill_up(free, SPACE, out);
    }
}

/** Writes a text with values filled in, see text_vprintf: `text_printf(G.str_file_not, path)`. @addr 0000:4977 */
export function text_printf(fmt: u16, ...args: number[]): void {
    text_vprintf(args, fmt);
}
