// A second, older kind of grid: "Previous page" and "Next page" in the journal. Unlike ui_grid_picker, Esc always leaves it, and no item can be
// disabled.
import { g } from "../../gen/globals.ts";
import { kbd_flush, Key } from "../../kl/input/kbd.ts";
import { focusChanged } from "../../machine/menu_trace.ts";
import { idiv16, imul16, irem16, s16, shl16, type u16, u8 } from "../../x86/int.ts";
import { input_wait_release } from "./input.ts";
import { set_hit_rect } from "./menu.ts";
import { CANCELLED, destination, Digit, hide_cursor, menu_move_cursor, MOVES, show_cursor, ui_picker_input } from "./picker.ts";

/** A click beside the items, which does nothing. */
const BESIDE: u8 = 0xFF;
const LEFT: readonly u8[] = [Key.left, Digit.left];

/**
 * Says where the g.menu_count items of a grid are: in rows of `columns`, each g.menu_item_cols wide and g.menu_line_height high, with
 * `gap_cols` between them; a row every `row_step` pixels.
 * @addr 0FC4:36C8
 */
export function menu_make_grid_hotspots(x_col: s16, y: s16, columns: s16, gap_cols: s16, row_step: s16): void {
    for (let n: s16 = 0; n < g.menu_count; n++) {
        const left = s16(shl16(imul16(gap_cols + g.menu_item_cols, irem16(n, columns)) + x_col, 3));
        const top = s16(imul16(idiv16(n, columns), row_step) + y);
        set_hit_rect(n, left, top, shl16(g.menu_item_cols, 3), g.menu_line_height);
    }
}

/**
 * Waits for a key and returns it; if it is an arrow (or 2 4 6 8), moves the cursor. Like ui_picker_move_cursor, but from the start of a row
 * that isn't full, left always goes to a place behind its last item. The journal's two buttons have no such row.
 * @addr 0FC4:3727
 */
export function menu_navigate_grid(columns: u8, step: u8): u8 {
    let key = ui_picker_input();
    if (key === Key.enter && g.mouse_pressed !== 0 && g.pointer_on_button === 0) {
        key = BESIDE;
    }
    const from = g.menu_cursor;
    g.menu_prev_cursor = from;
    const to_row_end = LEFT.includes(key) && irem16(from, columns) === 0;
    g.menu_cursor = to_row_end ? s16(from + columns - 1) : destination(key, columns, step);
    if (MOVES.includes(key)) {
        menu_move_cursor();
    }
    kbd_flush();
    return key;
}

/** Lets the player choose one of g.menu_count items in rows of `columns`. Returns the item, or CANCELLED for Esc and 0. @addr 0FC4:3917 */
export function menu_grid_select(columns: u8): u8 {
    if (g.menu_count <= g.menu_cursor) {
        g.menu_cursor = 0;
    }
    show_cursor();
    let key: u8;
    do {
        key = menu_navigate_grid(columns, columns === 1 ? 0 : 1);
    } while (key !== Key.enter && key !== Key.esc && key !== Key.zero);
    hide_cursor();
    focusChanged?.(undefined);
    input_wait_release();
    return key === Key.enter ? u8(g.menu_cursor) : CANCELLED;
}

/**
 * Lets the player choose one of `count` items that are on the screen already: `item_cols` columns wide, `item_h` rows high, in rows of
 * `columns` with `gap_cols` between them. The cursor starts where it was last. Returns the item or CANCELLED. The texts that were shown
 * there tell a screen reader what they are; or use `itemLabels.during({ names: [...] }, ...)`.
 * @addr 0FC4:39AE
 */
export function ui_page_buttons(x_col: s16, y: s16, item_cols: u8, gap_cols: s16, count: u8, columns: u8, item_h: u8): u8 {
    g.menu_item_cols = item_cols;
    g.menu_line_height = item_h;
    g.menu_count = count;
    menu_make_grid_hotspots(x_col, y, columns, gap_cols, item_h);
    return menu_grid_select(columns);
}
