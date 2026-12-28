// KOEI.COM as the page starts it (launcher.ts): its beep, the intro (OPEN.EXE) and then MAIN.EXE's title menu; the skipping of the original and
// with option `intro_one_key`; and after the end of a story the title menu again. The intro itself is compared with the original in the decomp
// repo's tools/port/tests/open_*.py.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { after_main, type Programs } from "../src/game/launcher.ts";
import { ProgramExit } from "../src/game/machine/exit.ts";
import { launcher } from "../src/game/machine/launcher.ts";
import { runningProgram } from "../src/game/machine/programs.ts";
import { setLogosBegin } from "../src/game/machine/scene_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { gameFile } from "./dos-state.ts";
import { Enough, liveGame, playUntil } from "./live-walk.ts";
import { Player } from "./live-player.ts";

const ENTER = 0x1C0D, ESC = 0x011B, LETTER = 0x1E61;
const programs: Programs = { open: gameFile("OPEN.EXE"), main: gameFile("MAIN.EXE"), end: gameFile("END.EXE") };

afterEach(() => {
    setOption("intro_one_key", false);
    setLogosBegin(undefined);
});

/**
 * Plays from KOEI.COM's start until MAIN.EXE runs and has drawn something, at most 4 minutes. Returns the real time then, in ms, and how often it beeped.
 * `mouse`: there is one.
 */
function untilTitleMenu(player: Player, mouse = false): { at: number; beeps: number } {
    const { game } = liveGame(player, undefined, mouse);
    let beeps = 0;
    player.onPublish = () => {
        if (runningProgram() === "MAIN" && screen.readCopy().some((pixel) => pixel !== 0)) {
            throw new Enough();
        }
        assert.ok(player.real < 240_000, "the intro goes on and on");
    };
    playUntil(game, () => game.launch(programs, { beep: () => beeps++ }), () => false);
    return { at: player.real, beeps };
}

test("the intro plays before the title menu; a key leads to its title, another one from there to the menu", () => {
    const player = new Player().plan(
        { at: 1_000, input: { key: ENTER } }, // the logos: Enter doesn't count there
        { at: 36_000, input: { key: ENTER } }, // the sea: the title comes next
        { at: 46_000, input: { key: LETTER } }, // the title: the end
    );
    const { at, beeps } = untilTitleMenu(player);
    assert.equal(beeps, 1);
    assert.ok(at > 46_000 && at < 52_000, `the title menu at ${at} ms`);
});

test("Esc in the logos skips the rest of the intro once they are over", () => {
    const player = new Player().plan({ at: 4_000, input: { key: ESC } }, { at: 23_000, input: { key: ENTER } });
    const { at } = untilTitleMenu(player);
    assert.ok(at > 23_000 && at < 29_000, `the title menu at ${at} ms`);
});

test("the first logo says that it begins, for the CD soundtrack; that is long before the game's music", () => {
    const player = new Player().plan({ at: 4_000, input: { key: ESC } }, { at: 23_000, input: { key: ENTER } }), begins: number[] = [];
    setLogosBegin(() => {
        assert.ok(screen.readCopy().some((pixel) => pixel !== 0), "it is drawn, and still black");
        begins.push(player.real);
    });
    untilTitleMenu(player);
    assert.ok(begins.length === 1 && begins[0]! > 1_500 && begins[0]! < 3_500, begins.join());
});

test("option intro_one_key: any key or click, also in the logos, leads straight to the title menu", () => {
    setOption("intro_one_key", true);
    const { at } = untilTitleMenu(new Player().plan({ at: 1_000, input: { key: ENTER } }));
    assert.ok(at > 1_000 && at < 4_000, `the title menu at ${at} ms`);
    const clicked = new Player().click(6_000, 300, 200);
    const { at: then } = untilTitleMenu(clicked, true);
    assert.ok(then > 6_000 && then < 9_000, `after a click, the title menu at ${then} ms`);
});

test("João, Catalina, Otto and Ernst follow the sea; a key in one of their scenes leads to the title", () => {
    // without scenes 3 to 6 the title would come at 53 s, and these keys at places where they don't lead to the menu
    const player = new Player().plan({ at: 90_000, input: { key: ENTER } }, { at: 97_000, input: { key: LETTER } });
    const { at } = untilTitleMenu(player);
    assert.ok(at > 97_000 && at < 103_000, `the title menu at ${at} ms`);
});

test("option intro_one_key: a key in Catalina's scene leads straight to the title menu", () => {
    setOption("intro_one_key", true);
    const { at } = untilTitleMenu(new Player().plan({ at: 75_000, input: { key: LETTER } }));
    assert.ok(at > 75_000 && at < 78_000, `the title menu at ${at} ms`);
});

test("all scenes play before the title, which comes after about 192 s; a letter there leads to the menu", () => {
    // a letter doesn't skip a scene: with scenes left out the title would come earlier, and at 197 s the next round would run
    const { at } = untilTitleMenu(new Player().plan({ at: 197_000, input: { key: LETTER } }));
    assert.ok(at > 197_000 && at < 203_000, `the title menu at ${at} ms`);
});

test("Enter in the two men's scene leads to the title; a letter there to the menu", () => {
    const player = new Player().plan({ at: 178_000, input: { key: ENTER } }, { at: 184_000, input: { key: LETTER } });
    const { at } = untilTitleMenu(player);
    assert.ok(at > 184_000 && at < 190_000, `the title menu at ${at} ms`);
});

test("option intro_one_key: a key in Pietro's, Ali's, the women's, the two men's scene or the boarding leads straight to the title menu", () => {
    setOption("intro_one_key", true);
    // at 119.5 s and 160 s the hero before stays 9 s with his text (Pietro's and the women's scenes begin at 118.7 s and 159.2 s): the rest doesn't count
    for (const key of [119_500, 150_000, 160_000, 178_000, 187_000]) {
        const { at } = untilTitleMenu(new Player().plan({ at: key, input: { key: LETTER } }));
        assert.ok(at > key && at < key + 3_000, `after a key at ${key} ms, the title menu at ${at} ms`);
    }
});

test("after the end of a story the title menu comes again; after Quit the game ends", () => {
    liveGame(new Player());
    assert.ok(after_main(new ProgramExit(1), programs), "END.EXE, then MAIN.EXE again");
    assert.equal(after_main(new ProgramExit(0), programs), undefined);
    assert.deepEqual(launcher.int65(0x0300, 0x105, 0), [0x0300, 0x105, 0]);
    assert.deepEqual(launcher.int65(0x0301, 0, 0), [0x105, 0, 0]);
    assert.deepEqual(launcher.int65(0x0000, 7, 9), [0, 7, 9]);
});
