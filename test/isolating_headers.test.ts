// What the page's service worker does with the server's answers (src/shell/isolating_headers.ts). That a browser then gives the page shared memory: scripts/page-test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { needsHeaders, withHeaders } from "../src/shell/isolating_headers.ts";

const NAMES = ["Cross-Origin-Opener-Policy", "Cross-Origin-Embedder-Policy"];

test("only the page and its Workers get the headers", () => {
    const asked = [["navigate", "document"], ["same-origin", "worker"], ["no-cors", "script"], ["cors", "audioworklet"], ["cors", ""], ["no-cors", "image"]] as const;
    assert.deepEqual(asked.map(([mode, destination]) => needsHeaders({ mode, destination })), [true, true, false, false, false, false]);
});

test("the answer stays the same but for the headers, whatever the server says about them", async () => {
    const headers = { "Content-Type": "text/html", "Cache-Control": "no-store", "Cross-Origin-Opener-Policy": "unsafe-none" };
    const answer = withHeaders(new Response("the page", { status: 404, statusText: "Not Found", headers }));
    assert.deepEqual([answer.status, answer.statusText, await answer.text()], [404, "Not Found", "the page"]);
    assert.deepEqual([...NAMES, "Content-Type", "Cache-Control"].map((name) => answer.headers.get(name)), ["same-origin", "require-corp", "text/html", "no-store"]);
    const empty = withHeaders(new Response(null, { status: 204 }));
    assert.deepEqual([empty.status, empty.body, empty.headers.get(NAMES[0]!)], [204, null, "same-origin"]);
});

test("an answer that leads to another address, or none at all, goes on as it is", () => {
    const failed = Response.error();
    assert.equal(withHeaders(failed), failed);
    const redirect = Object.defineProperty(new Response(), "type", { value: "opaqueredirect" }); // only a browser makes one
    assert.equal(withHeaders(redirect), redirect);
});
