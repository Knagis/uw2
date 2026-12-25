// The four command buttons at the right edge of the screen, in port and at sea. They are part of the background picture.
import { G, g } from "../../gen/globals.ts";
import { file_close, file_read_far, file_seek } from "../../kl/fileio/file.ts";
import { gfx_put_mono_far } from "../../kl/gfx/mono.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { gfx_restore_cmd_button, gfx_save_cmd_button } from "../../kl/gfx/sprite.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { imul16, s16, u16 } from "../../x86/int.ts";
import { file_open_or_exit } from "../core/files.ts";

const X_COL = 77;
const W_COLS = 3;
const H = 80;
const PICTURE_SIZE = 4 * 3 * 80; // W_COLS columns, H rows, 4 planes
const INVERT = 0x107; // gfx_put_mono_core: XOR with colour 7
const ANIMATED = 1; // bit of g.options

const row_of = (button: s16): s16 => s16(imul16(button, H) + 72);

/**
 * Shows button 0 to 3 pressed: with animations as a picture from TRANSIT.DAT, else in inverted colours. What was there is kept for
 * cmd_button_release, for one button at a time.
 * @addr 0000:925F
 */
export function cmd_button_press(button: s16): void {
    const y = row_of(button);
    gfx_save_cmd_button(y);
    if (g.options & ANIMATED) {
        const fd = file_open_or_exit(G.str_transit_dat);
        file_seek(fd, imul16(button, PICTURE_SIZE), 0);
        file_read_far(fd, mem_get_seg(g.duel_canvas), 0, PICTURE_SIZE);
        file_close(fd);
        gfx_put_planar_far(X_COL, u16(y), W_COLS, H, 0, 0, mem_get_seg(g.duel_canvas));
    } else {
        gfx_put_mono_far(X_COL, u16(y), W_COLS, H, INVERT, mem_get_seg(g.frame_gfx), 0);
    }
}

/** The button looks normal again. @addr 0000:9247 */
export function cmd_button_release(button: s16): void {
    gfx_restore_cmd_button(row_of(button));
}
