// END.EXE's text output: an older copy of the KOEI library's console than MAIN.EXE's. It wraps a line after any character that reaches the right margin
// (MAIN only before a word that doesn't fit), its bold letters would take a pixel from the row below (END's font has none there), and it has its own
// 8 x 16 font (g_font_8x16 at END's place). It counts in columns; other fonts (MAIN's text_font) don't apply here. Also the keys and the blinking
// arrow that END waits with.
import { g } from "../gen/globals.ts";
import { gfx_put_mono_far } from "../kl/gfx/mono.ts";
import { gfx_get_planar_far, gfx_put_planar_seg_end } from "../kl/gfx/planar.ts";
import { mouse_any_button } from "../kl/input/mouse.ts";
import { kbd_hit_c } from "../kl/input/kbd.ts";
import { mem_get_seg } from "../kl/mem/mem.ts";
import { snd_pc_speaker_enable } from "../kl/snd/speaker.ts";
import { text_newline, text_set_x, text_set_y } from "../kl/text/console.ts";
import { draw_glyph } from "../kl/text/font.ts";
import { vprintf_with } from "../kl/text/printf.ts";
import { timer_get, timer_set, timer_wait } from "../kl/timer/timer.ts";
import { host } from "../machine/host.ts";
import { ds, ram } from "../machine/mem.ts";
import { input_wait_release } from "../main_exe/ui/input.ts";
import { kbd_get_key_flush_open } from "../open_exe/input.ts";
import { idiv16, mul16, s16, u16, u8 } from "../x86/int.ts";
import { eg } from "../gen/end_globals.ts";

const BELL = 0x07, BACKSPACE = 0x08, LINE_FEED = 0x0A, RETURN = 0x0D, ESC = 0x1B, SPACE = 0x20;
const ENTER = 0x0D, KEY_ESC = 0x1B, ZERO = 0x30;
/** The last column of the screen, for a character of one column and of two. */
const LAST_COLUMN = 79, LAST_WIDE = 78;
/** Codes from here on are characters of two bytes (Japanese), two columns wide. */
const WIDE = 0x200;

/** Escape sequences in text_word_chars_end: those that end a word, and those with one character after the letter. The rest has none. */
const ENDS_WORD = "=LMVZ";
const ONE_PARAMETER = "ABCENORST";

/**
 * How many characters are left of the word at s: up to a space, a new line or the end. Escape sequences don't count, but the parameter of ESC F (style)
 * does. MAIN's text_word_width.
 * @addr END:0000:1CA3
 */
export function text_word_chars_end(s: u16): u16 {
    let n: u16 = 0;
    for (let p = s; ; p = u16(p + 1)) {
        const c = ds.rd8(p);
        if (c === SPACE || c === LINE_FEED || c === 0) {
            break;
        }
        if (c !== ESC) {
            n++;
            continue;
        }
        p = u16(p + 1);
        const letter = String.fromCharCode(ds.rd8(p));
        if (ENDS_WORD.includes(letter)) {
            break;
        }
        if (ONE_PARAMETER.includes(letter)) {
            p = u16(p + 1);
        }
    }
    return n;
}

/**
 * Writes a string. When a character goes past the right margin, or the rest of its word would reach it, the next character begins a new line, and a
 * space there is left out. Beyond a space that is left out at the end of the string, it goes on with what follows in memory.
 * @addr END:0000:1754
 */
export function text_puts_end(s: u16): void {
    for (let p = s; ds.rd8(p) !== 0; p = u16(p + 1)) {
        if (g.text_wrap_pending !== 0 && g.text_just_wrapped !== 0 && ds.rd8(p) === SPACE) {
            p = u16(p + 1);
        }
        g.text_wrap_pending = 0;
        if (s16(g.text_right) < s16(g.text_x) && ds.rd8(p) !== ESC) {
            g.text_wrap_pending = 1;
        } else if (u16(text_word_chars_end(u16(p + 1)) + g.text_x) >= g.text_right) {
            g.text_wrap_pending = 1;
        }
        text_putc_end(ds.rd8(p));
    }
}

/** Beeps for this many ticks (1/60 s) and waits that long; unlike MAIN's, also with the sound effects switched off. @addr END:0000:32F6 */
export function snd_beep_end(ticks: u16): void {
    snd_pc_speaker_enable(1);
    timer_wait(ticks);
    snd_pc_speaker_enable(0);
}

/** Characters below 0x20, except ESC: beep, one column back, new line, start of the line. The others have no effect. MAIN's, with END's beep. @addr END:0000:1C59 */
export function text_control_char_end(c: u8): void {
    if (c === BELL) {
        snd_beep_end(3);
        return;
    }
    if (c === BACKSPACE) {
        if (s16(g.text_x) >= 1 && g.text_just_wrapped === 0) {
            g.text_x = u16(g.text_x - 1);
        }
    } else if (c === LINE_FEED) {
        if (g.text_just_wrapped === 0) {
            text_newline();
        }
    } else if (c === RETURN && g.text_just_wrapped === 0) {
        g.text_x = g.text_left;
    }
}

/** Colour of the characters; unlike MAIN's, up to 15. Above that nothing happens. @addr END:0000:1A57 */
export function text_set_color_end(color: u16): void {
    if (color <= 15) {
        g.text_color = u8(color);
    }
}

/** The Japanese version turns a two-byte character into its number in the font here. This one has no such font. @addr END:0000:19C1 */
export function text_dbcs_convert_stub_end(): u16 {
    return 0x2228;
}

/** What text_putc_end expects next: the values of g.text_esc_state. */
const Expect = { text: 0, letter: 1, row: 2, column: 3, color: 4, left: 5, mode: 6, background: 7, style: 8 } as const;

/** What follows the letter of an escape sequence. Other letters are skipped, and the next one counts. */
const PARAMETER: Readonly<Record<string, u16>> = {
    "=": Expect.row, B: Expect.background, C: Expect.color, F: Expect.style, M: Expect.mode, R: Expect.left,
};

/**
 * Writes one character, or takes the next one of an escape sequence (as MAIN's text_putc, without ESC W). A character beyond the screen's last column, or
 * one that reaches past the right margin, makes the next one begin a new line; g_text_wrap_pending from text_puts_end does that at once. Returns c.
 * @addr END:0000:1D22
 */
export function text_putc_end(c: u8): u8 {
    const digit = u8(c - 0x30);
    switch (g.text_esc_state) {
        case Expect.letter:
            g.text_esc_state = PARAMETER[String.fromCharCode(c)] ?? g.text_esc_state;
            return c;
        case Expect.row:
            text_set_y(s16(mul16(u16(c - 0x20), 8)));
            g.text_esc_state = Expect.column;
            return c;
        case Expect.column:
            text_set_x(s16(c - 0x20));
            break;
        case Expect.color:
            text_set_color_end(g.pal_invert === 0 || digit >= 7 ? digit : digit < 4 ? 0 : 4);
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
            return c;
    }
    g.text_esc_state = Expect.text;
    return c;
}

/** A character outside of escape sequences. */
function put_text(c: u8): void {
    let code: u16 = c;
    if (g.text_dbcs_lead !== 0) {
        code = text_dbcs_convert_stub_end();
        g.text_dbcs_lead = 0;
        if (g.text_left === g.text_x && code > 0x2121 && code < 0x2127) {
            g.text_dbcs_lead = 0;
            return; // Japanese punctuation doesn't begin a line
        }
    } else if ((c >= 0x80 && c < 0xA0) || (c >= 0xE0 && c < 0xFD)) {
        g.text_dbcs_lead = c;
        return;
    } else if (c === ESC) {
        g.text_esc_state = Expect.letter;
        return;
    } else if (c < SPACE) {
        text_control_char_end(c);
        return;
    }
    g.text_just_wrapped = 0;
    if ((code < WIDE ? LAST_COLUMN : LAST_WIDE) < s16(g.text_x)) {
        g.text_wrap_pending = 1;
    }
    const background = g.con_bg !== 0 ? g.con_bg : g.con_mode;
    text_draw_glyph_end(g.text_x, g.text_y, (background << 8) | g.text_color, code);
    g.text_x = u16(g.text_x + (code < WIDE ? 1 : 2));
    if (s16(g.text_x) > s16(g.text_right)) {
        g.text_wrap_pending = 1;
    }
    if (g.text_wrap_pending !== 0) {
        text_newline();
    }
}

/**
 * Makes a picture of 16 rows bold: one pixel wider to the left; and, as for characters 16 pixels wide, an even row gets the first pixel of the next one at
 * its right end.
 * @addr END:0000:1A97
 */
export function font_embolden_end(rows: u16): void {
    for (let i = 0; i < 16; i++) {
        const row = ds.rd8(rows + i);
        ds.wr8(rows + i, row | u8(row << 1));
        if ((i & 1) === 0) {
            ds.wr8(rows + i, ds.rd8(rows + i) | (ds.rd8(rows + i + 1) & 0x80 ? 1 : 0));
        }
    }
}

/** MAIN's text_draw_glyph with END's font_embolden_end. @addr END:0000:1B10 */
export function text_draw_glyph_end(x_col: u16, y: u16, colors: u16, code: u16): void {
    draw_glyph(x_col, y, colors, code, font_embolden_end, true);
}

/** MAIN's text_vprintf, which writes with text_puts_end. @addr END:0000:17A6 */
export function text_vprintf_end(args: readonly number[], fmt: u16): void {
    vprintf_with(args, fmt, text_puts_end);
}

/** Writes a text with values filled in, see MAIN's text_vprintf. @addr END:0000:1F1D */
export function text_printf_end(fmt: u16, ...args: number[]): void {
    text_vprintf_end(args, fmt);
}

/**
 * Waits until the time is over (returns 0), or until Enter, Esc, 0 or a mouse button (returns 1); Space counts as Enter. Other keys are lost.
 * @addr END:0000:26FF
 */
export function timer_wait_or_key_end(ticks: u16): s16 {
    timer_set(ticks);
    while (timer_get() !== 0) {
        if (kbd_hit_c()) {
            const key = kbd_get_key_flush_open();
            if (key === ENTER || key === KEY_ESC || key === ZERO) {
                return 1;
            }
        }
        if (mouse_any_button()) {
            return 1;
        }
    }
    return 0;
}

/** timer_wait_or_key_end in tenths of a second. @addr END:0000:2743 */
export function timer_wait_or_key_x6_end(tenths: u16): s16 {
    return timer_wait_or_key_end(u16(mul16(6, tenths)));
}

/** Shows the driver's own mouse pointer (INT 33h AX=1), if there is a mouse. @addr END:0000:240F */
export function mouse_show_end(): void {
    if (g.mouse_present !== 0) {
        host.mouse(0x01);
    }
}

/** @addr END:0000:2433 */
export function mouse_hide_end(): void {
    if (g.mouse_present !== 0) {
        host.mouse(0x02);
    }
}

/** Bytes behind the pixels of a saved rectangle. */
const HEADER_SIZE = 8;

/** Puts a rectangle of the screen on the window stack; MAIN's ui_save_background with END's mouse functions. @addr END:0000:2648 */
export function ui_save_background_end(x_col: u16, y: u16, w_cols: u16, h: u16): void {
    mouse_hide_end();
    const start = g.window_stack_top;
    g.window_stack_top = u16(start + mul16(h, w_cols) * 4);
    gfx_get_planar_far(x_col, y, w_cols, h, mem_get_seg(g.window_stack), start);
    const seg = mem_get_seg(g.window_stack);
    [x_col, y, w_cols, h].forEach((value, i) => ram.wr16(seg, g.window_stack_top + 2 * i, value));
    g.window_stack_top = u16(g.window_stack_top + HEADER_SIZE);
    mouse_show_end();
}

/** The arrow in END_PUT.DAT, 16 x 16 pixels, 1 bit each. */
const CARET = 0x9D80;
const CARET_COLS: u16 = 2, CARET_H: u16 = 16;
const LOOK = 0x0402; // only the 1 bits, in colour 2
const SAVED_SIZE = 0x88; // that ui_save_background takes for it: 2 * 16 * 4 bytes of pixels, and 8
const BLINK = 4; // tenths of a second

/**
 * Shows a blinking arrow below the text, in the middle of the text area, until Enter, Space, Esc, 0 or a mouse button is pressed. Unlike MAIN's it may
 * stand beyond the screen's edge (nothing is drawn then).
 * @addr END:0000:0DB2
 */
export function ui_wait_key_caret_end(): void {
    input_wait_release();
    const x_col = u16(idiv16(s16(g.text_right - g.text_left), 2) + g.text_left);
    const y = g.text_left === g.text_x ? g.text_y : u16(g.text_y + 24);
    mouse_hide_end();
    ui_save_background_end(x_col, y, CARET_COLS, CARET_H);
    g.window_stack_top = u16(g.window_stack_top - SAVED_SIZE); // the pixels stay there, but nothing is to be closed
    input_wait_release();
    for (;;) {
        gfx_put_mono_far(x_col, y, CARET_COLS, CARET_H, LOOK, mem_get_seg(s16(eg.put_handle)), CARET);
        const pressed = timer_wait_or_key_x6_end(BLINK) !== 0;
        gfx_put_planar_seg_end(x_col, y, CARET_COLS, CARET_H, mem_get_seg(g.window_stack), g.window_stack_top);
        if (pressed || timer_wait_or_key_x6_end(BLINK) !== 0) {
            break;
        }
    }
    input_wait_release();
    mouse_show_end();
}
