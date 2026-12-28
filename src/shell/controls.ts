// Everything that the keyboard, the mouse, the gamepad and a finger can do: one list, from which the screen Controls is made (controls_screen.ts), and which a test checks against what
// really reaches the game (decomp repo, docs/port/conveniences.md). Made for changing the keys later: an action has a name of its own, and its keys are data. A key of the game
// is what the game gets, a BIOS key word, also in recordings; changing a key would only change which key of the player's keyboard or which button gives that word.
import type { OptionId } from "../game/main_exe/options.ts";
import type { u16 } from "../game/x86/int.ts";

export type Device = "keyboard" | "mouse" | "gamepad" | "touch";
/** Where it works. */
export type Where = "everywhere" | "name" | "town" | "sea" | "battle" | "duel" | "page";

/** What the game gets from a key or a button. */
export type Gets =
    /** These BIOS key words, one for each key or button. */
    | { readonly words: readonly u16[] }
    /** The page looks around with it (option `look_around`): InputRing.lookAround. */
    | { readonly looks: true }
    /** The page does it itself: Keyboard's keys, GamepadKeys' buttons. */
    | { readonly page: true };

export interface Binding {
    /** Its own name, the same on all devices. */
    readonly action: string;
    readonly device: Device;
    readonly where: Where;
    /**
     * Keyboard: KeyboardEvent.code, with "Shift+" or "Alt+" before it if that is held. Gamepad: the number of a button in the browser's standard layout, or "left stick", "right stick". Mouse
     * and touch: what the hand does.
     */
    readonly input: readonly (string | number)[];
    readonly does: string;
    /** For keys and buttons. Undefined: the mouse and touch. */
    readonly gets?: Gets;
    /** Only with this option. */
    readonly option?: OptionId;
}

const ARROWS = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
const ARROW_WORDS: readonly u16[] = [0x4800, 0x5000, 0x4B00, 0x4D00];
const PAD_ARROWS = ["Numpad8", "Numpad2", "Numpad4", "Numpad6"];
const PAD_ARROW_WORDS: readonly u16[] = [0x4838, 0x5032, 0x4B34, 0x4D36];
const WASD = ["KeyW", "KeyS", "KeyA", "KeyD"];
const WASD_WORDS: readonly u16[] = [0x1177, 0x1F73, 0x1E61, 0x2064];
const F_KEYS = ["F1", "F2", "F3", "F4"];
const F_WORDS: readonly u16[] = [0x3B00, 0x3C00, 0x3D00, 0x3E00];
const words = (...all: u16[]): Gets => ({ words: all });
const PAGE: Gets = { page: true };
const LOOKS: Gets = { looks: true };

type Row = readonly [action: string, where: Where, input: readonly (string | number)[], does: string, gets?: Gets, option?: OptionId];
const rows = (device: Device, list: readonly Row[]): Binding[] =>
    list.map(([action, where, input, does, gets, option]) => ({ action, device, where, input, does, ...(gets && { gets }), ...(option && { option }) }));

/** All of them. */
export const BINDINGS: readonly Binding[] = [
    ...rows("keyboard", [
        ["cursor", "everywhere", [...ARROWS, ...PAD_ARROWS], "move the cursor", words(...ARROW_WORDS, ...PAD_ARROW_WORDS)],
        ["choose", "everywhere", ["Enter", "NumpadEnter"], "choose", words(0x1C0D, 0x1C0D)],
        ["choose", "everywhere", ["Space"], "choose; go on after somebody has spoken", words(0x3920), "more_shortcuts"],
        ["back", "everywhere", ["Escape", "Digit0", "Numpad0"], "go back", words(0x011B, 0x0B30, 0x5230)],
        ["page", "everywhere", ["PageUp", "PageDown"], "a page up or down in a list", words(0x4900, 0x5100)],
        ["amount_more", "everywhere", ["ArrowRight", "ArrowLeft"], "an amount: one more or less; faster while held", words(0x4D00, 0x4B00), "number_pad_steps"],
        ["amount_most", "everywhere", ["ArrowUp", "ArrowDown"], "an amount: the most, or 0", words(0x4800, 0x5000)],
        ["amount_digit", "everywhere", ["Backspace", "Delete"], "an amount: delete a digit, or all", words(0x0E08, 0x5300), "number_pad_enter"],
        ["buttons", "everywhere", F_KEYS, "Fleet, Crew, Info, Navigation (the buttons at the right edge)", words(...F_WORDS)],
        ["name_type", "name", ["KeyA", "Digit1", "Space"], "type a letter, a digit, a space", words(0x1E61, 0x0231, 0x3920)],
        ["name_delete", "name", ["Backspace"], "delete the last letter", words(0x0E08)],
        ["name_done", "name", ["Enter", "NumpadEnter"], "done; Esc keeps the old name", words(0x1C0D, 0x1C0D)],
        ["name_cursor", "name", ARROWS, "move over the letters", words(...ARROW_WORDS), "name_keys_move"],
        ["name_press", "name", ["Enter", "NumpadEnter"], "after the arrows: type the letter under the cursor", words(0x1C0D, 0x1C0D), "name_keys_move"],
        ["buttons_close", "everywhere", F_KEYS, "again: close the menu; another one: open its own", words(...F_WORDS), "menu_keys"],
        ["next_menu", "everywhere", ["ArrowRight", "ArrowLeft"], "in these four menus: go to the next one", words(0x4D00, 0x4B00), "menu_keys"],
        ["walk", "town", [...ARROWS, ...PAD_ARROWS], "walk", words(...ARROW_WORDS, ...PAD_ARROW_WORDS)],
        ["walk_diagonally", "town", ["Numpad7", "Numpad9", "Numpad1", "Numpad3"], "walk diagonally; so do two arrows together", words(0x4737, 0x4939, 0x4F31, 0x5133), "town_diagonals"],
        ["walk", "town", WASD, "walk", words(...WASD_WORDS), "more_shortcuts"],
        ["look", "town", ARROWS.map((code) => `Shift+${code}`), "look around", LOOKS, "look_around"],
        ["look", "town", WASD.map((code) => `Shift+${code}`), "look around (needs \"More shortcuts\" as well)", LOOKS, "look_around"],
        ["map", "town", ["KeyM"], "the map of the town; again: the world; again: close it", words(0x326D), "more_shortcuts"],
        ["journal", "town", ["KeyJ", "KeyI"], "the journal, the items; again: close them", words(0x246A, 0x1769), "more_shortcuts"],
        ["options", "town", ["Escape"], "the game's Options: save, load, settings", words(0x011B), "more_shortcuts"],
        ["steer", "sea", ["Numpad8", "Numpad9", "Numpad6", "Numpad3", "Numpad2", "Numpad1", "Numpad4", "Numpad7"], "steer; the fleet keeps its heading",
            words(0x4838, 0x4939, 0x4D36, 0x5133, 0x5032, 0x4F31, 0x4B34, 0x4737)],
        ["steer", "sea", ARROWS, "steer; two together: diagonally. Also: choose where to go ashore", words(...ARROW_WORDS), "arrow_keys_steer"],
        ["steer", "sea", WASD, "steer (with \"The arrow keys steer the fleet\"), and move the maps", words(...WASD_WORDS), "more_shortcuts"],
        ["destination", "sea", ["Numpad5"], "choose a destination; 5 again or Enter takes it", words(0x4C35)],
        ["stop", "sea", ["Digit0", "Numpad0"], "stop the time until the next key", words(0x0B30, 0x5230)],
        ["map", "sea", ["KeyM"], "the map of the world; again: close it", words(0x326D), "more_shortcuts"],
        ["options", "sea", ["Escape"], "the game's Options", words(0x011B), "more_shortcuts"],
        ["commands", "battle", ["KeyM", "KeyA", "KeyI", "KeyP", "KeyO", "KeyW", "KeyT", "KeyE"], "Move, Attack, Info, Plan, Order, Wait (ends your turn), Item, Escape",
            words(0x326D, 0x1E61, 0x1769, 0x1970, 0x186F, 0x1177, 0x1474, 0x1265), "more_shortcuts"],
        ["course", "battle", ARROWS, "in Move: ahead, turn, a step back. Choosing a ship: the next one", words(...ARROW_WORDS), "battle_course_keys"],
        ["cursor", "battle", PAD_ARROWS, "move the cursor from hex to hex", words(...PAD_ARROW_WORDS)],
        ["look", "battle", ARROWS.map((code) => `Shift+${code}`), "look around while held", LOOKS, "look_around"],
        ["moves", "duel", ["Digit1", "Digit2", "Digit3"], "the first, second or third move", words(0x0231, 0x0332, 0x0433), "more_shortcuts"],
        ["fast", "page", ["Tab"], "fast-forward while held", PAGE],
        ["settings", "page", ["F9"], "the settings", PAGE],
        ["timings", "page", ["F7"], "timings, for developers", PAGE],
        ["inspector", "page", ["F8"], "a look inside the game, for developers", PAGE],
        ["full_screen", "page", ["Alt+Enter"], "full screen; if Esc leaves it, use F11", PAGE],
    ]),
    ...rows("gamepad", [
        ["cursor", "everywhere", [12, 13, 14, 15, "left stick"], "move the cursor", words(...ARROW_WORDS, 0x4800)],
        ["choose", "everywhere", [0], "choose", words(0x1C0D)],
        ["back", "everywhere", [1], "go back", words(0x011B)],
        ["fleet", "everywhere", [2], "Fleet (F1)", words(0x3B00)],
        ["crew", "everywhere", [3], "Crew (F2)", words(0x3C00)],
        ["info", "everywhere", [4], "Info (F3)", words(0x3D00)],
        ["navigation", "everywhere", [5], "Navigation (F4)", words(0x3E00)],
        ["page_up", "everywhere", [6], "a page up in a list (Page Up)", words(0x4900)],
        ["page_down", "everywhere", [7], "a page down (Page Down)", words(0x5100)],
        ["name_cursor", "name", [12, 13, 14, 15, "left stick"], "move over the letters", words(...ARROW_WORDS, 0x4800), "name_keys_move"],
        ["name_press", "name", [0], "after the cross: type the letter under the cursor; before it: done", words(0x1C0D), "name_keys_move"],
        ["name_delete", "name", [2], "delete the last letter (Backspace)", words(0x0E08), "name_keys_move"],
        ["amount_more", "everywhere", [15, 14], "an amount: one more or less; faster while held", words(0x4D00, 0x4B00), "number_pad_steps"],
        ["next_menu", "everywhere", [15, 14], "in the menus of X, Y, LB and RB: go to the next one", words(0x4D00, 0x4B00), "menu_keys"],
        ["walk", "town", [12, 13, 14, 15, "left stick"], "walk", words(...ARROW_WORDS, 0x4800)],
        ["walk_diagonally", "town", ["left stick"], "walk diagonally; so do two directions of the cross", words(0x4800), "town_diagonals"],
        ["look", "town", ["right stick"], "look around", LOOKS, "look_around"],
        ["steer", "sea", [12, 13, 14, 15, "left stick"], "steer; two together: diagonally", words(...ARROW_WORDS, 0x4800), "arrow_keys_steer"],
        ["course", "battle", [12, 13, 14, 15], "in Move: ahead, turn, a step back. Choosing a ship: the next one", words(...ARROW_WORDS), "battle_course_keys"],
        ["look", "battle", ["right stick"], "look around while held", LOOKS, "look_around"],
        ["fast", "page", [8], "fast-forward while held", PAGE],
        ["controls", "page", [9], "this list", PAGE],
    ]),
    ...rows("mouse", [
        ["choose", "everywhere", ["click"], "choose; go on when somebody has spoken"],
        ["back", "everywhere", ["right button"], "go back; at sea: stop the time until the next click"],
        ["close", "everywhere", ["click beside a menu"], "close it; on Fleet, Crew, Info or Navigation: open that menu", undefined, "click_beside_closes"],
        ["hover", "everywhere", ["move over a menu"], "the item under the pointer is selected", undefined, "hover_selects"],
        ["between", "everywhere", ["click between two items"], "choose the nearer one", undefined, "click_between_items"],
        ["drag", "everywhere", ["drag"], "through a menu or a list, or the number pad's bar; on its title: move it"],
        ["pull", "everywhere", ["drag a long list"], "scroll it; after a quick pull it goes on for a while", undefined, "list_drag"],
        ["wheel", "everywhere", ["wheel"], "scroll lists and maps, turn the journal's pages; an amount: one more or less", undefined, "mouse_wheel"],
        ["less_more", "everywhere", ["hold on less or more"], "in Assign Crew and Rations the number keeps changing", undefined, "hold_less_more"],
        ["bar", "everywhere", ["click or drag on a bar"], "in Assign Crew, Rations and Settings: set it", undefined, "click_on_bars"],
        ["walk", "town", ["hold the button"], "your hero walks there, also through a door", undefined, "click_walks_there"],
        ["map", "town", ["click near a side of a map"], "the Port Map and the Chart move there", undefined, "map_scroll"],
        ["steer", "sea", ["click"], "steer there; in the middle: choose a destination"],
        ["course", "battle", ["click on a red cross"], "the next step of the course; the right button: done"],
    ]),
    ...rows("touch", [
        ["choose", "everywhere", ["tap"], "choose; go on when somebody has spoken"],
        ["back", "everywhere", ["a second finger, or a long press"], "go back; at sea: stop the time"],
        ["close", "everywhere", ["tap beside a menu"], "close it", undefined, "click_beside_closes"],
        ["between", "everywhere", ["tap between two items"], "choose the nearer one", undefined, "click_between_items"],
        ["drag", "everywhere", ["drag"], "through a menu, a list, or over a bar"],
        ["pull", "everywhere", ["drag a long list"], "scroll it; after a quick pull it goes on for a while", undefined, "list_drag"],
        ["less_more", "everywhere", ["hold on less or more"], "in Assign Crew and Rations the number keeps changing", undefined, "hold_less_more"],
        ["bar", "everywhere", ["tap or drag on a bar"], "in Assign Crew, Rations and Settings: set it", undefined, "click_on_bars"],
        ["walk", "town", ["hold the finger"], "your hero walks there, also through a door", undefined, "click_walks_there"],
        ["steer", "sea", ["tap"], "steer there; in the middle: choose a destination"],
        ["course", "battle", ["tap a red cross"], "the next step of the course"],
    ]),
];

/** What the player reads for a key: by its place on an English keyboard. */
export function keyName(code: string): string {
    const plus = code.lastIndexOf("+");
    if (plus > 0) {
        return `${code.slice(0, plus)} + ${keyName(code.slice(plus + 1))}`;
    }
    const names: Readonly<Record<string, string>> = {
        ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Escape: "Esc", Space: "Space", PageUp: "Page Up", PageDown: "Page Down", Delete: "Del", NumpadEnter: "Enter (number pad)",
    };
    return names[code] ?? code.replace(/^Key|^Digit/, "").replace(/^Numpad(.*)/, "$1 (number pad)");
}

/** The gamepad's buttons in the standard layout, as an Xbox pad calls them. */
export const BUTTON_NAMES: Readonly<Record<number, string>> = {
    0: "A", 1: "B", 2: "X", 3: "Y", 4: "LB", 5: "RB", 6: "LT", 7: "RT", 8: "Back", 9: "Start", 12: "cross up", 13: "cross down", 14: "cross left", 15: "cross right",
};
