// The cursor of all menus, grids of buttons and lists (core.md section 4). The items are rectangles on the screen, g.menu_hit_rects;
// g.menu_cursor says which one the cursor is on. It moves with the arrows or 2 4 6 8 of the number pad, and while a mouse button is held
// it follows the pointer.
import { g } from "../../gen/globals.ts";
import type { HitRect, PickerPlace } from "../../gen/types.ts";
import { gfx_draw_rect, gfx_xor_rect_outline } from "../../kl/gfx/line.ts";
import { gfx_put_mono_far } from "../../kl/gfx/mono.ts";
import { kbd_flush, Key } from "../../kl/input/kbd.ts";
import { mouse_any_button, mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { call_far } from "../../machine/far_call.ts";
import { host } from "../../machine/host.ts";
import { focusChanged, itemLabels } from "../../machine/menu_trace.ts";
import { GAME_H, gameRow, SCREEN_W } from "../../machine/vga.ts";
import { idiv16, imul16, irem16, s16, u16, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { command_keys } from "./command_keys.ts";
import { input_get_key_or_click, input_wait_release, let_button_stay, pointer_position } from "./input.ts";
import { menu_memory, type Recalled } from "./menu_memory.ts";
import { closing_key, map_arrow, own_keys, space_key } from "./shortcuts.ts";
import { look_in_picker } from "./looking.ts";
import { wheel_in_picker } from "./wheel.ts";
import { is_on_window, ui_close_top_window, ui_save_background, ui_window_close } from "./window.ts";

/** What a picker returns for Esc, 0 or a right click. */
export const CANCELLED: u8 = 0xFF;

const INVERT = 0x107; // gfx_put_mono_core: XOR with colour 7
const FRAME_COLOR = 4;
/** Keys of the number pad that move the cursor. */
export const Digit = { down: 0x32, left: 0x34, right: 0x36, up: 0x38 } as const;
/** All keys that move the cursor. */
export const MOVES: readonly u8[] = [Key.up, Key.down, Key.left, Key.right, ...Object.values(Digit)];

/** The place of the current menu, if the mouse can drag it around (g.menu_level isn't 0). */
export const picker_place = (): PickerPlace => g.picker_places(u16(g.menu_level - 1));

/** Columns have 8 pixels. */
export const pixels_to_columns = (x: s16): s16 => idiv16(x, 8);
/** A rectangle on the screen. The right and the lower edge are outside. */
export type Area = Pick<HitRect, "left" | "right" | "top" | "bottom">;
/** Is the point in the rectangle? */
export const contains = (r: Area, x: s16, y: s16): boolean => r.left <= x && x < r.right && r.top <= y && y < r.bottom;

/** The space between two items of a menu is 8 pixels, between YES and NO 16; what is farther apart than this has something else between it, e.g. the bar between less and more, or is no menu. */
const MOST_BETWEEN = 16;

/**
 * Of the first `count` items the one at this point, or undefined. Option `click_between_items`: in the space between two items, one above the other or side by side, the nearer one of them.
 * Beside the first and the last item nothing changes, for a click there closes the menu or drags it.
 */
export function item_at(count: s16, x: s16, y: s16): s16 | undefined {
    for (let item: s16 = 0; item < count; item++) {
        if (contains(g.menu_hit_rects(u16(item)), x, y)) {
            return item;
        }
    }
    return opt.click_between_items ? nearer_item(count, (r) => r.left <= x && x < r.right, (r) => [r.top, r.bottom], y)
        ?? nearer_item(count, (r) => r.top <= y && y < r.bottom, (r) => [r.left, r.right], x) : undefined;
}

/** `at` lies between the ends of two items in a line, those that `in_line` accepts: the nearer one of them, if they are close together. `ends`: where an item begins and ends on that line. */
function nearer_item(count: s16, in_line: (r: Area) => boolean, ends: (r: Area) => readonly [begin: s16, end: s16], at: s16): s16 | undefined {
    let before: { readonly item: s16; readonly end: s16 } | undefined, behind: { readonly item: s16; readonly begin: s16 } | undefined;
    for (let item: s16 = 0; item < count; item++) {
        const r = g.menu_hit_rects(u16(item));
        if (!in_line(r)) {
            continue;
        }
        const [begin, end] = ends(r);
        if (end <= at && (!before || end > before.end)) {
            before = { item, end };
        } else if (begin > at && (!behind || begin < behind.begin)) {
            behind = { item, begin };
        }
    }
    if (!before || !behind || s16(behind.begin - before.end) > MOST_BETWEEN) {
        return undefined;
    }
    return s16(at - before.end) < s16(behind.begin - 1 - at) ? before.item : behind.item;
}

/**
 * Draws the cursor on the current item (`restore` = 0): the item in inverted colours, or with g.menu_box_cursor a green frame around it. An
 * inverted item becomes normal when it is drawn again; a frame goes away with `restore` = 1. So `ui_picker_draw_cursor(g.menu_box_cursor)`
 * takes off either kind.
 * @addr 0FC4:34C4
 */
export function ui_picker_draw_cursor(restore: u16): void {
    const r = g.menu_hit_rects(u16(g.menu_cursor));
    mouse_hide();
    if (restore !== 0) {
        ui_close_top_window();
    } else if (g.menu_box_cursor === 0) {
        const look = INVERT | (g.text_draw_op & 0xF000);
        const w_cols = u16(pixels_to_columns(s16(r.right - r.left)));
        gfx_put_mono_far(u16(pixels_to_columns(r.left)), u16(r.top), w_cols, u16(r.bottom - r.top), look, mem_get_seg(g.frame_gfx), 0);
    } else {
        const w_cols = pixels_to_columns(s16(r.right - r.left + 1));
        ui_save_background(u16(pixels_to_columns(r.left) - 1), u16(r.top - 6), u16(w_cols + 2), u16(r.bottom - r.top + 17));
        for (let i = 2; i < 6; i++) {
            gfx_draw_rect(s16(r.left - i), s16(r.top - i), s16(r.right + i), s16(r.bottom + i), FRAME_COLOR);
        }
    }
    mouse_show();
}

/** @unsaved set only while a menu is open, and no snapshot is taken there */
let cursor_shown: ((item: s16) => void) | undefined;

/**
 * `run` shows a menu, and `shown` is told the item each time that the cursor is drawn on one: when the menu begins, and after each move by a key, by the pointer, or by a key of the menu's own.
 * For a picture beside the menu that follows the cursor.
 */
export function watching_cursor<T>(shown: (item: s16) => void, run: () => T): T {
    const before = cursor_shown;
    cursor_shown = shown;
    try {
        return run();
    } finally {
        cursor_shown = before;
    }
}

/** Draws the cursor and tells the listener, if there is one, what it is on; and watching_cursor. */
export function show_cursor(): void {
    ui_picker_draw_cursor(0);
    if (focusChanged) {
        const item = g.menu_cursor;
        const r = g.menu_hit_rects(u16(item));
        const { list } = itemLabels;
        focusChanged({
            item: s16(item + (list?.first ?? 0)), count: list?.total ?? g.menu_count, enabled: !is_disabled(item), label: itemLabels.of(item),
            x: r.left, y: gameRow(r.top), w: r.right - r.left, h: r.bottom - r.top,
        });
    }
    cursor_shown?.(g.menu_cursor);
}

/** Takes the cursor off the screen. */
export function hide_cursor(): void {
    ui_picker_draw_cursor(g.menu_box_cursor);
}

/** Is this item shown in grey? Only the first 16 can be. */
const is_disabled = (item: s16): boolean => item >= 0 && item < 16 && (g.menu_disabled_mask & (1 << item)) !== 0;

/** Moves the cursor on the screen from g.menu_prev_cursor to g.menu_cursor. @addr 0FC4:3640 */
export function menu_move_cursor(): void {
    const to = g.menu_cursor;
    g.menu_cursor = g.menu_prev_cursor;
    hide_cursor();
    g.menu_cursor = to;
    show_cursor();
}

/**
 * Puts the cursor on the item under the mouse pointer (item_at); g.pointer_on_button says whether there is one. Nothing happens if the pointer hasn't
 * moved since the last call.
 * @addr 0FC4:35C0
 */
export function ui_hitbox_under_pointer(): void {
    const [x, y] = pointer_position();
    if (x === g.pointer_x && y === g.pointer_y) {
        return;
    }
    g.pointer_x = x;
    g.pointer_y = y;
    const item = item_at(g.menu_count, x, y);
    g.menu_cursor = item ?? g.menu_cursor;
    g.pointer_on_button = item === undefined ? 0 : 1;
}

/**
 * For menus that can be dragged: if the pointer is on their upper edge (the rectangle behind those of the items), takes the menu off the
 * screen, moves an outline with the mouse until the button is released, and draws the menu there.
 * @addr 0FC4:3D3B
 */
export function ui_picker_drag(): void {
    const place = picker_place();
    if (!contains(g.menu_hit_rects(u16(g.menu_count)), g.pointer_x, g.pointer_y)) {
        return;
    }
    /** Where the pointer holds the menu. */
    const [held_x, held_y] = [s16(g.pointer_x - place.x), s16(g.pointer_y - place.y)];
    mouse_hide();
    ui_window_close();
    mouse_show();

    const [w, h] = [s16(SCREEN_W - place.x_max), s16(GAME_H - place.y_max)];
    let [x, y]: [s16, s16] = [-1, -1]; // no outline yet
    const draw_outline = (): void => {
        mouse_hide();
        gfx_xor_rect_outline(x, y, s16(x + w - 1), s16(y + h - 1), 7);
        mouse_show();
    };
    while (mouse_any_button()) {
        const [to_x, to_y] = pointer_position();
        const new_x = to_x > held_x ? s16(uint_min(u16(to_x - held_x), u16(place.x_max)) & ~7) : 0;
        const new_y = to_y > held_y ? s16(uint_min(u16(to_y - held_y), u16(place.y_max))) : 0;
        if (new_x !== x || new_y !== y) {
            if (x >= 0) {
                draw_outline();
            }
            [x, y] = [new_x, new_y];
            draw_outline();
        }
    }
    if (x >= 0) {
        draw_outline();
    }
    const [to_x, to_y] = pointer_position();
    place.x = s16(uint_min(u16(to_x > held_x ? to_x - held_x : to_x), u16(place.x_max)));
    place.y = s16(uint_min(u16(to_y > held_y ? to_y - held_y : to_y), u16(place.y_max)));
    mouse_hide();
    call_far(place.draw);
    hide_cursor(); // the new picture has no cursor: for inverted colours, this draws it
    mouse_show();
}

/**
 * A mouse button is pressed outside of all items. Returns Esc if that cancels the menu, else 0. `held`: it isn't the first look at the
 * mouse since the button went down, and then nothing happens. On the strip for dragging it lets the player move the menu.
 * @addr 0FC4:3F5A
 */
export function ui_picker_press_check(held: u16): u8 {
    if (held !== 0) {
        return 0;
    }
    let strip = g.menu_count;
    if (g.menu_cancellable !== 0) {
        if (!contains(g.menu_hit_rects(u16(strip)), g.pointer_x, g.pointer_y)) {
            return Key.esc;
        }
        strip = s16(strip + 1); // a popup menu has the strip twice
    }
    if (g.menu_level !== 0 && contains(g.menu_hit_rects(u16(strip)), g.pointer_x, g.pointer_y)) {
        ui_picker_drag();
    }
    return 0;
}

/**
 * Each look at the keyboard takes a random number, so the time the player thinks changes what happens later in the game. A menu can have keys of its own, which move the cursor and choose
 * at once: see own_keys; and the mouse wheel can mean something, see with_wheel_meaning. Option `more_shortcuts`: Space is Enter. Option `look_around`: inside with_looking the player can look around meanwhile.
 */
export function poll(): u8 {
    rand_n(100);
    const key = space_key.translated(closing_key.translated(input_get_key_or_click()));
    if (key === 0) {
        look_in_picker();
    }
    const meaning = key === 0 ? wheel_in_picker() : g.mouse_pressed === 0 ? own_keys.meaning(key) : undefined;
    if (meaning === undefined) {
        return key;
    }
    if (meaning.item !== undefined) {
        g.menu_prev_cursor = g.menu_cursor;
        g.menu_cursor = meaning.item;
        menu_move_cursor();
    }
    return meaning.key;
}

/** Forgets where the pointer was, so that the next ui_hitbox_under_pointer looks. */
export function forget_pointer(): void {
    g.pointer_x = -1;
    g.pointer_y = -1;
}

/** @unsaved where the pointer was the last time that a menu looked for option `hover_selects` */
let hovered: readonly [x: s16, y: s16] = [-1, -1];

/** Option `hover_selects`: after a click the pointer only lies there. So the next menu begins at its first item, also if it has another one under the pointer. */
export function forget_hover(): void {
    if (opt.hover_selects && g.mouse_present !== 0) {
        hovered = pointer_position();
    }
}

/** Option `hover_selects`: if the pointer has moved, the cursor goes to the item under it. One that only lies there doesn't take the cursor back from the arrow keys. */
export function follow_hover(): void {
    if (!opt.hover_selects || g.mouse_present === 0) {
        return;
    }
    const [x, y] = pointer_position();
    if (x === hovered[0] && y === hovered[1]) {
        return;
    }
    hovered = [x, y];
    g.menu_prev_cursor = g.menu_cursor;
    ui_hitbox_under_pointer();
    if (g.menu_cursor !== g.menu_prev_cursor) {
        menu_move_cursor();
    }
}

/** While a mouse button is held, the cursor follows the pointer. `look` is called each time before it moves. */
function follow_pointer(look: () => void): void {
    do {
        g.menu_prev_cursor = g.menu_cursor;
        ui_hitbox_under_pointer();
        look();
        if (g.menu_cursor !== g.menu_prev_cursor) {
            menu_move_cursor();
        }
    } while (mouse_any_button());
    forget_hover();
}

/** Waits for a key, or for a click on an item, which counts as Enter. @addr 0FC4:365E */
export function ui_picker_input(): u8 {
    return key_or_click(false);
}

/** ui_picker_input; with `beside`, a click beside the items is Enter, too, and g.pointer_on_button says that it was one. */
function key_or_click(beside: boolean): u8 {
    forget_pointer();
    for (;;) {
        const key = poll();
        const clicked = g.mouse_pressed !== 0 && key === Key.enter;
        if (clicked) {
            follow_pointer(() => {});
        }
        if (key !== 0 && (beside || !clicked || g.pointer_on_button !== 0)) {
            return key;
        }
        follow_hover();
    }
}

/** Option `click_beside_closes`: what a click beside a menu means: the key of a command button, nothing if another window is there, e.g. "Remaining Cargo" beside the one for a ship, else Esc. */
function meaning_beside(x: s16, y: s16): u8 {
    return command_keys.key_at(x, y) ?? (is_on_window(x, y) ? 0 : Key.esc);
}

// ------------------------------------------------------------ option `hold_less_more`
/** Timer interrupts from the first choice to the second, 0.4 s, and to each further one, 0.1 s. */
const [FIRST_AGAIN, AGAIN] = [117, 29] as const;

/** In the window of `during`, a button that the mouse holds is chosen at once, and again and again while the pointer stays on it. The original chooses once, when the button is released. */
class HeldButton {
    #on = false;
    /** The item that the mouse holds since it was chosen. */
    #item: s16 | undefined;
    /** When it is chosen again, in timer interrupts. */
    #next = 0;

    /** `run` shows such a window. */
    public during<T>(run: () => T): T {
        this.#on = true;
        try {
            return run();
        } finally {
            this.#on = false;
            this.#let_go();
        }
    }

    /** Is such a window open? There a finger on a touch screen holds the left button at once, as in the streets, not the right one after a while. */
    public get is_on(): boolean {
        return this.#on;
    }

    /** The left button is down in ui_picker_input_wait. Enter: the item under the pointer is chosen now. 0: the button has been released. Undefined: it isn't on an item. */
    public press(): u8 | undefined {
        if (this.#item === undefined) {
            forget_pointer();
            g.menu_prev_cursor = g.menu_cursor;
            ui_hitbox_under_pointer();
            if (g.pointer_on_button === 0) {
                return undefined;
            }
            if (g.menu_cursor !== g.menu_prev_cursor) {
                menu_move_cursor();
            }
            this.#item = g.menu_cursor;
            this.#next = host.irq0 + FIRST_AGAIN;
            let_button_stay(true);
            return Key.enter;
        }
        for (;;) {
            if (!mouse_any_button()) {
                this.#let_go();
                return 0;
            }
            const [x, y] = pointer_position();
            if (host.irq0 >= this.#next && item_at(g.menu_count, x, y) === this.#item) {
                this.#next = host.irq0 + AGAIN;
                return Key.enter;
            }
        }
    }

    #let_go(): void {
        this.#item = undefined;
        let_button_stay(false);
    }
}

/** @unsaved no snapshot is taken while such a window is open */
export const held_button = new HeldButton();

/** Option `hold_less_more`: `run` shows a window whose buttons go on choosing while the mouse holds them. */
export const with_held_buttons = <T>(run: () => T): T => (opt.hold_less_more ? held_button.during(run) : run());

// ------------------------------------------------------------ option `click_on_bars`
/** A bar between a button for less and one for more, as Assign Crew, Rations and the settings have them (gfx_fill_short_bar). */
export interface Bar {
    /** Its column and top, as gfx_fill_short_bar gets them: its 50 pixels for the value begin 10 pixels right of the column. */
    readonly x_col: s16;
    readonly y: s16;
    /** The item of its button for less; the one for more is the next. */
    readonly less: u8;
    /** Its value now, from 0 to `most`. */
    readonly value: () => number;
    readonly most: u8;
}

/** Pixels of a short bar's value. */
const BAR_PIXELS = 50;

/** Is the pointer on this bar? Its frame, as high as the buttons beside it. */
const is_on_bar = ({ x_col, y }: Bar, at_x: s16, at_y: s16): boolean => {
    const [left, top] = [s16(imul16(x_col, 8) + 4), s16(y - 4)];
    return left <= at_x && at_x <= s16(left + BAR_PIXELS + 11) && top <= at_y && at_y < s16(top + 16);
};

/** The value that the pointer points at, the nearest one; before the bar 0, behind it the most. */
function value_at({ x_col, most }: Bar, at_x: s16): s16 {
    const pixels = s16(Math.min(Math.max(s16(at_x - s16(imul16(x_col, 8) + 10)), 0), BAR_PIXELS));
    return idiv16(s16(imul16(imul16(pixels, 2), most) + BAR_PIXELS), 2 * BAR_PIXELS);
}

/**
 * In the window of `during`, a mouse button pressed on a bar presses less or more until the value is where the pointer is, again and again while it is held: the picker returns that button each
 * time, and the window does what it always does.
 */
class BarClicks {
    #bars: readonly Bar[] = [];
    /** The bar that the mouse holds since it was pressed there. */
    #held: Bar | undefined;
    /** The value before the last press, and its button: if the value is still the same, that button can't go on. */
    #last: { readonly value: number; readonly button: u8 } | undefined;

    /** `run` shows a window with these bars. */
    public during<T>(bars: readonly Bar[], run: () => T): T {
        this.#bars = bars;
        try {
            return run();
        } finally {
            this.#bars = [];
            this.#let_go();
        }
    }

    /** Is such a window open? There a finger on a touch screen holds the left button at once. */
    public get is_on(): boolean {
        return this.#bars.length > 0;
    }

    /** The left button is down in ui_picker_input_wait. Enter: the cursor is on less or more now, and it is chosen. 0: the button has been released. Undefined: it isn't on a bar. */
    public press(): u8 | undefined {
        if (this.#held === undefined) {
            const [x, y] = pointer_position();
            this.#held = this.#bars.find((bar) => is_on_bar(bar, x, y));
            if (this.#held === undefined) {
                return undefined;
            }
            this.#last = undefined;
            let_button_stay(true);
        }
        const bar = this.#held;
        for (;;) {
            if (!mouse_any_button()) {
                this.#let_go();
                return 0;
            }
            const value = bar.value(), wanted = value_at(bar, pointer_position()[0]);
            const button = u8(bar.less + (wanted > value ? 1 : 0));
            if (wanted !== value && (this.#last?.value !== value || this.#last.button !== button)) {
                this.#last = { value, button };
                g.menu_prev_cursor = g.menu_cursor;
                g.menu_cursor = button;
                if (g.menu_cursor !== g.menu_prev_cursor) {
                    menu_move_cursor();
                }
                return Key.enter;
            }
        }
    }

    #let_go(): void {
        if (this.#held !== undefined) {
            this.#held = undefined;
            let_button_stay(false);
        }
    }
}

/** @unsaved no snapshot is taken while such a window is open */
export const bar_clicks = new BarClicks();

/** Option `click_on_bars`: `run` shows a window with these bars, which take clicks. */
export const with_bars = <T>(bars: () => readonly Bar[], run: () => T): T => (opt.click_on_bars ? bar_clicks.during(bars(), run) : run());

/**
 * Like ui_picker_input, but a click beside the items can cancel a menu or drag it away. In the original only the last look at the mouse before the button is released counts, and only the first one
 * cancels, so a click has to be shorter than a look. Option `click_beside_closes`: it cancels unless the pointer comes to an item before the button is released; on one of the command buttons it's the
 * key of that button, see command_keys. Option `hold_less_more`: see HeldButton. Option `click_on_bars`: see BarClicks.
 * @addr 0FC4:3FDF
 */
export function ui_picker_input_wait(): u8 {
    forget_pointer();
    for (;;) {
        let key = poll();
        const clicked = g.mouse_pressed !== 0 && key === Key.enter;
        const on_bar = clicked && bar_clicks.is_on ? bar_clicks.press() : undefined;
        const holding = on_bar ?? (clicked && held_button.is_on ? held_button.press() : undefined);
        if (holding !== undefined) {
            key = holding;
        } else if (g.mouse_pressed !== 0 && key === Key.enter) {
            let held: u16 = 0, beside: u8 = 0;
            follow_pointer(() => {
                if (g.pointer_on_button !== 0) {
                    key = Key.enter;
                    beside = 0;
                } else {
                    key = ui_picker_press_check(held);
                    beside = key === 0 ? beside : key;
                }
                held = 1;
            });
            if (opt.click_beside_closes) {
                key = key === 0 ? beside : key;
                key = key === Key.esc ? meaning_beside(g.pointer_x, g.pointer_y) : key;
            }
        }
        if (key !== 0) {
            return key;
        }
        follow_hover();
    }
}

/**
 * Where the cursor goes with this key, if the items stand in rows of `columns`. At the ends of a row and of a column it goes to the other
 * end. In a last row that isn't full, right and left would not always find the right item, but the game has no such grid with more than
 * 2 columns.
 */
export function destination(key: u8, columns: u8, step: u8): s16 {
    const [from, count] = [g.menu_cursor, g.menu_count];
    switch (key) {
        case Key.right:
        case Digit.right: {
            const next = s16(from + 1);
            return s16(irem16(next, columns) === 0 || next >= count ? next - columns : from + step);
        }
        case Key.left:
        case Digit.left:
            return s16(irem16(from, columns) !== 0 || from === s16(count - 1) ? from - step : from + columns - 1);
        case Key.up:
        case Digit.up:
            return s16(from >= columns ? from - columns : from + count - columns);
        case Key.down:
        case Digit.down:
            return s16(s16(from + columns) < count ? from + columns : from + columns - count);
        default:
            return from;
    }
}

/**
 * Waits for a key and returns it; if it is an arrow (or 2 4 6 8), moves the cursor. `step`: how far left and right go within a row, 0
 * in a menu with a single column.
 * @addr 0FC4:404F
 */
export function ui_picker_move_cursor(columns: u8, step: u8): u8 {
    const key = ui_picker_input_wait();
    g.menu_prev_cursor = g.menu_cursor;
    g.menu_cursor = destination(key, columns, step);
    if (MOVES.includes(key)) {
        menu_move_cursor();
    }
    kbd_flush();
    return key;
}

/**
 * Lets the player choose one of g.menu_count items, which stand in rows of `columns`. Returns the item, or CANCELLED for Esc and 0: the
 * caller decides whether that is allowed. Enter does nothing on a disabled item. Option `menu_keys`: F1 to F4 can cancel it, too.
 * @addr 0FC4:415A
 */
export function ui_picker_run(columns: u8): u8 {
    mouse_show();
    if (g.menu_count <= g.menu_cursor) {
        g.menu_cursor = 0;
    }
    show_cursor();
    let key: u8;
    do {
        key = ui_picker_move_cursor(columns, columns === 1 ? 0 : 1);
    } while (key === Key.enter ? is_disabled(g.menu_cursor) : key !== Key.esc && key !== Key.zero && !command_keys.leaves(key));
    hide_cursor();
    focusChanged?.(undefined);
    input_wait_release();
    mouse_hide();
    return key === Key.enter ? u8(g.menu_cursor) : CANCELLED;
}

/**
 * ui_picker_run again and again until the player has chosen something, or cancelled if g.menu_cancellable allows it. Option `menus_remember`: the cursor begins where it was chosen the last time
 * (menu_memory.ts), unless `remembers` is false, because the caller has put it somewhere.
 */
export function pick(columns: u8, remembers = true): u8 {
    const recalled = remembers && opt.menus_remember ? recall_picker(columns) : undefined;
    let item: u8;
    do {
        item = ui_picker_run(columns);
    } while (item === CANCELLED && g.menu_cancellable === 0);
    if (recalled && item !== CANCELLED) {
        menu_memory.chose(recalled, { cursor: s16(item) });
    }
    return item;
}

/**
 * Option `menus_remember`: puts the cursor where it was chosen the last time in this picker, or on the next item after it that isn't grey, or on the first one. A picker is the shape of its items
 * and what they say; not where it is, for a menu in a battle comes up at the mouse pointer.
 */
function recall_picker(columns: u8): Recalled {
    const first = g.menu_hit_rects(0);
    let menu = `${g.menu_level} ${columns} ${g.menu_count}`;
    for (let item: s16 = 0; item < g.menu_count; item++) {
        const r = g.menu_hit_rects(u16(item));
        menu += `|${r.left - first.left} ${r.top - first.top} ${r.right - r.left} ${r.bottom - r.top} ${itemLabels.of(item)?.text ?? ""}`;
    }
    const recalled = menu_memory.recall(menu);
    if (recalled.place) {
        let cursor = recalled.place.cursor;
        while (cursor < g.menu_count && is_disabled(cursor)) {
            cursor++;
        }
        g.menu_cursor = cursor < g.menu_count ? cursor : 0;
    }
    return recalled;
}

/** Flags of ui_grid_picker. */
export const Grid = {
    /** Esc, 0 and the right mouse button are allowed; the picker returns CANCELLED then. */
    cancellable: 1,
    /** The cursor starts where g.menu_cursor says, not at the first item. */
    keep_cursor: 2,
    /** The cursor is a green frame. */
    box: 0x80,
} as const;

/**
 * Lets the player choose one of `count` things that are on the screen already, e.g. buttons. The caller has set g.menu_hit_rects. `flags`:
 * see Grid. For screen readers, say what the things are called: `itemLabels.during({ names: ["Load", "Save"] }, () => ui_grid_picker(...))`. Option `menus_remember`: see pick.
 * @addr 0FC4:43B1
 */
export function ui_grid_picker(count: u8, columns: u8, flags: u8): u8 {
    input_wait_release();
    g.menu_count = count;
    if ((flags & Grid.keep_cursor) === 0) {
        g.menu_cursor = 0;
    }
    g.menu_level = 0;
    g.menu_cancellable = flags & Grid.cancellable;
    if (flags & Grid.box) {
        g.menu_box_cursor = 1;
    }
    const item = pick(columns, (flags & Grid.keep_cursor) === 0);
    input_wait_release();
    g.menu_disabled_mask = 0;
    g.menu_box_cursor = 0;
    return item;
}

// ------------------------------------------------------------ places on a picture, for going ashore
/** Where an arrow points: right, down. */
const ARROWS: Readonly<Record<number, readonly [number, number]>> = {
    [Key.up]: [0, -1], [Key.down]: [0, 1], [Key.left]: [-1, 0], [Key.right]: [1, 0],
};

/**
 * Where the cursor goes with this key: 4 is the item before, 6 the one behind, and they go around. Option `arrow_keys_steer`: an arrow goes to that one of the two that
 * lies in its direction, if there is one.
 */
function beside_cursor(key: u8): s16 {
    const [here, last] = [g.menu_cursor, s16(g.menu_count - 1)];
    const before = here < 1 ? last : s16(here - 1);
    const behind = here < last ? s16(here + 1) : 0;
    if (key === Digit.left) {
        return before;
    }
    if (key === Digit.right) {
        return behind;
    }
    const arrow = opt.arrow_keys_steer ? ARROWS[key] : undefined;
    if (!arrow) {
        return here;
    }
    const from = g.menu_hit_rects(u16(here));
    const way = (item: s16): number => {
        const to = g.menu_hit_rects(u16(item));
        return (to.left - from.left) * arrow[0] + (to.top - from.top) * arrow[1];
    };
    const nearer = way(before) > way(behind) ? before : behind;
    return way(nearer) > 0 ? nearer : here;
}

/**
 * Waits for a key and returns it; 4 and 6 move the cursor, see beside_cursor. A click beside the items was meant to be CANCELLED, but ui_picker_input never returns for one. With option
 * `click_beside_closes` it's Esc. Option `more_shortcuts`: W, A, S and D are arrows.
 * @addr 0FC4:383C
 */
export function ui_rect_selector_input(): u8 {
    let key = opt.click_beside_closes ? key_or_click(true) : ui_picker_input();
    if (key === Key.enter && g.mouse_pressed !== 0 && g.pointer_on_button === 0) {
        key = opt.click_beside_closes ? Key.esc : CANCELLED;
    }
    const to = beside_cursor(map_arrow(key));
    g.menu_prev_cursor = g.menu_cursor;
    g.menu_cursor = to;
    if (key === Digit.left || key === Digit.right || to !== g.menu_prev_cursor) {
        menu_move_cursor();
    }
    kbd_flush();
    return key;
}

/**
 * Lets the player choose one of the g.menu_count rectangles in g.menu_hit_rects, with 4 and 6. The cursor begins at g.menu_cursor, so where the last menu left it. Returns the
 * item, or CANCELLED for Esc and 0. @addr 0FC4:38BD
 */
export function ui_rect_selector(): u8 {
    mouse_show();
    if (g.menu_count <= g.menu_cursor) {
        g.menu_cursor = 0;
    }
    show_cursor();
    let key: u8;
    do {
        key = ui_rect_selector_input();
    } while (key !== Key.enter && key !== Key.esc && key !== Key.zero);
    hide_cursor();
    focusChanged?.(undefined);
    input_wait_release();
    mouse_hide();
    return key === Key.enter ? u8(g.menu_cursor) : CANCELLED;
}
