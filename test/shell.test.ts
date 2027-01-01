// The page's own parts, as far as they work without a browser: keys, gamepad, files, settings, the shared pictures.
import assert from "node:assert/strict";
import { existsSync, globSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { G } from "../src/game/gen/globals.ts";
import { SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, STATE_BASE } from "../src/game/gen/limits.ts";
import { kbd_get_game_key, Key } from "../src/game/kl/input/kbd.ts";
import { InputLog } from "../src/game/machine/input_log.ts";
import { host } from "../src/game/machine/host.ts";
import { dac, screen } from "../src/game/machine/vga.ts";
import { FrontBuffer, HEIGHT, WIDTH } from "../src/game/shared/front_buffer.ts";
import type { SavedGame } from "../src/game/main_exe/live_game.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import { hasSaveFileSize, readSaveFile, sameFile, withSettings } from "../src/game/shared/save_file.ts";
import { loadGameFiles, withSaveFile, WrongFiles } from "../src/shell/files.ts";
import { Arrow, arrowsAmong } from "../src/game/shared/arrows.ts";
import { HeldArrows } from "../src/shell/arrows.ts";
import { GamepadKeys, type Pad } from "../src/shell/gamepad.ts";
import { describeKept, isOurs, optionsOf } from "../src/shell/kept_game.ts";
import { type KeyPress, keyWord } from "../src/shell/keys.ts";
import { GAME_FILES } from "../src/shell/manifest.ts";
import { describeSaves } from "../src/shell/saves.ts";
import { OpenPanels } from "../src/shell/open_panels.ts";
import { type Kind, kindIsOn, kindOf, KINDS, KINDS_OF_WAY, optionsOfKind, questionBefore, wayOf } from "../src/shell/kinds.ts";
import { FORMAT_OPTIONS, type FormatId, isFormat, isUsual } from "../src/shell/locale.ts";
import { beepsAtStart, fileToDownload, loadSettings, sameSettings, saveSettings, type Settings, settingsAreKept, settingsOfFile } from "../src/shell/settings.ts";
import { answer, type Answering, Downloads, isFirstTab } from "../src/shell/keeping.ts";
import { Cursor } from "../src/shell/cursor.ts";
import { opt, type OptionId, OPTION_TEXTS } from "../src/game/main_exe/options.ts";
import { gameFile } from "./dos-state.ts";
import { goldenFolder } from "./golden.ts";
import { TestDevice } from "./test-device.ts";

// ------------------------------------------------------------ keys
/** What the browser reports for a key. `held`: Shift, Control, Alt, Meta, CapsLock, NumLock. */
function press(code: string, key: string, ...held: string[]): KeyPress {
    return {
        code, key, shiftKey: held.includes("Shift"), ctrlKey: held.includes("Control"), altKey: held.includes("Alt"), metaKey: held.includes("Meta"),
        getModifierState: (name) => held.includes(name),
    };
}

test("every key that the game knows reaches it with its own code", () => {
    const keys: Record<string, number> = {
        Enter: Key.enter, Escape: Key.esc, F1: Key.f1, F2: Key.f2, F3: Key.f3, F4: Key.f4, ArrowUp: Key.up, ArrowDown: Key.down,
        ArrowLeft: Key.left, ArrowRight: Key.right, PageUp: Key.page_up, PageDown: Key.page_down, Delete: Key.del, Backspace: 8,
    };
    for (const [code, expected] of Object.entries(keys)) {
        host.attach(new TestDevice([["key", 0, keyWord(press(code, code))!, 1]]));
        assert.equal(kbd_get_game_key(), expected, code);
    }
    assert.equal(keyWord(press("NumpadEnter", "Enter")), 0x1C0D);
});

test("letters and signs: scan code and character", () => {
    assert.equal(keyWord(press("KeyA", "a")), 0x1E61);
    assert.equal(keyWord(press("KeyA", "A", "Shift")), 0x1E41);
    assert.equal(keyWord(press("KeyM", "m")), 0x326D);
    assert.equal(keyWord(press("Digit1", "!", "Shift")), 0x0221);
    assert.equal(keyWord(press("Digit0", "0")), 0x0B30);
    assert.equal(keyWord(press("Slash", "/")), 0x352F);
    assert.equal(keyWord(press("Space", " ")), 0x3920);
    assert.equal(keyWord(press("IntlBackslash", "<")), 0x563C);
});

test("another keyboard layout: what is printed on the key, or else what a US keyboard has there", () => {
    assert.equal(keyWord(press("KeyY", "z")), 0x157A); // German
    assert.equal(keyWord(press("KeyA", "ф")), 0x1E61); // Russian
    assert.equal(keyWord(press("KeyA", "Ф", "Shift")), 0x1E41);
    assert.equal(keyWord(press("KeyA", "Ф", "CapsLock")), 0x1E41);
    assert.equal(keyWord(press("KeyA", "ф", "CapsLock", "Shift")), 0x1E61);
    assert.equal(keyWord(press("Quote", "Dead")), 0x2827); // Latvian
    assert.equal(keyWord(press("Digit2", "Dead", "CapsLock")), 0x0332); // not a letter
});

test("the number pad types digits, whatever NumLock says, and moves with Shift", () => {
    assert.equal(keyWord(press("Numpad8", "8", "NumLock")), 0x4838);
    assert.equal(keyWord(press("Numpad8", "ArrowUp")), 0x4838); // NumLock is off
    assert.equal(keyWord(press("Numpad8", "ArrowUp", "Shift")), 0x4800);
    assert.equal(keyWord(press("Numpad8", "ArrowUp", "NumLock")), 0x4800); // Shift on Windows
    assert.equal(keyWord(press("Numpad0", "0", "NumLock")), 0x5230);
    assert.equal(keyWord(press("Numpad1", "End")), 0x4F31);
    assert.equal(keyWord(press("NumpadDecimal", ",", "NumLock")), 0x532E);
    assert.equal(keyWord(press("NumpadAdd", "+", "Shift")), 0x4E2B);
});

test("the browser keeps its own keys", () => {
    const keys = ["F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12", "Tab", "Home", "End", "Insert", "ShiftLeft", "ControlLeft", "NumLock", "ContextMenu"];
    for (const code of keys) {
        assert.equal(keyWord(press(code, code)), undefined, code);
    }
    for (const held of ["Control", "Alt", "Meta"]) {
        assert.equal(keyWord(press("KeyR", "r", held)), undefined, held);
        assert.equal(keyWord(press("F4", "F4", held)), undefined, held);
    }
});

// ------------------------------------------------------------ gamepad
const pad = (pressed: readonly number[], right = 0, down = 0): Pad =>
    ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i) })), axes: [right, down, 0, 0] });
const FRAME = 1000 / 60;

/** Holds this for so many milliseconds. Returns when which key came. */
function hold(keys: GamepadKeys, from: number, ms: number, held: Pad): [at: number, key: number][] {
    const came: [number, number][] = [];
    for (let now = from; now < from + ms; now += FRAME) {
        came.push(...keys.poll([null, held], now).map(({ key }): [number, number] => [now - from, key]));
    }
    return came;
}

/** One look at the gamepads: the keys that come. */
const look = (keys: GamepadKeys, pads: readonly Pad[], now: number): number[] => keys.poll(pads, now).map(({ key }) => key);

test("a button of the gamepad gives its key once", () => {
    const expected = [0x1C0D, 0x011B, 0x3B00, 0x3C00, 0x3D00, 0x3E00, 0x4900, 0x5100]; // Enter, Esc, F1-F4, PgUp, PgDn
    for (const [button, key] of expected.entries()) {
        const keys = new GamepadKeys();
        assert.deepEqual(hold(keys, 0, button === 0 ? 400 : 2000, pad([button])), [[0, key]]);
        assert.deepEqual(look(keys, [pad([])], 3000), []);
        assert.deepEqual(look(keys, [pad([button])], 3100), [key]);
    }
});

test("a direction and Enter come again while they are held, like a key of the keyboard", () => {
    for (const held of [pad([13]), pad([], 0.2, 0.9), pad([13], 0.1, 1), pad([0])]) {
        const came = hold(new GamepadKeys(), 1000, 1500, held);
        assert.ok(came.every(([, key]) => key === (held.buttons[0]!.pressed ? 0x1C0D : 0x5000)));
        assert.equal(came[0]![0], 0);
        assert.ok(Math.abs(came[1]![0] - 500) < 2 * FRAME, `${came[1]![0]} ms`);
        assert.ok(came.length >= 28 && came.length <= 33, `${came.length} times in 1.5 s`);
    }
});

test("while a name is typed a held X deletes letter after letter; elsewhere it is F1 once", () => {
    const keys = new GamepadKeys(), came: number[] = [];
    for (let now = 1000; now < 2500; now += FRAME) {
        came.push(...keys.poll([pad([2])], now, true).map(({ key }) => key));
    }
    assert.ok(came.every((key) => key === 0x0E08) && came.length >= 28 && came.length <= 33, `${came.length} times Backspace in 1.5 s`);
    assert.deepEqual(hold(new GamepadKeys(), 0, 1500, pad([2])), [[0, 0x3B00]]);
});

test("the last direction counts, and the stick has one at a time", () => {
    const keys = new GamepadKeys();
    assert.deepEqual(look(keys, [pad([12])], 0), [0x4800]);
    assert.deepEqual(look(keys, [pad([12, 15])], 100), [0x4D00]);
    const again = hold(keys, 200, 600, pad([12, 15])).map(([, key]) => key);
    assert.ok(again.length >= 5 && again.length <= 8 && again.every((key) => key === 0x4D00), `${again}`);
    assert.deepEqual(hold(keys, 800, 600, pad([12])), []); // as on a keyboard: the older key doesn't start again
    assert.deepEqual(look(keys, [pad([], -0.8, 0.7)], 2000), [0x4B00]);
    assert.deepEqual(look(keys, [pad([], -0.7, 0.8)], 2100), [0x5000]);
    assert.deepEqual(look(keys, [pad([], 0.3, 0.4)], 2200), []);
});

test("Enter doesn't stop a direction that is held", () => {
    const keys = new GamepadKeys();
    hold(keys, 0, 700, pad([12]));
    const came = hold(keys, 700, 1000, pad([12, 0])).map(([, key]) => key);
    assert.ok(came.filter((key) => key === 0x4800).length > 25 && came.filter((key) => key === 0x1C0D).length > 12, `${came}`);
    assert.equal(keys.direction, 0x4800);
});

test("arrows that are held together", () => {
    const UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00, EIGHT = 0x4838, ENTER = 0x1C0D;
    const { up, right, down, left } = Arrow;
    assert.deepEqual([[], [UP], [UP, RIGHT], [RIGHT, UP], [UP, DOWN], [DOWN, LEFT, UP], [EIGHT, ENTER, LEFT]].map((words) => arrowsAmong(words)), [0, up, up | right, up | right, down, up | left, left]);

    const keys = new GamepadKeys();
    const arrows = (held: Pad): number => (keys.poll([null, held], 0), keys.arrows);
    assert.deepEqual([pad([12]), pad([12, 15]), pad([13, 14])].map(arrows), [up, up | right, down | left]);
    const turned = [0, 15, 30, 60, 75, 180, 225].map((degrees) => pad([], 0.9 * Math.cos(degrees * Math.PI / 180), 0.9 * Math.sin(degrees * Math.PI / 180)));
    assert.deepEqual(turned.map(arrows), [right, right, right | down, right | down, down, left, left | up]);
    assert.equal(arrows(pad([], 0.3, 0.3)), 0);
});

test("the game hears when one of two arrows is released, but not if both are, one a little later", () => {
    const { up, right } = Arrow;
    const held = new HeldArrows();
    held.told(up);
    held.told(up | right);
    assert.deepEqual([held.changed(up | right, 1000), held.changed(up, 1100), held.changed(up, 1200), held.changed(up, 1230), held.changed(up, 1400)], [undefined, undefined, undefined, 0x4800, undefined]);
    held.told(up | right);
    assert.deepEqual([held.changed(right, 2000), held.changed(0, 2060), held.changed(0, 2400)], [undefined, undefined, undefined]);
});

test("fast-forward on the gamepad", () => {
    const keys = new GamepadKeys();
    assert.deepEqual(look(keys, [pad([8])], 0), []);
    assert.equal(keys.fastForward, true);
    keys.poll([], 10); // unplugged, or another window has the focus
    assert.equal(keys.fastForward, false);
});

// ------------------------------------------------------------ files
const server = (change: (name: string, data: Uint8Array) => Uint8Array | undefined) => (url: string): Promise<Response> => {
    const name = url.slice("game/".length);
    const data = change(name, new Uint8Array(gameFile(name)));
    return Promise.resolve(data ? new Response(data as Uint8Array<ArrayBuffer>) : new Response("not found", { status: 404 }));
};

test("the game's files are complete and right", async () => {
    const files = await loadGameFiles(undefined, server((_, data) => data));
    assert.deepEqual(files.map(([name]) => name).sort(), GAME_FILES.map(({ name }) => name).sort());
});

test("missing and wrong files are named", async () => {
    const broken = server((name, data) => {
        switch (name) {
            case "GRAPH.DAT":
                return undefined;
            case "KAO.LZW":
                return data.slice(1);
            case "MAIN.EXE":
                data[1000]! ^= 1;
                return data;
            case "KOUKAI2.DAT":
                return undefined; // the game makes a new one
            default:
                return data;
        }
    });
    await assert.rejects(loadGameFiles(undefined, broken), (e) => {
        assert.ok(e instanceof WrongFiles);
        assert.equal(e.problems.length, 3);
        assert.match(e.problems[0]!, /^GRAPH\.DAT is missing/);
        assert.match(e.problems[1]!, /^KAO\.LZW has 476224 bytes instead of 476225/);
        assert.match(e.problems[2]!, /^MAIN\.EXE .*other contents/);
        return true;
    });
});

test("any saved games are right, if the file has the right size", async () => {
    const played = await loadGameFiles(undefined, server((name, data) => (name === "KOUKAI2.DAT" ? data.fill(7) : data)));
    assert.equal(played.find(([name]) => name === "KOUKAI2.DAT")![1][0], 7);
    await assert.rejects(loadGameFiles(undefined, server((name, data) => (name === "KOUKAI2.DAT" ? data.slice(1) : data))), /KOUKAI2\.DAT has/);
});

test("the player's own saved games come before those of the release", async () => {
    const mine = new Uint8Array(319591).fill(9);
    const files = await loadGameFiles(mine, server((_, data) => data));
    assert.equal(files.find(([name]) => name === "KOUKAI2.DAT")![1], mine);
    const others = withSaveFile(files, mine.slice());
    assert.equal(others.length, files.length);
    assert.notEqual(others.find(([name]) => name === "KOUKAI2.DAT")![1], mine);
});

/** The KOUKAI2.DAT of the release, without saved games. */
const emptySaveFile = (): Uint8Array => new Uint8Array(gameFile("KOUKAI2.DAT"));

/** Where a saved game in the file has the game's memory at `address`. */
const inSave = (slot: number, address: number): number => SAVE_HEADER_SIZE + slot * SAVE_SLOT_SIZE + address - STATE_BASE;

/** One more saved game in this file, made from the state with which the game begins: Ali in Istanbul, May 17, 1522, in the place for slot + 1. */
function withSave(file: Uint8Array, slot: number): Uint8Array {
    const exe = new Uint8Array(gameFile("MAIN.EXE"));
    const changed = file.slice();
    changed.set(exe.subarray(0x5600 + 0x36570 + STATE_BASE, 0x5600 + 0x36570 + STATE_BASE + SAVE_SLOT_SIZE), SAVE_HEADER_SIZE + slot * SAVE_SLOT_SIZE);
    changed.set([21, 4, 16], inSave(slot, G.resume_date)); // May 17, 1522
    changed[inSave(slot, G.cur_port)] = 2;
    changed[inSave(slot, G.hero_id)] = 5;
    changed.set(new TextEncoder().encode("May/17/1522\0\x02\x05\0"), 1 + slot * 15);
    return changed;
}

test("a file with saved games is recognised, and what isn't one is refused with a reason", () => {
    const empty = emptySaveFile();
    assert.deepEqual(readSaveFile(empty), []);
    assert.equal(readSaveFile(empty.slice(1)), "has 319590 bytes instead of 319591");

    const file = withSave(empty, 2);
    const at = (address: number): number => inSave(2, address);
    assert.deepEqual(readSaveFile(file), [{ number: 3, date: "May/17/1522", hero: "Ali", port: "Istanbul", automatic: false }]);
    assert.equal(describeSaves(file), "1 saved game (3: Ali in Istanbul, May/17/1522)");
    for (const [address, value] of [[G.cur_port, 3], [G.hero_id, 1], [G.save_day, 17], [G.resume_date, 22]] as const) {
        const broken = file.slice();
        broken[at(address)] = value;
        assert.match(readSaveFile(broken) as string, /^has the right size, but .* saved game 3 /);
    }
    assert.match(readSaveFile(new Uint8Array(319591).fill(0x41)) as string, /saved game 1 /);
});

test("saved games of the original are all right", { skip: !existsSync(goldenFolder("")) && "not recorded on this PC (see golden.ts)" }, () => {
    const files = globSync("{ali_start,save_load,year_end,ernst_sail}/{start,end}/KOUKAI2.DAT.gz", { cwd: goldenFolder("") });
    assert.ok(files.length > 2);
    for (const file of files) {
        assert.notEqual(typeof readSaveFile(gunzipSync(readFileSync(resolve(goldenFolder(""), file)))), "string", file);
    }
});

test("only the version that has kept a game goes on with it", () => {
    const kept = { port: "abc", time: 0, place: { hero: "Joao Franco", port: "Lisbon", date: "May 17, 1522" }, game: {} as SavedGame };
    assert.equal(isOurs(kept, "abc"), true);
    assert.equal(isOurs(kept, "abd"), false);
    assert.match(describeKept(kept), /you left Joao Franco in Lisbon, May 17, 1522\.$/);
    assert.match(describeKept({ ...kept, place: { ...kept.place, port: undefined } }), /you left Joao Franco at sea, May 17, 1522\.$/);
    assert.match(describeKept({ ...kept, lost: true }, "abc"), /you lost a battle as Joao Franco\. The game will automatically go back to before it: in Lisbon, May 17, 1522\.$/);
    assert.match(describeKept({ ...kept, lost: true }, "abd"), /you lost a battle as Joao Franco\.$/, "another version can't go back there");
});

test("the page knows which options are on in a kept game", () => {
    const log = new InputLog();
    for (const [option, value] of [["leap_year", false], ["dbcs_colon", true], ["any_key_lost", true], ["any_key_lost", false]] as const) {
        log.push({ read: 1, irq0: 1, input: { option, value } });
    }
    const game = { snapshot: { device: { options: ["leap_year", "printf_sign_padding"] } }, inputs: log.after() } as unknown as SavedGame;
    assert.deepEqual([...optionsOf(game)].sort(), ["dbcs_colon", "printf_sign_padding"]);
});

// ------------------------------------------------------------ settings
test("settings survive, the speeds too, and nonsense in their place does no harm", () => {
    const stored = new Map<string, string>(), AMERICAN = "en-US";
    const storage = { getItem: (name: string) => stored.get(name) ?? null, setItem: (name: string, value: string) => void stored.set(name, value) };
    const atFirst = {
        speed: 1, atSea: 1, music: 1, effects: 1, cd: true, walkOn: true, filter: "none" as const, clouds: false, mouse: true, pointerInPicture: false, begun: false, askedBalance: false,
        options: ["intro_one_key", "ending_skip", "town_any_key_walks", "menu_keys", "more_shortcuts", "arrow_keys_steer", "battle_course_keys", "click_walks_there", "click_beside_closes", "hover_selects", "click_between_items", "compass_reach", "held_opens_nothing", "click_one_step", "keys_ignore_pointer", "number_pad_drag", "list_drag", "number_pad_steps", "name_keys_move", "mouse_wheel", "hold_less_more", "town_diagonals", "click_on_bars", "look_around"],
    };
    assert.deepEqual(loadSettings(storage, AMERICAN), atFirst);
    saveSettings({ speed: 2, atSea: 4, music: 0.25, effects: 0, cd: false, walkOn: false, filter: "xbr", clouds: true, mouse: false, pointerInPicture: true, begun: true, askedBalance: true, options: ["leap_year"] }, storage, AMERICAN);
    assert.deepEqual(loadSettings(storage, AMERICAN), { speed: 2, atSea: 4, music: 0.25, effects: 0, cd: false, walkOn: false, filter: "xbr", clouds: true, mouse: false, pointerInPicture: true, begun: true, askedBalance: true, options: ["leap_year"] });
    // what isn't the player's own choice for the automatic saves isn't kept: it depends on his saved games
    for (const [autoSave, kept] of [[undefined, false], [true, true], [false, false]] as const) {
        saveSettings({ ...atFirst, autoSave, options: ["auto_save"] }, storage);
        const loaded = loadSettings(storage);
        assert.deepEqual([loaded.autoSave, loaded.options.includes("auto_save")], [autoSave, kept]);
    }
    const [name] = stored.keys();
    for (const nonsense of ["{", "null", "7", '{"music":"loud","effects":9,"options":["no_such_option"]}', '{"options":{}}', '{"speed":3,"atSea":"4"}', '{"speed":0,"atSea":8}', '{"filter":"smooth"}', '{"smooth":true}']) {
        stored.set(name!, nonsense);
        assert.deepEqual(loadSettings(storage, AMERICAN), atFirst, nonsense);
    }
});

test("times and dates are at first as usual in the browser's locale, and what the player has chosen instead stays, also with a downloaded file", () => {
    const usual = (locale: string): FormatId[] => FORMAT_OPTIONS.filter((id) => isUsual(id, locale));
    for (const [locales, formats] of [
        [["en-US", "en-PH", "en-CA"], []],
        [["de-DE", "lv-LV", "fr-FR", "en-GB", "pt-BR", "it-IT"], ["clock_24h", "date_dmy"]],
        [["en-AU", "en-IN", "es-US"], ["date_dmy"]],
        [["sv-SE", "ja-JP", "hu-HU"], ["clock_24h"]], // the year comes first
    ] as const) {
        locales.forEach((locale) => assert.deepEqual(usual(locale), formats, locale));
    }

    const stored = new Map<string, string>();
    const storage = { getItem: (name: string) => stored.get(name) ?? null, setItem: (name: string, value: string) => void stored.set(name, value) };
    const formats = (locale: string): FormatId[] => loadSettings(storage, locale).options.filter(isFormat);
    const keeps = (locale: string, options: readonly OptionId[]): void => saveSettings({ ...loadSettings(storage, locale), options: [...options] }, storage, locale);
    const [conveniences, both] = [optionsOfKind("conveniences"), ["clock_24h", "date_dmy"] as const];
    keeps("en-US", conveniences);
    assert.deepEqual([formats("en-US"), formats("de-DE")], [[], both], "all conveniences: they don't count as such");
    keeps("en-US", [...conveniences, "clock_24h"]);
    assert.deepEqual([formats("en-US"), formats("en-AU")], [["clock_24h"], both], "one chosen, the other one as usual");
    keeps("de-DE", ["clock_24h"]);
    assert.deepEqual([formats("de-DE"), formats("en-US")], [["clock_24h"], []], "one switched off");
    stored.set([...stored.keys()][0]!, JSON.stringify({ options: both, kindsOn: ["conveniences"] }));
    assert.deepEqual(formats("en-US"), [], "kept when they were conveniences");

    const plain = gameFile("KOUKAI2.DAT"), here = loadSettings(undefined);
    const others = { ...here, options: (Object.keys(opt) as OptionId[]).filter((id) => (isFormat(id) ? !here.options.includes(id) : here.options.includes(id))) };
    assert.deepEqual(settingsOfFile(fileToDownload(plain, others)), { ...others, begun: true });
});

test("a downloaded KOUKAI2.DAT has the settings with it, and nothing else in it changes", () => {
    const encode = (text: string): Uint8Array => new TextEncoder().encode(text), join = (...parts: Uint8Array[]): Uint8Array => Uint8Array.from(parts.flatMap((part) => [...part]));
    const plain = gameFile("KOUKAI2.DAT"), atFirst = loadSettings(undefined), extras = { 3: { slot: 7, market_purse: { v: 1 } } };
    const his: Settings = {
        speed: 2, atSea: 4, music: 0.25, effects: 0, cd: false, walkOn: false, filter: "xbr", clouds: true, mouse: false, pointerInPicture: true, autoSave: false, begun: true, askedBalance: true, options: ["leap_year", "menu_keys"],
    };
    assert.equal(settingsOfFile(plain), undefined, "a file of the DOS game has none");
    for (const file of [plain, join(plain, writeExtras(extras))]) {
        const downloaded = fileToDownload(file, his);
        assert.ok(hasSaveFileSize(downloaded));
        assert.deepEqual(settingsOfFile(downloaded), { ...his, askedBalance: false, options: (Object.keys(opt) as OptionId[]).filter((id) => his.options.includes(id)) });
        assert.ok(sameSettings(settingsOfFile(downloaded)!, his) && !sameSettings(settingsOfFile(downloaded)!, atFirst));
        assert.deepEqual(readExtras(downloaded.subarray(plain.length)), readExtras(file.subarray(plain.length)), "what the game's options keep");
        assert.ok(sameFile(withSettings(downloaded, undefined), file), "without them it is the same file again");
        assert.deepEqual(settingsOfFile(fileToDownload(downloaded, atFirst)), { ...atFirst, begun: true }, "the newest ones count");
    }
    assert.ok(sameSettings({ ...his, options: ["menu_keys", "auto_save", "leap_year"], autoSave: true }, his), "neither the order nor the automatic saves");

    const later = join(plain, encode("UW2-PORT 2\n{}"));
    assert.ok(sameFile(fileToDownload(later, his), later), "what a later version has written stays");
    for (const nonsense of ["5", "null", "[1]", '"x"']) {
        assert.equal(settingsOfFile(join(plain, encode(`UW2-PORT 1\n{"settings":${nonsense}}`))), undefined, nonsense);
    }
    assert.deepEqual(settingsOfFile(join(plain, encode('UW2-PORT 1\n{"settings":{"music":"loud","speed":3,"options":["no_such_option"]}}'))), { ...atFirst, begun: true });
});

test("the switches for all options of a kind: what is on, and all or nothing stays so when a new version has more options", () => {
    const stored = new Map<string, string>();
    const storage = { getItem: (name: string) => stored.get(name) ?? null, setItem: (name: string, value: string) => void stored.set(name, value) };
    const states = (settings: Pick<Settings, "options" | "walkOn">): Record<string, boolean | undefined> => Object.fromEntries(KINDS.map(({ kind }) => [kind, kindIsOn(kind, settings)]));
    const none = Object.fromEntries(KINDS.map(({ kind }) => [kind, false]));
    const atFirst = loadSettings(storage);
    assert.deepEqual(states(atFirst), { ...none, controls: true });
    assert.deepEqual(states({ ...atFirst, walkOn: false }), { ...none, controls: undefined }, "smooth walking belongs to the controls");
    assert.deepEqual(states({ ...atFirst, options: ["detailed_land", "ship_directions", "duel_hero_pictures"], walkOn: false }), { ...none, visuals: true });
    const blurred: Settings = { ...atFirst, filter: "xbr", clouds: true, pointerInPicture: true };
    assert.deepEqual(states(blurred), { ...none, controls: true }, "the rest of Visuals belongs to none");
    assert.deepEqual(states({ ...atFirst, options: ["auto_save"], walkOn: false }), none, "the automatic saves have a switch of their own only");
    assert.deepEqual((Object.keys(OPTION_TEXTS) as OptionId[]).filter((id) => kindOf(id) === undefined && OPTION_TEXTS[id].kind !== "experiment").toSorted(), ["auto_save", ...FORMAT_OPTIONS]);
    assert.deepEqual((Object.keys(OPTION_TEXTS) as OptionId[]).filter((id) => OPTION_TEXTS[id].kind === "format").toSorted(), FORMAT_OPTIONS);
    for (const { kind } of KINDS) {
        const options = optionsOfKind(kind);
        const [missing] = options; // as if the version that kept the settings hadn't had it
        const others = atFirst.options.filter((id) => !options.includes(id));
        const keptWithout = (on: readonly OptionId[]): boolean => {
            saveSettings({ ...atFirst, options: [...others, ...on] }, storage);
            const [[name, text]] = [...stored] as [[string, string]];
            const { options: known, off, ...rest } = JSON.parse(text) as { options: OptionId[]; off: OptionId[] };
            stored.set(name, JSON.stringify({ ...rest, options: known.filter((id) => id !== missing), off: off.filter((id) => id !== missing) }));
            return loadSettings(storage).options.includes(missing!);
        };
        assert.equal(keptWithout(options), true, `all ${kind}`);
        assert.equal(keptWithout(options.slice(1, 2)), kind === "controls", `one of the ${kind}: the new one is as at first`);
    }
    saveSettings({ ...atFirst, options: [], walkOn: false }, storage);
    const [[name, text]] = [...stored] as [[string, string]];
    stored.set(name, JSON.stringify({ ...JSON.parse(text) as object, off: [] }));
    assert.deepEqual(loadSettings(storage).options, [], "no controls: none of a new version either");
});

test("the welcome screen offers first how the player has played: modern to a new one, else everything, nothing, or his own choice", () => {
    const atFirst = loadSettings(undefined), all = KINDS.flatMap(({ kind }) => optionsOfKind(kind));
    assert.equal(wayOf(atFirst, true), "modern");
    assert.equal(wayOf(atFirst, false), "custom", "he has left the switches as they were");
    assert.equal(wayOf({ options: all, walkOn: true }, false), "modern");
    assert.equal(wayOf({ options: [...all, "auto_save"], walkOn: true }, false), "modern", "the automatic saves belong to none");
    for (const isNew of [true, false]) {
        assert.equal(wayOf({ options: [], walkOn: false }, isNew), "original");
        assert.equal(wayOf({ options: all, walkOn: false }, isNew), "custom");
        assert.equal(wayOf({ options: [...atFirst.options, "leap_year"], walkOn: true }, isNew), "custom", "he has switched something on");
    }
});

test("Start modern asks about the balance once, Start original each time that it would take something away; No leads to Custom", () => {
    const atFirst = loadSettings(undefined), of = (kinds: readonly Kind[]) => ({ ...atFirst, options: kinds.flatMap(optionsOfKind), walkOn: kinds.includes("controls") });
    const modern = questionBefore("modern", atFirst)!, original = questionBefore("original", atFirst)!;
    assert.deepEqual([modern.instead, original.instead], [["controls", "fixes", "conveniences", "visuals"], ["controls", "fixes"]]);
    for (const { instead } of [modern, original]) {
        const settings = { ...of(instead), askedBalance: true, begun: true };
        assert.equal(wayOf(settings, false), "custom");
        assert.equal(questionBefore("modern", settings), undefined, "he has been asked");
        assert.equal(questionBefore("original", settings), original);
    }
    assert.equal(questionBefore("modern", { ...atFirst, begun: true }), modern, "he has played, but not like this");
    assert.equal(questionBefore("modern", of(["balance"])), undefined, "he has it on already");
    assert.equal(questionBefore("original", of(KINDS_OF_WAY.original)), original);
    assert.equal(questionBefore("original", { ...of(KINDS_OF_WAY.original), begun: true }), undefined, "he has played like this");
    assert.equal(questionBefore("original", { ...of(KINDS_OF_WAY.modern), begun: true }), original);
});

test("KOEI's beep at the start, unless option launcher_beep is on, which the fixes switch on", () => {
    const fixes = (Object.keys(OPTION_TEXTS) as OptionId[]).filter((id) => OPTION_TEXTS[id].kind === undefined);
    const stored = new Map<string, string>();
    const storage = { getItem: (name: string) => stored.get(name) ?? null, setItem: (name: string, value: string) => void stored.set(name, value) };
    assert.equal(beepsAtStart(loadSettings(storage)), true, "the original's beep at first");
    saveSettings({ ...loadSettings(storage), options: fixes }, storage); // the switch Fixes
    assert.equal(beepsAtStart(loadSettings(storage)), false, "a reload starts without it");
    assert.equal(beepsAtStart({ options: ["leap_year", "ending_skip"] }), true);
});

test("panels that were open are open again after a reload", () => {
    const stored = new Map<string, string>();
    const storage = { getItem: (name: string) => stored.get(name) ?? null, setItem: (name: string, value: string) => void stored.set(name, value) };
    const open = (): string[] => [...new OpenPanels(storage).last].sort();
    assert.deepEqual(open(), []);
    const panels = new OpenPanels(storage);
    panels.keep("timings", true);
    assert.deepEqual(open(), ["timings"]);
    panels.keep("settings", true);
    panels.keep("settings", true);
    assert.deepEqual(open(), ["settings", "timings"]);
    panels.keep("timings", false);
    assert.deepEqual(open(), ["settings"]);
    panels.keep("settings", false);
    assert.deepEqual(open(), []);
    stored.set([...stored.keys()][0]!, "nonsense timings");
    assert.deepEqual(open(), ["timings"]);
});

test("a browser that keeps nothing: the settings and the open panels as if nothing had been kept, and no error", () => {
    const refuses = { getItem: (): never => { throw new DOMException("The operation is insecure.", "SecurityError"); }, setItem: (): never => { throw new DOMException("no", "SecurityError"); },
        removeItem: (): void => {} };
    const atFirst = loadSettings(undefined);
    assert.deepEqual(loadSettings(refuses), atFirst);
    saveSettings({ ...atFirst, filter: "xbr" }, refuses);
    assert.deepEqual([...new OpenPanels(refuses).last], []);
    new OpenPanels(refuses).keep("settings", true);
    assert.equal(settingsAreKept(refuses), false, "it says so");
    assert.equal(settingsAreKept(undefined), false, "Firefox with dom.storage.enabled = false: localStorage is null");
    const stored = new Map<string, string>();
    assert.equal(settingsAreKept({ setItem: (name, value) => void stored.set(name, value), removeItem: (name) => void stored.delete(name) }), true);
    assert.equal(stored.size, 0, "and leaves nothing behind");
});

test("where nothing is kept, the browser asks \"Leave page?\" while the saved games made in the page haven't been downloaded; not where they are kept, nor without any", () => {
    const downloads = new Downloads(), empty = emptySaveFile(), saved = withSave(empty, 2), more = withSave(saved, 4);
    downloads.has(undefined); // the page has begun without the file
    assert.deepEqual([downloads.wouldLose(false, undefined), downloads.wouldLose(false, empty)], [false, false], "the game has only made the file");
    assert.deepEqual([downloads.wouldLose(false, saved), downloads.wouldLose(true, saved)], [true, false], "a saved game, which only the browser that keeps nothing would lose");
    downloads.has(saved); // downloaded
    assert.deepEqual([downloads.wouldLose(false, saved), downloads.wouldLose(false, saved.slice())], [false, false]);
    assert.equal(downloads.wouldLose(false, more), true, "saved again");
    downloads.has(more.slice()); // a file of his own that he has chosen, or what the page began with
    assert.equal(downloads.wouldLose(false, more), false);
});

test("a request to IndexedDB that the browser never answers fails after a while, so that the page doesn't say \"Loading\" for ever", async () => {
    const never = {} as Answering<number>;
    await assert.rejects(answer(never, 20), /hasn't answered/);
    const answered = { result: 7 } as Answering<number>;
    const waiting = answer(answered, 1000);
    answered.onsuccess!(undefined as never);
    assert.equal(await waiting, 7);
});

test("only the first tab keeps anything; a browser that forbids the locks isn't taken for a second tab", async () => {
    const locks = (request: (name: string, options: { signal: AbortSignal }, granted: () => Promise<void>) => Promise<void>): void =>
        void Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: { request } });
    try {
        locks((_, __, granted) => granted());
        assert.equal(await isFirstTab(10), true);
        locks((_, { signal }) => new Promise((__, fail) => signal.addEventListener("abort", () => fail(signal.reason)))); // another tab holds it
        assert.equal(await isFirstTab(10), false);
        locks(() => Promise.reject(new DOMException("The request was denied.", "SecurityError"))); // Chromium and Firefox with cookies blocked
        assert.equal(await isFirstTab(10), undefined);
        Object.defineProperty(globalThis.navigator, "locks", { configurable: true, value: undefined });
        assert.equal(await isFirstTab(10), undefined, "a browser without locks");
    } finally {
        Reflect.deleteProperty(globalThis.navigator, "locks");
    }
});

// ------------------------------------------------------------ the pointer
test("no browser arrow over the picture where the game has no pointer of its own: before its first picture, in the intro and the endings, between programs", () => {
    const page = new FrontBuffer(), worker = new FrontBuffer(page.memory);
    assert.equal(page.pointer.state, "hidden", "before the game's first picture");
    const canvas = { style: { cursor: "" } }, element = { hidden: false, replaceChildren: () => {} };
    const cursor = new Cursor(canvas, element);
    const show = (now: number, state: "none" | "hidden" | undefined, resting = false): string => {
        cursor.show(now, state && { ...page.pointer, state }, new Uint8Array(48), 2, { resting, over: true });
        return canvas.style.cursor;
    };
    assert.equal(show(0, undefined), "", "a message: the browser's arrow, for its buttons");
    assert.equal(show(10, "hidden"), "none", "at once after it, and in the intro (a pointer of the game would wait a little)");
    assert.equal(show(20, undefined), "");
    assert.equal(show(30, "hidden"), "none");
    assert.equal(show(400, "hidden"), "none", "from the intro to the title menu, and in an ending");
    assert.equal(show(410, "none"), "", "a PC without a mouse: the arrow, while the mouse moves");
    assert.equal(show(420, "none", true), "none");
    worker.point({ state: "none", image: new Uint8Array(144), hotSpot: 0, tip: [0, 0] });
    assert.equal(page.pointer.state, "none");
});

// ------------------------------------------------------------ pictures
test("the page gets every new picture once, complete, and no picture twice", () => {
    const page = new FrontBuffer();
    const worker = new FrontBuffer(page.memory);
    const pixels = new Uint8Array(WIDTH * HEIGHT);
    const colors = new Uint8Array(256 * 3);
    const publish = (): void => {
        screen.write(pixels);
        dac.write(colors);
        worker.publish(screen, dac);
    };
    assert.ok(page.take()!.pixels.every((pixel) => pixel === 0), "black at first, so that nothing of an earlier game stays");
    assert.equal(page.take(), undefined);
    for (let i = 1; i < 6; i++) {
        pixels[pixels.length - i] = i;
        publish();
        publish();
        const { pixels: shown, palette } = page.take()!;
        assert.deepEqual(Buffer.compare(shown, pixels), 0);
        assert.deepEqual([...palette], [...colors.subarray(0, 48)]);
        assert.equal(page.take(), undefined);

        colors[47] = i; // only a colour
        publish();
        assert.equal(page.take()!.palette[47], i);
        colors[48]!++; // one that isn't used
        publish();
        assert.equal(page.take(), undefined);
    }
    assert.equal(page.signsOfLife, 20);
});
