// The keyboard on the screen for typing a name: of the hero, a ship or a port (core.md section 4). It works with the mouse and with the
// real keyboard, which moves the cursor to the letter typed; with option `name_keys_move` also with the arrows, and so with a gamepad.
import { G, g } from "../../gen/globals.ts";
import type { Ship } from "../../gen/types.ts";
import { gfx_glyph_opaque } from "../../kl/gfx/mono.ts";
import { vga_rect_addr } from "../../kl/gfx/registers.ts";
import { Key } from "../../kl/input/kbd.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { uint_max, uint_min } from "../../kl/math.ts";
import { str_copy } from "../../kl/str.ts";
import { text_puts, text_set_margins, text_set_pos } from "../../kl/text/console.ts";
import { font_embolden, font_get_ascii_glyph, GLYPH_H } from "../../kl/text/font.ts";
import { traceAsOne } from "../../machine/gfx_trace.ts";
import { host } from "../../machine/host.ts";
import { ds } from "../../machine/mem.ts";
import { focusChanged, itemLabels } from "../../machine/menu_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { textShown } from "../../machine/text_trace.ts";
import { columnX, gameRow, Op } from "../../machine/vga.ts";
import { irem16, s16, shl16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { menu_load } from "../core/messages.ts";
import { person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { input_wait_release } from "./input.ts";
import { menu_move_cursor, show_cursor, ui_picker_input } from "./picker.ts";
import { space_key } from "./shortcuts.ts";
import { ui_save_background, ui_window_close, ui_window_open } from "./window.ts";

/** The first four keys; the others are 0-9, A-Z and a-z. */
const Item = { esc: 0, enter: 1, del: 2, space: 3, digits: 4, capitals: 14, small: 40 } as const;
const KEYS = 66;
const IN_A_ROW = 12;

const DIGIT_0 = 0x30;
const CAPITAL_A = 0x41;
const SMALL_A = 0x61;
const SPACE = 0x20;
const BACKSPACE = 0x08;

/** The letter on a key from `digits` on. */
const letter_of = (item: s16): u8 =>
    u8(item < Item.capitals ? item - Item.digits + DIGIT_0 : item < Item.small ? item - Item.capitals + CAPITAL_A : item - Item.small + SMALL_A);

/** For screen readers. */
const KEY_NAMES: readonly string[] =
    ["Esc", "Enter", "Del", "Space", ...Array.from({ length: KEYS - Item.digits }, (_, i) => String.fromCharCode(letter_of(s16(Item.digits + i))))];

/** What name_entry returns. */
export const Named = { done: 1, esc: 2, empty: 3 } as const;

/** Texts in MENU.DAT: the line with Esc, Enter, Del, Space, and the six rows of letters. */
const MENU_TITLE = 31;
const MENU_ROWS = 32;

/**
 * Writes what is on the keys. The rows are ready-made texts with a space between the letters, so a key is 16 pixels wide: this fits the
 * original font only.
 * @addr 2DFF:2B6A
 */
export function name_entry_draw_labels(): void {
    withBuffer(0x200, (items: u16) => withBuffer(0x100, (text: u16) => {
        text_puts(G.str_name_title_color);
        menu_load(MENU_TITLE, items, text);
        text_set_pos(2, 16);
        text_puts(ds.rd16(items));
        text_puts(G.str_name_keys_color);
        menu_load(MENU_ROWS, items, text);
        for (let row = 0; row < 6; row++) {
            text_set_pos(2, s16(shl16(row + 3, 4)));
            text_puts(ds.rd16(items + 2 * row));
        }
    }));
}

/** Says where the keys are, for the cursor and the mouse. It draws nothing. @addr 2DFF:2BE5 */
export function name_entry_draw_keyboard(): void {
    for (let item = 0; item < KEYS; item++) {
        const r = g.menu_hit_rects(item);
        if (item < Item.digits) {
            r.left = s16(16 + 48 * item);
            r.right = s16(r.left + 40);
            r.top = 16;
        } else {
            const n = u16(item - Item.digits);
            r.left = s16(16 + shl16(irem16(n, IN_A_ROW), 4));
            r.right = s16(r.left + 8);
            r.top = s16(48 + shl16(udiv16(n, IN_A_ROW), 4));
        }
        r.bottom = s16(r.top + 16);
    }
    g.menu_count = KEYS;
}

/** Draws one letter, in bold. @addr 2DFF:2C62 */
export function name_entry_draw_glyph(x_col: u16, y: u16, ch: u16, color: u16, background: u16): void {
    textShown?.({ text: String.fromCharCode(ch), source: undefined, args: [], x: columnX(x_col), y: gameRow(y) });
    withBuffer(GLYPH_H, (rows: u16) => {
        font_get_ascii_glyph(ch, rows);
        font_embolden(rows);
        mouse_hide();
        if (vga_rect_addr(x_col, y, 1, GLYPH_H)) {
            traceAsOne(() => ({
                kind: "glyph", x: columnX(x_col), y: gameRow(y), w: 8, h: GLYPH_H, code: ch, color: u8(color & 15), background: u8(background & 15),
                op: Op.copy, bold: true, shadow: false,
            }), () => gfx_glyph_opaque(x_col, y, 1, GLYPH_H, u16(shl16(background, 8) + color), rows));
        }
        mouse_show();
    });
}

/**
 * Draws the line under the name, with another colour where the next letter goes. It's made of `_`, which only show below the name: what is
 * above is saved and put back. Always returns 1.
 * @addr 2DFF:2CB0
 */
export function name_entry_draw_field(): s16 {
    mouse_hide();
    text_puts(G.str_name_background);
    const [x, y] = [g.name_entry_x, g.name_entry_y];
    for (let i = 0; i < g.name_entry_max; i++) {
        ui_save_background(u16(x + i), u16(y), 1, 16);
        text_set_margins(u16(x), u16(x + 16));
        text_set_pos(s16(x + i), s16(y + 8));
        text_puts(i === g.name_entry_len ? G.str_name_cursor : G.str_name_line);
        ui_window_close();
    }
    mouse_show();
    return 1;
}

/** Puts a letter at the end of the name, if there is room. @addr 2DFF:2D21 */
export function name_entry_add_char(ch: u8): void {
    const at = g.name_entry_len;
    if (at >= g.name_entry_max) {
        return;
    }
    name_entry_draw_glyph(u16(g.name_entry_x + at), u16(g.name_entry_y), ch, 0, 7);
    ds.wr8(G.name_entry_buf + at, ch);
    ds.wr8(G.name_entry_buf + at + 1, 0);
    g.name_entry_len = s16(at + 1);
    name_entry_draw_field();
    input_wait_release();
}

/** Does what the key under the cursor is for. Returns 1 for Enter, 2 for Esc, else 0. @addr 2DFF:2D6D */
export function name_entry_key(): u8 {
    const item = g.menu_cursor;
    if (item >= Item.digits) {
        name_entry_add_char(letter_of(item));
        return 0;
    }
    if (item === Item.esc) {
        return Named.esc;
    }
    if (item === Item.enter) {
        return Named.done;
    }
    if (item === Item.del && g.name_entry_len > 0) {
        g.name_entry_len = s16(g.name_entry_len - 1);
        name_entry_add_char(SPACE); // draws over the last letter
        g.name_entry_len = s16(g.name_entry_len - 1);
        ds.wr8(G.name_entry_buf + g.name_entry_len, 0);
        name_entry_draw_field();
    } else if (item === Item.space) {
        name_entry_add_char(SPACE);
    }
    input_wait_release();
    return 0;
}

/** The key on the screen for a key of the real keyboard. Undefined: there is none. */
function item_for(key: u8): s16 | undefined {
    const within = (first: u8, count: number, item: s16): s16 | undefined => (key >= first && key < first + count ? s16(key - first + item) : undefined);
    switch (key) {
        case Key.enter:
            return Item.enter;
        case BACKSPACE:
            return Item.del;
        case Key.esc:
            return Item.esc;
        case SPACE:
            return Item.space;
        default:
            return within(DIGIT_0, 10, Item.digits) ?? within(CAPITAL_A, 26, Item.capitals) ?? within(SMALL_A, 26, Item.small);
    }
}

/**
 * Lets the player type a name of at most `max` letters, in the place that ui_name_entry_prompt has prepared. Returns Named.done and writes
 * the name to `buf`, or leaves `buf` as it is: Named.esc, or Named.empty for Enter without a name. Arrow keys do nothing here; with option `name_keys_move` they move the cursor
 * (NameCursor), and the game tells the page that a name is typed (host.typesName).
 * @addr 2DFF:2DEA
 */
export function name_entry(max: u8, buf: u16): u8 {
    name_entry_draw_keyboard();
    ui_window_open(0, 0, 29, 160, 1);
    name_entry_draw_labels();
    g.name_entry_max = max;
    str_copy(G.name_entry_buf, G.str_no_name);
    g.menu_prev_cursor = 0;
    g.menu_cursor = 0;
    const answer = itemLabels.during({ names: KEY_NAMES }, () => {
        show_cursor();
        g.name_entry_len = 0;
        name_entry_draw_field();
        mouse_show();
        return space_key.typing(type_name);
    });
    focusChanged?.(undefined);
    if (answer === Named.done) {
        str_copy(buf, G.name_entry_buf);
    }
    mouse_hide();
    ui_window_close();
    return answer;
}

/** Until Enter or Esc. Option `name_keys_move`: see NameCursor. */
function type_name(): u8 {
    const cursor = new NameCursor();
    for (;;) {
        host.typesName(opt.name_keys_move);
        const key = ui_picker_input();
        g.menu_prev_cursor = g.menu_cursor;
        const clicked = key === Key.enter && g.mouse_pressed !== 0; // the cursor is on that key already
        if (opt.name_keys_move && ARROWS.includes(key)) {
            g.menu_cursor = cursor.move(key);
        } else {
            const under_cursor = clicked || (key === Key.enter && cursor.moved && opt.name_keys_move);
            const item = under_cursor ? g.menu_cursor : item_for(key);
            if (item !== undefined) {
                cursor.moved &&= under_cursor && !clicked;
                g.menu_cursor = item;
                const answer = name_entry_key();
                if (answer !== 0) {
                    host.typesName(false);
                    return answer === Named.done && g.name_entry_len === 0 ? Named.empty : answer;
                }
            }
        }
        if (g.menu_cursor !== g.menu_prev_cursor) {
            menu_move_cursor();
        }
    }
}

// ------------------------------------------------------------ option `name_keys_move`
const ARROWS: readonly u8[] = [Key.up, Key.down, Key.left, Key.right];
/** The rows of keys from the top, by their first key and how many they have: Esc, Enter, Del and Space; then 0-9 A B, C-N, O-Z, a-l, m-x, y z. */
const ROW_FIRST: readonly s16[] = [Item.esc, Item.digits, 16, 28, 40, 52, 64];
const ROW_KEYS: readonly u8[] = [4, IN_A_ROW, IN_A_ROW, IN_A_ROW, IN_A_ROW, IN_A_ROW, 2];
const ROWS = 7;
/** Each of the four keys of the top row is as wide as three letters: these are the columns of the letters below their middles. */
const TOP_WIDTH = 3;
const TOP_MIDDLES: readonly u8[] = [1, 4, 7, 10];

/** The row in which a key is drawn. */
const row_of = (item: s16): u8 => u8(ROW_FIRST.findLastIndex((first) => first <= item));

/** Its column among the 12 of the letters; for a key of the top row the one below its middle. */
const column_of = (item: s16): u8 => (item < Item.digits ? TOP_MIDDLES[item]! : u8(item - ROW_FIRST[row_of(item)]!));

/**
 * Where the arrows take the cursor on the name keyboard, in the rows as they are drawn: Left and Right go round in a row, Up and Down through all rows. Up and Down keep the column in which
 * they began, so that they come back to the same letter through the top row, whose keys are three letters wide, and through the last one, which has only two: there the nearest key.
 */
class NameCursor {
    /** The arrows have moved the cursor, and nothing has been typed or clicked since: Enter presses the key under it. */
    public moved = false;
    /** The key to which the arrows have taken the cursor last, and the column that Up and Down keep. */
    #item: s16 = -1;
    #column: u8 = 0;

    /** The key to which this arrow takes the cursor from g.menu_cursor. */
    public move(arrow: u8): s16 {
        const from = g.menu_cursor;
        if (from !== this.#item) { // typed, clicked, or the mouse has moved it
            this.#column = column_of(from);
        }
        const row = row_of(from);
        let to: s16;
        if (arrow === Key.left || arrow === Key.right) {
            const [first, count] = [ROW_FIRST[row]!, ROW_KEYS[row]!];
            const at = u8(from - first);
            to = s16(first + urem16(arrow === Key.right ? at + 1 : at + count - 1, count));
            this.#column = column_of(to);
        } else {
            const next = u8(urem16(arrow === Key.down ? row + 1 : row + ROWS - 1, ROWS));
            const [first, count] = [ROW_FIRST[next]!, ROW_KEYS[next]!];
            to = s16(first + (next === 0 ? udiv16(this.#column, TOP_WIDTH) : uint_min(this.#column, u16(count - 1))));
        }
        this.#item = to;
        this.moved = true;
        return to;
    }
}

/** The titles for ui_name_entry_prompt. */
const PROMPTS: readonly u16[] = [G.str_first_name_prompt, G.str_last_name_prompt, G.str_ship_name_prompt, G.str_port_name_prompt];

/**
 * Opens the window where the name will appear, with an empty line for `len` letters. `which`: 0 first name, 1 last name, 2 name of a ship,
 * 3 of a port.
 * @addr 2DFF:2F40
 */
export function ui_name_entry_prompt(which: u16, len: s16): void {
    g.name_entry_x = s16(29 - len);
    g.name_entry_y = 304;
    const [x, y] = [g.name_entry_x, g.name_entry_y];
    ui_window_open(u16(x - 3), 256, uint_max(u16(len + 6), 17), 80, 0);
    text_set_pos(x, s16(y - 32));
    const prompt = PROMPTS[which];
    if (prompt !== undefined) {
        text_puts(prompt);
    }
    for (let i = 0; i < len; i++) {
        text_set_pos(s16(x + i), s16(y + 8));
        text_puts(G.str_underscore);
    }
}

export const SHIP_NAME_LENGTH = 8;

/** The player gives a ship its name. It has to have one: after Esc and after an empty name he is asked again. */
export function name_ship(ship: Ship): void {
    let answer: u8;
    do {
        ui_name_entry_prompt(2, SHIP_NAME_LENGTH);
        answer = name_entry(SHIP_NAME_LENGTH, u16(ship.name));
        ui_window_close();
    } while (answer !== Named.done);
}

const HERO_NAME_LENGTH = 8;

/**
 * The player gives the hero a new first name, then a new last name; an empty one leaves the old name. Returns 0 if he leaves with Esc: the
 * first name may have changed already.
 * @addr 2DFF:2FDE
 */
export function ui_name_keyboard(): s16 {
    const hero = person_ptr(g.hero_id);
    for (let which = 0; which < 2; which++) {
        const name = u16(which === 0 ? hero.given_name : hero.family_name);
        ui_name_entry_prompt(which, HERO_NAME_LENGTH);
        const answer = name_entry(HERO_NAME_LENGTH, name);
        ui_window_close();
        if (answer === Named.esc) {
            return 0;
        }
    }
    return 1;
}
