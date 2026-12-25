import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { text_columns, text_puts } from "../src/game/kl/text/console.ts";
import { ORIGINAL_FONT, set_text_font } from "../src/game/kl/text/font.ts";
import { PixelFont } from "../src/game/kl/text/pixel_font.ts";
import { call_far } from "../src/game/machine/far_call.ts";
import { type DrawOp, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { type Focus, setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { setTextShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import { person_list_hero_and_crew } from "../src/game/main_exe/core/crew.ts";
import { menu_load } from "../src/game/main_exe/core/messages.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { port_draw_side_panels } from "../src/game/main_exe/port/side_panels.ts";
import { choose_from_list, List } from "../src/game/main_exe/ui/list.ts";
import { menu_in_window, ui_yes_no } from "../src/game/main_exe/ui/menu.ts";
import { Named, ui_name_entry_prompt, name_entry } from "../src/game/main_exe/ui/name_entry.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../src/game/main_exe/ui/picker.ts";
import { ui_open_window, ui_window_close, ui_window_open } from "../src/game/main_exe/ui/window.ts";
import { startGame } from "./game-state.ts";
import { TraceReplay } from "./trace-replay.ts";
import { Typist } from "./typist.ts";

const [ENTER, ESC, UP, DOWN, RIGHT] = [0x1C0D, 0x011B, 0x4800, 0x5000, 0x4D00] as const;

const stopListening = (): void => {
    setGfxTrace(undefined);
    setTextShown(undefined);
    setFocusChanged(undefined);
    set_text_font(ORIGINAL_FONT);
};
beforeEach(startGame);
afterEach(stopListening);

/** What a listener hears while `run` runs: the cursor on an item, e.g. "1 of 3: New Game", or "over". */
function cursor_tour(keys: readonly number[], run: () => void): string[] {
    const heard: string[] = [];
    host.attach(new Typist(keys));
    setFocusChanged((focus) => heard.push(focus ? `${focus.item} of ${focus.count}: ${focus.label?.text ?? "?"}${focus.enabled ? "" : " (grey)"}` : "over"));
    run();
    setFocusChanged(undefined);
    return heard;
}

/** The start menu. */
const title_menu = (cancellable = 0): number => withBuffer(256, (text: number) => withBuffer(8, (items: number) => {
    menu_load(56, items, text);
    ui_open_window(33, 48, 13, 112, 0);
    return menu_in_window(33, 48, 3, 32, items, cancellable);
}));

test("a window reports itself as one operation, and while it grows as a window of every width", () => {
    let ops: DrawOp[] = [];
    const replay = new TraceReplay();
    setGfxTrace((op) => {
        ops.push(op);
        replay.draw(op);
    });
    const places = (): (string | number)[][] => ops.map((op) => ("x" in op ? [op.kind, op.x, op.y, op.w, op.h] : [op.kind]));

    g.options &= ~1; // no animations
    ui_open_window(10, 40, 8, 96, 2);
    assert.deepEqual(places(), [["copyRect", 80, 80, 64, 96], ["window", 80, 80, 64, 96]]);
    assert.deepEqual([ops[1]].map((op) => op?.kind === "window" && [op.style, op.shadow]), [[2, false]]);

    ops = [];
    ui_window_open(10, 40, 8, 96, 1); // the shadow belongs to the area
    assert.deepEqual(places(), [["copyRect", 80, 80, 72, 100], ["window", 80, 80, 68, 100]]);
    assert.deepEqual([ops[1]].map((op) => op?.kind === "window" && [op.style, op.shadow]), [[1, true]]);

    ops = [];
    host.attach(new Typist([]));
    g.options |= 1;
    ui_open_window(20, 8, 8, 32, 0);
    assert.deepEqual(places().slice(1), [["window", 176, 48, 32, 32], ["window", 168, 48, 48, 32], ["window", 160, 48, 64, 32]]);

    ops = [];
    ui_window_close(); // in bands from both ends
    assert.deepEqual([...new Set(places().map(([kind]) => kind))], ["copyRect"]);
    ui_window_close();
    ui_window_close();
    assert.equal(replay.difference(), undefined);
    assert.equal(g.window_stack_top, 0);
    assert.ok(screen.readCopy().every((color) => color === 0));
});

test("a listener learns which item the cursor is on, and what it's called", () => {
    const all: (Focus | undefined)[] = [];
    let answer = -1;
    const heard = cursor_tour([UP, UP, 0x3920, ENTER], () => {
        answer = title_menu();
    });
    assert.deepEqual(heard, ["0 of 3: Load Game", "2 of 3: Quit Game", "1 of 3: New Game", "over"]);
    assert.equal(answer, 1);

    host.attach(new Typist([ESC, ENTER])); // Esc isn't allowed here, so the menu begins again
    setFocusChanged((focus) => all.push(focus));
    title_menu();
    assert.deepEqual(all[0], {
        item: 0, count: 3, enabled: true, label: { text: "Load Game", source: { kind: "menu", menu: 56, item: 0 } },
        x: 34 * 8, y: 40 + 48 + 16, w: 88, h: 16,
    });
    assert.deepEqual(all.map((focus) => focus?.item), [0, undefined, 0, undefined]);

    g.menu_disabled_mask = 1;
    assert.deepEqual(cursor_tour([ENTER, DOWN, ENTER], title_menu), ["0 of 3: Load Game (grey)", "1 of 3: New Game", "over"]);
    assert.equal(g.menu_disabled_mask, 0);
});

test("buttons that are pictures have names too, or none if nobody says", () => {
    let answer = -1;
    assert.deepEqual(cursor_tour([RIGHT, ENTER], () => (answer = ui_yes_no())), ["0 of 2: Yes", "1 of 2: No", "over"]);
    assert.equal(answer, 0);
    assert.deepEqual(cursor_tour([ENTER], () => (answer = ui_yes_no())), ["0 of 2: Yes", "over"]);
    assert.equal(answer, 1);
    assert.deepEqual(cursor_tour([ESC], () => (answer = ui_grid_picker(2, 1, Grid.cancellable))), ["0 of 2: ?", "over"]);
    assert.equal(answer, CANCELLED);
});

test("typing a name: the cursor goes to the letters, and they appear on the screen", () => {
    const shown: TextShown[] = [];
    ui_name_entry_prompt(2, 8);
    const BUF = 0xD000;
    let answer = -1;
    const heard = cursor_tour([0x1E41, 0x2E63, 0x0E08, 0x1F62, 0x3930, ENTER], () => { // A, c, backspace, b, 0
        setTextShown((text) => shown.push(text));
        answer = name_entry(8, BUF);
    });
    assert.equal(answer, Named.done);
    assert.equal(Buffer.from(ds.readCopy(BUF, 4)).toString("latin1"), "Ab0\0");
    assert.deepEqual(heard.map((text) => text.replace(/.*: /, "")), ["Esc", "A", "c", "Del", "b", "0", "over"]);
    assert.deepEqual(shown.filter(({ y, text }) => y === 344 && text !== "_").map(({ x, text }) => [x, text]), [
        [168, "A"], [176, "c"], [176, " "], [176, "b"], [184, "0"],
    ]);

    host.attach(new Typist([ENTER]));
    assert.equal(name_entry(8, BUF), Named.empty);
    host.attach(new Typist([0x1E41, ESC]));
    assert.equal(name_entry(8, BUF), Named.esc);
    assert.equal(ds.rd8(BUF), 0x41); // the old name stays
    assert.equal(ds.rd8(BUF + 1), 0x62);
});

test("with a narrow font, menus and panels stay centred", () => {
    const wide = text_columns(G.str_supply_port);
    set_text_font(new PixelFont((code) => (code >= 0x20 && code < 0x80 ? { width: 5, rows: new Array<number>(16).fill(0b11110) } : undefined)));
    assert.equal(text_columns(G.str_supply_port), Math.ceil((wide * 5) / 8));

    /** Middle of what is written, in pixels. */
    const middles = (run: () => void): Map<string, number> => {
        const found = new Map<string, number>();
        setTextShown(({ text, x }) => found.set(text.trim(), x + (text.length * 5) / 2));
        run();
        setTextShown(undefined);
        return found;
    };
    host.attach(new Typist([ENTER]));
    const menu = middles(title_menu);
    const inside = 35 * 8 + (Math.ceil((9 * 5) / 8) * 8) / 2; // the text area begins at column 35; the widest item has 9 letters
    for (const item of ["Load Game", "New Game", "Quit Game"]) {
        assert.ok(Math.abs(menu.get(item)! - inside) <= 1, `${item}: ${menu.get(item)}, not ${inside}`);
    }
    g.cur_port = 0;
    const panel = middles(port_draw_side_panels);
    for (const text of ["Lisbon", "Iberia"]) {
        assert.ok(Math.abs(panel.get(text)! - 70 * 8) <= 8, `${text}: ${panel.get(text)}`);
    }
});

test("a far pointer leads to the ported function; another one is an error that says where it points", () => {
    g.text_color = 5;
    call_far(0x1FC43CA6 + 0); // ui_yesno_draw
    assert.throws(() => call_far(0x2E5F0001), /not ported yet: .*1E5F:0001/);
    text_puts(G.str_window_colors);
    assert.equal(g.text_color, 0);
});

/** Somebody who clicks at these places, one after another, and has no keys. */
class Clicks extends Typist {
    public readonly hasMouse = true;
    readonly #spots: readonly (readonly [x: number, y: number])[];
    #questions = 0;

    public constructor(...spots: readonly (readonly [x: number, y: number])[]) {
        super([]);
        this.#spots = spots;
    }
    /** So many clicks have begun. */
    public get made(): number {
        return Math.min(Math.ceil(this.#questions / 40), this.#spots.length);
    }
    public mouse(ax: number): { buttons: 0 | 1; x: number; y: number } {
        if (ax !== 3) {
            return { buttons: 0, x: 0, y: 0 };
        }
        const n = Math.floor(this.#questions / 40), at = this.#questions++ % 40, spot = this.#spots[n] ?? this.#spots.at(-1)!;
        assert.ok(n < this.#spots.length + 10, "the menu is still open after all clicks");
        return { buttons: at >= 20 && n < this.#spots.length ? 1 : 0, x: spot[0], y: spot[1] + 40 }; // in the picture of 480 rows
    }
}

test("option click_beside_closes: a click on another open window doesn't close a menu or a list", () => {
    g.options &= ~1;
    g.mouse_present = 1;
    setOption("click_beside_closes", true);
    ui_window_open(2, 250, 20, 100, 0); // like "Remaining Cargo"
    const ON_WINDOW = [60, 300] as const, NOWHERE = [500, 370] as const;
    const clicks = new Clicks(ON_WINDOW, ON_WINDOW, NOWHERE);
    host.attach(clicks);
    assert.equal(title_menu(1), CANCELLED);
    assert.equal(clicks.made, 3);
    ui_window_close();

    const in_list = new Clicks(ON_WINDOW, NOWHERE);
    host.attach(in_list);
    assert.equal(choose_from_list(List.person, person_list_hero_and_crew()), undefined);
    assert.equal(in_list.made, 2);
    setOption("click_beside_closes", false);
    g.mouse_present = 0;
});

test("option hover_selects: a pointer that only lies there after a click selects nothing in the next menu", () => {
    g.options &= ~1;
    g.mouse_present = 1;
    setOption("hover_selects", true);
    const SPOT = [300, 108] as const; // the second item
    host.attach(new Clicks(SPOT));
    assert.equal(title_menu(), 1);
    const lies_at = ([x, y]: readonly [number, number]): number => {
        host.attach(new class extends Typist {
            public readonly hasMouse = true;
            public mouse(): { buttons: 0; x: number; y: number } {
                return { buttons: 0, x, y: y + 40 };
            }
        }([ENTER]));
        return title_menu();
    };
    assert.equal(lies_at(SPOT), 0);
    assert.equal(lies_at([SPOT[0] + 1, SPOT[1]]), 1, "now it has moved");
    setOption("hover_selects", false);
    g.mouse_present = 0;
});
