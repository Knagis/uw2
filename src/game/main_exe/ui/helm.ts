// The four arrows in the lower right corner of the town screen. The one for the hero's last step is lit.
import { g } from "../../gen/globals.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { type s16, u16, u8 } from "../../x86/int.ts";

const W_COLS = 5;
const H = 24;
/** In g_frame_gfx: up, right, down, left, then the same four lit. town_enter loads them. */
export const ARROWS = 0x3EA0;
const ARROW_BYTES = 4 * W_COLS * H;

/** g.helm_drawn: none is lit. */
export const NO_ARROW: u8 = 0xFF;
const NORMAL = 0, LIT = 4;

/** Columns and rows on the screen. */
const PLACES: readonly (readonly [x_col: u16, y: u16])[] = [[66, 304], [69, 336], [66, 368], [63, 336]];

/** Draws the arrow g.helm_drawn, if there is one. `look`: 0 = normal, 4 = lit. The original does it twice. @addr 0000:9311 */
export function ui_helm_draw_dir(look: s16): void {
    if (g.helm_drawn === NO_ARROW) {
        return;
    }
    const [x_col, y] = PLACES[g.helm_drawn]!;
    gfx_put_planar_far(x_col, y, W_COLS, H, 0, u16(u16((g.helm_drawn + look) * ARROW_BYTES) + ARROWS), mem_get_seg(g.frame_gfx));
}

/**
 * Lights the arrow of this direction (0 up, 1 right, 2 down, 3 left) instead of the last one. If the player wants no animations, none
 * is lit. @addr 0000:93B8
 */
export function ui_helm_set_dir(dir: s16): void {
    if (g.helm_drawn === dir) {
        return;
    }
    mouse_hide();
    ui_helm_draw_dir(NORMAL);
    if (g.options & 1) {
        g.helm_drawn = u8(dir);
        ui_helm_draw_dir(LIT);
    } else {
        g.helm_drawn = NO_ARROW;
    }
    mouse_show();
}
