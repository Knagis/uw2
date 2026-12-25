// The player chooses a place on a map: the world map of the chart and treasure maps, or the part of the world around the ship. The cursor is a
// frame of 2 x 2 cells.
import { g } from "../../gen/globals.ts";
import { gfx_set_clip_rect } from "../../kl/gfx/clip.ts";
import { gfx_xor_rect_outline } from "../../kl/gfx/line.ts";
import { gfx_put_mono_far } from "../../kl/gfx/mono.ts";
import { kbd_flush, Key } from "../../kl/input/kbd.ts";
import { mouse_any_button, mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { int_abs } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { focusChanged, itemLabels } from "../../machine/menu_trace.ts";
import { GAME_H, gameRow, SCREEN_W } from "../../machine/vga.ts";
import { idiv16, imul16, irem16, s16, u16, type u8 } from "../../x86/int.ts";
import { input_wait_release, pointer_position } from "./input.ts";
import { contains, Digit, forget_pointer, pixels_to_columns, poll } from "./picker.ts";
import { map_key } from "./shortcuts.ts";
import { ui_close_top_window, ui_save_background } from "./window.ts";

/** Cells below this width are drawn as a map of the whole world, where two outlines are needed. */
const SMALL_CELL = 8;
const WORLD_W = 540; // pixels: the world map of the chart, 90 cells of 6 pixels
const WHITE = 7;
const FRAME = 0x3820; // in g_frame_gfx
const FRAME_LOOK = 0x407; // gfx_put_mono_core: white, the 0 bits change nothing
const [FRAME_W_COLS, FRAME_H] = [4, 32] as const;

/** Size of the frame in pixels. */
const frame_w = (): s16 => s16(2 * g.map_cursor_cell_w);
const frame_h = (): s16 => s16(2 * g.map_cursor_cell_h);
const cell_x = (cell: s16): s16 => s16(imul16(irem16(cell, g.map_cursor_cols), g.map_cursor_cell_w) + g.map_cursor_left);
const cell_y = (cell: s16): s16 => s16(imul16(idiv16(cell, g.map_cursor_cols), g.map_cursor_cell_h) + g.map_cursor_top);

/**
 * Draws the frame at the current cell; drawing it again takes it away. On the world map it is drawn twice, so that the part that goes out on the
 * right comes in on the left.
 * @addr 0FC4:5A07
 */
export function ui_cellsel_draw_cursor(): void {
    mouse_hide();
    const [x, y] = [cell_x(g.menu_cursor), cell_y(g.menu_cursor)];
    if (g.map_cursor_cell_w < SMALL_CELL) {
        for (const left of [x, s16(x - WORLD_W)]) {
            gfx_xor_rect_outline(left, y, s16(left + frame_w() - 1), s16(y + frame_h() - 1), WHITE);
        }
    } else {
        g.map_cursor_shown ^= 1;
        if (g.map_cursor_shown) {
            const x_col = u16(pixels_to_columns(x));
            ui_save_background(x_col, u16(y), FRAME_W_COLS, FRAME_H);
            gfx_put_mono_far(x_col, u16(y), FRAME_W_COLS, FRAME_H, FRAME_LOOK, mem_get_seg(g.frame_gfx), FRAME);
        } else {
            ui_close_top_window();
        }
    }
    mouse_show();
}

/** Tells the listener, if there is one, which cell the frame is on: they are counted row by row. */
function report_focus(): void {
    if (focusChanged) {
        const cell = g.menu_cursor;
        focusChanged({
            item: cell, count: s16(imul16(g.map_cursor_cols, g.map_cursor_rows)), enabled: true, label: itemLabels.of(cell),
            x: cell_x(cell), y: gameRow(u16(cell_y(cell))), w: frame_w(), h: frame_h(),
        });
    }
}

/**
 * The frame follows the mouse pointer while a button is held: puts the cursor on the cell whose frame has the pointer in its middle.
 * g.pointer_on_button says whether there is one; g.pointer_x and g.pointer_y count cells here.
 * @addr 0FC4:5B47
 */
export function ui_tile_picker_drag(): void {
    const [pointer_x, pointer_y] = pointer_position();
    const cell = (at: s16, start: s16, size: s16): s16 => idiv16(s16(at - start - size), size);
    let x = cell(pointer_x, g.map_cursor_left, g.map_cursor_cell_w);
    const y = cell(pointer_y, g.map_cursor_top, g.map_cursor_cell_h);
    const cols = g.map_cursor_cols;
    const last_column = s16(cols - 1);
    if (g.map_cursor_wraps === 0) {
        x = x === last_column ? cols : x; // half of the frame would be outside
    } else if (x === -1) {
        x = last_column;
    }
    if (x === g.pointer_x && y === g.pointer_y) {
        return;
    }
    g.pointer_x = x;
    g.pointer_y = y;
    const inside = x >= 0 && x < cols && y >= 0 && y < s16(g.map_cursor_rows - 1);
    g.pointer_on_button = inside ? 1 : 0;
    if (inside) {
        g.menu_cursor = s16(imul16(y, cols) + x);
    }
}

/** Moves the frame on the screen from g.menu_prev_cursor to g.menu_cursor. @addr 0FC4:5BF4 */
export function ui_cellsel_move_cursor(): void {
    const to = g.menu_cursor;
    g.menu_cursor = g.menu_prev_cursor;
    ui_cellsel_draw_cursor();
    g.menu_cursor = to;
    ui_cellsel_draw_cursor();
    report_focus();
}

/**
 * Waits for a key or a click on the map; a click outside of it counts as Esc. Each look takes a random number.
 * @addr 0FC4:5C0D
 */
export function ui_picker_release(): u8 {
    forget_pointer();
    let key: u8;
    do {
        key = poll();
        if (g.mouse_pressed !== 0 && key === Key.enter) {
            do {
                g.menu_prev_cursor = g.menu_cursor;
                ui_tile_picker_drag();
                if (g.menu_cursor !== g.menu_prev_cursor) {
                    ui_cellsel_move_cursor();
                }
            } while (mouse_any_button());
        }
    } while (key === 0 || (g.mouse_pressed !== 0 && g.pointer_on_button === 0 && key === Key.enter));
    if (g.mouse_pressed !== 0) {
        const [x, y] = pointer_position();
        const map = { left: g.map_cursor_left, top: g.map_cursor_top, right: g.map_cursor_right, bottom: g.map_cursor_bottom };
        return contains(map, x, y) ? key : Key.esc;
    }
    return key;
}

/** Where the frame goes with this key. It goes around at the edges. `across`: how many columns of the frame must be on the map. */
function destination(key: u8, across: s16): s16 {
    const [cell, cols, rows] = [g.menu_cursor, g.map_cursor_cols, g.map_cursor_rows];
    const last_column = s16(cols - across);
    const last_row = s16(imul16(rows - 2, cols)); // its first cell; these two are the last places for the frame
    switch (key) {
        case Key.right:
        case Digit.right:
            return s16(irem16(cell, cols) < last_column ? cell + 1 : cell - last_column);
        case Key.left:
        case Digit.left:
            return s16(irem16(cell, cols) > 0 ? cell - 1 : cell + last_column);
        case Key.up:
        case Digit.up:
            return s16(cell >= cols ? cell - cols : cell + last_row);
        case Key.down:
        case Digit.down:
            return s16(cell < last_row ? cell + cols : cell - last_row);
        default:
            return cell;
    }
}

/**
 * Lets the player choose a place on a map at pixel x, y: `rows` rows of `columns` cells. Returns the cell under the upper left corner of the
 * frame, counted row by row, or -1 for Esc and 0. `start`: where the frame begins. A negative `cell_w` means that the map goes around the world.
 * @addr 0FC4:5CAB
 */
export function ui_map_cursor(x: s16, y: s16, columns: s16, start: s16, cell_h: s16, cell_w: s16, rows: s16): s16 {
    const wraps = cell_w < 0;
    const across: s16 = wraps ? 1 : 2;
    g.map_cursor_wraps = wraps ? 1 : 0;
    g.map_cursor_left = x;
    g.map_cursor_top = y;
    g.map_cursor_cols = columns;
    g.map_cursor_rows = rows;
    g.map_cursor_cell_w = int_abs(cell_w);
    g.map_cursor_cell_h = cell_h;
    g.map_cursor_right = s16(imul16(g.map_cursor_cell_w, columns) + x);
    g.map_cursor_bottom = s16(imul16(rows, cell_h) + y);
    g.map_cursor_shown = 0;
    input_wait_release();
    gfx_set_clip_rect(x, y, s16(g.map_cursor_right - 1), s16(g.map_cursor_bottom - 1));
    g.menu_prev_cursor = -1;
    g.menu_cursor = start;
    ui_cellsel_draw_cursor();
    report_focus();
    mouse_show();
    let key = ui_picker_release();
    while (key !== Key.esc && key !== Key.zero && key !== Key.enter && !map_key.closes(key)) {
        g.menu_prev_cursor = g.menu_cursor;
        g.menu_cursor = destination(key, across);
        if (g.menu_cursor !== g.menu_prev_cursor) {
            ui_cellsel_move_cursor();
        }
        kbd_flush();
        key = ui_picker_release();
    }
    mouse_hide();
    ui_cellsel_draw_cursor();
    focusChanged?.(undefined);
    gfx_set_clip_rect(0, 0, SCREEN_W - 1, GAME_H - 1);
    return key === Key.enter ? g.menu_cursor : -1;
}
