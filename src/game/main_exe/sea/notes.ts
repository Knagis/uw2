// Short messages from nobody in a plain window in the middle of the view at sea.
import { gfx_tilemap_invalidate } from "../../kl/gfx/tile.ts";
import type { s16, u16 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { covers_view, ui_window_close, ui_window_open } from "../ui/window.ts";

/** A picture over the view at sea, above what somebody says about it, until the view is drawn again. */
export function show_event_picture(rec: s16): void {
    gfx_tilemap_invalidate();
    pic_draw_graph_record(160, 16, rec);
    covers_view({ x_col: 20, y: 16, w_cols: 30, h: 160 });
}

const open_window = (): void => ui_window_open(20, 128, 30, 96, 0);

/** A message, until the player has read it. See text_print_message for `args`. */
export function sea_note(id: u16, ...args: number[]): void {
    open_window();
    text_print_message(id, ...args);
    ui_wait_key_caret();
    ui_window_close();
}

/** A question in the same window. True: YES. */
export function sea_asks(id: u16): boolean {
    open_window();
    text_print_message(id);
    const yes = ui_yes_no() !== 0;
    ui_window_close();
    return yes;
}
