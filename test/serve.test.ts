// The port's own server (scripts/serve.ts): which file it gives for which address. What it does with saved games is in server_saves.test.ts.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, get, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { files, partOf } from "../scripts/serve.ts";

const FOLDER = mkdtempSync(join(tmpdir(), "uw2-serve-")), ROOT = join(FOLDER, "dist"), MORE = join(FOLDER, "more");
const server = createServer(files(ROOT, { more: { sessions: MORE } }));

before(async () => {
    for (const [folder, name] of [[ROOT, "index.html"], [ROOT, "main.js"], [join(ROOT, "game"), "MAIN.EXE"], [join(MORE, "lisbon"), "index.html"], [FOLDER, "secret.txt"]] as const) {
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, name), `${folder.slice(FOLDER.length + 1).replaceAll("\\", "/")}/${name}`);
    }
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
});
after(() => {
    server.close();
    rmSync(FOLDER, { recursive: true });
});

/** The path goes out as it is written here: fetch() would tidy it up. */
const ask = async (path: string): Promise<{ readonly status: number; readonly type: string | undefined; readonly text: string; readonly headers: IncomingMessage["headers"] }> => {
    const res = await new Promise<IncomingMessage>((done, failed) => {
        get({ host: "127.0.0.1", port: (server.address() as AddressInfo).port, path }, done).on("error", failed);
    });
    let text = "";
    for await (const part of res.setEncoding("utf8")) {
        text += part;
    }
    return { status: res.statusCode!, type: res.headers["content-type"], text, headers: res.headers };
};

test("the address without a file's name is the page; with what it needs for shared memory only if the server is told to send it", async () => {
    for (const path of ["/", "/?inspect", "/index.html"]) {
        const { status, type, text, headers } = await ask(path);
        assert.deepEqual([status, type, text], [200, "text/html; charset=utf-8", "dist/index.html"], path);
        assert.deepEqual([headers["cross-origin-opener-policy"], headers["cross-origin-embedder-policy"]], [undefined, undefined], "its service worker adds them");
    }
});

test("the server can send the headers itself", async () => {
    const isolating = createServer(files(ROOT, { isolates: true }));
    await new Promise<void>((done) => isolating.listen(0, "127.0.0.1", done));
    for (const path of ["/", "/main.js"]) {
        const { headers } = await fetch(`http://127.0.0.1:${(isolating.address() as AddressInfo).port}${path}`);
        assert.deepEqual([headers.get("cross-origin-opener-policy"), headers.get("cross-origin-embedder-policy")], ["same-origin", "require-corp"], path);
    }
    isolating.close();
    isolating.closeAllConnections();
});

test("files in folders, also in those outside of the root that it was told", async () => {
    assert.deepEqual([(await ask("/game/MAIN.EXE")).text, (await ask("/main.js")).type], ["dist/game/MAIN.EXE", "text/javascript; charset=utf-8"]);
    assert.equal((await ask("/sessions/lisbon/")).text, "more/lisbon/index.html");
    assert.deepEqual(await Promise.all(["/nothing.js", "/game/", "/sessions/"].map(async (path) => (await ask(path)).status)), [404, 404, 404]);
});

test("nothing else, however one writes the way there, also with the \"\\\" of Windows", async () => {
    for (const path of ["/../secret.txt", "/..%2Fsecret.txt", "/game/..%2F..%2Fsecret.txt", "/..%5Csecret.txt", "/game%5C..%5C..%5Csecret.txt", "/sessions/..%2Fsecret.txt", "/sessions%5C..%5C..%5Csecret.txt"]) {
        assert.equal((await ask(path)).status, 404, path);
    }
    assert.equal((await ask("/game%5CMAIN.EXE")).text, "dist/game/MAIN.EXE", "both are the same everywhere");
    assert.equal((await ask("/%")).status, 404, "no address at all");
});

test("a part of a file, as browsers ask for sound files", async () => {
    assert.deepEqual([partOf(100, "bytes=0-"), partOf(100, "bytes=20-29"), partOf(100, "bytes=90-500")], [{ from: 0, to: 99 }, { from: 20, to: 29 }, { from: 90, to: 99 }]);
    for (const all of [undefined, "bytes=100-", "bytes=30-20", "bytes=-5", "bytes=0-1,5-6", "lines=1-2", "bytes=0-9x"]) {
        assert.equal(partOf(100, all), undefined, all);
    }
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}/game/MAIN.EXE`;
    const part = await fetch(address, { headers: { Range: "bytes=5-8" } });
    assert.deepEqual([part.status, part.headers.get("Content-Range"), part.headers.get("Content-Length"), await part.text()], [206, "bytes 5-8/18", "4", "game"]);
    const all = await fetch(address);
    assert.deepEqual([all.status, all.headers.get("Accept-Ranges"), await all.text()], [200, "bytes", "dist/game/MAIN.EXE"]);
    const only = await fetch(address, { method: "HEAD" });
    assert.deepEqual([only.status, await only.text()], [200, ""]);
});
