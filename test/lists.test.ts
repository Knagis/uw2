import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { LIST_GOODS_NUMBERS } from "../src/game/gen/limits.ts";
import { ORIGINAL_FONT, set_text_font } from "../src/game/kl/text/font.ts";
import { PixelFont } from "../src/game/kl/text/pixel_font.ts";
import { setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { type Focus, itemLabels, setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { plainText, setTextShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import { person_list_hero_and_crew } from "../src/game/main_exe/core/crew.ts";
import { fill_list, inventory_count_items } from "../src/game/main_exe/core/lists.ts";
import { item_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { gold_add, gold_spend } from "../src/game/main_exe/port/gold.ts";
import { choose_from_list, List, ListFlag, NOTHING_CHOSEN, ui_list_window } from "../src/game/main_exe/ui/list.ts";
import { ui_map_cursor } from "../src/game/main_exe/ui/map_cursor.ts";
import { ask_number, ui_number_pad } from "../src/game/main_exe/ui/number_pad.ts";
import { startGame } from "./game-state.ts";
import { TraceReplay } from "./trace-replay.ts";
import type { u16 } from "../src/game/x86/int.ts";
import { Typist } from "./typist.ts";

const [ENTER, ESC, UP, DOWN, RIGHT, LEFT] = [0x1C0D, 0x011B, 0x4800, 0x5000, 0x4D00, 0x4B00] as const;
const typed = (text: string): number[] => [...text].map((c) => (c === "\r" ? ENTER : c.charCodeAt(0)));

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
});
afterEach(() => {
    setOption("number_pad_enter", false);
    setOption("number_pad_steps", false);
    setOption("hover_selects", false);
    setOption("number_pad_drag", false);
    setGfxTrace(undefined);
    setTextShown(undefined);
    setFocusChanged(undefined);
    set_text_font(ORIGINAL_FONT);
});

const count_to = (n: number): number[] => Array.from({ length: n }, (_, i) => i);

/** Everything that a screen reader hears about the cursor while `run` runs. */
function tour(keys: readonly number[], run: () => void): (Focus | undefined)[] {
    const heard: (Focus | undefined)[] = [];
    host.attach(new Typist(keys));
    setFocusChanged((focus) => heard.push(focus));
    run();
    setFocusChanged(undefined);
    return heard;
}
const said = (heard: readonly (Focus | undefined)[]): string[] =>
    heard.map((focus) => (focus ? `${focus.item + 1} of ${focus.count}: ${focus.label?.text ?? "?"}` : "over"));

const port_name = (i: number): string => plainText(port_ptr(i).name);

test("a list says which entry of the whole list the cursor is on, and what is written there", () => {
    let port: number | undefined;
    const heard = tour([DOWN, UP, UP, RIGHT, RIGHT, RIGHT, DOWN, ENTER], () => {
        port = choose_from_list(List.port, fill_list(count_to(23)));
    });
    // up from the first entry does nothing; a window further, and to the end; then only the cursor moves
    const entries = [0, 1, 0, 10, 13, 14, 15];
    assert.deepEqual(said(heard), [...entries.map((i) => `${i + 1} of 23: ${port_name(i)}`), "over"]);
    assert.equal(port, 15);
    assert.deepEqual([heard[0]!.x, heard[0]!.y, heard[0]!.w, heard[0]!.h], [61 * 8, 40 + 120 + 32, 16 * 8, 16]);
    assert.equal(heard[0]!.enabled, true);
    assert.equal(itemLabels.list, undefined);
});

test("a row is one text for a listener, and its parts say where they come from", () => {
    g.set_inventory(0, 3);
    g.set_inventory(1, 7);
    item_ptr(7).kind |= 0x10; // worn
    const items = tour([DOWN, ESC], () => {
        assert.equal(choose_from_list(List.item, inventory_count_items()), undefined);
    });
    const item_name = (i: number): string => plainText(item_ptr(i).name);
    assert.deepEqual(said(items), [`1 of 2: ${item_name(3)}`, `2 of 2: *${item_name(7)}`, "over"]);
    assert.deepEqual(items[1]!.label!.parts!.at(-1)!.source, { kind: "name", of: "item", id: 7, field: "name" });

    g.set_list_result(LIST_GOODS_NUMBERS + 2, 345);
    const goods = tour([ENTER], () => ui_list_window(List.goods | ListFlag.close, fill_list([2])));
    assert.deepEqual(said(goods), ["1 of 1: Pepper 345", "over"]);
    assert.deepEqual(goods[0]!.label!.parts!.at(-1)!.args, [345]);

    const discoveries = tour([ENTER], () => ui_list_window(List.discovery | ListFlag.close, fill_list([1])));
    assert.deepEqual(said(discoveries), ["1 of 1: Rosetta Stone", "over"]);
    assert.deepEqual(discoveries[0]!.label!.parts![0]!.source, { kind: "file", file: "COLONY.DAT", from: 0x125 });
});

test("a list stays at the rows that were seen last, unless it has become shorter", () => {
    const first_row = (count: number): number => tour([ESC], () => ui_list_window(List.port | ListFlag.close, fill_list(count_to(count))))[0]!.item;
    host.attach(new Typist([RIGHT, LEFT, RIGHT, ESC]));
    assert.equal(ui_list_window(List.port | ListFlag.close, fill_list(count_to(30))), NOTHING_CHOSEN);
    assert.equal(g.list_windows(List.port).first_row, 10);
    assert.equal(first_row(30), 10);
    assert.equal(first_row(12), 2);
    assert.equal(first_row(5), 0);
});

test("the pictures of lists and of the number pad are explained by the drawing trace, and nothing is left of them", () => {
    const replay = new TraceReplay();
    setGfxTrace((op) => replay.draw(op));
    host.attach(new Typist([DOWN, RIGHT, ENTER]));
    g.hero_id = 2;
    g.set_mate_roster(0, 9);
    assert.equal(choose_from_list(List.person, person_list_hero_and_crew()), 9);
    host.attach(new Typist(typed("42\r")));
    assert.equal(ask_number(0, 50), 42);
    assert.equal(replay.difference(), undefined);
    assert.equal(g.window_stack_top, 0);
    assert.ok(screen.readCopy().every((color) => color === 0));
});

test("the number pad calculates, but Enter doesn't finish a calculation", () => {
    const asked = (text: string, min = 0, max = 100_000): number | undefined => {
        host.attach(new Typist(typed(text)));
        return ask_number(min, max);
    };
    assert.equal(asked("5+3=\r"), 8);
    assert.equal(asked("5+3\r"), 5);
    assert.equal(asked("5*3\r"), 3);
    assert.equal(asked("2+3*4=\r"), 14);
    assert.equal(asked("7/0=\r"), 0);
    assert.equal(asked("?\r", 0, 1234), 1234); // the maximum
    assert.equal(asked("?/2=\r", 0, 1001), 500);
    assert.equal(asked("7\r12\r", 10, 20), 12); // 7 is too small
    assert.equal(asked("12\x1B"), undefined);
    assert.equal(asked("99999990\r", 0, 600_000_000), 99_999_999);

    const shown: TextShown[] = [];
    setTextShown((text) => shown.push(text));
    host.attach(new Typist([ESC, ...typed("12\r")])); // without g.numpad_cancellable, Esc does nothing
    assert.equal(ui_number_pad(0, 100), 12);
    assert.deepEqual(shown.map(({ text }) => text.trim()).filter((text) => text), ["0", "1", "12"]);
});

test("with the option number_pad_enter, Enter finishes the calculation", () => {
    const results = (): (number | undefined)[] => ["5+3", "5*3", "2+3*4", "9-4-3", "7", "5+3=", "5+3=*2", "5+", "5*", "2+3*", "2+3+", "4-4", "0", "5=*"].map((text) => {
        host.attach(new Typist(typed(`${text}\r`)));
        return ask_number(0, 100);
    });
    assert.deepEqual(results(), [5, 3, 2, 5, 7, 8, 2, 5, 0, 2, 5, 4, 0, 5]);
    setOption("number_pad_enter", true);
    assert.deepEqual(results(), [8, 15, 14, 2, 7, 8, 16, 5, 5, 5, 5, 0, 0, 5]);
    const deleting = (): (number | undefined)[] => ["12\b", "12\b3", "7\b\b", "\b5", "60+5\b", "60+12\b3", "6*\b7", "5+\b*2", "12+30=\b", "12+30=\b+1", "?\b", "15,\b,"].map((text) => {
        host.attach(new Typist(typed(`${text}\r`)));
        return ask_number(0, 1000);
    });
    assert.deepEqual(deleting(), [1, 13, 0, 5, 60, 73, 42, 10, 4, 5, 100, 1], "Backspace takes the last digit away; after an operator there is none");
    const DEL = 0x5300;
    const cleared = (before: string, after: string): number | undefined => {
        host.attach(new Typist([...typed(before), DEL, ...typed(`${after}\r`)]));
        return ask_number(0, 1000);
    };
    assert.deepEqual([cleared("12", "3"), cleared("5+3", "4"), cleared("5+3=", ""), cleared("5+", "7")], [3, 4, 0, 7], "Del is AC");
    setOption("number_pad_enter", false);
    assert.deepEqual(deleting().slice(0, 4), [12, 123, 7, 5], "in the original it does nothing");
    setOption("number_pad_enter", true);
    host.attach(new Typist(typed("60+50\r12\r"))); // what is too much isn't accepted, as before
    assert.equal(ask_number(0, 100), 12);
});

test("option number_pad_steps: Left and Right change the number, faster while they are held", () => {
    /** Presses these keys one after another; `R` and `L`: Right and Left once, `r` and `l`: held, so that they come again so many times, `apart` timer interrupts after another: 29 are a tenth of a second. */
    const asked = (keys: readonly (string | number)[], max: number, apart = 29): number | undefined => {
        const all: { key: number; held: boolean }[] = [];
        keys.forEach((key, i) => {
            if (typeof key === "number") {
                return;
            }
            const code = { r: RIGHT, l: LEFT, R: RIGHT, L: LEFT }[key];
            if (code === undefined) {
                all.push(...typed(key).map((one) => ({ key: one, held: false })));
                return;
            }
            const times = keys[i + 1];
            all.push({ key: code, held: false }, ...Array.from({ length: typeof times === "number" ? times : 0 }, () => ({ key: code, held: true })));
        });
        let taken = -1;
        host.attach(new class extends Typist {
            public override key(ah: number): number {
                const key = super.key(ah);
                taken += ah === 0 && key !== 0 ? 1 : 0;
                return key;
            }
            public get arrowIsHeld(): boolean {
                return all[taken]?.held ?? false;
            }
            public get irq0(): number {
                return taken * apart;
            }
        }(all.map(({ key }) => key)));
        return ask_number(0, max);
    };
    assert.equal(asked(["R", "R", "L", "\r"], 100), 0, "the original ignores them");
    setOption("number_pad_steps", true);
    assert.equal(asked(["R", "R", "R", "L", "\r"], 100), 2);
    assert.equal(asked(["L", "\r"], 100), 0, "not below 0");
    assert.equal(asked(["?", "R", "L", "\r"], 45), 44, "not above the maximum");
    assert.equal(asked(["r", 30, "\r"], 45), 31, "of few always one");
    assert.equal(asked(["r", 15, "\r"], 500), 60, "to 10, and then by tens");
    assert.equal(asked(["r", 40, "\r"], 90_000), 11_000, "by ones, tens, hundreds and thousands");
    assert.equal(asked(["?", "l", 400, "\r"], 90_000), 0);
    const held = [30, 60, 70, 80, 90].map((times) => asked(["r", times, "\r"], 1000, 10)); // 30 times a second, as a keyboard does, up to 3 s
    assert.deepEqual(held, [20, 200, 500, 800, 1000], "by ones, tens and hundreds, ten times a second");
    assert.equal(asked(["37", "r", 15, "\r"], 500), 90, "from 37 to 48, and then 50, 60 ... 90");
    assert.equal(asked(["1", "2", "R", "\r"], 100), 13);
    assert.equal(asked(["5+", "R", "R", "=\r"], 100), 7);
    assert.equal(asked(["5+3=", "R", "\r"], 100), 9);
});

test("option number_pad_drag: the number pad keeps its number when it is moved", () => {
    g.mouse_present = 1;
    /** Types 12, drags the pad by its handle, so many pixels to the right and down, and presses Enter. Returns the number, what the pad has shown, and how far it is away. */
    const drag = (right: number, down: number): unknown => {
        const [from_x, from_y] = [g.numpad_x, g.numpad_y], texts: string[] = [], keys = typed("12");
        let questions = 0, looks = 0;
        setTextShown(({ text }) => texts.push(text.trim()));
        host.attach({
            hasMouse: true, io: () => 0, sound: () => 0,
            key: (ah) => {
                const key = keys[0] ?? (questions > 90 ? ENTER : 0);
                if (ah === 1 && ++looks < 8) {
                    return 0;
                }
                if (ah === 0) {
                    looks = 0;
                    keys.shift();
                }
                return key as u16;
            },
            mouse: (ax) => {
                if (ax !== 3) {
                    return { buttons: 0, x: 0, y: 0 };
                }
                const at = keys.length === 0 ? ++questions : 0, moved = at > 40 ? 1 : 0;
                return { buttons: at >= 10 && at < 80 ? 1 : 0, x: from_x + 24 + moved * right, y: from_y + 30 + moved * down + 40 };
            },
        });
        const number = ask_number(0, 100);
        setTextShown(undefined);
        const result = [number, texts.filter((text) => text), [g.numpad_x - from_x, g.numpad_y - from_y]];
        [g.numpad_x, g.numpad_y] = [from_x, from_y];
        return result;
    };
    const original = [drag(-50, -20), drag(0, 0)];
    setOption("number_pad_drag", true);
    assert.deepEqual([...original, drag(-50, -20), drag(0, 0)], [
        [12, ["0", "1", "12"], [-56, -20]], [12, ["0", "1", "12"], [0, 0]], // then it's empty
        [12, ["0", "1", "12", "12"], [-56, -20]], [12, ["0", "1", "12"], [0, 0]], // a click does nothing
    ]);
    g.mouse_present = 0;
});

test("option number_pad_drag: the bar follows the mouse beyond its ends", () => {
    g.mouse_present = 1;
    /** Presses the button in the middle of the bar, jumps far to this side, and releases it there. */
    const pull = (far: number): number | undefined => {
        let questions = 0, is_done = false;
        host.attach({
            hasMouse: true, io: () => 0, sound: () => 0,
            key: (ah) => {
                const key = questions > 90 && !is_done ? ENTER : 0;
                is_done ||= ah === 0;
                return key as u16;
            },
            mouse: (ax) => {
                const at = ax === 3 ? ++questions : 0;
                return { buttons: at >= 10 && at < 80 ? 1 : 0, x: g.numpad_x + 21 + 50 + (at > 40 ? far : 0), y: g.numpad_y + 12 + 40 };
            },
        });
        return ask_number(0, 100);
    };
    const original = [pull(200), pull(-200), pull(20)];
    setOption("number_pad_drag", true);
    assert.deepEqual([...original, pull(200), pull(-200), pull(20)], [50, 50, 70, 100, 0, 70]);
    g.mouse_present = 0;
});

test("option hover_selects: in a list the cursor goes to the row under the pointer", () => {
    g.hero_id = 2;
    [9, 10, 11].forEach((mate, i) => g.set_mate_roster(i, mate));
    g.mouse_present = 1;
    const chosen = (): number | undefined => {
        host.attach(new class extends Typist {
            public readonly hasMouse = true;
            /** It lies on the third row, in the picture of 480 rows. */
            public mouse(ax: number): { buttons: 0; x: number; y: number } {
                const row = g.menu_hit_rects(2);
                return ax === 3 ? { buttons: 0, x: row.left + 8, y: row.top + 8 + 40 } : { buttons: 0, x: 0, y: 0 };
            }
        }([ENTER]));
        return choose_from_list(List.person, person_list_hero_and_crew());
    };
    assert.equal(chosen(), 2, "the first row, as in the original: the hero");
    setOption("hover_selects", true);
    assert.equal(chosen(), 10);
    g.mouse_present = 0;
});

test("gold: never more than 600 million, and prices from 32,768 on can't be paid", () => {
    g.gold = 1000;
    assert.deepEqual([gold_spend(1001), g.gold], [0, 1000]);
    assert.deepEqual([gold_spend(1000), g.gold], [1, 0]);
    gold_add(-1);
    assert.equal(g.gold, 0xFFFFFFFF); // nobody asks whether there is enough
    g.gold = 599_999_999;
    gold_add(5);
    assert.equal(g.gold, 600_000_000);
    assert.equal(gold_spend(-32768), 0); // 32,768 in 16 bits
});

test("on a map, a listener learns the cell and where it is", () => {
    let cell = -1;
    const heard = tour([RIGHT, UP, UP, LEFT, ESC], () => {
        cell = ui_map_cursor(96, 8, 24, 24, 16, 16, 24);
    });
    assert.deepEqual(heard.map((focus) => focus?.item), [24, 25, 1, 22 * 24 + 1, 22 * 24, undefined]);
    assert.deepEqual(heard[1], { item: 25, count: 576, enabled: true, label: undefined, x: 112, y: 40 + 24, w: 32, h: 32 });
    assert.equal(cell, -1);
    assert.equal(g.window_stack_top, 0);
});

test("with a narrow font, the columns of a list stand where they do in the original", () => {
    const starts = (): number[][] => {
        const shown: TextShown[] = [];
        g.set_list_result(LIST_GOODS_NUMBERS + 2, 345);
        g.set_list_result(LIST_GOODS_NUMBERS + 21, 12);
        tour([ENTER], () => setTextShown((text) => shown.push(text)) ?? ui_list_window(List.goods | ListFlag.close, fill_list([2, 21])));
        setTextShown(undefined);
        return shown.filter(({ text }) => /\d$/.test(text)).map(({ x, text }) => [x, text.length]);
    };
    const original = starts();
    assert.deepEqual(original, [[55 * 8 + 15 * 8, 6], [55 * 8 + 15 * 8, 6]]);
    set_text_font(new PixelFont((code) => (code >= 0x20 && code < 0x80 ? { width: 5, rows: new Array<number>(16).fill(0b11110) } : undefined)));
    assert.deepEqual(starts().map(([x]) => x), original.map(([x]) => x));

    /** The screen with the cursor on the 11th port, when `first` was the first one in the window at the beginning. */
    const last_picture = (first: number): Uint8Array => {
        let picture = screen.readCopy();
        g.list_windows(List.port).first_row = first;
        host.attach(new Typist([...new Array<number>(10 - first).fill(DOWN), ESC]));
        setFocusChanged((focus) => (picture = focus ? screen.readCopy() : picture));
        ui_list_window(List.port | ListFlag.close, fill_list(count_to(23)));
        return picture;
    };
    const scrolled = last_picture(0);
    assert.ok(scrolled.some((color) => color !== 0));
    assert.deepEqual(scrolled, last_picture(1)); // nothing is left of the rows that stood there before
});
