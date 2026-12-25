import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { person_ptr } from "../src/game/main_exe/core/tables.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";

const exe = readFileSync(resolve(import.meta.dirname, "../game/MAIN.EXE"));
const notLoaded = /before a program was loaded/;

test("game memory can't be used before a program is loaded", () => {
    assert.throws(() => ds.rd8(0), notLoaded);
    assert.throws(() => ds.wr16(0, 1), notLoaded);
    assert.throws(() => g.cur_port, notLoaded);
    assert.throws(() => (person_ptr(0).age = 1), notLoaded);
    assert.throws(() => loadMainResources(exe), /no memory yet/);
});

test("ds stays the same object when the memory is replaced", () => {
    const kept = ds;
    const hero = person_ptr(0);

    ram.attach(new ArrayBuffer(RAM_SIZE));
    assert.throws(() => kept.rd8(0), notLoaded);
    loadMainResources(exe);
    const age = hero.age;
    hero.age = 99;

    ram.attach(new ArrayBuffer(RAM_SIZE));
    assert.throws(() => hero.age, notLoaded, "the old memory must not be used any more");
    loadMainResources(exe);
    assert.equal(hero.age, age, "an old record shows the new memory");
    assert.equal(kept.rd16(0), ds.rd16(0));
});

test("ds hands out copies of its memory, never the memory itself", () => {
    const copy = ds.readCopy(0x1000, 4);
    copy[0] = copy[0]! ^ 0xFF;
    assert.notEqual(ds.rd8(0x1000), copy[0]);
    ds.write(0x1000, copy);
    assert.deepEqual(ds.readCopy(0x1000, 4), copy);
});

test("loading a program leaves the file's data alone, so it can be loaded again", () => {
    const before = Uint8Array.from(exe);
    ram.attach(new ArrayBuffer(RAM_SIZE));
    const { dgroup } = loadMainResources(exe);
    const first = ram.readCopy(0x10000, 0x50000);
    ram.attach(new ArrayBuffer(RAM_SIZE));
    assert.equal(loadMainResources(exe).dgroup, dgroup);
    assert.deepEqual(ram.readCopy(0x10000, 0x50000), first);
    assert.deepEqual(Uint8Array.from(exe), before);
});
