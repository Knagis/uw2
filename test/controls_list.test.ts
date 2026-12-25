// The list of all controls (src/shell/controls.ts), from which the screen Controls is made: every key and button in it reaches the game as it says, or the page does what it says.
import assert from "node:assert/strict";
import { test } from "node:test";
import { OPTION_TEXTS } from "../src/game/main_exe/options.ts";
import { BINDINGS, keyName } from "../src/shell/controls.ts";
import { GamepadKeys, type Pad } from "../src/shell/gamepad.ts";
import { LOOK_KEYS, PAGE_KEYS } from "../src/shell/keyboard.ts";
import { type KeyPress, keyWord } from "../src/shell/keys.ts";

/** A key as the browser reports it on an English keyboard with NumLock on, which the game keeps on. */
function pressOf(code: string): KeyPress {
    const typed: Readonly<Record<string, string>> = { Space: " ", NumpadEnter: "Enter" };
    const key = typed[code] ?? code.replace(/^Key(.)$/, (_, letter: string) => letter.toLowerCase()).replace(/^(Digit|Numpad)(\d)$/, "$2");
    return { code, key, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, getModifierState: (name) => name === "NumLock" };
}

test("every key of the list reaches the game as the list says, or the page does it", () => {
    let checked = 0;
    for (const { action, input, gets } of BINDINGS.filter((binding) => binding.device === "keyboard")) {
        assert.ok(gets, `${action}: what does it give?`);
        input.forEach((code, i) => {
            const name = `${action}, ${String(code)}`;
            if ("words" in gets) {
                assert.equal(keyWord(pressOf(String(code))), gets.words[i], name);
            } else if ("looks" in gets) {
                assert.match(String(code), /^Shift\+/, name);
                assert.ok(LOOK_KEYS[String(code).slice("Shift+".length)] !== undefined, name);
            } else {
                assert.ok(PAGE_KEYS.includes(String(code)), name);
            }
            checked++;
        });
    }
    assert.ok(checked > 80, `only ${checked}`);
});

test("every button of the gamepad in the list gives what it says", () => {
    /** A pad with this button pressed, or this stick pushed up. */
    const padWith = (input: number | string): Pad => ({
        buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === input })),
        axes: input === "left stick" ? [0, -1, 0, 0] : input === "right stick" ? [0, 0, 0, -1] : [0, 0, 0, 0],
    });
    for (const { action, input, gets, where } of BINDINGS.filter((binding) => binding.device === "gamepad")) {
        assert.ok(gets, `${action}: what does it give?`);
        input.forEach((button, i) => {
            const name = `${action}, ${String(button)}`;
            const pad = new GamepadKeys(), keys = pad.poll([padWith(button)], 0, where === "name").map(({ key }) => key);
            if ("words" in gets) {
                assert.deepEqual(keys, [gets.words[i]], name);
            } else if ("looks" in gets) {
                assert.notEqual(pad.look, 0, name);
            } else {
                assert.ok(button === 8 ? pad.fastForward : button === 9 && pad.startPressed, name);
            }
        });
    }
});

test("each control that needs an option names one, and the keys have names to read", () => {
    for (const { option } of BINDINGS) {
        assert.ok(option === undefined || OPTION_TEXTS[option].kind !== undefined, `${option}: a fix of the original isn't a control`);
    }
    assert.deepEqual(["ArrowUp", "Numpad7", "KeyM", "Digit0", "Shift+ArrowLeft", "Alt+Enter"].map(keyName), ["↑", "7 (number pad)", "M", "0", "Shift + ←", "Alt + Enter"]);
});
