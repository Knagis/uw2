// List windows: ships, goods, mates, items ... with a scroll bar if not all fit (core.md section 4). The entries are in g.list_result; what a
// row says is in list_rows.ts. Each kind of list has its own window, which the mouse can drag by the title; it stays there, and it opens again
// at the rows that were last seen.
//
// Up and Down (8, 2) go by a row, Left and Right (4, 6) by a window. At the end of the list nothing happens; it doesn't go around.
import { G, g } from "../../gen/globals.ts";
import type { ListWindow } from "../../gen/types.ts";
import { gfx_fill_rect, gfx_fill_rect_3planes } from "../../kl/gfx/fill.ts";
import { gfx_xor_rect_outline } from "../../kl/gfx/line.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { kbd_flush, Key } from "../../kl/input/kbd.ts";
import { mouse_any_button, mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { uint_min } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { text_fill_to, text_pen, text_putc, text_puts, text_set_pos, text_set_pos_centered } from "../../kl/text/console.ts";
import { ORIGINAL_FONT, text_font } from "../../kl/text/font.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { call_handler } from "../../machine/far_call.ts";
import { host } from "../../machine/host.ts";
import { ds } from "../../machine/mem.ts";
import { focusChanged, itemLabels } from "../../machine/menu_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { type TextShown, textsShownBy } from "../../machine/text_trace.ts";
import { columnX, GAME_H } from "../../machine/vga.ts";
import { idiv16, imul16, s16, shl16, u16, u8 } from "../../x86/int.ts";
import { file_close_colony, file_open_colony } from "../core/colony.ts";
import { menu_read_entry } from "../core/messages.ts";
import { opt } from "../options.ts";
import { input_get_key_or_click, pointer_position } from "./input.ts";
import { set_hit_rect } from "./menu.ts";
import { type Area, contains, Digit, follow_hover, forget_hover, forget_pointer, hide_cursor, item_at, menu_move_cursor, pixels_to_columns, poll, show_cursor, ui_hitbox_under_pointer, ui_picker_draw_cursor } from "./picker.ts";
import { type OwnMeaning, own_keys } from "./shortcuts.ts";
import { type Glide, glide_after, Hand } from "./list_pull.ts";
import { menu_memory, type Recalled } from "./menu_memory.ts";
import { with_wheel_meaning } from "./wheel.ts";
import { is_on_window, ui_save_background, ui_window_close } from "./window.ts";

/** The kinds of lists: what the entries of g.list_result are, and what a row says. The titles are in the order of menu 47. */
export const List = {
    /** Places of ships: the ship's name. */
    ship: 0,
    /** Goods: name and a number, e.g. the price, which stands in g.list_result(LIST_GOODS_NUMBERS + goods). */
    goods: 1,
    /** Places of ships: the ship's name, in a window further down. */
    ship_below: 2,
    /** Persons: first and last name. Title "Enemy Fleet". */
    enemy_fleet: 3,
    /** Places of ships: name and how much more the ship can load. */
    ship_room: 4,
    /** Ports: the name. */
    port: 5,
    /** Persons: first and last name. Title "Mate". */
    person: 6,
    /** Places 0 to 9: the ship's name, sailors and bunks. */
    ship_sailors: 7,
    /** Kinds of goods in the Market. */
    goods_category: 8,
    /** Persons: first name and post; captains in orange with the name of their ship. Title "Mate". */
    mate: 9,
    /** Places of ships: the ship's name, red if there is something to repair. */
    ship_repair: 10,
    /** Places 0 to 9: the ship's name, barrels of water and how many fit. */
    ship_water: 11,
    /** Persons: first and last name. Title "Commodore". */
    commodore: 12,
    /** Items, with a star in front of those that are worn. */
    item: 13,
    /** Models of ships, as ship IDs of the templates. */
    ship_model: 14,
    /** Wood for the hull. */
    hull: 15,
    figurehead: 16,
    gun: 17,
    discovery: 18,
    /** Plain numbers. The game never uses it: the title "Fleet Number" is wider than the window, and that isn't ported exactly. */
    number: 19,
    /** Parts of the world, 0 to 7. */
    region: 20,
} as const;

/** What ui_list_window does at the end; add them to the kind of the list. */
export const ListFlag = {
    /** Takes the window away. Without it the window stays, and the caller closes it with ui_window_close. */
    close: 0x80,
    /** Returns the entry of g.list_result instead of its number. The game never uses it. */
    entry: 0x40,
} as const;
const KIND = 0x3F;

/** ui_list_window: the player pressed Esc or 0, or clicked beside the window. */
export const NOTHING_CHOSEN: s16 = -1;

const ROW_H = 16;
const ROWS_TOP = 32; // pixels from the top of the window to the first row
const WHITE = 7;
const BLACK = 0;
const SPACE = 0x20;
const TITLES = 47; // entry in MENU.DAT
const [ITEMS_SIZE, TITLES_SIZE] = [52, 0x400] as const;

/** The pieces of the window in g_frame_gfx, 8 x 8 pixels each and the two arrows 16 x 16. */
const Piece = {
    top_left: 0x39A0, top: 0x39C0, top_right: 0x39E0, title_left: 0x3A00, title_right: 0x3A20,
    below_title_left: 0x3A40, horizontal: 0x3A60, below_title_right: 0x3A80,
    inner_top_left: 0x3AA0, inner_top: 0x3AC0, inner_top_right: 0x3AE0, inner_right: 0x3B00,
    bottom_left: 0x3B20, bottom_right: 0x3B40, bar_left: 0x3B60, bar_right: 0x3B80, arrow_up: 0x3BA0, arrow_down: 0x3C20,
} as const;

/** The window of the current list. */
const current = (): ListWindow => g.list_windows(g.list_type);
/** Its size in pixels. */
const window_h = (list: ListWindow): s16 => s16(shl16(list.rows, 4) + 40);

/** Draws the mark in the scroll bar, black above and below it. If all rows fit, the mark fills the bar. @addr 0FC4:4BC5 */
export function ui_list_draw_scroll_thumb(): void {
    mouse_hide();
    const free = s16(g.list_bar_h - g.list_thumb_h);
    g.list_thumb_y = g.list_first_max > 0 ? idiv16(s16(imul16(current().first_row, free)), g.list_first_max) : 0;
    const [x, top, y, h] = [g.list_bar_x, g.list_bar_y, g.list_thumb_y, g.list_thumb_h];
    const fill = (from: s16, to: s16, color: u16): void => {
        gfx_fill_rect_3planes(s16(x + 5), s16(top + from), s16(x + 10), s16(top + to - 1), color);
    };
    if (y !== 0) {
        fill(0, y, BLACK);
    }
    const below = s16(y + h);
    fill(y, below, WHITE);
    if (below < g.list_bar_h) {
        fill(below, g.list_bar_h, BLACK);
    }
    mouse_show();
}

/** Writes one entry of the list where the cursor is, and blanks out the rest of the row. */
function write_row(entry: s16, text_cols: s16): void {
    const start = text_pen.x;
    const columns = call_handler<s16>(g.list_row_formats(g.list_type), entry);
    if (text_font === ORIGINAL_FONT) {
        for (let n = u16(text_cols - columns); n !== 0; n--) { // a row that is too long would take 65,535 spaces, but there is none
            text_putc(SPACE);
        }
    } else {
        text_fill_to(start + columnX(text_cols), G.str_space);
    }
}

/** Writes the rows that are in the window now. The cursor must be on the screen; it is afterwards too. @addr 0FC4:4C76 */
export function ui_list_draw_rows(): void {
    hide_cursor();
    mouse_hide();
    const list = current();
    const first = list.first_row;
    const rows: TextShown[][] = [];
    for (let i = 0; i < list.rows && first + i < g.list_row_count; i++) {
        text_set_pos(s16(list.x_col + 1), s16(list.y + ROWS_TOP + i * ROW_H));
        const write = (): void => write_row(g.list_result(u16(first + i)), list.text_cols);
        if (focusChanged) {
            rows.push(textsShownBy(write));
        } else {
            write();
        }
    }
    itemLabels.list = { first, total: g.list_row_count, rows };
    mouse_show();
    show_cursor();
}

/** Opens the window of the current list with its title; what is below goes on the window stack. The rows are still empty. @addr 0FC4:4D2C */
export function ui_list_window_draw(): void {
    const list = current();
    const { x_col, y, rows } = list;
    const w_cols = s16(list.text_cols + 4);
    const h = window_h(list);
    ui_save_background(u16(x_col), u16(y), u16(w_cols), u16(h));
    g.text_left = u16(x_col + 1);
    g.text_right = u16(x_col + w_cols);

    g.list_bar_h = s16(h - 58);
    g.list_thumb_h = g.list_row_count <= rows ? g.list_bar_h : idiv16(s16(imul16(rows, g.list_bar_h)), g.list_row_count) || 1;
    g.list_first_max = Math.max(s16(g.list_row_count - rows), 0) as s16;
    /** Columns from the left edge to the scroll bar, which is 2 columns wide. */
    const bar = s16(w_cols - 2);
    g.list_bar_x = s16(shl16(x_col + bar, 3));
    g.list_bar_y = s16(y + 41);

    gfx_fill_rect(u16(x_col), u16(y), u16(w_cols), u16(h), WHITE);
    const put = (col: s16, row: s16, piece: u16, cols: u16 = 1, height: u16 = 8): void => {
        gfx_put_planar_far(u16(x_col + col), u16(y + row), cols, height, 0, piece, mem_get_seg(g.frame_gfx));
    };
    const across = (row: s16, cols: s16, piece: u16): void => {
        for (let i: s16 = 0; i < cols; i++) {
            put(s16(1 + i), row, piece);
        }
    };
    const down = (col: s16, from: s16, to: s16, piece: u16): void => {
        for (let row = from; row < to; row = s16(row + 8)) {
            put(col, row, piece);
        }
    };
    const [last, inner, bottom] = [s16(bar + 1), s16(bar - 1), s16(h - 8)]; // last column, the one left of the scroll bar, last row
    // the title
    put(0, 0, Piece.top_left);
    across(0, bar, Piece.top);
    put(last, 0, Piece.top_right);
    down(0, 8, bottom, Piece.title_left);
    put(last, 8, Piece.title_right);
    put(0, 16, Piece.below_title_left);
    across(16, bar, Piece.horizontal);
    put(last, 16, Piece.below_title_right);
    // the rows
    put(0, 24, Piece.inner_top_left);
    across(24, s16(bar - 2), Piece.inner_top);
    put(inner, 24, Piece.inner_top_right);
    down(inner, 32, bottom, Piece.inner_right);
    put(0, bottom, Piece.bottom_left);
    across(bottom, s16(bar - 2), Piece.horizontal);
    put(inner, bottom, Piece.bottom_right);
    // the scroll bar
    const arrow_down = s16(h - 16);
    down(bar, 40, arrow_down, Piece.bar_left);
    down(last, 40, arrow_down, Piece.bar_right);
    put(bar, 24, Piece.arrow_up, 2, 16);
    put(bar, arrow_down, Piece.arrow_down, 2, 16);

    withBuffer(TITLES_SIZE + ITEMS_SIZE, (texts: u16) => {
        const titles = u16(texts + TITLES_SIZE);
        menu_read_entry(TITLES, titles, texts, TITLES_SIZE);
        const title = ds.rd16(titles + shl16(g.list_type, 1));
        text_set_pos_centered(title, x_col, u16(w_cols), s16(y + 4));
        text_printf(G.fmt_list_title, title);
    });
}

/** Draws the outline that moves with the mouse while a list window is dragged; drawing it again takes it away. @addr 0FC4:523A */
export function ui_list_drag_outline(x_col: s16, y: s16): void {
    mouse_hide();
    const list = current();
    gfx_xor_rect_outline(s16(shl16(x_col, 3)), y, s16(shl16(x_col + list.text_cols + 4, 3) - 1), s16(y + window_h(list) - 1), 15);
    mouse_show();
}

/** Shows the part of the list that its first_row says. */
function redraw(): void {
    ui_list_draw_scroll_thumb();
    ui_list_draw_rows();
}

/** A rectangle for `contains`. The right and the lower edge are outside. */
const area = (left: s16, top: s16, right: s16, bottom: s16): Area => ({ left, top, right, bottom });
/** Left edge of the scroll bar's neighbour on the right: the first pixel outside of the window. */
const window_right = (): s16 => s16(g.list_bar_x + 16);
/** First pixel of a column. */
const column_x = (x_col: s16): s16 => s16(shl16(x_col, 3));

/**
 * A click on the title: an outline moves with the mouse until the button is released, then the window moves there. Returns 0 then, else the key
 * that it got.
 * @addr 0FC4:5283
 */
export function ui_list_drag(key: u16): u8 {
    if (g.mouse_pressed === 0 || key !== Key.enter) {
        return u8(key);
    }
    const list = current();
    const [held_at_x, held_at_y] = pointer_position();
    if (!contains(area(column_x(s16(list.x_col + 2)), list.y, window_right(), s16(list.y + 16)), held_at_x, held_at_y)) {
        return Key.enter;
    }
    let [x, y] = [list.x_col, list.y];
    /** From the pointer to the window's corner, in columns and pixels. */
    const [to_x, to_y] = [s16(x - pixels_to_columns(held_at_x)), s16(y - held_at_y)];
    hide_cursor();
    ui_list_drag_outline(x, y);
    while (input_get_key_or_click() === Key.enter) {
        const [pointer_x, pointer_y] = pointer_position();
        const new_x = Math.min(Math.max(s16(pixels_to_columns(pointer_x) + to_x), 0), 76 - list.text_cols) as s16;
        const new_y = Math.min(Math.max(s16(pointer_y + to_y), 0), GAME_H - window_h(list)) as s16;
        if (new_x !== x || new_y !== y) {
            ui_list_drag_outline(x, y);
            [x, y] = [new_x, new_y];
            ui_list_drag_outline(x, y);
        }
    }
    ui_list_drag_outline(x, y);
    const [moved_x, moved_y] = [s16(x - list.x_col), s16(y - list.y)];
    if (moved_x !== 0 || moved_y !== 0) {
        list.x_col = x;
        list.y = y;
        mouse_hide();
        ui_window_close();
        ui_list_window_draw();
        mouse_show();
        for (let item = 0; item < g.menu_count; item++) {
            const r = g.menu_hit_rects(item);
            set_hit_rect(item, s16(r.left + column_x(moved_x)), s16(r.top + moved_y), s16(r.right - r.left), s16(r.bottom - r.top));
        }
    }
    ui_picker_draw_cursor(0);
    redraw();
    return 0;
}

/** The mouse holds the mark in the scroll bar: the list follows it. `held_at_y`: where the pointer is. */
function drag_thumb(held_at_y: s16): void {
    const list = current();
    const to_thumb = s16(g.list_bar_y - held_at_y + g.list_thumb_y);
    while (input_get_key_or_click() === Key.enter) {
        const [, pointer_y] = pointer_position();
        const free = s16(g.list_bar_h - g.list_thumb_h);
        const thumb_y = Math.min(Math.max(s16(pointer_y + to_thumb), g.list_bar_y), s16(g.list_bar_y + free)) - g.list_bar_y;
        const first = idiv16(s16(imul16(thumb_y, g.list_first_max)), free);
        if (first !== list.first_row) {
            g.list_thumb_y = s16(thumb_y);
            list.first_row = first;
            redraw();
        }
    }
}

/**
 * Where a click in the window means a key: the arrows of the scroll bar Up and Down, the bar above and below its mark Left and Right. Enter
 * for the rows, Esc outside of the window, 0 after the mark has been dragged.
 */
function key_of_click(): u8 {
    const [x, y] = pointer_position();
    const list = current();
    if (!contains(area(column_x(list.x_col), list.y, window_right(), s16(list.y + window_h(list))), x, y)) {
        return opt.click_beside_closes && is_on_window(x, y) ? 0 : Key.esc;
    }
    const from_left = s16(x - g.list_bar_x);
    const on_bar = from_left >= 0;
    const on_track = from_left >= 5 && from_left < 11;
    const [top, bottom] = [g.list_bar_y, s16(g.list_bar_y + g.list_bar_h)];
    const thumb_top = s16(top + g.list_thumb_y);
    const thumb_bottom = s16(thumb_top + g.list_thumb_h);
    if (g.list_first_max >= 1 && on_track && thumb_top <= y && y < thumb_bottom) {
        drag_thumb(y);
        return 0;
    }
    let key: u8 = Key.enter;
    if (on_bar) {
        if (s16(list.y + 24) <= y && y < s16(top - 1)) {
            key = Digit.up;
        } else if (y > bottom) {
            key = Digit.down;
        }
        if (on_track && top <= y && y < thumb_top) {
            key = Digit.left;
        } else if (on_track && thumb_bottom <= y && y < bottom) {
            key = Digit.right;
        }
    }
    return key;
}

/** How many rows a key scrolls. */
function scroll_distance(key: u8, rows: s16): s16 {
    switch (key) {
        case Key.up:
        case Digit.up:
            return -1;
        case Key.down:
        case Digit.down:
            return 1;
        case Key.left:
        case Digit.left:
            return s16(-rows);
        case Key.right:
        case Digit.right:
            return rows;
        default:
            return 0;
    }
}

/**
 * Scrolls the list: by a row for Up and Down, by a window for Left and Right, but not beyond its ends. Enter from a mouse click counts as the
 * key that stands for the place. Returns Enter, Esc, or 0 for everything else.
 * @addr 0FC4:5484
 */
export function ui_list_press_check(key: u16): u8 {
    let what = u8(key);
    const clicked = g.mouse_pressed !== 0 && what === Key.enter;
    if (clicked) {
        what = key_of_click();
        if (what === Key.enter || what === Key.esc || what === 0) {
            return what;
        }
    }
    const list = current();
    const to = Math.max(s16(list.first_row + scroll_distance(what, list.rows)), 0) as s16;
    g.list_scroll_to = to > g.list_first_max ? g.list_first_max : to;
    if (list.first_row !== g.list_scroll_to) {
        list.first_row = g.list_scroll_to;
        redraw();
        if (clicked) {
            host.scrolled();
        }
    }
    return what === Key.enter || what === Key.esc ? what : 0;
}

/** The mouse button is held on the rows: the cursor follows the pointer until it's released. `look` is called each time before that. */
function follow_pointer(look: () => void): void {
    do {
        look();
        g.menu_prev_cursor = g.menu_cursor;
        ui_hitbox_under_pointer();
        if (g.menu_cursor !== g.menu_prev_cursor) {
            menu_move_cursor();
        }
    } while (mouse_any_button());
    forget_hover();
}

/** Option `list_drag`: is this a click on a row of a list that is longer than its window? */
const holds_long_list = (key: u8): boolean =>
    opt.list_drag && g.mouse_pressed !== 0 && key === Key.enter && g.list_first_max > 0 && item_at(g.menu_count, ...pointer_position()) !== undefined;

/** Option `list_drag`: the mouse holds a row. As soon as it pulls, the list goes with it, so that the row stays under the pointer. Returns when the button is released. */
function pull_row(): Hand {
    const list = current();
    const top = s16(list.y + ROWS_TOP);
    /** Rows from the first one in the window to this place, also above and below the window. */
    const row_at = (y: s16): s16 => s16(s16(y - top) >> 4);
    const [, pressed_y] = pointer_position();
    const held = s16(list.first_row + row_at(pressed_y));
    const hand = new Hand(pressed_y);
    follow_pointer(() => {
        const [, y] = pointer_position();
        hand.moves_to(y);
        if (hand.pulls) {
            scroll_to(s16(held - row_at(y)));
        }
    });
    return hand;
}

/** Option `list_drag`: the list goes on after a quick pull. False: not any more, because it has become slow, is at its end, or something else has scrolled it. */
function glides_on(glide: Glide): boolean {
    if (glide.row !== current().first_row) {
        return false;
    }
    scroll_to(glide.goes_to());
    return glide.goes_on && glide.row === current().first_row;
}

/**
 * Waits for a key or a click in the list. While a mouse button is held, the cursor follows the pointer. Each look takes a random number, as in
 * all menus. Option `list_drag`: a list that is longer than its window goes with the pointer, and then the click chooses nothing; nor does one that only stops a list that goes on by itself.
 * @addr 0FC4:5758
 */
export function ui_list_get_key(): u8 {
    let glide: Glide | undefined;
    forget_pointer();
    for (;;) {
        let key = poll();
        if (key === 0) {
            follow_hover();
            glide = glide && glides_on(glide) ? glide : undefined;
        }
        if (g.mouse_pressed === 0) {
            if (key !== 0) {
                return key;
            }
            continue;
        }
        if (holds_long_list(key)) {
            const stops = glide !== undefined, hand = pull_row();
            glide = glide_after(hand, current().first_row);
            if (!hand.pulls && !stops && g.pointer_on_button !== 0) {
                return key;
            }
            continue;
        }
        key = ui_list_press_check(ui_list_drag(key));
        if (g.mouse_pressed !== 0 && key === Key.enter) {
            follow_pointer(() => {});
        }
        if (key !== 0 && (g.mouse_pressed === 0 || g.pointer_on_button !== 0 || key !== Key.enter)) {
            return key;
        }
    }
}

/**
 * Lets the player choose a row of the list that is on the screen. Returns its number in the whole list, or NOTHING_CHOSEN.
 * @addr 0FC4:57DA
 */
export function ui_list_select_loop(): s16 {
    const list = current();
    ui_list_draw_scroll_thumb();
    g.con_bg = WHITE;
    ui_picker_draw_cursor(0);
    ui_list_draw_rows();
    mouse_show();
    let key: u8;
    do {
        key = ui_list_get_key();
        g.menu_prev_cursor = g.menu_cursor;
        let scroll = false;
        // a window further; from the last or the first one only the cursor moves
        if (key === Key.right || key === Digit.right) {
            scroll = list.first_row !== g.list_first_max;
            key = scroll ? key : Digit.down;
        } else if (key === Key.left || key === Digit.left) {
            scroll = list.first_row !== 0;
            key = scroll ? key : Digit.up;
        } else if (key === Key.zero) {
            key = Key.esc;
        }
        if (key === Key.up || key === Digit.up) {
            if (g.menu_cursor === 0) {
                scroll = true;
            } else {
                g.menu_cursor = s16(g.menu_cursor - 1);
            }
        } else if (key === Key.down || key === Digit.down) {
            if (s16(g.menu_count - g.menu_cursor) === 1) {
                scroll = true;
            } else {
                g.menu_cursor = s16(g.menu_cursor + 1);
            }
        }
        if (g.menu_cursor !== g.menu_prev_cursor) {
            menu_move_cursor();
        }
        if (scroll && g.mouse_pressed === 0) {
            key = ui_list_press_check(ui_list_drag(key));
        }
        kbd_flush();
    } while (key !== Key.esc && !(key === Key.enter && (g.pointer_on_button !== 0 || g.mouse_pressed === 0)));
    hide_cursor();
    focusChanged?.(undefined);
    mouse_hide();
    if (key === Key.esc) {
        return NOTHING_CHOSEN;
    }
    text_puts(G.str_list_end);
    return s16(list.first_row + g.menu_cursor);
}

/**
 * Shows the first `count` entries of g.list_result in a list window and lets the player choose one. `kind`: one of List, with ListFlag.close to
 * take the window away afterwards. Returns the number of the entry, or NOTHING_CHOSEN. In most cases choose_from_list is easier.
 *
 * With `count` = 0 the window is empty, but a cursor is there, where the last menu had its first item, and Enter returns 0: the caller has to
 * check that there is something to choose from. Options `mouse_wheel` and `list_drag`: the wheel scrolls it, and so does the pointer that pulls it. Option `menus_remember`: the list is scrolled as it was when the player chose the last time, with
 * the cursor there (menu_memory.ts).
 * @addr 0FC4:5904
 */
export function ui_list_window(kind: u16, count: u16): s16 {
    const total = s16(count);
    g.list_row_count = total;
    g.menu_cursor = 0;
    g.list_type = kind & (0xFF00 | KIND);
    if (g.list_type === List.discovery) {
        file_open_colony();
    }
    mouse_hide();
    ui_list_window_draw();
    mouse_show();

    const list = current();
    g.menu_count = s16(uint_min(u16(list.rows), count));
    if (s16(list.first_row + g.menu_count) > total) {
        list.first_row = s16(total - g.menu_count);
    }
    for (let row: s16 = 0; row < g.menu_count; row++) {
        set_hit_rect(row, column_x(s16(list.x_col + 1)), s16(list.y + ROWS_TOP + shl16(row, 4)), shl16(list.text_cols, 3), ROW_H);
    }
    const recalled = opt.menus_remember ? recall_list(list, total) : undefined;
    const select = opt.mouse_wheel ? (): s16 => with_wheel_meaning(scroll_a_row, ui_list_select_loop) : ui_list_select_loop;
    let chosen = itemLabels.during({ list: { first: 0, total, rows: [] } }, select);
    if (recalled && chosen !== NOTHING_CHOSEN) {
        menu_memory.chose(recalled, { cursor: g.menu_cursor, first: list.first_row });
    }
    if (kind & ListFlag.close) {
        mouse_hide();
        ui_window_close();
        mouse_show();
    }
    if (kind & ListFlag.entry && chosen !== NOTHING_CHOSEN) {
        chosen = g.list_result(u16(chosen));
    }
    if (g.list_type === List.discovery) {
        file_close_colony();
    }
    return chosen;
}

const SMALL_LETTER = 0x20; // the bit that a small letter has more than the capital one
const [A, Z] = [0x41, 0x5A]; // not a table size
/** A letter as a capital one; 0 for any other key. */
function capital_letter(key: u8): u8 {
    const capital = u8(key & ~SMALL_LETTER);
    return capital >= A && capital <= Z ? capital : 0;
}

/** Option `menus_remember`: scrolls the list as it was when the player chose the last time in it, and puts the cursor there. A list is its kind and its entries. */
function recall_list(list: ListWindow, total: s16): Recalled {
    let menu = `list ${g.list_type}`;
    for (let row = 0; row < total; row++) {
        menu += ` ${g.list_result(u16(row))}`;
    }
    const recalled = menu_memory.recall(menu);
    if (recalled.place) {
        list.first_row = Math.min(recalled.place.first ?? 0, g.list_first_max) as s16;
        g.menu_cursor = Math.max(Math.min(recalled.place.cursor, g.menu_count - 1), 0) as s16;
    }
    return recalled;
}

/** For options: scrolls the list so that this row is the first one in the window, as far as it can; the cursor stays in its place in the window. */
function scroll_to(row: s16): void {
    const list = current();
    const to = Math.min(Math.max(row, 0), g.list_first_max) as s16;
    if (to !== list.first_row) {
        list.first_row = g.list_scroll_to = to;
        redraw();
    }
}

/** Option `mouse_wheel`: a notch scrolls the list by a row. */
function scroll_a_row(down: boolean): OwnMeaning {
    scroll_to(s16(current().first_row + (down ? 1 : -1)));
    return { key: 0 };
}

/** Scrolls the list so far that this row of the whole list is in the window, at its top if it can be. */
function scroll_to_row(row: s16): void {
    const list = current();
    if (row >= list.first_row && row < s16(list.first_row + g.menu_count)) {
        return;
    }
    list.first_row = row > g.list_first_max ? g.list_first_max : row;
    redraw();
}

/**
 * `run` shows a list in which a letter moves the cursor to the first entry that begins with it, or, if the cursor is on such an entry, to the next one; after the last to the first
 * again. The list scrolls there. A letter that no entry begins with does nothing. `initial`: the first letter of an entry of g.list_result, as a capital one. Option `auto_sail_by_name`.
 */
export function with_initials<T>(initial: (entry: s16) => u8, run: () => T): T {
    return own_keys.during((key) => {
        const letter = capital_letter(key);
        if (letter === 0) {
            return undefined;
        }
        const total = g.list_row_count;
        const begins = (row: s16): boolean => initial(g.list_result(u16(row))) === letter;
        const at = s16(current().first_row + g.menu_cursor);
        const from = begins(at) ? s16(at + 1) : 0;
        for (let i = 0; i < total; i++) {
            let row = s16(from + i);
            if (row >= total) {
                row = s16(row - total);
            }
            if (begins(row)) {
                scroll_to_row(row);
                return { item: s16(row - current().first_row), key: 0 };
            }
        }
        return { key: 0 };
    }, run);
}

/**
 * Lets the player choose one of the first `count` entries of g.list_result in a window that goes away afterwards. Returns the entry itself: a
 * ship's place, a person, an item ... Undefined: Esc.
 */
export function choose_from_list(kind: u16, count: u16): s16 | undefined {
    const row = ui_list_window(u16(kind | ListFlag.close), count);
    return row === NOTHING_CHOSEN ? undefined : g.list_result(u16(row));
}
