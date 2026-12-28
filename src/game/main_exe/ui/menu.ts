// Menus with texts, also the one at the mouse pointer, and the question YES / NO.
import { g } from "../../gen/globals.ts";
import { gfx_put_mono_far } from "../../kl/gfx/mono.ts";
import { mouse_set_cursor } from "../../kl/input/mouse.ts";
import { uint_min } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { text_columns, text_puts_nowrap, text_set_pos_centered } from "../../kl/text/console.ts";
import { call_far } from "../../machine/far_call.ts";
import { ds } from "../../machine/mem.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { GAME_H, SCREEN_W } from "../../machine/vga.ts";
import { idiv16, imul16, s16, shl16, u16, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { input_wait_release, pointer_position } from "./input.ts";
import { pick, picker_place, ui_picker_run } from "./picker.ts";
import { pic_draw_graph_record } from "./pictures.ts";
import { ui_open_shadow_window, ui_save_background, ui_window_close, ui_window_open } from "./window.ts";

const ITEM_H = 16;
/** The mouse pointer in menus: its picture in g_frame_gfx. */
export const ARROW_POINTER: u16 = 0x2570;
/** Arrows up, right, down and left: where the hero would walk with a click. */
export const WALKING_POINTERS: readonly u16[] = [0x29F0, 0x28D0, 0x2690, 0x27B0];
const CHECKERBOARD = 0x280; // in g_frame_gfx
const ONLY_ONES = 0x400; // gfx_put_mono_core: the 0 bits change nothing
export const WHITE = 7;

/** Background colour of texts after a menu, until something sets another one; every window does. */
const BACKGROUND_AFTER_MENU = 15;

const YES_NO_PICTURE = 0; // record in GRAPH.DAT
const YES_NO_LEVEL = 2; // g.menu_level
const YES_NO_STEP = 64; // from YES to NO, in pixels
/** The two items of ui_yes_no, for where the cursor begins. */
export const YES = 0, NO = 1;

/** Columns that the widest of the g.menu_count items needs. `items` points to their addresses. @addr 0FC4:3A93 */
export function ui_max_item_width(items: u16): s16 {
    let widest: s16 = 0;
    for (let i = 0; i < g.menu_count; i++) {
        const width = s16(text_columns(ds.rd16(items + 2 * i)));
        widest = width > widest ? width : widest;
    }
    return widest;
}

/** Lays a checkerboard over a menu item that can't be chosen. @addr 0000:6791 */
export function ui_stamp_disabled_item(x_col: u16, y: u16, w_cols: u16, color: u16): void {
    for (let i = 0; i < w_cols; i++) {
        gfx_put_mono_far(u16(x_col + i), y, 1, ITEM_H, color | ONLY_ONES, mem_get_seg(g.frame_gfx), CHECKERBOARD);
    }
}

/** Gives the mouse pointer this picture from g_frame_gfx. */
export function set_pointer(picture: u16): void {
    g.mouse_picture = picture;
    mouse_set_cursor(mem_get_seg(g.frame_gfx), picture);
}

/** Says where item `n` is, in pixels. */
export function set_hit_rect(n: number, left: s16, top: s16, w: number, h: number): void {
    const r = g.menu_hit_rects(u16(n));
    r.left = left;
    r.right = s16(left + w);
    r.top = top;
    r.bottom = s16(top + h);
}

/**
 * Option `click_beside_closes`: says where the window around `count` items is, for a menu where the original has forgotten it. A click there doesn't close the menu; without this, one where an older
 * menu had its window (or an item) wouldn't either, though nothing can be seen there.
 */
export function set_forgotten_window(count: number, left: s16, top: s16, w: number, h: number): void {
    if (opt.click_beside_closes) {
        set_hit_rect(count, left, top, w, h);
    }
}

/**
 * Writes the g.menu_count items of a menu, each centred in `width` columns from g.text_left on, g.menu_line_height rows apart, and says
 * where they are for the cursor. x_col, y: the corner of the menu's window; `items`: address of the list of text addresses.
 * @addr 0FC4:3AC6
 */
export function ui_popup_draw_items(x_col: u16, y: u16, width: u16, items: u16): void {
    set_pointer(ARROW_POINTER);
    const count = g.menu_count;
    const row_of = (n: number): s16 => s16(imul16(g.menu_line_height, n));
    const left = s16(shl16(x_col, 3));
    set_hit_rect(count, left, s16(y), shl16(width + 4, 3), s16(row_of(count) + 32)); // the mouse drags the menu by this
    for (let n = 0; n < count; n++) {
        const text = ds.rd16(items + 2 * n);
        const row = s16(y + 16 + row_of(n));
        text_set_pos_centered(text, s16(g.text_left), width, row);
        text_puts_nowrap(text);
        if (g.menu_disabled_mask & shl16(1, n & 31)) {
            ui_stamp_disabled_item(g.text_left, u16(row), width, WHITE);
        }
        set_hit_rect(n, s16(left + 8), row, shl16(width + 2, 3), ITEM_H);
    }
}

/**
 * A menu in a window that is open already; x_col, y is the window's corner. `items`: address of the list of text addresses, as menu_read_entry
 * makes it. Returns the number of the item, or CANCELLED if `cancellable` isn't 0. Items of g.menu_disabled_mask are grey.
 * @addr 0FC4:4346
 */
export function menu_in_window(x_col: u16, y: u16, count: u8, line_height: u8, items: u16, cancellable: u16): u8 {
    input_wait_release();
    g.menu_count = count;
    g.menu_line_height = line_height;
    g.menu_cursor = 0;
    g.menu_level = 0;
    g.menu_cancellable = cancellable;
    ui_popup_draw_items(x_col, y, u16(ui_max_item_width(items)), items);
    const item = itemLabels.during({ texts: items }, () => pick(1));
    input_wait_release();
    g.menu_disabled_mask = 0;
    g.con_bg = BACKGROUND_AFTER_MENU;
    return item;
}

const MENU_LINE_HEIGHT = 24;

/**
 * Opens a window with a menu at x_col, y and closes it after the choice. Its size follows from the items; `items`: address of the list of
 * text addresses, as menu_read_entry makes it. Returns the number of the item, or CANCELLED if `cancellable` isn't 0. Items of
 * g.menu_disabled_mask are grey.
 * @addr 0FC4:41F1
 */
export function ui_menu(x_col: u16, y: u16, count: u8, items: u16, cancellable: u16): u8 {
    input_wait_release();
    g.menu_count = count;
    g.menu_line_height = ITEM_H;
    g.menu_cursor = 0;
    g.menu_level = 0;
    g.menu_cancellable = cancellable;
    const width = u16(ui_max_item_width(items));
    ui_window_open(x_col, y, u16(width + 4), u16((count + 1) * MENU_LINE_HEIGHT), 0);
    g.text_left = u16(x_col + 2);
    g.text_right = u16(x_col + width + 1);
    g.menu_line_height = MENU_LINE_HEIGHT;
    ui_popup_draw_items(x_col, y, width, items);
    const item = itemLabels.during({ texts: items }, () => pick(1));
    input_wait_release();
    ui_window_close();
    g.menu_disabled_mask = 0;
    g.menu_line_height = ITEM_H;
    g.con_bg = BACKGROUND_AFTER_MENU;
    return item;
}

/**
 * Like ui_menu, but the window stays, and what was under it isn't saved. Duels choose the next move with it; nothing else does. @addr 0FC4:429E
 */
export function menu_list_keep(x_col: u16, y: u16, count: u8, items: u16, cancellable: u16): u8 {
    input_wait_release();
    g.menu_count = count;
    g.menu_cursor = 0;
    g.menu_level = 0;
    g.menu_cancellable = cancellable;
    const width = u16(ui_max_item_width(items));
    ui_open_shadow_window(x_col, y, u16(width + 4), u16((count + 1) * MENU_LINE_HEIGHT), 0);
    g.menu_line_height = MENU_LINE_HEIGHT;
    ui_popup_draw_items(x_col, y, width, items);
    const item = itemLabels.during({ texts: items }, () => pick(1));
    input_wait_release();
    g.menu_disabled_mask = 0;
    g.menu_line_height = ITEM_H;
    g.con_bg = BACKGROUND_AFTER_MENU;
    return item;
}

// ------------------------------------------------------------ a menu at the mouse pointer
const POPUP_LEVEL = 1; // g.menu_level

/**
 * Draws the menu of ui_popup_menu in a window at its place; also when the mouse has dragged it to another one. The items are g.popup_menu_items.
 * @addr 0FC4:3BC0
 */
export function ui_popup_menu_draw(): void {
    const { text_left, text_right } = g;
    const place = picker_place();
    const items = g.popup_menu_items;
    const [x_col, y] = [u16(idiv16(place.x, 8)), u16(place.y)];
    const width = u16(ui_max_item_width(items));
    g.menu_line_height = ITEM_H;
    ui_window_open(x_col, y, u16(width + 4), shl16(g.menu_count + 2, 4), 0);
    ui_popup_draw_items(x_col, y, width, items);
    // The mouse drags the menu by its window, which is behind the items in the list. If it can be cancelled, ui_picker_press_check looks one further.
    const [window, again] = [g.menu_hit_rects(u16(g.menu_count)), g.menu_hit_rects(u16(g.menu_count + 1))];
    [again.left, again.right, again.top, again.bottom] = [window.left, window.right, window.top, window.bottom];
    g.text_left = text_left;
    g.text_right = text_right;
}

/**
 * A menu at the mouse pointer, which the mouse can drag away: the one of battles. (Without a mouse it is in the upper left corner.) `items`: address of the list of text addresses,
 * as menu_read_entry makes it. Returns the number of the item, or CANCELLED if `cancellable` isn't 0. Items of g.menu_disabled_mask are grey. The window is closed after the choice.
 * @addr 0FC4:4419
 */
export function ui_popup_menu(count: u8, items: u16, cancellable: u16): u8 {
    input_wait_release();
    const background = g.con_bg;
    g.menu_count = count;
    g.menu_cursor = 0;
    g.popup_menu_open = 1;
    g.menu_level = POPUP_LEVEL;
    g.menu_cancellable = cancellable;
    g.popup_menu_items = items;

    const width = ui_max_item_width(items);
    const half = shl16(width + 4, 2);
    const [x, y] = pointer_position();
    const place = picker_place();
    place.x_max = s16(shl16(75 - width, 3));
    place.y_max = s16(360 - shl16(count, 4));
    place.x = s16(uint_min(u16(s16(half) < x ? x - half : x), u16(place.x_max)));
    place.y = s16(uint_min(u16(y > 24 ? y - 24 : y), u16(place.y_max)));
    call_far(place.draw);
    const item = itemLabels.during({ texts: items }, () => pick(1));
    input_wait_release();
    ui_window_close();
    g.menu_disabled_mask = 0;
    g.con_bg = background;
    g.popup_menu_open = 0;
    return item;
}

// ------------------------------------------------------------ YES and NO
/** Saves what is under the question YES / NO. @addr 0FC4:3C7A */
export function ui_yesno_save_bg(): void {
    const place = picker_place();
    ui_save_background(u16(idiv16(place.x, 8)), u16(place.y), 18, 56);
}

/** Draws the buttons YES and NO at their place and says where they are for the cursor. @addr 0FC4:3CA6 */
export function ui_yesno_draw(): void {
    const { x, y } = picker_place();
    ui_yesno_save_bg();
    for (let n = 0; n < 2; n++) {
        set_hit_rect(n, s16(x + 16 + n * YES_NO_STEP), s16(y + 22), 48, 20);
    }
    pic_draw_graph_record(shl16(idiv16(x, 8), 3), u16(y), YES_NO_PICTURE);
    set_hit_rect(2, x, y, 144, 16); // the mouse drags it by this
}

/**
 * Asks YES or NO, after the question has been printed. Returns 1 for YES, 0 for NO and for Esc. The buttons appear at the mouse pointer,
 * or below the text if the pointer is in its resting place, the lower right corner. (Without a mouse they are in the upper left
 * corner.) `begins_at`: the item where the cursor is at first, in the original always YES; the buttons appear so that the pointer is on it.
 * @addr 0FC4:4529
 */
export function ui_yes_no(begins_at: typeof YES | typeof NO = YES): s16 {
    input_wait_release();
    g.menu_disabled_mask = 0;
    const background = g.con_bg;
    g.con_bg = WHITE;
    g.menu_count = 2;
    g.menu_level = YES_NO_LEVEL;
    g.menu_cursor = begins_at;
    g.menu_cancellable = 0;

    const place = picker_place();
    let [x, y] = pointer_position();
    if (x === SCREEN_W - 1 && y === GAME_H - 1) {
        x = s16((g.text_right + g.text_left - 10) * 4);
        y = s16(g.text_x === g.text_left ? g.text_y : g.text_y + 24);
    } else {
        const before = s16(40 + begins_at * YES_NO_STEP); // not a table size
        x = x > before ? s16(x - before) : x;
        y = y > 32 ? s16(y - 32) : y;
    }
    place.x = s16(uint_min(u16(x), u16(place.x_max)));
    place.y = s16(uint_min(u16(y), u16(place.y_max)));
    set_pointer(ARROW_POINTER);
    call_far(place.draw);
    const answer = itemLabels.during({ names: ["Yes", "No"] }, () => ui_picker_run(2));
    input_wait_release();
    ui_window_close();
    g.con_bg = background;
    return answer === YES ? 1 : 0;
}
