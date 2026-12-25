// 16-bit integer arithmetic as the 8086 does it (decomp repo, docs/port/semantics.md).
// JavaScript numbers never wrap by themselves, so every place where the original cuts a value says so here.
// The comments are for quick reading when hovering; the simplified formulas leave out the corner cases.
//
// Names: u... = unsigned, i... or s... = signed, ...16 = works on 16-bit values.

// The number types. To the compiler, a plain `number` (a literal or the result of arithmetic) fits every one of them, but they
// don't fit each other: a u16 can't go into a u8, nor an s16 into a u16. `npm run check` looks at the arithmetic: it works out
// the possible range of every value and reports where it may not fit (scripts/number-ranges.ts).
// A u8 is also a valid u16 and s16, and an s8 a valid s16.
//
// Each name is a type and a function: `let n: u8 = u8(a + b)`. One import brings both: `import { u8 } from ...`.
declare const width: unique symbol;

/** Unsigned byte: 0..255. */
export type u8 = number & { readonly [width]?: { u8: true; u16: true; s16: true } };
/** Cut to an unsigned byte, 0..255: `x mod 256`. Example: 256 → 0, -1 → 255. */
export const u8 = (x: number): u8 => (x & 0xFF) as u8;

/** Signed byte: -128..127. */
export type s8 = number & { readonly [width]?: { s8: true; s16: true } };
/** Cut to a signed byte, -128..127. Example: 200 → -56. */
export const s8 = (x: number): s8 => ((x << 24) >> 24) as s8;

/** Unsigned 16-bit number: 0..65535 (C `unsigned`, or a pointer). */
export type u16 = number & { readonly [width]?: { u16: true } };
/** Cut to unsigned 16 bits, 0..65535: `x mod 65536`. Example: 65536 → 0, -1 → 65535. */
export const u16 = (x: number): u16 => (x & 0xFFFF) as u16;

/** Signed 16-bit number: -32768..32767 (C `int`). */
export type s16 = number & { readonly [width]?: { s16: true } };
/** Cut to signed 16 bits, -32768..32767. Example: 40000 → -25536. */
export const s16 = (x: number): s16 => ((x << 16) >> 16) as s16;

/** Unsigned 32-bit number: 0..4294967295 (C `unsigned long`). */
export type u32 = number & { readonly [width]?: { u32: true } };
/** Cut to unsigned 32 bits: `x mod 2^32`. Example: -1 → 4294967295. */
export const u32 = (x: number): u32 => (x >>> 0) as u32;

/** Signed 32-bit number: about ±2.1 billion (C `long`). */
export type s32 = number & { readonly [width]?: { s32: true } };
/** Cut to signed 32 bits, about ±2.1 billion. */
export const s32 = (x: number): s32 => (x | 0) as s32;

/** `a < b`, unsigned. Negative numbers count as very large: -1 is 65535. */
export const ult16 = (a: number, b: number): boolean => (a & 0xFFFF) < (b & 0xFFFF); // jb
/** `a <= b`, unsigned. Negative numbers count as very large: -1 is 65535. */
export const ule16 = (a: number, b: number): boolean => (a & 0xFFFF) <= (b & 0xFFFF); // jbe
/** `a < b`, signed. 40000 counts as negative (-25536). */
export const lt16 = (a: number, b: number): boolean => s16(a) < s16(b); // jl
/** `a <= b`, signed. 40000 counts as negative (-25536). */
export const le16 = (a: number, b: number): boolean => s16(a) <= s16(b); // jle

/** `a * b`, unsigned, with the full 32-bit result. Wrap it in u16() where the original keeps only 16 bits. */
export const mul16 = (a: number, b: number): u32 => ((a & 0xFFFF) * (b & 0xFFFF)) as u32;
/** `a * b`, signed, with the full 32-bit result. Wrap it in s16() where the original keeps only 16 bits. */
export const imul16 = (a: number, b: number): s32 => (s16(a) * s16(b)) as s32;

/** Division by zero, or a result that doesn't fit in 16 bits. The original stops with this run-time error. */
export class DivideError extends Error {
    public constructor() {
        super("run-time error R6003 - integer divide by 0");
    }
}

/** `n / d`, unsigned, rounded down. n may be 32 bits. Example: 7 / 2 → 3. */
export function udiv16(n: number, d: number): u16 {
    d &= 0xFFFF;
    const q = d === 0 ? Infinity : Math.trunc((n >>> 0) / d);
    if (q > 0xFFFF) {
        throw new DivideError();
    }
    return q as u16;
}
/** `n mod d`, unsigned: the remainder of udiv16. Example: 7 mod 2 → 1. */
export function urem16(n: number, d: number): u16 {
    return ((n >>> 0) - udiv16(n, d) * (d & 0xFFFF)) as u16;
}
/** `n / d`, signed, rounded toward zero. n may be 32 bits. Example: -7 / 2 → -3. */
export function idiv16(n: number, d: number): s16 {
    d = s16(d);
    const q = d === 0 ? Infinity : Math.trunc((n | 0) / d);
    if (q < -0x8000 || q > 0x7FFF) {
        throw new DivideError();
    }
    return (q | 0) as s16; // | 0: no negative zero
}
/** `n mod d`, signed: the remainder of idiv16, with the sign of n. Example: -7 mod 2 → -1. */
export function irem16(n: number, d: number): s16 {
    return (((n | 0) - idiv16(n, d) * s16(d)) | 0) as s16;
}

/** Shift left: `x * 2^n`, cut to 16 bits. */
export const shl16 = (x: number, n: number): u16 => u16(x << n);
/** Shift right, unsigned: `x / 2^n`, rounded down. */
export const shr16 = (x: number, n: number): u16 => ((x & 0xFFFF) >>> n) as u16;
/** Shift right, signed: `x / 2^n`, rounded down. Example: -7 by 1 → -4. */
export const sar16 = (x: number, n: number): s16 => (s16(x) >> n) as s16;
