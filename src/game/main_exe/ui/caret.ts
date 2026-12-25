// The blinking arrow that says: press a key to go on.
import { g } from "../../gen/globals.ts";
import { gfx_put_mono_far } from "../../kl/gfx/mono.ts";
import { gfx_put_planar_seg } from "../../kl/gfx/planar.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { timer_wait_or_key_x6 } from "../../kl/timer/timer.ts";
import { idiv16, s16, u16, type u8 } from "../../x86/int.ts";
import { input_wait_release } from "./input.ts";
import { space_key } from "./shortcuts.ts";
import { ui_save_background } from "./window.ts";

const W_COLS: u16 = 2;
const H: u16 = 16;
const PICTURE = 0x20B0; // in g.frame_gfx
const LOOK = 0x0402; // only the 1 bits, in colour 2
const SAVED_SIZE = 0x88; // that ui_save_background takes for it: 2 * 16 * 4 bytes of pixels, and 8
const BLINK = 4; // tenths of a second
/** What a key counts as here. */
const as_key = (key: u8): u8 => space_key.translated(key);

/**
 * Shows a blinking arrow below the text, in the middle of the text area, until Enter, Esc, 0 or a mouse button is pressed. Option `more_shortcuts`: Space, too.
 * @addr 0FC4:4638
 */
export function ui_wait_key_caret(): void {
    input_wait_release();
    const [left, right, bottom] = [s16(g.text_left), s16(g.text_right), s16(g.text_y)];
    const x_col = Math.min(s16(idiv16(right - left, 2) + left), 78);
    const y = Math.min(g.text_x === g.text_left ? bottom : s16(bottom + 24), 384);

    mouse_hide();
    ui_save_background(u16(x_col), u16(y), W_COLS, H);
    g.window_stack_top = u16(g.window_stack_top - SAVED_SIZE); // the pixels stay there, but nothing is to be closed
    input_wait_release();
    for (let pressed = false; !pressed; ) {
        gfx_put_mono_far(u16(x_col), u16(y), W_COLS, H, LOOK, mem_get_seg(g.frame_gfx), PICTURE);
        pressed = timer_wait_or_key_x6(BLINK, as_key) !== 0;
        gfx_put_planar_seg(u16(x_col), u16(y), W_COLS, H, mem_get_seg(g.window_stack), g.window_stack_top);
        pressed ||= timer_wait_or_key_x6(BLINK, as_key) !== 0;
    }
    input_wait_release();
    mouse_show();
}
