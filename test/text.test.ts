import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, test } from "node:test";
import { g, G } from "../src/game/gen/globals.ts";
import { file_open, file_read_at } from "../src/game/kl/fileio/file.ts";
import { gfx_clear_screen } from "../src/game/kl/gfx/fill.ts";
import { str_copy } from "../src/game/kl/str.ts";
import {
    text_columns, text_pen, text_puts, text_puts_nowrap, text_set_margins, text_set_pos, text_set_pos_centered,
} from "../src/game/kl/text/console.ts";
import { ORIGINAL_FONT, set_text_font } from "../src/game/kl/text/font.ts";
import { PixelFont } from "../src/game/kl/text/pixel_font.ts";
import { text_printf } from "../src/game/kl/text/printf.ts";
import { assets } from "../src/game/machine/assets.ts";
import { setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { setTextShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import { text_open_message_files } from "../src/game/main_exe/core/files.ts";
import { menu_load, text_print_message } from "../src/game/main_exe/core/messages.ts";
import { item_ptr, person_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { ui_max_item_width } from "../src/game/main_exe/ui/menu.ts";
import { attachGameFiles } from "./dos-state.ts";

const exe = readFileSync(resolve(import.meta.dirname, "../game/MAIN.EXE"));
/** A place for our own texts and lists, in the unused part of the stack. */
const BUF = 0xD000;

beforeEach(() => {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    attachGameFiles();
    loadMainResources(exe);
    gfx_clear_screen();
    setGfxTrace(undefined);
    setTextShown(undefined);
    set_text_font(ORIGINAL_FONT);
    setOption("printf_sign_padding", false);
    setOption("dbcs_colon", false);
    text_open_message_files();
});

/** Our own text in the game's memory. Nobody knows where it comes from. */
function own(text: string, at = BUF): number {
    ds.write(at, Buffer.from(`${text}\0`, "latin1"));
    return at;
}

/** What a listener hears while this runs. */
function heard(run: () => void): TextShown[] {
    const all: TextShown[] = [];
    setTextShown((shown) => all.push(shown));
    run();
    setTextShown(undefined);
    return all;
}

/** The characters that are drawn, each with the x of its left edge; "/" where the row changes. Spaces are left out. */
function drawn(run: () => void): string {
    let [out, row] = ["", -1];
    setGfxTrace((op) => {
        assert.equal(op.kind, "glyph");
        if (op.kind === "glyph" && op.code > 0x20) {
            out += `${row < 0 ? "" : op.y === row ? " " : " / "}${String.fromCharCode(op.code)}${op.x}`;
            row = op.y;
        }
    });
    run();
    setGfxTrace(undefined);
    return out;
}

/** i and . are 3 pixels wide, m is 9, the space 4, everything else 5: solid blocks with an empty column at the right. */
const narrow = new PixelFont((code) => {
    const width = code < 0x20 || code > 0x7F ? 0 : ({ i: 3, ".": 3, m: 9, " ": 4 }[String.fromCharCode(code)] ?? 5);
    return width ? { width, rows: new Array<number>(16).fill(code === 0x20 ? 0 : (1 << width) - 2) } : undefined;
});

test("a message is known by its number, its values by where they are stored", () => {
    const lisbon = port_ptr(0);
    assert.deepEqual(heard(() => text_print_message(9, lisbon.name)), [{
        source: { kind: "message", number: 9 },
        args: [{ text: "Lisbon", source: { kind: "name", of: "port", id: 0, field: "name" } }],
        text: "How many lots of Lisbon will you purchase?",
        x: 0,
        y: 40,
    }]);
    text_set_pos(2, 100);
    const [second] = heard(() => text_print_message(1376, 7)); // in MESSAGE2.DAT, with colours and a Japanese character
    assert.deepEqual(second, {
        source: { kind: "message", number: 1376 }, args: [7], text: "Turn   7  ： Defense", x: 16, y: 140,
    });
});

test("other texts are known by their address, or by the file they were read from", () => {
    const source = (print: () => void): unknown => heard(print)[0]?.source;
    assert.deepEqual(source(() => text_puts(G.str_space)), { kind: "literal", address: 0x8E66 });
    assert.deepEqual(source(() => text_printf(G.str_file_not, own("X"))), { kind: "literal", address: 0xA642 });
    assert.deepEqual(source(() => text_puts(person_ptr(3).family_name)), { kind: "name", of: "person", id: 3, field: "family_name" });
    assert.deepEqual(source(() => text_puts(item_ptr(99).name)), { kind: "name", of: "item", id: 99, field: "name" });
    assert.equal(source(() => text_puts(own("typed by the player"))), undefined);

    withBuffer(256, (buf: number) => {
        menu_load(56, BUF, buf);
        const third = ds.rd16(BUF + 4);
        assert.deepEqual(heard(() => text_puts_nowrap(third)).map((s) => [s.text.trim(), s.source]), [
            ["Quit Game", { kind: "menu", menu: 56, item: 2 }],
        ]);
        file_read_at(file_open(own("C:ITEM.MES"), 0), buf, 172, 172 * 5);
        assert.deepEqual(source(() => text_puts(buf)), { kind: "file", file: "ITEM.MES", from: 172 * 5 });
        assets.markModified(ds.number, buf, 10);
        assert.equal(source(() => text_puts(buf)), undefined);
    });
});

test("colours alone are no text, and nothing is kept behind", () => {
    assert.deepEqual(heard(() => text_puts(own("\x1BC1\x1BB7"))), []);
    heard(() => text_print_message(9, port_ptr(0).name));
    text_print_message(9, port_ptr(0).name);
    assert.deepEqual(assets.save(), []);
});

test("a template needs all its values", () => {
    assert.throws(() => text_print_message(9), /needs more than 0 values/);
    text_print_message(9, port_ptr(0).name, 1, 2); // too many are no problem, the original does it too
});

test("word wrap, with the original font and with one that has letters of different widths", () => {
    const print = (text: string): string => {
        text_set_margins(1, 5); // pixels 8..47
        text_set_pos(1, 0);
        return drawn(() => text_puts(own(text)));
    };
    const text = "mmm iiii aa bb";
    assert.equal(print(text), "m8 m16 m24 / i8 i16 i24 i32 / a8 a16 b32 b40");
    set_text_font(narrow);
    assert.equal(print(text), "m8 m17 m26 / i8 i11 i14 i17 a24 a29 b38 b43");
    assert.equal(print("mmm iii"), "m8 m17 m26 i39 i42 i45"); // up to pixel 47
    assert.equal(print("mmm iiii"), "m8 m17 m26 / i8 i11 i14 i17");
    assert.equal(print("mmm \x1BC1i"), "m8 m17 m26 i39"); // colours have no width
});

test("a centred text", () => {
    const centered = (text: string): string => drawn(() => text_set_and_put(text));
    const text_set_and_put = (text: string): void => {
        text_set_pos_centered(own(text), 10, 10, 50); // columns 10..19 = pixels 80..159
        text_puts(own(text));
    };
    assert.equal(centered("ab"), "a112 b120");
    assert.equal(centered("abc"), "a104 b112 c120"); // not 108: the original only has whole columns
    set_text_font(narrow);
    assert.equal(centered("ab"), "a115 b120");
    assert.equal(centered("im"), "i114 m117");
});

test("the fields of printf have the same width in every font", () => {
    const print = (): string => {
        text_set_pos(0, 0);
        return drawn(() => text_printf(own("%4d|%-4s|%04d|%c|"), 12, own("im", BUF + 100), 7, 0x69));
    };
    assert.equal(print(), "116 224 |32 i40 m48 |72 080 088 096 7104 |112 i120 |128");
    set_text_font(narrow);
    // the numbers end where the field ends, and the next text begins there
    assert.equal(print(), "122 227 |32 i37 m40 |69 074 079 084 089 094 7101 |106 i111 |114");
    const [shown] = heard(print);
    assert.equal(shown!.text, "     12|im     |000007|i|"); // gaps between the characters can't be seen here
});

test("menus are as wide as their texts", () => {
    own("iiii", BUF + 100);
    own("mm", BUF + 110);
    ds.wr16(BUF, BUF + 100);
    ds.wr16(BUF + 2, BUF + 110);
    g.menu_count = 2;
    assert.deepEqual([ui_max_item_width(BUF), text_columns(BUF + 110)], [4, 2]);
    set_text_font(narrow);
    assert.deepEqual([ui_max_item_width(BUF), text_columns(BUF + 110)], [3, 3]); // 12 and 18 pixels
});

test("characters of another font land on the right pixels, in all styles", () => {
    const row = (y: number): string => Array.from({ length: 16 }, (_, x) => screen.get(x, 40 + y).toString(16)).join("");
    const print = (style: number, background: number): void => {
        gfx_clear_screen();
        [g.text_style, g.con_bg, g.text_color] = [style, background, 2];
        text_set_pos(0, 0);
        text_puts(own("iai"));
    };
    set_text_font(narrow);
    print(0, 0);
    assert.equal(row(0), "2202222022000000");
    print(0, 7);
    assert.equal(row(15), "2272222722700000");
    assert.equal(row(16), "0000000000000000");
    print(4, 7); // with a shadow: one pixel to the right, two down
    assert.equal(row(1), "2272222722700000");
    assert.equal(row(2), "2202222022000000");
    assert.equal(row(17), "0000000000000000");
    g.text_draw_op = 0x300; // OR
    print(0, 0);
    assert.equal(row(0), "2202222022000000");
});

test("where the pen is between two columns can be saved", () => {
    set_text_font(narrow);
    text_puts(own("a"));
    assert.equal(text_pen.x, 5);
    const state = JSON.parse(JSON.stringify(text_pen.save()));
    text_puts(own("a"));
    [g.text_x, g.text_y] = [0, 0];
    assert.equal(text_pen.x, 0); // the game has moved the cursor
    text_pen.restore(state);
    assert.equal(text_pen.x, 5);
    text_set_pos(0, 0);
    assert.equal(text_pen.x, 0);
});

test("option printf_sign_padding", () => {
    const shown = (): string => heard(() => text_printf(own("%05d|%lu|%lu|%-4d|%3d"), -5, 0xFFFFFFFF, 4000000001, -7, -8))[0]!.text;
    assert.equal(shown(), "000-5|/|1|-7  | -8");
    setOption("printf_sign_padding", true);
    assert.equal(shown(), "-0005|4294967295|4000000001|-7  | -8");
});

test("option dbcs_colon: the colon in the battle orders", () => {
    const print = (): void => {
        g.text_color = 7;
        text_set_pos(0, 0);
        text_print_message(1376, 1);
    };
    const pixels = (x: number): number => Array.from({ length: 16 * 16 }, (_, i) => screen.get(x + (i & 15), 40 + (i >> 4))).filter((c) => c !== 0).length;
    const colon = 10 * 8; // "Turn   1  " before it
    print();
    assert.equal(pixels(colon), 0);
    const rest = drawn(print).replace(/\S*80 /, "");
    setOption("dbcs_colon", true);
    print();
    assert.ok(pixels(colon) > 0);
    assert.ok(drawn(print).includes(":80 D"));
    assert.equal(drawn(print).replace(":80 ", ""), rest); // nothing else moves
});
