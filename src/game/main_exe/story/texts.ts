// The texts of the stories, SNR0.MES to SNR6.MES: 4 bytes for the place of each one, then the texts.
import { G, g } from "../../gen/globals.ts";
import { file_read_at } from "../../kl/fileio/file.ts";
import { dos } from "../../machine/dos.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { noteText, plainText, type TextArg, textOrigin, type TextSource } from "../../machine/text_trace.ts";
import { mul16, s32, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { read_number, story_var } from "./script.ts";

const TEXT_SIZE = 256; // what is read of a text: more than the longest one has
const NUMBER_SIZE = 16;

const LINE_FEED = 0x0A;
const ZERO = 0x30; // "0"
/** In a text: `$n` the hero's first name, `$s` his family name, `$d07` the number in variable 7, `$r07` the text at the address in it. */
const FILL_IN = 0x24; // "$"
const FillIn = { first_name: 0x6E, family_name: 0x73, number: 0x64, text: 0x72 } as const;

/** For those who listen: which text of the running story this is. `line`: in a menu. */
const source_of = (entry: u16, line?: u8): TextSource =>
    ({ kind: "story", script: u8(dos.nameOf(g.snr_mes_handle).charCodeAt(3) - ZERO), entry, ...(line === undefined ? {} : { line }) });

/** Reads a text of the running story, as it is in the file. @addr 2DFF:4D18 */
export function snr_get_message(id: u16, dst: u16): void {
    const fd = g.snr_mes_handle;
    file_read_at(fd, dst, TEXT_SIZE, s32(read_number(fd, 4, mul16(id, 4))));
    noteText(dst, TEXT_SIZE, source_of(id));
}

/** A number without a sign in decimal, at the end of 16 bytes. Returns the address of its first digit. @addr 2DFF:4D87 */
export function snr_utoa(v: u16, buf: u16): u16 {
    let at = u16(buf + NUMBER_SIZE - 1);
    ds.wr8(at, 0);
    do {
        at = u16(at - 1);
        ds.wr8(at, u8(ZERO + urem16(v, 10)));
        v = udiv16(v, 10);
    } while (v !== 0);
    return at;
}

/**
 * Puts a text of the running story into g.snr_text_buf, with everything filled in (see FILL_IN). `$` and another letter is that letter. Nothing checks
 * the length.
 * @addr 2DFF:4DB5
 */
export function snr_load_mes_expanded(id: u16): void {
    const args: TextArg[] = [];
    let to = G.snr_text_buf;
    const put = (c: u8): void => {
        ds.wr8(to++, c);
    };
    const put_text = (text: u16): void => {
        args.push({ text: plainText(text), source: textOrigin(text).source });
        for (let c = ds.rd8(text); c !== 0; c = ds.rd8(text)) {
            put(c);
            text = u16(text + 1);
        }
    };
    const put_number = (v: u16): void => withBuffer(NUMBER_SIZE, (buf) => {
        for (let p = snr_utoa(v, buf); ds.rd8(p) !== 0; p = u16(p + 1)) {
            put(ds.rd8(p));
        }
        args.push(v);
    });
    withBuffer(TEXT_SIZE, (text) => {
        snr_get_message(id, text);
        let from: number = text;
        const next = (): u8 => ds.rd8(from++);
        const variable = (): u16 => {
            const tens = next() - ZERO;
            return story_var(10 * tens + next() - ZERO);
        };
        for (let c = next(); c !== 0; c = next()) {
            if (c >= 0x80) { // a Japanese character
                put(c);
                put(next());
            } else if (c !== FILL_IN) {
                put(c);
            } else {
                const what = next();
                switch (what) {
                    case FillIn.first_name:
                        put_text(u16(g.hero.given_name));
                        break;
                    case FillIn.family_name:
                        put_text(u16(g.hero.family_name));
                        break;
                    case FillIn.number:
                        put_number(variable());
                        break;
                    case FillIn.text:
                        put_text(variable());
                        break;
                    default:
                        put(what);
                }
            }
        }
    });
    put(0);
    noteText(G.snr_text_buf, to - G.snr_text_buf, source_of(id), args);
}

/**
 * Puts a text of the running story into g.snr_text_buf as the items of a menu: each line is one, and its address goes to g.snr_menu_lines. Nothing is
 * filled in. Returns how many items there are.
 * @addr 2DFF:4ED9
 */
export function snr_build_menu_lines(id: u16): u8 {
    snr_get_message(id, G.snr_text_buf);
    let count: u8 = 0;
    let line = G.snr_text_buf;
    for (let at = line; ; at++) {
        const c = ds.rd8(at);
        if (c !== 0 && c !== LINE_FEED) {
            continue;
        }
        ds.wr8(at, 0);
        noteText(line, at + 1 - line, source_of(id, count));
        g.set_snr_menu_lines(count, line);
        count = u8(count + 1);
        line = at + 1;
        if (c === 0) {
            return count;
        }
    }
}
