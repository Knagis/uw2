import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { dos } from "../src/game/machine/dos.ts";
import { dosMemory } from "../src/game/machine/dosmem.ts";
import { DosFatal } from "../src/game/machine/exit.ts";
import { host } from "../src/game/machine/host.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { file_close, file_read, file_write } from "../src/game/kl/fileio/file.ts";
import { mem_alloc, mem_get_seg, mem_init } from "../src/game/kl/mem/mem.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { attachGameFiles, dosState, gameFile, setDosState } from "./dos-state.ts";

const SEG = 0x8000;
const text = (s: string): Uint8Array => Uint8Array.from(Buffer.from(s, "latin1"));
const at = (off: number, size: number): string => Buffer.from(ram.readCopy(SEG * 16 + off, size)).toString("latin1");
const write = (handle: number, s: string): void => {
    ram.write(SEG * 16, text(s));
    assert.equal(dos.write(handle, SEG, 0, s.length), s.length);
};

beforeEach(() => {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    dos.onSaved = null;
    dos.attach([["Save.dat", text("original")], ["C:\\GAME\\OTHER.DAT", text("other")]]);
});

test("names: no drive, no folder, any case", () => {
    for (const name of ["SAVE.DAT", "c:save.dat", "B:\\x\\Save.Dat", "other.dat"]) {
        assert.notEqual(dos.open(name), undefined, name);
    }
    for (const name of ["", "C:", "SAVE", "SAVE.DAT2"]) {
        assert.equal(dos.open(name), undefined, name);
    }
});

test("a saved file is reported once, when it is closed, and the original stays as it was", () => {
    const original = text("original");
    const saved: [string, string][] = [];
    dos.attach([["SAVE.DAT", original]]);
    dos.onSaved = (name, data) => {
        saved.push([name, Buffer.from(data).toString("latin1")]);
        data.fill(0); // it's a copy: the game's file doesn't notice
    };
    const reader = dos.open("SAVE.DAT")!;
    dos.close(reader);
    const handle = dos.open("SAVE.DAT")!;
    write(handle, "ORIG");
    write(handle, "INAL, longer");
    assert.deepEqual(saved, []);
    dos.close(handle);
    assert.deepEqual(saved, [["SAVE.DAT", "ORIGINAL, longer"]]);
    assert.deepEqual(original, text("original"));

    const again = dos.open("SAVE.DAT")!;
    assert.equal(dos.read(again, SEG, 100, 99), 16);
    assert.equal(at(100, 16), "ORIGINAL, longer");
});

test("every open handle of a file sees what is written to it", () => {
    const reader = dos.open("SAVE.DAT")!;
    write(dos.open("SAVE.DAT")!, "ORIG");
    dos.read(reader, SEG, 100, 8);
    assert.equal(at(100, 8), "ORIGinal");
});

test("writing behind the end fills the gap with zeros", () => {
    const handle = dos.create("new")!;
    dos.seek(handle, 3, 0);
    write(handle, "x");
    assert.equal(dos.seek(handle, 0, 2), 4);
    dos.seek(handle, 0, 0);
    dos.read(handle, SEG, 100, 9);
    assert.equal(at(100, 4), "\0\0\0x");
});

test("a bad handle is an error for every function, and ends the game", () => {
    const handle = dos.open("SAVE.DAT")!;
    dos.close(handle);
    assert.equal(dos.close(handle), undefined);
    assert.equal(dos.read(handle, SEG, 0, 1), undefined);
    assert.equal(dos.write(handle, SEG, 0, 1), undefined);
    assert.equal(dos.seek(handle, 0, 0), undefined);
    loadMainResources(gameFile("MAIN.EXE"));
    host.attach({ key: () => 0, sound: () => 0, io: () => 0 }); // the message beeps
    for (const call of [() => file_close(handle), () => file_read(handle, 0x9000, 1), () => file_write(handle, 0x9000, 1)]) {
        assert.throws(call, DosFatal);
    }
});

test("files, memory blocks and EMS memory can be saved and restored", () => {
    attachGameFiles();
    loadMainResources(gameFile("MAIN.EXE"));
    mem_init();
    const block = mem_alloc(0x500, 0); // two EMS pages
    mem_alloc(0x100, 1);
    ram.write(mem_get_seg(block) * 16 + 0x4010, text("here"));
    const handle = dos.open("KOUKAI2.DAT")!;
    write(handle, "changed");

    const state = { ...structuredClone({ dos: dos.save(), memory: dosMemory.save() }), text: dosState(), ds: ds.readCopy(0, 0x10000) };
    const before = dosState();
    write(handle, "again");
    dos.create("X");
    mem_alloc(0x700, 1);
    mem_get_seg(mem_alloc(0x1000, 0)); // hides the first block
    assert.notDeepEqual(dosState(), before);

    dos.restore(state.dos);
    dosMemory.restore(state.memory);
    setDosState(state.text);
    ds.write(0, state.ds);
    assert.deepEqual(dosState(), before);
    assert.equal(Buffer.from(ram.readCopy(mem_get_seg(block) * 16 + 0x4010, 4)).toString(), "here");
});

test("file handles stay within 16 bits, and one that is open isn't given away again", () => {
    const first = dos.open("SAVE.DAT")!;
    let last = first;
    for (let i = 0; i < 70_000; i++) {
        last = dos.open("SAVE.DAT")!;
        assert.ok(last > 0 && last < 0x8000 && last !== first);
        dos.close(last);
    }
    assert.ok(last < 0x8000);
    assert.equal(dos.nameOf(first), "SAVE.DAT");
});
