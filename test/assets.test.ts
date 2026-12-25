import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { file_open, file_read, file_read_far_at } from "../src/game/kl/fileio/file.ts";
import { ls11_decode_far, ls11_decode_near, ls11_read_dict } from "../src/game/kl/ls11/ls11.ts";
import { mem_alloc, mem_get_seg, mem_init } from "../src/game/kl/mem/mem.ts";
import { type Asset, assets } from "../src/game/machine/assets.ts";
import { dosMemory } from "../src/game/machine/dosmem.ts";
import { ems } from "../src/game/machine/ems.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { G } from "../src/game/gen/globals.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { attachGameFiles, gameFile } from "./dos-state.ts";

const A: Asset = { kind: "ls11", file: "A.LZW", entry: 1, limit: 0 };
const B: Asset = { kind: "ls11", file: "A.LZW", entry: 2, limit: 0 };
const SEG = 0x7000;
const BUF = 0x9000;

beforeEach(() => {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    attachGameFiles();
    loadMainResources(gameFile("MAIN.EXE"));
});

test("a new decode replaces what it overwrites, and only that", () => {
    assets.loaded(SEG, 0x100, 0x100, A);
    assets.loaded(SEG, 0x140, 0x20, B);
    assert.deepEqual(assets.find(SEG, 0x13F), { asset: A, from: 0x3F, modified: false });
    assert.deepEqual(assets.find(SEG, 0x140, 0x20), { asset: B, from: 0, modified: false });
    assert.deepEqual(assets.find(SEG, 0x160, 0xA0), { asset: A, from: 0x60, modified: false });
    for (const [off, size] of [[0xFF, 1], [0x200, 1], [0x1FF, 2], [0x13F, 2], [0x130, 0x40], [0xFF, 2]] as const) {
        assert.equal(assets.find(SEG, off, size), undefined, `${off.toString(16)}, ${size} bytes`);
    }
    assert.deepEqual(assets.find(SEG - 1, 0x110), assets.find(SEG, 0x100), "the same place through another segment");
});

test("modified data says so, and loading it again makes it good", () => {
    assets.loaded(SEG, 0, 0x100, A);
    assets.markModified(SEG, 0x80, 8);
    assets.markModified(SEG, 0x1000, 8);
    assert.deepEqual(assets.find(SEG, 0x70, 0x10), { asset: A, from: 0x70, modified: false });
    assert.deepEqual(assets.find(SEG, 0x70, 0x11), { asset: A, from: 0x70, modified: true });
    assert.equal(assets.find(SEG, 0x1000), undefined);
    assets.loaded(SEG, 0, 0x100, A);
    assert.equal(assets.save().length, 1);
    assert.equal(assets.find(SEG, 0, 0x100)?.modified, false);
});

test("offsets wrap at 64 KB", () => {
    assets.loaded(SEG, 0xFFF0, 0x20, A);
    assert.deepEqual(assets.find(SEG, 0xFFF0, 0x10), { asset: A, from: 0, modified: false });
    assert.deepEqual(assets.find(SEG, 0, 0x10), { asset: A, from: 0x10, modified: false });
});

test("a file read in small steps is one piece", () => {
    ds.write(BUF, Buffer.from("C:MENU.DAT\0"));
    const fd = file_open(BUF, 0);
    for (let i = 0; i < 20; i++) {
        file_read(fd, BUF + 5 * i, 5);
    }
    assert.deepEqual(assets.find(ds.number, BUF + 3, 97), { asset: { kind: "file", file: "MENU.DAT" }, from: 3, modified: false });
    assert.equal(assets.save().length, 1);
    file_read_far_at(fd, SEG, 0x20, 0xFFFF, 2680);
    assert.deepEqual(assets.save().map((p) => [p.at, p.size, p.from]), [[ds.number * 16 + BUF, 100, 0], [SEG * 16 + 0x20, 7, 2680]]);
});

test("the decoders say which entry they decoded; their stack buffer is forgotten", () => {
    const fd = file_open(G.str_kao_lzw, 0);
    ls11_read_dict(fd, BUF);
    assert.equal(ls11_decode_far(fd, SEG, 0x30, 0, 7, BUF), 0x780);
    assert.equal(ls11_decode_near(fd, 0x1000, 0x100, 8, BUF), 0x100);
    assert.deepEqual(assets.find(SEG, 0x40, 0x770), { asset: { kind: "ls11", file: "KAO.LZW", entry: 7, limit: 0 }, from: 0x10, modified: false });
    assert.deepEqual(assets.find(ds.number, 0x1000, 0x100), { asset: { kind: "ls11", file: "KAO.LZW", entry: 8, limit: 0x100 }, from: 0, modified: false });
    assert.deepEqual(assets.save().map((p) => p.asset.kind), ["ls11", "file", "ls11"]); // the dictionary is the file
});

test("EMS pages keep what is known about them while they are hidden", () => {
    mem_init();
    const [first, second] = [mem_alloc(0x900, 0), mem_alloc(0x800, 0)]; // three pages, two pages
    assets.loaded(mem_get_seg(first), 0x100, 0x8000, A);
    assets.markModified(ems.frame, 0x7000, 1);
    mem_get_seg(second);
    assert.equal(assets.find(ems.frame, 0x100), undefined);
    assert.equal(assets.find(ems.frame, 0x8000)?.asset, A, "the third page is still there");
    assets.loaded(ems.frame, 0, 0x4000, B);
    const state = structuredClone({ assets: assets.save(), ems: ems.save(), frame: ram.readCopy(ems.frame * 16, 0x10000) });

    mem_get_seg(first);
    assert.deepEqual(assets.find(ems.frame, 0x100, 0x6F00), { asset: A, from: 0, modified: false });
    assert.deepEqual(assets.find(ems.frame, 0x100, 0x8000), { asset: A, from: 0, modified: true });
    assets.loaded(ems.frame, 0, 0x10000, B);

    ram.write(ems.frame * 16, state.frame);
    ems.restore(state.ems);
    assets.restore(state.assets);
    assert.deepEqual(assets.find(ems.frame, 0, 0x4000)?.asset, B);
    mem_get_seg(first);
    assert.deepEqual(assets.find(ems.frame, 0x100, 0x8000), { asset: A, from: 0, modified: true });
});

test("a new DOS memory block has unknown contents", () => {
    dosMemory.reset(SEG);
    assets.loaded(SEG, 0x10, 0x100, A);
    assert.equal(dosMemory.alloc(2), SEG);
    assert.equal(assets.find(SEG, 0x1F), undefined);
    assert.equal(assets.find(SEG, 0x20)?.from, 0x10);
});

test("random loads and changes give the same answers as a list of single bytes", () => {
    const SIZE = 60;
    let seed = 1;
    const random = (n: number): number => {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        return (seed >>> 16) % n;
    };
    const bytes = new Array<{ asset: Asset; from: number; modified: boolean } | undefined>(SIZE).fill(undefined);
    for (let step = 0; step < 3000; step++) {
        const off = random(SIZE);
        const size = random(SIZE - off + 1);
        const asset = [A, B, { kind: "file", file: "F" } as const][random(3)]!;
        const from = random(3) * 10;
        const what = random(5);
        for (let i = off; i < off + size; i++) {
            const old = bytes[i];
            bytes[i] = what < 3 ? { asset, from: from + i - off, modified: false } : what === 3 ? old && { ...old, modified: true } : undefined;
        }
        if (what < 3) {
            assets.loaded(SEG, off, size, asset, from);
        } else if (what === 3) {
            assets.markModified(SEG, off, size);
        } else {
            assets.forget(SEG, off, size);
        }
        for (let i = 0; i < SIZE; i++) {
            assert.deepEqual(assets.find(SEG, i), bytes[i], `step ${step}, byte ${i}`);
        }
        const run = bytes.slice(off, off + size);
        const first = run[0];
        const together = first && run.every((b, i) => b?.asset === first.asset && b.from === first.from + i);
        assert.deepEqual(size === 0 ? undefined : assets.find(SEG, off, size), together ? { ...first, modified: run.some((b) => b!.modified) } : undefined);
    }
});
