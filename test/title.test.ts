import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { LOG_SIZE, SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, SAVE_SLOTS, STATE_BASE, STATE_SIZE } from "../src/game/gen/limits.ts";
import { dos } from "../src/game/machine/dos.ts";
import { ProgramExit } from "../src/game/machine/exit.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { save_ensure_file } from "../src/game/main_exe/core/save.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { input_wait_press } from "../src/game/main_exe/ui/input.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";

const ENTER = 0x1C0D;
const UP = 0x4800;

/** A keyboard: each key is pressed just before the game's question with that number. Returns the keys that nobody has pressed yet. */
function typeAt(keys: readonly (readonly [question: number, key: number])[]): (readonly [number, number])[] {
    const later = [...keys];
    const waiting: number[] = [];
    let question = 0;
    const key = (ah: u8): u16 => {
        if (question++ === later[0]?.[0]) {
            waiting.push(later.shift()![1]);
        }
        return ((ah === 0 ? waiting.shift() : waiting[0]) ?? 0) as u16;
    };
    host.attach({ key, sound: () => 0, io: () => 0 });
    return later;
}

beforeEach(startGame);
afterEach(() => {
    setOption("any_key_lost", false);
    dos.onSaved = null;
});

test("any key: the original loses the key that comes before its second question, the option keeps it", () => {
    for (const [question, fixed, lost] of [[0, false, false], [1, false, true], [0, true, false], [1, true, false]] as const) {
        setOption("any_key_lost", fixed);
        const later = typeAt([[question, ENTER], [20, ENTER]]);
        input_wait_press();
        assert.equal(later.length, lost ? 0 : 1);
        assert.equal(host.key(1), ENTER, "the key is still there");
    }
});

test("a missing save file is made and reported once; then the title menu comes, and Quit ends the program", () => {
    ds.write(G.str_koukai2_dat + 2, Buffer.from("NEW"));
    g.hero_id = 3;
    const saved: [string, Uint8Array][] = [];
    dos.onSaved = (name, data) => saved.push([name, data]);
    typeAt([[10, UP], [20, ENTER], [40, ENTER], [80, ENTER], [91, ENTER]]);
    assert.throws(() => save_ensure_file(1), (e) => e instanceof ProgramExit && e.code === 0);

    assert.deepEqual(saved.map(([name]) => name), ["NEWKAI2.DAT"]);
    const file = saved[0]![1];
    assert.equal(file.length, SAVE_HEADER_SIZE + SAVE_SLOTS * SAVE_SLOT_SIZE);
    assert.equal(file[0], 3);
    assert.ok(file.subarray(1, SAVE_HEADER_SIZE).every((byte) => byte === 0), "no saved games");
    const last = file.subarray(file.length - SAVE_SLOT_SIZE);
    assert.equal(last.length - STATE_SIZE, LOG_SIZE);
    assert.deepEqual(last.subarray(0, STATE_SIZE), ds.readCopy(STATE_BASE, STATE_SIZE));
});
