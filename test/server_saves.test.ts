// The copy of the saved games on the server: what the server takes and where it puts it, and which file the page goes on with.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { START } from "../scripts/bot/make_start.ts";
import { BACKUP } from "../scripts/saves.ts";
import { files } from "../scripts/serve.ts";
import { writeExtras } from "../src/game/shared/save_extras.ts";
import { hasSaves, SAVE_FILE } from "../src/game/shared/save_file.ts";
import { newest, ServerSaves } from "../src/shell/server_saves.ts";
import { withSailors } from "./at_sea.ts";
import { gameFile } from "./dos-state.ts";

/** Three different saved games, and a file without any. */
const ONE = new Uint8Array(readFileSync(START)), TWO = withSailors(ONE, 0, 21), THREE = withSailors(ONE, 0, 22), EMPTY = new Uint8Array(gameFile(SAVE_FILE));
const SOON = 20;

/** What the server serves: like dist/, with the empty file of the release. */
const root = mkdtempSync(join(tmpdir(), "uw2-page-"));
let folder = "", address = "";
let server: Server;
const inFolder = (name: string): Uint8Array | undefined => (existsSync(join(folder, name)) ? new Uint8Array(readFileSync(join(folder, name))) : undefined);
/** The page's requests, which it writes without the address. */
const toServer: Parameters<typeof ServerSaves.find>[1] = (url, options) => fetch(`${address}/${url}`, options);
const put = (path: string, body: Uint8Array): Promise<Response> => fetch(address + path, { method: "PUT", body: body as Uint8Array<ArrayBuffer> });

async function listen(options: Parameters<typeof files>[1]): Promise<void> {
    server = createServer(files(root, options));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

before(() => {
    assert.ok([ONE, TWO, THREE].every(hasSaves) && !hasSaves(EMPTY));
    const there = join(root, "game", SAVE_FILE);
    mkdirSync(dirname(there));
    writeFileSync(there, EMPTY);
});
beforeEach(async () => {
    server?.close();
    if (folder) {
        rmSync(folder, { recursive: true });
    }
    folder = mkdtempSync(join(tmpdir(), "uw2-saves-"));
    await listen({ saves: folder });
});
after(() => {
    server.close();
    rmSync(folder, { recursive: true });
    rmSync(root, { recursive: true });
});

/** Waits until the page has been told so many times what became of its files. */
async function toldTimes(told: readonly unknown[], times: number): Promise<void> {
    for (const from = Date.now(); told.length < times; await new Promise((done) => setTimeout(done, 5))) {
        assert.ok(Date.now() - from < 5000, `told ${told.length} times`);
    }
}

test("the server keeps what the page sends as KOUKAI2.DAT, and gives it back", async () => {
    assert.equal((await put("/game/KOUKAI2.DAT", ONE)).status, 204);
    assert.deepEqual(inFolder(SAVE_FILE), ONE);
    assert.deepEqual(new Uint8Array(await (await fetch(`${address}/game/KOUKAI2.DAT`)).arrayBuffer()), ONE);
    const longer = new Uint8Array([...TWO, ...writeExtras({ 1: { slot: 0 } })]); // what options keep behind the slots
    assert.equal((await put("/game/KOUKAI2.DAT", longer)).status, 204);
    assert.deepEqual(inFolder(SAVE_FILE), longer);
    assert.deepEqual(readdirSync(folder), [SAVE_FILE], "nothing else: these were its own");
});

test("it takes nothing else", async () => {
    await put("/game/KOUKAI2.DAT", ONE);
    const changed = ONE.slice();
    changed[1 + 15 * [...Array(10).keys()].find((slot) => ONE[1 + 15 * slot] !== 0)!]! ^= 1; // the date in the list is another one than in the game
    for (const [data, why] of [[EMPTY, /no saved games/], [ONE.slice(1), /bytes instead of/], [changed, /doesn't fit together/], [new Uint8Array(2 << 20), /too long/]] as const) {
        const answer = await put("/game/KOUKAI2.DAT", data);
        assert.equal(answer.status, 400);
        assert.match(await answer.text(), why);
    }
    for (const path of ["/game/MAIN.EXE", "/KOUKAI2.DAT", "/game/../KOUKAI2.DAT", "/game/KOUKAI2.BAK"]) {
        assert.equal((await put(path, ONE)).status, 404, path);
    }
    assert.equal((await fetch(`${address}/game/KOUKAI2.DAT`, { method: "OPTIONS" })).status, 404, "a page of another origin asks this first, and must not get a yes");
    assert.deepEqual(readdirSync(folder), [SAVE_FILE]);
    assert.deepEqual(inFolder(SAVE_FILE), ONE);
});

test("saved games that didn't come from the page, e.g. of DOSBox, stay as KOUKAI2.BAK", async () => {
    await put("/game/KOUKAI2.DAT", ONE);
    writeFileSync(join(folder, SAVE_FILE), TWO);
    await put("/game/KOUKAI2.DAT", TWO);
    assert.equal(inFolder(BACKUP), undefined, "the same");
    writeFileSync(join(folder, SAVE_FILE), THREE);
    await put("/game/KOUKAI2.DAT", ONE);
    assert.deepEqual([inFolder(SAVE_FILE), inFolder(BACKUP)], [ONE, THREE]);
    await put("/game/KOUKAI2.DAT", TWO);
    assert.deepEqual([inFolder(SAVE_FILE), inFolder(BACKUP)], [TWO, THREE], "the page's own aren't kept twice");
});

test("a server that keeps nothing: the page doesn't send anything", async () => {
    server.close();
    await listen({});
    assert.equal((await put("/game/KOUKAI2.DAT", ONE)).status, 404);
    assert.equal(await ServerSaves.find(() => assert.fail(), toServer), undefined);
    server.close();
    assert.equal(await ServerSaves.find(() => assert.fail(), toServer), undefined, "no answer");
});

test("the page finds the server's saved games and sends its own; without an answer it tries again with the newest", async () => {
    const told: (Uint8Array | undefined)[] = [];
    const first = (await ServerSaves.find((data) => told.push(data), toServer))!;
    assert.equal(first.file, undefined);
    first.send(EMPTY);
    first.send(ONE);
    await toldTimes(told, 1);
    assert.deepEqual([told, inFolder(SAVE_FILE)], [[ONE], ONE]);
    assert.deepEqual((await ServerSaves.find(() => {}, toServer))!.file, ONE);

    let answers = false;
    const later = (await ServerSaves.find((data) => told.push(data), (url, options) => (options && !answers ? Promise.reject(new TypeError("no answer")) : toServer(url, options))))!;
    later.send(TWO, SOON);
    await toldTimes(told, 3);
    assert.deepEqual([told[1], told[2], inFolder(SAVE_FILE)], [undefined, undefined, ONE]);
    answers = true;
    later.send(THREE, SOON);
    for (const from = Date.now(); told.at(-1) === undefined && Date.now() - from < 5000; ) {
        await new Promise((done) => setTimeout(done, 5));
    }
    assert.deepEqual([told.at(-1), inFolder(SAVE_FILE)], [THREE, THREE]);
});

test("a file that the server refuses isn't sent again", async () => {
    const told: (Uint8Array | undefined)[] = [];
    let sent = 0;
    const saves = (await ServerSaves.find((data) => told.push(data), (url, options) => {
        sent += options ? 1 : 0;
        return options ? Promise.resolve(new Response("no", { status: 400 })) : toServer(url);
    }))!;
    saves.send(ONE, SOON);
    await new Promise((done) => setTimeout(done, 5 * SOON));
    assert.deepEqual([told, sent], [[undefined], 1]);
});

test("the newest saved games: those that have changed since both were the same", () => {
    for (const [ours, servers, both, which] of [
        [undefined, undefined, undefined, "the same"], [EMPTY, EMPTY, undefined, "the same"], [EMPTY, undefined, undefined, "the same"],
        [ONE, undefined, undefined, "ours"], [ONE, EMPTY, ONE, "ours"], [undefined, ONE, undefined, "the server's"], [EMPTY, ONE, ONE, "the server's"],
        [ONE, ONE.slice(), undefined, "the same"], [ONE, ONE.slice(), TWO, "the same"],
        [TWO, ONE, ONE.slice(), "ours"], [ONE, TWO, ONE.slice(), "the server's"], [ONE, TWO, undefined, "nobody knows"], [ONE, TWO, THREE, "nobody knows"],
    ] as const) {
        assert.equal(newest(ours, servers, both), which);
    }
});
