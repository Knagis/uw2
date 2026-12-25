// Options helm_shown_red and lookouts_shown_red: values of a text in red, the colour in which the game writes its warnings ("Scrapped" in the table of the fleet, a ship that can
// be repaired, a negative friendship). The rest of the text stays as the original writes it.
import { g } from "../../gen/globals.ts";
import { text_printf, text_vprintf } from "../../kl/text/printf.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { noteText, textOrigin } from "../../machine/text_trace.ts";
import { u16, u8 } from "../../x86/int.ts";
import { text_print_message, with_message } from "../core/messages.ts";

const ESC = 0x1B, PERCENT = 0x25;
const COLOR = 0x43, RED = 0x32; // "C", "2": ESC C 2
/** Escape sequences that take one character more ("CBFMR"), and ESC =, which takes two (text_putc). */
const ONE_MORE = "CBFMR", TWO_MORE = 0x3D;

/** Is this character of a template the letter that ends a conversion (`%3d`, `%-8s`, `%ld`)? A letter, but not the "l". */
const ends_conversion = (c: number): boolean => /[A-Za-z]/.test(String.fromCharCode(c)) && c !== 0x6C; // not a table size

/**
 * Calls `use` with a copy of the template at `fmt` in which the value of each conversion that is true in `reds` (counted from 0; `%%` isn't one) is red; after it the
 * colour is again the one before. The copy has the template's source, for the text trace: colours aren't part of what can be read.
 */
export function with_red_values<T>(fmt: u16, reds: readonly boolean[], use: (copy: u16) => T): T {
    const out: number[] = [];
    let [color, conversion] = [g.text_color + 0x30, 0];
    for (let p = fmt; ds.rd8(p) !== 0;) {
        const c = ds.rd8(p++);
        if (c === ESC) {
            const letter = ds.rd8(p);
            const more = ONE_MORE.includes(String.fromCharCode(letter)) ? 2 : letter === TWO_MORE ? 3 : 1;
            if (letter === COLOR) {
                color = ds.rd8(p + 1);
            }
            out.push(c);
            for (let i = 0; i < more && ds.rd8(p) !== 0; i++) {
                out.push(ds.rd8(p++));
            }
            continue;
        }
        if (c !== PERCENT || ds.rd8(p) === 0) {
            out.push(c);
            continue;
        }
        if (ds.rd8(p) === PERCENT) { // %% is no value
            out.push(c, ds.rd8(p++));
            continue;
        }
        const red = reds[conversion++] === true;
        if (red) {
            out.push(ESC, COLOR, RED);
        }
        out.push(c);
        while (ds.rd8(p) !== 0 && !ends_conversion(ds.rd8(p))) {
            out.push(ds.rd8(p++));
        }
        if (ds.rd8(p) !== 0) {
            out.push(ds.rd8(p++));
        }
        if (red) {
            out.push(ESC, COLOR, color);
        }
    }
    return withBuffer(out.length + 1, (copy) => {
        out.forEach((c, i) => ds.wr8(copy + i, u8(c)));
        ds.wr8(copy + out.length, 0);
        noteText(copy, out.length + 1, textOrigin(fmt).source);
        return use(copy);
    });
}

/** text_printf, with the value of each conversion that is true in `reds` in red. */
export function text_printf_red(reds: readonly boolean[], fmt: u16, ...args: number[]): void {
    if (reds.includes(true)) {
        with_red_values(fmt, reds, (copy) => text_vprintf(args, copy));
    } else {
        text_printf(fmt, ...args);
    }
}

/** text_print_message, with the value of each conversion that is true in `reds` in red. The message is read as text_print_message reads it. */
export function text_print_message_red(reds: readonly boolean[], id: u16, ...args: number[]): void {
    if (reds.includes(true)) {
        with_message(id, (text) => with_red_values(text, reds, (copy) => text_vprintf(args, copy)));
    } else {
        text_print_message(id, ...args);
    }
}
