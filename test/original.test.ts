// npm run original: takes the game's files from a folder, a zip file or an address, and only if every one of them is right.
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";
import { crc32, deflateRawSync } from "node:zlib";
import { missingIn, takeOriginal } from "../scripts/original.ts";
import { entriesOf } from "../scripts/zip.ts";
import { gameFile } from "./dos-state.ts";

const PORT = resolve(import.meta.dirname, ".."), WORK = mkdtempSync(join(tmpdir(), "uw2-original-"));
after(() => rmSync(WORK, { recursive: true }));

/** The original's files, as they are in this repo. */
const ORIGINAL = [...readdirSync(join(PORT, "game")).filter((name) => !name.startsWith("KOUKAI2.")), "KOUKAI2.DAT"].map((name) => [name, gameFile(name)] as const);

/** A zip file with these files; every other one is only stored. `method`: what it says about how they are packed. */
function zipOf(files: readonly (readonly [path: string, data: Uint8Array])[], method?: number): Buffer {
    const parts: Buffer[] = [], list: Buffer[] = [];
    let at = 0;
    files.forEach(([path, data], i) => {
        const packed = i % 2 === 0 ? deflateRawSync(data) : Buffer.from(data), name = Buffer.from(path, "latin1");
        const local = Buffer.alloc(30), entry = Buffer.alloc(46);
        local.writeUInt32LE(0x04034b50, 0);
        entry.writeUInt32LE(0x02014b50, 0);
        for (const [to, from] of [[local, 8], [entry, 10]] as const) {
            to.writeUInt16LE(method ?? (i % 2 === 0 ? 8 : 0), from);
            to.writeUInt32LE(crc32(data), from + 6);
            to.writeUInt32LE(packed.length, from + 10);
            to.writeUInt32LE(data.length, from + 14);
            to.writeUInt16LE(name.length, from + 18);
        }
        const extra = Buffer.from("extra"); // only in front of the file, as many programs do it
        local.writeUInt16LE(extra.length, 28);
        entry.writeUInt32LE(at, 42);
        parts.push(local, name, extra, packed);
        list.push(entry, name);
        at += local.length + name.length + extra.length + packed.length;
    });
    const comment = Buffer.from("a comment"), end = Buffer.alloc(22), listed = Buffer.concat(list);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(files.length, 8);
    end.writeUInt16LE(files.length, 10);
    end.writeUInt32LE(listed.length, 12);
    end.writeUInt32LE(at, 16);
    end.writeUInt16LE(comment.length, 20);
    return Buffer.concat([...parts, listed, end, comment]);
}

/** An empty port to copy them to. */
const newPort = (): string => mkdtempSync(join(WORK, "port-"));
function fileWith(data: Uint8Array): string {
    const path = join(mkdtempSync(join(WORK, "source-")), "uw2.zip");
    writeFileSync(path, data);
    return path;
}

test("zip files are read as other programs write them", () => {
    const files = ORIGINAL.slice(0, 5);
    assert.deepEqual(entriesOf(zipOf(files)).map(({ path, size, read }) => [path, size, Buffer.from(read())]), files.map(([name, data]) => [name, data.length, Buffer.from(data)]));
    assert.throws(() => entriesOf(new Uint8Array(1000)), /no zip file/);
    assert.throws(() => entriesOf(zipOf(files, 6))[0]!.read(), /method 6/, "PKZIP 1 packed like that");
});

test("a zip file with the game in a folder, names in small letters, and a patched file beside the right one", async () => {
    const port = newPort(), patched = new Uint8Array(ORIGINAL.find(([name]) => name === "MAIN.EXE")![1]);
    patched[5000]! ^= 1;
    const zip = zipOf([["uw2/readme.txt", new Uint8Array(10)], ["uw2/patch/MAIN.EXE", patched], ...ORIGINAL.map(([name, data]) => [`uw2/${name.toLowerCase()}`, data] as const)]);
    assert.ok(missingIn(port).length > 50);
    const { problems, without, written } = await takeOriginal(fileWith(zip), port);
    assert.deepEqual([problems, without, written.length], [[], [], 58]);
    assert.deepEqual(missingIn(port), []);
    for (const [name, data] of ORIGINAL) {
        const other = name === "KOUKAI2.DAT" ? "game" : "release";
        assert.ok(Buffer.from(data).equals(readFileSync(join(port, other === "game" ? "release" : "game", name))), name);
        assert.ok(!existsSync(join(port, other, name)), `${name}: the saved games in game/ are the player's`);
    }
});

test("a folder; without what is only for DOS", async () => {
    const port = newPort(), folder = mkdtempSync(join(WORK, "folder-"));
    cpSync(join(PORT, "game"), join(folder, "GAMES", "UW2"), { recursive: true });
    renameSync(join(folder, "GAMES", "UW2", "FMDRV.COM"), join(folder, "GAMES", "UW2", "SOUND.COM"));
    writeFileSync(join(folder, "GAMES", "UW2", "KOUKAI2.DAT"), new Uint8Array(319_591)); // with somebody's saved games
    const { problems, without, written } = await takeOriginal(folder, port);
    assert.deepEqual([problems, without, written.length], [[], ["FMDRV.COM", "KOUKAI2.DAT"], 56]);
    assert.deepEqual(missingIn(port), ["FMDRV.COM", "KOUKAI2.DAT"]);
});

test("one wrong or missing file: nothing is written, and it says which", async () => {
    const port = newPort();
    mkdirSync(join(port, "game"));
    const files = ORIGINAL.filter(([name]) => name !== "SNR3.MES").map(([name, data]) => [name, name === "KAO.LZW" ? data.map((byte, i) => (i === 100 ? byte ^ 1 : byte)) : data] as const);
    const { problems, written } = await takeOriginal(fileWith(zipOf(files)), port);
    assert.deepEqual(problems, ["KAO.LZW is there, but isn't that of the English DOS release", "SNR3.MES is missing"]);
    assert.deepEqual([written, readdirSync(join(port, "game"))], [[], []]);
    await assert.rejects(takeOriginal(join(WORK, "nothing"), port), /doesn't exist/);
    await assert.rejects(takeOriginal(fileWith(new Uint8Array(100)), port), /is no zip file/);
});

test("an address; and one with a page in place of the file", async () => {
    const zip = zipOf(ORIGINAL), port = newPort();
    const server = createServer((req, res) => {
        res.writeHead(req.url === "/gone" ? 404 : 200).end(req.url === "/uw2.zip" ? zip : "<html>Download</html>");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
        const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        await assert.rejects(takeOriginal(`${address}/gone`, port), /answers 404/);
        await assert.rejects(takeOriginal(`${address}/page`, port), /page with a button/);
        assert.equal((await takeOriginal(`${address}/uw2.zip`, port)).written.length, 58);
        assert.deepEqual(missingIn(port), []);
    } finally {
        server.close();
    }
});
