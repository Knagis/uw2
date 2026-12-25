// KOEI's small math helpers and the general random number generator (core.md section 6).
import { g } from "../gen/globals.ts";
import { s16, u16, u32, urem16 } from "../x86/int.ts";
import { lmul } from "../x86/longmath.ts";

/** -32768 stays -32768. @addr 0000:4B4E */
export function int_abs(v: s16): s16 {
    return v < 0 ? s16(-v) : v;
}

/** Unsigned: callers sometimes pass a negative value, which counts as a large one. @addr 0000:4B54 */
export function uint_min(a: u16, b: u16): u16 {
    return b < a ? b : a;
}

/** Unsigned, like uint_min. @addr 0000:4B5B */
export function uint_max(a: u16, b: u16): u16 {
    return b < a ? a : b;
}

/** 1, 0 or -1. @addr 0000:4BB2 */
export function int_sign(x: s16): s16 {
    return x > 0 ? 1 : x < 0 ? -1 : 0;
}

/** Next general random number, 0..32767. The game never seeds it: the state starts at 0. @addr 0000:4B66 */
export function rand_lcg(): u16 {
    g.rand_state = u32(lmul(g.rand_state, 0x41C64E6D) + 0x3039);
    return (g.rand_state >>> 16) & 0x7FFF;
}

/** Random 0..n-1. n = 0 gives 0 and does NOT advance the generator; n = 1 does. @addr 0000:4B98 */
export function rand_n(n: u16): u16 {
    return n === 0 ? 0 : urem16(rand_lcg(), n);
}
