// Conveniences of the controls (part 2a), on and off, in the running game: Left and Right through the four menus (menu_keys), menus that remember (menus_remember), the mouse wheel
// (mouse_wheel, number_pad_steps), Space as Enter (more_shortcuts), and holding the mouse on "less" and "more" (hold_less_more). With all of them off the game is compared with the original
// elsewhere.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import type { LoggedInput } from "../src/game/machine/input_log.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { journal_add_entry, LogKind } from "../src/game/main_exe/core/journal.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import type { Input } from "../src/game/shared/input_ring.ts";
import { host, type MouseAnswer } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { set_hit_rect } from "../src/game/main_exe/ui/menu.ts";
import { menu_memory } from "../src/game/main_exe/ui/menu_memory.ts";
import { name_entry } from "../src/game/main_exe/ui/name_entry.ts";
import { ask_number } from "../src/game/main_exe/ui/number_pad.ts";
import { pick } from "../src/game/main_exe/ui/picker.ts";
import { GAME_Y, screen } from "../src/game/machine/vga.ts";
import { mouse_hide, mouse_show } from "../src/game/kl/input/mouse.ts";
import { redraw_whole_view } from "../src/game/main_exe/port/panel_menus.ts";
import { startGame } from "./game-state.ts";
import { Typist } from "./typist.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, STREET, toSea, toStreet } from "./live-walk.ts";

const OPTIONS: readonly OptionId[] = ["menu_keys", "menus_remember", "mouse_wheel", "number_pad_steps", "more_shortcuts", "hold_less_more", "map_scroll", "hover_selects", "list_drag"];
afterEach(() => {
    OPTIONS.forEach((id) => setOption(id, false));
    setFocusChanged(undefined);
    setSceneShown(undefined);
});

const UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00, ENTER = 0x1C0D, ESC = 0x011B, SPACE = 0x3920;
const F1 = 0x3B00, F2 = 0x3C00, F3 = 0x3D00, F4 = 0x3E00, PAD_6 = 0x4D36, J = 0x246A, M = 0x326D;

/** One key or another input, so many milliseconds after the one before. */
const PAUSE = 400;

/** What the player does: a key, another input, or something with the mouse. */
type Act = number | Input | ((player: Player, at: number) => void);

interface Where {
    /** A game from gameAtSea: then it begins at sea. */
    readonly saves?: Uint8Array;
    /** Called when the game is there. */
    readonly begin?: () => void;
    /** What there is to see after each act; `on`: what the cursor is on. */
    readonly look?: (on: string) => string;
}

/**
 * Does this in the street of Lisbon, or at sea, one act every PAUSE ms, with these options on. Returns what the cursor was on after each of them ("": no menu is open), or what `look` says, and
 * the inputs that the game has taken.
 */
function play(acts: readonly Act[], options: readonly OptionId[], { saves, begin, look }: Where = {}): { readonly seen: string[]; readonly log: readonly LoggedInput[] } {
    const player = toStreet(new Player());
    const from = saves ? STREET + 9000 : STREET;
    if (saves) {
        toSea(player, STREET + 500);
    }
    acts.forEach((act, i) => {
        const at = from + PAUSE * (i + 1);
        if (typeof act === "function") {
            act(player, at);
        } else {
            player.plan({ at, input: typeof act === "number" ? { key: act } : act });
        }
    });
    const { game, live } = liveGame(player, saves, true);
    OPTIONS.forEach((id) => setOption(id, options.includes(id)));
    let on = "", has_begun = false;
    setFocusChanged((focus) => {
        on = focus?.label?.text ?? "";
    });
    const seen: string[] = [];
    player.onPublish = () => {
        if (!has_begun && player.real > from) {
            has_begun = true;
            begin?.();
        }
        if (player.real > from + PAUSE * (seen.length + 2) - 20) {
            seen.push(look?.(on) ?? on);
        }
        if (seen.length === acts.length) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    return { seen, log: live.log };
}
const cursorsWith = (acts: readonly Act[], options: readonly OptionId[], where?: Where): string[] => play(acts, options, where).seen;

/** Twenty items for the hero, so that their list scrolls. */
const items = (): void => {
    for (let i = 0; i < 20; i++) {
        g.set_inventory(i, 30 + i);
    }
};

const turn = (wheel: number): Input => ({ wheel });
const nothing = (): void => {};
/** Info > Item: the list of the items. */
const ITEMS = [F3, DOWN, DOWN, ENTER] as const;
/** A game at sea, where the hero has a ship. */
const AT_SEA = gameAtSea();

// ------------------------------------------------------------ from one menu to the next
test("Left and Right go through the four menus, and around", () => {
    assert.deepEqual(cursorsWith([F1, RIGHT, RIGHT, RIGHT, RIGHT, LEFT, PAD_6, ESC], ["menu_keys"]), ["Fleet Info", "Change Captain", "Mate Info", "Auto Sail", "Fleet Info", "Auto Sail", "Fleet Info", ""]);
    assert.deepEqual(cursorsWith([F1, RIGHT, LEFT, ESC], []), ["Fleet Info", "Fleet Info", "Fleet Info", ""], "the original");
    assert.deepEqual(cursorsWith([F4, UP, ENTER, RIGHT, ESC], ["menu_keys"]), ["Auto Sail", "Options", "Settings", "Fleet Info", ""], "also from the Options of Navigation");
    assert.deepEqual(cursorsWith([F3, ENTER, RIGHT, LEFT, ESC, RIGHT], ["menu_keys"]), ["Mate Info", "Joao Franco", "Joao Franco", "Joao Franco", "Mate Info", "Auto Sail"], "not in a list");
    assert.deepEqual(cursorsWith([F2, LEFT, LEFT, ESC], ["menu_keys"], { saves: AT_SEA }), ["Change Captain", "Fleet Info", "Auto Sail", ""], "at sea");
});

// ------------------------------------------------------------ menus remember the cursor
test("a menu to which one comes back has the cursor where one chose, until the street", () => {
    const keys = [F3, DOWN, ENTER, ESC, ESC, F3];
    assert.deepEqual(cursorsWith(keys, ["menus_remember"]), ["Mate Info", "Hero Info", "", "Hero Info", "", "Mate Info"]);
    assert.deepEqual(cursorsWith(keys, []), ["Mate Info", "Hero Info", "", "Mate Info", "", "Mate Info"], "the original");
});

test("a list remembers its row and how far it was scrolled", () => {
    const first = (on: string): string => `${on}, from ${g.list_windows(g.list_type).first_row}`;
    const acts = [...ITEMS, ...Array<number>(12).fill(DOWN), ENTER, ESC, ESC, ESC, ENTER];
    assert.deepEqual(cursorsWith(acts, ["menus_remember"], { begin: items, look: first }).slice(15), ["Balm, from 3", ", from 3", "Equip, from 3", "Balm, from 3", "Item, from 3", "Balm, from 3"],
        "the list, a window of the item, its menu, back to the list and to the menu Info, and the list again");
    assert.deepEqual(cursorsWith(acts, [], { begin: items, look: first }).slice(18), ["Marque (I), from 3", "Mate Info, from 3", "Joao Franco, from 0"],
        "the original keeps how far the list was scrolled, and begins at the top of it and of the menu Info");
});

test("a menu remembers what was chosen on the same way to it; a grey item gives way to the next one", () => {
    startGame();
    const menu = (count: number, grey: number, ...keys: number[]): number => {
        host.attach(new Typist(keys));
        g.menu_count = count;
        g.menu_cursor = 0;
        g.menu_disabled_mask = grey;
        for (let item = 0; item < count; item++) {
            set_hit_rect(item, 100, 100 + 16 * item, 80, 16);
        }
        return pick(1);
    };
    setOption("menus_remember", true);
    menu_memory.forget();
    assert.equal(menu(3, 0, DOWN, ENTER), 1, "three items");
    assert.equal(menu(4, 0, DOWN, DOWN, ENTER), 2, "after the second one of those three, four");
    assert.deepEqual([menu(3, 0, UP, ENTER), menu(4, 0, ENTER)], [0, 0], "back to the three, and to the four by another way");
    assert.deepEqual([menu(3, 0, DOWN, ENTER), menu(4, 0, ENTER)], [1, 2], "and again on the first way");
    assert.deepEqual([menu(3, 0b10, ENTER), menu(3, 0b100, ENTER)], [2, 0], "the next one that isn't grey, or the first");
    menu_memory.forget();
    assert.equal(menu(3, 0, ENTER), 0, "forgotten");
    setOption("menus_remember", false);
    assert.deepEqual([menu(3, 0, DOWN, ENTER), menu(3, 0, ENTER)], [1, 0], "the original");
});

// ------------------------------------------------------------ the mouse wheel
test("the wheel scrolls a list by a row; nowhere else is it taken", () => {
    const acts = [turn(1), ...ITEMS, turn(1), turn(1), turn(3), turn(-1), turn(9), turn(-20), ESC, ESC, turn(-1)];
    const { seen, log } = play(acts, ["mouse_wheel"], { begin: items });
    assert.deepEqual(seen.slice(4, 11), ["Marque (S)", "Marque (O)", "Marque (E)", "Tax Permit (P)", "Marque (H)", "Tax Permit (H)", "Marque (S)"], "down and up, not beyond the ends");
    assert.deepEqual(log.filter(({ input }) => "wheel" in input).map(({ input }) => input), [1, 1, 3, -1, 9, -20].map(turn), "in the street it's lost");
    const original = play(acts, [], { begin: items });
    assert.deepEqual(original.seen.slice(4, 11), Array<string>(7).fill("Marque (S)"), "the original");
    assert.equal(original.log.filter(({ input }) => "wheel" in input).length, 0);
});

// ------------------------------------------------------------ dragging a long list
/** The middle of this row of the list of items, counted from the first one in the window. */
const row = (n: number): [number, number] => [500, Math.round(152 + 16 * n)];
/** Presses the button on row `from` and moves to `to`, a row every `ms` milliseconds, or in that time if they are less than a row apart; holds still for `rests` and releases it. */
const pull = (from: number, to: number, ms: number, rests: number) => (player: Player, at: number): void => {
    const steps = Math.max(Math.ceil(Math.abs(to - from)), 1);
    player.plan({ at: at - 50, mouse: row(from) }, { at, mouse: [...row(from), 1] });
    for (let i = 1; i <= steps; i++) {
        player.plan({ at: at + i * ms, mouse: row(from + (to - from) * i / steps) });
    }
    player.plan({ at: at + steps * ms + rests, mouse: [...row(to), 0] });
};
const SLOWLY = [40, 120] as const, QUICKLY = [15, 0] as const;
/** The first row in the window, and what the cursor is on. */
const rows = (on: string): string => `${g.list_windows(g.list_type).first_row}: ${on}`;
const pulled = (acts: readonly Act[], ...options: OptionId[]): string[] => cursorsWith([...ITEMS, ...acts], options, { begin: items, look: rows }).slice(ITEMS.length);

test("a long list goes with the mouse that pulls it, and nothing is chosen; a click chooses", () => {
    const acts = [pull(6, 1, ...SLOWLY), nothing, pull(2, 4, ...SLOWLY), pull(5, 25, 15, 60), nothing, pull(9, -20, 10, 60), nothing, pull(3, 3.4, ...SLOWLY)];
    const seen = ["5: Tax Permit (S)", "5: Tax Permit (S)", "3: Tax Permit (O)", "0: Tax Permit (I)", "0: Tax Permit (I)", "10: Tax Permit (H)", "10: Tax Permit (H)", "10: "];
    assert.deepEqual(pulled(acts, "list_drag"), seen, "the row stays under the pointer, up to the ends of the list; the last one is chosen");
    assert.deepEqual(pulled([pull(6, 1, ...SLOWLY), nothing]), ["0: ", "0: "], "the original chooses the row where the button is released");
    const short = cursorsWith([...ITEMS, pull(0, 2, ...SLOWLY)], ["list_drag"], { begin: () => [0, 1, 2].forEach((i) => g.set_inventory(i, 30 + i)), look: rows });
    assert.deepEqual(short.slice(ITEMS.length), ["0: "], "a list that fits into its window is as in the original");
});

test("after a quick pull a long list goes on for a while, slower and slower, until a click or a key stops it", () => {
    const quick = pull(5, 4, 25, 0), click = pull(2, 2, 50, 0);
    const after = (...acts: Act[]): string[] => pulled([quick, ...acts], "list_drag", "mouse_wheel");
    assert.deepEqual(after(nothing, nothing, click), ["7: Rat Poison", "9: Lime Juice", "9: Lime Juice", "9: "], "when it stands, a click chooses");
    assert.deepEqual(after(click, nothing, click), ["7: Rat Poison", "7: Tax Permit (I)", "7: Tax Permit (I)", "7: "], "this click only stops it");
    assert.deepEqual(after(DOWN, nothing), ["7: Rat Poison", "7: Balm", "7: Balm"]);
    assert.deepEqual(after(turn(-1), nothing), ["7: Rat Poison", "6: Tax Permit (H)", "6: Tax Permit (H)"]);
    assert.deepEqual(after(pull(2, 3, 50, 100), nothing), ["7: Rat Poison", "6: Tax Permit (I)", "6: Tax Permit (I)"], "it can be pulled at once");
});

test("the wheel turns the pages of the journal", () => {
    const pages = (): void => {
        for (let i = 0; i < 6; i++) {
            journal_add_entry(LogKind.arrived, i, 0, 0, 0);
        }
    };
    const acts = [J, turn(-1), turn(-1), turn(1), turn(1), ESC];
    assert.deepEqual(cursorsWith(acts, ["more_shortcuts", "mouse_wheel"], { begin: pages }), ["Previous Page", "Next Page", "Next Page", "Previous Page", "Previous Page", ""]);
    assert.deepEqual(cursorsWith(acts, ["more_shortcuts"], { begin: pages }), ["Previous Page", "Previous Page", "Previous Page", "Previous Page", "Previous Page", ""], "the original");
});

test("the wheel moves the Port Map up and down", () => {
    let shown = "street";
    setSceneShown((scene) => (shown = scene.scene === "port_map" ? `${scene.left} ${scene.top}` : "street"));
    const acts = [M, turn(1), turn(-1), turn(-1), turn(1), turn(-4), ESC, nothing, nothing];
    assert.deepEqual(cursorsWith(acts, ["more_shortcuts", "mouse_wheel", "map_scroll"], { look: () => shown }), ["24 48", "24 48", "24 36", "24 24", "24 36", "24 0", "24 0", "street", "street"]);
    assert.deepEqual(cursorsWith(acts, ["more_shortcuts", "map_scroll"], { look: () => shown }), [...Array<string>(7).fill("24 48"), "street", "street"], "without the option");
});

test("option number_pad_steps: the wheel changes the number, faster when it's turned on quickly", () => {
    startGame();
    g.mouse_present = 1;
    /** Notches, each so many timer interrupts after the one before, then Enter. */
    const turned = (notches: readonly number[], apart: number, max: number): number | undefined => {
        let irq0 = 0, looks = 0, next = 0, waits = 0;
        host.attach(new class extends Typist {
            public override key(ah: number): number {
                return next < notches.length && ++waits < 1000 ? 0 : super.key(ah); // without the option nobody asks for the wheel
            }
            public get irq0(): number {
                return irq0;
            }
            public readonly hasMouse = true;
            public mouse(): MouseAnswer {
                return { buttons: 0, x: 0, y: 0 };
            }
            public wheel(wanted: boolean): number {
                if (!wanted || next >= notches.length || ++looks < 3) {
                    return 0;
                }
                looks = 0;
                irq0 += apart;
                return notches[next++]!;
            }
        }([ENTER]));
        return ask_number(0, max);
    };
    setOption("number_pad_steps", true);
    assert.equal(turned([-1, -1, -1, 1], 29, 100), 2, "up is more");
    assert.equal(turned(Array<number>(15).fill(-1), 29, 500), 50, "a quick turn: for a second by ones, then by tens");
    assert.equal(turned(Array<number>(15).fill(-1), 100, 500), 15, "slowly, by ones");
    assert.equal(turned([1, 1], 29, 100), 0, "not below 0");
    setOption("number_pad_steps", false);
    assert.equal(turned([-1, -1], 29, 100), 0, "the original");
});

// ------------------------------------------------------------ Space
test("Space is Enter in menus and for the blinking arrow, not in the street", () => {
    assert.deepEqual(cursorsWith([F3, DOWN, SPACE, SPACE, SPACE, ESC, ESC], ["more_shortcuts"]), ["Mate Info", "Hero Info", "", "Mate Info", "Joao Franco", "Mate Info", ""]);
    assert.deepEqual(cursorsWith([F3, DOWN, SPACE, ESC, ESC], []), ["Mate Info", "Hero Info", "Hero Info", "", ""], "the original");
    assert.deepEqual(cursorsWith([F3, DOWN, ENTER, SPACE, ESC], ["more_shortcuts"]), ["Mate Info", "Hero Info", "", "Mate Info", ""]);
    assert.deepEqual(cursorsWith([F3, DOWN, ENTER, SPACE, ESC], []), ["Mate Info", "Hero Info", "", "", "Mate Info"], "the original waits for Enter there");
});

test("Space is Enter on the number pad, and a space in a name", () => {
    startGame();
    setOption("more_shortcuts", true);
    host.attach(new Typist([0x0231, 0x0332, SPACE]));
    assert.equal(ask_number(0, 100), 12);
    host.attach(new Typist([0x1E41, SPACE, 0x3042, ENTER]));
    assert.equal(name_entry(10, G.name_entry_buf + 20), 1);
    const name = Array.from(ds.readCopy(G.name_entry_buf + 20, 3), (c) => String.fromCharCode(c)).join("");
    assert.equal(name, "A B");
});

// ------------------------------------------------------------ a held button in Rations and Assign Crew
/** Rations at sea: where the button for less water is. */
const RATIONS = [F2, UP, ENTER] as const, WATER_LESS = [516, 246] as const, AWAY = [300, 200] as const;
/** Holds the mouse button on it so long. */
const hold = (ms: number) => (player: Player, at: number): void => {
    player.plan({ at: at - 200, mouse: [...WATER_LESS] }, { at, mouse: [...WATER_LESS, 1] }, { at: at + ms, mouse: [...WATER_LESS, 0] });
};
const water = (): string => `${g.water_ration}`;

test("a mouse button held on less goes on, while the pointer is there", () => {
    const acts = [...RATIONS, hold(1000), nothing, nothing, ESC];
    assert.deepEqual(cursorsWith(acts, ["hold_less_more"], { saves: AT_SEA, look: water }).slice(3), ["98", "94", "92", "92"], "at once, after 0.4 s, and ten times a second");
    assert.deepEqual(cursorsWith(acts, [], { saves: AT_SEA, look: water }).slice(3), ["100", "100", "99", "99"], "the original: once, when it is released");
    const away = (player: Player, at: number): void => {
        hold(1700)(player, at);
        player.plan({ at: at + 550, mouse: [...AWAY, 1] }, { at: at + 1250, mouse: [...WATER_LESS, 1] });
    };
    assert.deepEqual(cursorsWith([...RATIONS, away, nothing, nothing, nothing, nothing, ESC], ["hold_less_more"], { saves: AT_SEA, look: water }).slice(3), ["98", "97", "97", "93", "92", "92"], "not while the pointer is elsewhere");
    assert.deepEqual(cursorsWith([...RATIONS, hold(150), nothing, ESC], ["hold_less_more"], { saves: AT_SEA, look: water }).slice(3), ["99", "99", "99"], "a click is one step");
});

test("quick clicks on less all count at once, and nothing goes on when he stops", () => {
    const quickly = (clicks: number) => (player: Player, at: number): void => {
        player.plan({ at: at - 200, mouse: [...WATER_LESS] });
        for (let i = 0; i < clicks; i++) {
            player.plan({ at: at + 100 * i, mouse: [...WATER_LESS, 1] }, { at: at + 100 * i + 30, mouse: [...WATER_LESS, 0] });
        }
    };
    for (const options of [["hold_less_more"], []] as const) {
        const seen = (clicks: number): string[] => cursorsWith([...RATIONS, quickly(clicks), nothing, nothing, nothing, ESC], options, { saves: AT_SEA, look: water }).slice(3);
        assert.deepEqual([seen(3).at(-1), ...seen(12).slice(3)], ["97", "88", "88"], "3 clicks are 3 steps, and 12 in 1.1 s are 12, right after the last one");
    }
});

// ------------------------------------------------------------ ships and people are there at once after a menu
/** The pixels of the 2 x 2 tiles at this place of the view (in tiles from its corner), as text. */
function pixels_at(x: number, y: number): string {
    const [left, top] = [16 * (x + 6), 16 * y + 8 + GAME_Y];
    let text = "";
    for (let dy = 0; dy < 32; dy++) {
        for (let dx = 0; dx < 32; dx++) {
            text += screen.get(left + dx, top + dy).toString(16);
        }
    }
    return text;
}
const ship_pixels = (): string => pixels_at(g.hero_fleet.x - g.view_x, g.hero_fleet.y - g.view_y);
const hero_pixels = (): string => pixels_at(g.town_player_x, g.town_player_y);

test("going from one menu to another, the ship at sea and the hero in the street stay on the screen", () => {
    for (const [where, pixels] of [[{ saves: AT_SEA }, ship_pixels], [{}, hero_pixels]] as const) {
        const seen = cursorsWith([F2, LEFT, ESC], ["menu_keys"], { ...where, look: (on) => `${on}|${pixels()}` });
        const [crew, fleet] = seen.map((one) => one.split("|"));
        assert.deepEqual([crew![0], fleet![0]], ["Change Captain", "Fleet Info"]);
        assert.equal(fleet![1], crew![1], "the same picture while the second menu is open");
    }
});

test("option sprites_after_menu: when the view is drawn again after a menu, the ship and the hero are there at once", () => {
    for (const [where, pixels] of [[{ saves: AT_SEA }, ship_pixels], [{}, hero_pixels]] as const) {
        const seen = cursorsWith([0x3000], [], {
            ...where,
            look: () => {
                mouse_hide(); // the pointer may be over him
                const before = pixels();
                setOption("sprites_after_menu", true);
                redraw_whole_view();
                const fixed = pixels();
                setOption("sprites_after_menu", false);
                redraw_whole_view();
                const original = pixels();
                mouse_show();
                return [fixed === before, original === before].join();
            },
        });
        assert.deepEqual(seen, ["true,false"]);
    }
});

