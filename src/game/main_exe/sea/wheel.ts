// The wheel in the lower right corner of the screen at sea. The spoke for the last heading that the player has chosen is lit.
import { g } from "../../gen/globals.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { type s16, u16, u8 } from "../../x86/int.ts";
import { SeaState } from "./sea_state.ts";

/** In g_frame_gfx: 8 spokes from north on clockwise, something that isn't drawn, and the same lit. sea_enter loads them. */
export const WHEEL = 0x3EA0;
const W_COLS = 4, H = 32;
const SPOKE_BYTES = 4 * W_COLS * H;
const NORMAL = 0, LIT = 9;

/** g.helm_drawn: no spoke is lit. */
export const NO_SPOKE: u8 = 0xFF;

/** Columns and rows on the screen. */
const PLACES: readonly (readonly [x_col: u16, y: u16])[] = [[67, 272], [72, 272], [72, 312], [72, 352], [67, 352], [62, 352], [62, 312], [62, 272]];

/** Draws the spoke g.helm_drawn, if there is one. `look`: 0 = normal, 9 = lit. The original does it twice. @addr 0000:93F5 */
export function sea_draw_helm_highlight(look: s16): void {
    if (g.helm_drawn === NO_SPOKE) {
        return;
    }
    const [x_col, y] = PLACES[g.helm_drawn]!;
    gfx_put_planar_far(x_col, y, W_COLS, H, 0, u16(u16((g.helm_drawn + look) * SPOKE_BYTES) + WHEEL), mem_get_seg(g.frame_gfx));
}

/**
 * Lights the spoke for this heading (0 north, then clockwise) instead of the last one; NO_SPOKE: none. If the player wants no animations, none is lit.
 * @addr 0000:94B0
 */
export function sea_set_helm_pointer(heading: u16): void {
    if (g.helm_drawn === heading) {
        return;
    }
    mouse_hide();
    sea_draw_helm_highlight(NORMAL);
    if (g.options & 1) {
        g.helm_drawn = u8(heading);
        sea_draw_helm_highlight(LIT);
    } else {
        g.helm_drawn = NO_SPOKE;
    }
    mouse_show();
}

/** The hero's fleet sails this way from now on: 0 north, then clockwise. That lifts the anchor, and a destination is forgotten. @addr 1E5F:2B85 */
export function sea_set_heading(heading: u16): void {
    g.sea_state &= ~(SeaState.anchored | SeaState.to_destination);
    g.hero_fleet.heading = u8(heading);
    sea_set_helm_pointer(heading);
}
