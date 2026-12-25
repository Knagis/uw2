// END.EXE's fades: like MAIN's, but without MAIN's check whether the game is about to end, and with palettes of 8 colours put together with the shown
// ones (decomp repo, docs/re/open_end.md section 4).
import { G } from "../gen/globals.ts";
import { EG } from "../gen/end_globals.ts";
import { pal_fade_step } from "../kl/pal/fade.ts";
import { mem_fill } from "../kl/str.ts";
import { ds } from "../machine/mem.ts";
import { withBuffer } from "../machine/stack.ts";
import { u16 } from "../x86/int.ts";

/** Bytes of 8 colours. */
const SIZE: u16 = 0x30, HALF: u16 = 0x18;

/** Fades to a palette, at most 15 steps of a tick each. @addr END:0000:2240 */
export function pal_fade_to_end(pal: u16): void {
    while (pal_fade_step(pal) !== 0) {
        // each step waits
    }
}

/** Fades to END's usual colours. @addr END:0000:2266 */
export function pal_fade_to_default(): void {
    pal_fade_to_end(EG.pal_default);
}

/** @addr END:0000:226F */
export function pal_fade_to_black_end(): void {
    withBuffer(SIZE, (black: u16) => {
        mem_fill(SIZE, 0, black);
        pal_fade_to_end(black);
    });
}

/** Puts the first 8 colours that are shown now and the first 8 of `src` (as colours 8 to 15) together into `dst`. @addr END:0000:22B8 */
export function pal_compose(dst: u16, src: u16): void {
    for (let i = 0; i < HALF; i++) {
        ds.wr8(dst + i, ds.rd8(G.pal_current + i));
        ds.wr8(dst + HALF + i, ds.rd8(src + i));
    }
}

/** Fades colours 8 to 15 to the first 8 of `pal`; colours 0 to 7 stay. @addr END:0000:22E1 */
export function pal_fade_to_composed(pal: u16): void {
    withBuffer(SIZE, (both: u16) => {
        pal_compose(both, pal);
        pal_fade_to_end(both);
    });
}
