// Text output (core.md section 4): the cursor, the characters with their escape sequences, and word wrap.
//
// The cursor is g.text_x (in columns of 8 pixels) and g.text_y (a row of pixels); a text goes from column g.text_left up to and
// including g.text_right. All widths are in pixels and come from the font, so the same code works for narrower letters. With the
// original font everything is a multiple of 8, and it comes out exactly as in the original, which counts characters.
import { g, G } from "../../gen/globals.ts";
import { ds } from "../../machine/mem.ts";
import { reportText } from "../../machine/text_trace.ts";
import { columnX, GAME_H, gameRow, SCREEN_W } from "../../machine/vga.ts";
import { ui_wait_key_caret } from "../../main_exe/ui/caret.ts";
import { opt } from "../../main_exe/options.ts";
import { idiv16, le16, lt16, s16, shl16, u16, u8 } from "../../x86/int.ts";
import { gfx_fill_rect } from "../gfx/fill.ts";
import { snd_beep } from "../snd/speaker.ts";
import { timer_wait_scaled } from "../timer/timer.ts";
import { ORIGINAL_FONT, text_font } from "./font.ts";
import { GAP, is_gap } from "./pixel_font.ts";

const COLUMN = columnX(1);
const LAST_COLUMN = (SCREEN_W >> 3) - 1;
const WHITE = 7;

const BELL = 0x07;
const BACKSPACE = 0x08;
const LINE_FEED = 0x0A;
const RETURN = 0x0D;
const ESC = 0x1B;
const SPACE = 0x20;

/** Where exactly the next character goes. */
class Pen {
    /** With a font other than the original's, characters also begin between two columns: this many pixels behind g.text_x ... */
    #extra = 0;
    /** ... but only while the cursor is still where the last character left it. The game may set it without asking here. */
    #x_col: u16 = 0;
    #y: u16 = 0;

    /** Pixels from the left edge of the screen. */
    public get x(): number {
        return columnX(g.text_x) + (g.text_x === this.#x_col && g.text_y === this.#y ? this.#extra : 0);
    }
    public set x(x: number) {
        g.text_x = u16(x >> 3);
        [this.#extra, this.#x_col, this.#y] = [x & 7, g.text_x, g.text_y];
    }

    public save(): readonly [number, u16, u16] {
        return [this.#extra, this.#x_col, this.#y];
    }
    public restore(state: readonly [number, u16, u16]): void {
        [this.#extra, this.#x_col, this.#y] = state;
    }
}

export const text_pen = new Pen();

/** Keeps the cursor between column 0 and 79 and between row 0 and 400. @addr 0000:4450 */
export function text_clamp_pos(): void {
    const inside = (v: s16, max: s16): u16 => u16(v < 0 ? 0 : v > max ? max : v);
    g.text_x = inside(s16(g.text_x), LAST_COLUMN);
    g.text_y = inside(s16(g.text_y), GAME_H);
}

/** First and last column of the text. @addr 0000:4483 */
export function text_set_margins(left: u16, right: u16): void {
    g.text_left = left > LAST_COLUMN ? LAST_COLUMN : left;
    g.text_right = right > LAST_COLUMN ? LAST_COLUMN : right;
}

/** The whole width of the screen. @addr 0000:44B4 */
export function text_reset_margins(): void {
    text_set_margins(0, LAST_COLUMN);
}

/** @addr 0000:44BE */
export function text_set_x(x_col: s16): void {
    text_pen.x = columnX(u16(x_col));
    text_clamp_pos();
}

/** @addr 0000:44C6 */
export function text_set_y(y: s16): void {
    g.text_y = u16(y);
    text_clamp_pos();
}

/** Moves the cursor to a column and a row of pixels. A negative number leaves that one as it is. @addr 0000:44CE */
export function text_set_pos(x_col: s16, y: s16): void {
    if (y >= 0) {
        g.text_y = u16(y);
    }
    if (x_col >= 0) {
        text_pen.x = columnX(x_col);
    }
    text_clamp_pos();
}

/** Colour of the characters. Above 7 nothing happens. @addr 0000:44E2 */
export function text_set_color(color: u16): void {
    if (color <= 7) {
        g.text_color = u8(color);
    }
}

/** Width of a string in pixels. Escape sequences count as text. */
export function text_px(s: u16): number {
    let width = 0;
    for (let p = s; ds.rd8(p) !== 0; p++) {
        width += text_font.advance(ds.rd8(p));
    }
    return width;
}

/** How many columns a string needs. Where the original lays something out with str_len, use this. */
export function text_columns(s: u16): u16 {
    return u16((text_px(s) + 7) >> 3);
}

/**
 * Moves the cursor to where the string has to begin to be in the middle of w_cols columns, counted from x_col. The original does this
 * with str_len in each place; the string must fit.
 */
export function text_set_pos_centered(s: u16, x_col: s16, w_cols: u16, y: s16): void {
    text_set_pos(x_col, y);
    const left = (columnX(w_cols) - text_px(s)) >> 1;
    text_pen.x += text_font === ORIGINAL_FONT ? left & ~7 : left; // only whole columns in the original
}

/** Escape sequences for text_word_width: those that end a word, and those with one character after the letter. The rest has none. */
const ENDS_WORD = "=LMVZ";
const ONE_PARAMETER = "ABCENORST";

/**
 * Width in pixels of what is left of the word at s: up to a space, a new line or the end. Colours and the like don't count, but the
 * parameter of ESC F (style) does. The original returns the number of characters.
 * @addr 0000:4711
 */
export function text_word_width(s: u16): u16 {
    let width = 0;
    let p: u16 = s;
    for (let c = ds.rd8(p); c !== SPACE && c !== LINE_FEED && c !== 0; c = ds.rd8(p)) {
        if (c !== ESC) {
            width += text_font.advance(c);
            p = u16(p + 1);
            continue;
        }
        const letter = String.fromCharCode(ds.rd8(p + 1));
        if (ENDS_WORD.includes(letter)) {
            break;
        }
        p = u16(p + (ONE_PARAMETER.includes(letter) ? 3 : 2));
    }
    return u16(width);
}

/**
 * Moves the cursor to the start of the next line. If it is at the start of a line already, nothing happens, so there are never empty
 * lines. At the bottom of the screen the text stays on the last line; with g.text_paging the game waits for a key at the end of the
 * text area, clears it and goes on at its top.
 * @addr 0000:464D
 */
export function text_newline(): void {
    const left = columnX(g.text_left);
    if (text_pen.x === left) {
        return;
    }
    text_pen.x = left;
    const next = u16(g.text_y + g.text_line_height);
    if (g.text_paging !== 0) {
        g.text_y = next;
        if (lt16(g.text_bottom, next + 16)) {
            ui_wait_key_caret();
            gfx_fill_rect(g.text_left, g.text_top, u16(g.text_right - g.text_left + 2), u16(g.text_bottom - g.text_top), WHITE);
            g.text_y = g.text_top;
        }
    } else if (le16(next, GAME_H)) {
        g.text_y = next;
    }
    g.text_just_wrapped = 1;
}

/** Characters below 0x20, except ESC: beep, one column back, new line, start of the line. The others have no effect. @addr 0000:46C7 */
export function text_control_char(c: u8): void {
    if (c === BELL) {
        snd_beep(3);
    }
    if (g.text_just_wrapped !== 0) {
        return; // a line has just been ended by word wrap: don't end it twice
    }
    if (c === LINE_FEED) {
        text_newline();
    } else if (c === RETURN) {
        text_pen.x = columnX(g.text_left);
    } else if (c === BACKSPACE && s16(g.text_x) >= 1) {
        g.text_x = u16(g.text_x - 1);
    }
}

/** The Japanese version turns a two-byte character into its number in the font here. This one has no such font. @addr 0000:444C */
export function text_dbcs_convert_stub(): u16 {
    return 0x2228;
}

/** First byte of a two-byte character (Shift-JIS)? In another font it can be a letter. */
const is_lead_byte = (c: u8): boolean =>
    ((c >= 0x80 && c <= 0x9F) || (c >= 0xE0 && c <= 0xFC)) && (text_font === ORIGINAL_FONT || text_font.advance(c) === 0);

/** What text_putc expects next: the values of g.text_esc_state. */
const Expect = { text: 0, letter: 1, row: 2, column: 3, color: 4, left: 5, mode: 6, background: 7, style: 8 } as const;

/** What follows the letter of an escape sequence. ESC W has no parameter. Other letters are skipped, and the next one counts. */
const PARAMETER: Readonly<Record<string, u16>> = {
    "=": Expect.row, B: Expect.background, C: Expect.color, F: Expect.style, M: Expect.mode, R: Expect.left,
};

/**
 * Writes one character, or takes the next one of an escape sequence:
 * - ESC = y x: cursor to row (y - 32) * 8 and column x - 32
 * - ESC C n: colour n. ESC B n: background colour, 0 = none. ESC F n: g.text_style. ESC M n: g.con_mode
 * - ESC R x: left margin x - 32
 * - ESC W: wait, longer with a slower display speed
 *
 * After text_puts has set g.text_wrap_pending, the character goes to the start of a new line and the cursor doesn't move on.
 * @addr 0000:4790
 */
export function text_putc(c: u8): void {
    const digit = u8(c - 0x30);
    switch (g.text_esc_state) {
        case Expect.letter: {
            const letter = String.fromCharCode(c);
            if (letter === "W") {
                timer_wait_scaled(1);
                g.text_esc_state = Expect.text;
            }
            g.text_esc_state = PARAMETER[letter] ?? g.text_esc_state;
            return;
        }
        case Expect.row:
            text_set_y(s16(shl16(c - 0x20, 3)));
            g.text_esc_state = Expect.column;
            return;
        case Expect.column:
            text_set_x(s16(c - 0x20));
            break;
        case Expect.color:
            text_set_color(g.pal_invert === 0 || digit >= 7 ? digit : digit < 4 ? 0 : 4);
            break;
        case Expect.left:
            g.text_left = u16(c - 0x20);
            break;
        case Expect.mode:
            g.con_mode = digit;
            break;
        case Expect.background:
            g.con_bg = digit;
            break;
        case Expect.style:
            g.text_style = digit;
            break;
        default:
            put_text(c);
            return;
    }
    g.text_esc_state = Expect.text;
}

/** A character outside of escape sequences. */
function put_text(c: u8): void {
    if (g.text_dbcs_lead !== 0) {
        const code = text_dbcs_convert_stub();
        const colon = g.text_dbcs_lead === 0x81 && c === 0x46; // not a table size
        g.text_dbcs_lead = 0;
        if (g.text_x === g.text_left && code >= 0x2122 && code <= 0x2126) {
            return; // Japanese punctuation doesn't begin a line
        }
        draw(opt.dbcs_colon && colon ? 0x3A : code, text_font.advance(code));
    } else if (is_lead_byte(c)) {
        g.text_dbcs_lead = c;
    } else if (c === ESC) {
        g.text_esc_state = Expect.letter;
    } else if (c < SPACE && !is_gap(c)) {
        text_control_char(c);
    } else {
        draw(c);
    }
}

function draw(code: u16, advance = text_font.advance(code)): void {
    g.text_just_wrapped = 0;
    if (g.text_wrap_pending !== 0) {
        text_newline();
    }
    const background = g.con_bg !== 0 ? g.con_bg : g.con_mode;
    text_font.draw(text_pen.x, g.text_y, (background << 8) | g.text_color, code);
    if (g.text_wrap_pending === 0) {
        text_pen.x += advance;
    }
}

/**
 * Writes a string. A word that doesn't fit into the line goes to the next one, and the space before it disappears. If a word
 * is longer than a line, all its characters land on top of each other, and if the string begins with a word that doesn't fit, its first two do
 * (option text_first_letter).
 * @addr 0000:41C7
 */
export function text_puts(s: u16): void {
    reportText(s, text_pen.x, gameRow(g.text_y));
    g.text_just_wrapped = 0;
    g.text_wrap_pending = 0;
    let nothing_yet = opt.text_first_letter;
    for (let p: u16 = s; ds.rd8(p) !== 0; ) {
        const c = ds.rd8(p);
        p = u16(p + 1);
        let wrap = text_pen.x + text_font.advance(c) + text_word_width(p) > columnX(g.text_right) + COLUMN;
        if (nothing_yet && g.text_esc_state === Expect.text && c >= SPACE) {
            nothing_yet = false;
            if (wrap && c !== SPACE && g.text_x !== g.text_left) {
                text_newline();
                wrap = false;
            }
        }
        g.text_wrap_pending = wrap ? 1 : 0;
        text_putc(c);
        if (wrap && ds.rd8(p) === SPACE) {
            p = u16(p + 1);
        }
    }
}

/** Writes a string without word wrap. @addr 0000:421A */
export function text_puts_nowrap(s: u16): void {
    reportText(s, text_pen.x, gameRow(g.text_y));
    for (let p: u16 = s; ds.rd8(p) !== 0; p = u16(p + 1)) {
        g.text_wrap_pending = 0;
        text_putc(ds.rd8(p));
    }
}

/** A space, but not at the start of a line. @addr 0000:4991 */
export function text_put_space(): void {
    if (g.text_x !== g.text_left) {
        text_puts(G.str_space);
    }
}

/**
 * Writes blanks up to this pixel column. `space`: the address of a " ". Where the original fills a column of a table by counting the characters
 * before it, this does the same for every font.
 */
export function text_fill_to(x: number, space: u16): void {
    for (let n = idiv16(Math.max(x - text_pen.x, 0), text_font.advance(SPACE)); n > 0; n--) {
        text_puts(space);
    }
    if (text_font !== ORIGINAL_FONT && text_pen.x < x) {
        text_putc(u8(GAP + x - text_pen.x));
    }
}
