// What the page gets of the mouse pointer (worker/page_pointer.ts): the game's picture without it, and its own picture.
import assert from "node:assert/strict";
import { test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { mouse_hide, mouse_init, mouse_show } from "../src/game/kl/input/mouse.ts";
import { host } from "../src/game/machine/host.ts";
import { dac, screen } from "../src/game/machine/vga.ts";
import { ELSEWHERE, mousePlace } from "../src/game/shared/input_ring.ts";
import { FrontBuffer, HEIGHT, WIDTH } from "../src/game/shared/front_buffer.ts";
import { ARROW_POINTER, set_pointer } from "../src/game/main_exe/ui/menu.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { pointer_now, without_pointer } from "../src/game/worker/page_pointer.ts";
import { Player } from "./live-player.ts";
import { Enough, liveGame, playUntil, STREET, toStreet } from "./live-walk.ts";
import { gameFile } from "./dos-state.ts";
import { C, CODE } from "../src/game/kl/gfx/code_segment.ts";
import { ram } from "../src/game/machine/mem.ts";
import { runningProgram } from "../src/game/machine/programs.ts";
import { loadOpenResources } from "../src/game/open_exe/load.ts";
import { loadEndResources } from "../src/game/end_exe/load.ts";
import type { Programs } from "../src/game/launcher.ts";
import { setOption } from "../src/game/main_exe/options.ts";

const programs: Programs = { open: gameFile("OPEN.EXE"), main: gameFile("MAIN.EXE"), end: gameFile("END.EXE") };

test("the page gets the picture without the pointer, wherever that is, and the pointer by itself", () => {
    const player = toStreet(new Player()), { game } = liveGame(player, undefined, true);
    playUntil(game, () => game.start(), () => player.real > STREET + 1000);
    mouse_hide();
    const behind = screen.readCopy(), page = new FrontBuffer(), worker = new FrontBuffer(page.memory);
    const show = (inPicture: boolean): Uint8Array => {
        worker.point(pointer_now(inPicture));
        worker.publish(screen, dac, inPicture ? undefined : without_pointer);
        return page.take()?.pixels ?? new Uint8Array();
    };
    assert.deepEqual([show(false).length, page.pointer.state], [WIDTH * HEIGHT, "hidden"]);
    for (const place of [ELSEWHERE, 0, mousePlace(639, 40), mousePlace(620, 439), mousePlace(603, 300), mousePlace(0, 439), ...Array.from({ length: 40 }, (_, i) => (i * 7919 * 13) % (WIDTH * HEIGHT))]) {
        player.mouseAt = place;
        host.key(1);
        mouse_show();
        assert.equal(show(false).length, 0, "nothing new for the page");
        assert.deepEqual([page.pointer.state, page.pointer.hotSpot], ["shown", g.mouse_offset]);
        const drawn = screen.readCopy();
        assert.notDeepEqual(drawn, behind, "but the game has drawn it");
        assert.deepEqual(show(true), drawn);
        assert.equal(page.pointer.state, "in picture");
        assert.deepEqual(show(false), behind);
        mouse_hide();
        assert.deepEqual(screen.readCopy(), behind);
    }
    const { image } = page.pointer;
    assert.deepEqual([image.length, image[0]! & 0x80, image[71]! & 1], [144, 0, 1], "its point is at the corner, and the last pixel transparent");

    g.mouse_present = 0 as u8;
    assert.equal(pointer_now(false).state, "hidden", "MAIN.EXE before it has found the mouse");
    mouse_init();
});

test("the arrows that show a way have their point under the hand on the page, the others their corner; for the game nothing changes", () => {
    const { game } = liveGame(toStreet(new Player()), undefined, true);
    playUntil(game, () => game.start(), () => true);
    /** What is seen of the pointer with this picture: its pixels, column and row. */
    const seen = (): (readonly [number, number])[] => {
        const { image } = pointer_now(false);
        return Array.from({ length: 24 * 24 }, (_, i) => [i % 24, Math.trunc(i / 24)] as const).filter(([x, y]) => ((image[3 * y + (x >> 3)]! << (x & 7)) & 0x80) === 0);
    };
    // where each of them points: right, down
    const WAYS: readonly (readonly [u16, number, number])[] = [
        [0x2600, -1, 1], [0x2690, 0, 1], [0x2720, 1, 1], [0x27B0, -1, 0], [0x28D0, 1, 0], [0x2960, -1, -1], [0x29F0, 0, -1], [0x2A80, 1, -1],
    ] as [u16, number, number][];
    for (const [picture, right, down] of WAYS) {
        set_pointer(picture);
        const { tip: [x, y], hotSpot } = pointer_now(false), pixels = seen(), far = (at: readonly [number, number]): number => right * at[0] + down * at[1];
        assert.equal(hotSpot, 0);
        assert.ok(pixels.some((at) => at[0] === x && at[1] === y), `${picture.toString(16)} is empty at its point`);
        assert.ok(far([x, y]) >= Math.max(...pixels.map(far)) - 1, `${picture.toString(16)}: ${x} ${y} isn't its point`);
    }
    set_pointer(ARROW_POINTER);
    assert.deepEqual([pointer_now(false).tip, pointer_now(false).hotSpot], [[0, 0], 0]);
    set_pointer(0x2840 as u16);
    assert.deepEqual([pointer_now(false).tip, pointer_now(false).hotSpot], [[0, 0], 16], "the steering wheel has its middle there, for the game, too");
    set_pointer(ARROW_POINTER);
});

test("without a mouse there is no pointer", () => {
    const player = new Player(), { game } = liveGame(player);
    player.onPublish = () => {
        if (player.real > 3000) { // the title menu
            throw new Enough();
        }
    };
    playUntil(game, () => game.start(), () => false);
    assert.equal(pointer_now(false).state, "none");
});

test("the intro and the endings have no pointer for the page, and nothing of MAIN's is taken out of their pictures", () => {
    setOption("intro_one_key", true); // Enter at 30 s leads to the title menu
    const player = new Player().plan({ at: 2000, mouse: [300, 200] }, { at: 30_000, input: { key: 0x1C0D } }), { game } = liveGame(player, undefined, true);
    const seen = new Set<string>(), page = new FrontBuffer(), worker = new FrontBuffer(page.memory);
    let codeSaysShown = 0;
    player.onPublish = () => {
        const program = runningProgram();
        worker.point(pointer_now(false));
        seen.add(`${program} ${page.pointer.state}`);
        if (program === "OPEN") {
            codeSaysShown += ram.rd8(CODE, C.pointer_on) !== 0 && g.mouse_present !== 0 ? 1 : 0; // what MAIN's places held there
            const pixels = screen.readCopy(), copy = pixels.slice();
            without_pointer(copy);
            assert.deepEqual(copy, pixels, "nothing pasted into the intro's picture");
        }
        if (program === "MAIN" && page.pointer.state === "shown") {
            throw new Enough();
        }
    };
    try {
        playUntil(game, () => game.launch(programs, { beep: () => {} }), () => false);
    } finally {
        setOption("intro_one_key", false);
    }
    assert.deepEqual([...seen].sort(), ["MAIN hidden", "MAIN shown", "OPEN hidden"]);
    assert.ok(codeSaysShown > 0, "the bytes of the intro's code would have shown a pointer");
    for (const load of [loadOpenResources, loadEndResources]) {
        load(gameFile(load === loadOpenResources ? "OPEN.EXE" : "END.EXE"));
        g.mouse_present = 1 as u8;
        ram.wr8(CODE, C.pointer_on, 1);
        ram.wr8(CODE, C.pointer_behind_kept, 1);
        assert.equal(pointer_now(false).state, "hidden", runningProgram());
        const pixels = new Uint8Array(WIDTH * HEIGHT).fill(3);
        without_pointer(pixels);
        assert.ok(pixels.every((pixel) => pixel === 3), runningProgram());
    }
});
