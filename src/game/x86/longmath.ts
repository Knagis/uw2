// 32-bit arithmetic (C `long`): the C runtime's helper routines. The comments' formulas are simplified for quick reading.
import { DivideError, s32, u32 } from "./int.ts";

/** `a * b`, 32-bit, cut to 32 bits. Used for signed and unsigned numbers alike. @addr 0000:378C __aFlmul */
export const lmul = (a: number, b: number): s32 => s32(Math.imul(a, b));

/** `a / b`, 32-bit signed, rounded toward zero. Example: -7 / 2 → -3. @addr 0000:36F2 __aFldiv */
export function ldiv(a: number, b: number): s32 {
    if ((b | 0) === 0) {
        throw new DivideError();
    }
    return s32(Math.trunc((a | 0) / (b | 0)));
}

/** `a mod b`, 32-bit signed: the remainder of ldiv, with the sign of a. Example: -7 mod 2 → -1. @addr 0000:37BE __aFlrem */
export const lrem = (a: number, b: number): s32 => s32(a - Math.imul(ldiv(a, b), b));

/** `a / b`, 32-bit unsigned, rounded down. @addr 0000:388A __aFuldiv */
export function uldiv(a: number, b: number): u32 {
    if (b >>> 0 === 0) {
        throw new DivideError();
    }
    return u32(Math.trunc((a >>> 0) / (b >>> 0)));
}
