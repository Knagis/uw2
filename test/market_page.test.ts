// Option `market_rate_one_page`: Market Rate shows all goods of a kind on one longer parchment. With the option off the tables are compared with the original (decomp repo,
// tools/port/tests/market.py).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { afterEach, test } from "node:test";
import { play, type Script } from "../scripts/bot/game.ts";
import { Keys } from "../scripts/bot/device.ts";
import { Hands, MenuOf } from "../scripts/bot/hands.ts";
import { handle_interrupts } from "../scripts/bot/interrupts.ts";
import { START } from "../scripts/bot/make_start.ts";
import { g } from "../src/game/gen/globals.ts";
import { setTextShown, textShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { gameRow, SCREEN_W, screen } from "../src/game/machine/vga.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { draw_long_parchment, ui_draw_parchment } from "../src/game/main_exe/port/building.ts";
import type { u16 } from "../src/game/x86/int.ts";

afterEach(() => setOption("market_rate_one_page", false));

const SPICES = 0, SPECIAL = 1, FOOD = 2, MARKET_RATE = 3;
/** The parchment on the screen: its corner and its size. */
const LEFT = 104, TOP = gameRow(136), WIDTH = 368, HEIGHT = 152, ROW = 24;

interface Seen {
    readonly pixels: Uint8Array;
    readonly texts: readonly TextShown[];
}
/** The screen and what was written since the last one: after Market Rate for each of these kinds of goods, and after Esc. */
function tables(option: boolean, kinds: readonly number[]): Seen[] {
    setOption("market_rate_one_page", option);
    const seen: Seen[] = [], h = new Hands(handle_interrupts);
    play(readFileSync(START), (function* (): Script {
        yield* h.load();
        yield* h.enter(Building.market);
        let texts: TextShown[] = [];
        const before = textShown;
        setTextShown((shown) => {
            texts.push(shown);
            before?.(shown);
        });
        const look = (): void => {
            seen.push({ pixels: screen.readCopy(), texts });
            texts = [];
        };
        yield* h.choose(MenuOf.market, MARKET_RATE);
        for (const item of kinds) {
            yield* h.answer({ item });
            look();
        }
        yield* h.answer({ key: Keys.esc });
        look();
    })());
    return seen;
}
/** `rows` rows from row y of the picture on, from pixel x on, w wide. */
const part = (pixels: Uint8Array, x: number, y: number, w: number, rows: number): number[] => Array.from({ length: rows }, (_, i) => [...pixels.subarray((y + i) * SCREEN_W + x, (y + i) * SCREEN_W + x + w)]).flat();

const names_from = (texts: readonly TextShown[]): TextShown[] => texts.filter(({ source, x, y }) => source?.kind === "literal" && x === 160 && y > gameRow(144));

test("all goods of a kind stand below each other, in the same places as before", () => {
    const [spices, food] = tables(true, [SPICES, FOOD]) as [Seen, Seen];
    for (const [{ texts }, names] of [[spices, ["Clove", "Cinnamon", "Pepper", "Nutmeg", "Pimento", "Ginger"]], [food, ["Sugar", "Cheese", "Fish", "Grain", "Olive Oil", "Wine", "Rock Salt"]]] as const) {
        const rows = names_from(texts);
        assert.deepEqual(rows.map(({ text }) => text.trim()), names);
        assert.deepEqual(rows.map(({ y }) => y), names.map((_, i) => gameRow(168 + ROW * i)));
    }
});

test("the longer parchment: the edges of the original's, its lower end further down, and nothing else on the screen changes", () => {
    const [[old_food], [food]] = [tables(false, [FOOD]) as [Seen, Seen], tables(true, [FOOD]) as [Seen, Seen]];
    const more = 2 * ROW, height = HEIGHT + more;
    assert.deepEqual(part(food.pixels, LEFT, TOP, WIDTH, 20), part(old_food.pixels, LEFT, TOP, WIDTH, 20), "its upper end");
    assert.deepEqual(part(food.pixels, LEFT, TOP + height - 6, WIDTH, 6), part(old_food.pixels, LEFT, TOP + HEIGHT - 6, WIDTH, 6), "its lower end");
    const straight = part(old_food.pixels, LEFT, TOP + 90, 24, 2); // the left edge is the same in every other row
    for (let y = 60; y < 60 + more + 30; y += 2) {
        assert.deepEqual(part(food.pixels, LEFT, TOP + y, 10, 2), [...straight.slice(0, 10), ...straight.slice(24, 34)], `row ${y}`);
    }
    for (let y = 0; y < 480; y++) {
        for (let x = 0; x < SCREEN_W; x++) {
            if (x < LEFT || x >= LEFT + WIDTH || y < TOP || y >= TOP + height) {
                assert.equal(food.pixels[y * SCREEN_W + x], old_food.pixels[y * SCREEN_W + x], `${x}, ${y}`);
            }
        }
    }
});

test("nothing is left of a longer table: neither beside a shorter one, nor in the menu", () => {
    const kinds = [FOOD, SPICES, SPECIAL];
    const [old, now] = [tables(false, kinds), tables(true, kinds)];
    assert.deepEqual(now[2]!.pixels, old[2]!.pixels, "a table with five goods");
    assert.deepEqual(now[3]!.pixels, old[3]!.pixels, "back in the menu");
    assert.deepEqual(tables(true, [SPICES])[0]!.pixels, now[1]!.pixels, "six goods after seven");
});

test("the window stack and the text area are as after the original's parchment", () => {
    tables(false, [SPECIAL]);
    ui_draw_parchment();
    const before = [g.window_stack_top, g.text_left, g.text_right];
    draw_long_parchment(48 as u16);
    assert.deepEqual([g.window_stack_top, g.text_left, g.text_right], before);
});
