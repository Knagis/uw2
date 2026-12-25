import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, test } from "node:test";
import { gfx_clear_screen, gfx_fill_rect, gfx_fill_rect_px } from "../src/game/kl/gfx/fill.ts";
import { vga_reset_gc } from "../src/game/kl/gfx/registers.ts";
import { gfx_sea_view_wipe } from "../src/game/kl/gfx/tile.ts";
import { gfx_palette_cycle_isr, gfx_palette_cycle_unhook, pal_cycle_attach, pal_cycle_start } from "../src/game/kl/pal/cycle.ts";
import { type DrawOp, gfxContext, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { dac, restoreVga, saveVga, screen, vga } from "../src/game/machine/vga.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { TestDevice } from "./test-device.ts";

const exe = readFileSync(resolve(import.meta.dirname, "../game/MAIN.EXE"));

beforeEach(() => {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    loadMainResources(exe);
    host.attach(new TestDevice([]));
    setGfxTrace(undefined);
    vga_reset_gc();
    gfx_clear_screen();
});

test("a listener gets every drawing operation together with the context of the scene", () => {
    const heard: [string | undefined, DrawOp][] = [];
    setGfxTrace((op) => heard.push([gfxContext.current?.scene, op]));
    gfx_fill_rect(1, 2, 3, 4, 5);
    gfxContext.push({ scene: "sea", weather: 1 });
    gfxContext.push({ scene: "window" });
    gfx_fill_rect(0, 0, 1, 1, 6);
    gfxContext.pop();
    gfx_fill_rect(0, 0, 81, 1, 6); // not inside the screen: draws nothing
    gfx_fill_rect(0, 0, 1, 1, 7);
    gfxContext.pop();
    setGfxTrace(undefined);
    gfx_fill_rect(0, 0, 1, 1, 8);

    assert.deepEqual(heard, [
        [undefined, { kind: "fill", x: 8, y: 42, w: 24, h: 4, color: 5, planes: 15 }],
        ["window", { kind: "fill", x: 0, y: 40, w: 8, h: 1, color: 6, planes: 15 }],
        ["sea", { kind: "fill", x: 0, y: 40, w: 8, h: 1, color: 7, planes: 15 }],
    ]);
    assert.equal(screen.get(0, 40), 8);
    assert.throws(() => gfxContext.pop(), /without a push/);
});

test("the wipe clears the pixels in the original's order", () => {
    gfx_fill_rect(0, 0, 80, 400, 15);
    const rows = (): string[] => [48, 49].map((y) => Array.from({ length: 16 }, (_, x) => (screen.get(96 + x, y) ? "#" : ".")).join(""));
    const seen: string[][] = [];
    setGfxTrace(() => seen.push(rows()));
    gfx_sea_view_wipe();
    // before steps 0, 1, 2, 9 and 15; tools/port/tests/gfx_pictures.py in the decomp repo reads the order from the original
    assert.deepEqual([0, 1, 2, 9, 15].map((step) => seen[step]), [
        ["################", "################"],
        ["#######.########", "########.#######"],
        ["######..########", "########..######"],
        ["........#######.", ".#######........"],
        ["........#.......", ".......#........"],
    ]);
    assert.deepEqual(rows(), ["................", "................"]);
    assert.equal(seen.length, 16);
});

test("the context can be saved and put back", () => {
    gfxContext.push({ scene: "town", port: 3 });
    const saved = gfxContext.save();
    gfxContext.pop();
    gfxContext.restore(structuredClone(saved));
    assert.deepEqual(gfxContext.current, { scene: "town", port: 3 });
    gfxContext.restore([]);
    assert.equal(gfxContext.current, undefined);
});

test("the graphics card can be saved and put back, with its drawing registers", () => {
    gfx_fill_rect_px(3, 5, 20, 9, 4);
    dac.setColor(3, 1, 2, 3);
    const saved = structuredClone(saveVga());
    assert.notEqual(saved.registers.bitMask, 0xFF);

    vga_reset_gc();
    gfx_clear_screen();
    dac.setColor(3, 63, 63, 63);
    restoreVga(saved);
    assert.deepEqual(saveVga(), saved);
    assert.equal(vga.fixedColor, 4);
    assert.equal(screen.get(10, 45), 4);
});

test("colour cycling runs from host.int1c, also after memory was restored", () => {
    assert.equal(host.int1c, null);
    pal_cycle_start(0xA700, 8, 9);
    assert.equal(host.int1c, gfx_palette_cycle_isr);

    host.attach(new TestDevice([]));
    assert.equal(host.int1c, null);
    pal_cycle_attach();
    assert.equal(host.int1c, gfx_palette_cycle_isr);

    gfx_palette_cycle_unhook();
    assert.equal(host.int1c, null);
    pal_cycle_attach();
    assert.equal(host.int1c, null);
});
