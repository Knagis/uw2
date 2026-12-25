// The certificate for `npm run dev` (scripts/certificate.ts): for which names it is, and when a new one is made.
import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer, get } from "node:https";
import type { AddressInfo } from "node:net";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { certificate } from "../scripts/certificate.ts";

const FOLDER = join(mkdtempSync(join(tmpdir(), "uw2-certificate-")), "new");
after(() => rmSync(join(FOLDER, ".."), { recursive: true }));
const ADDRESSES = ["127.0.0.1", "192.168.1.20"];

test("it is for this machine by all its names, and signed by itself", async () => {
    const { cert, key } = await certificate(ADDRESSES, FOLDER), read = new X509Certificate(cert);
    assert.deepEqual([...ADDRESSES, "192.168.1.21"].map((address) => read.checkIP(address)), [...ADDRESSES, undefined]);
    assert.deepEqual(["localhost", hostname(), "example.com"].map((name) => read.checkHost(name) !== undefined), [true, true, false]);
    assert.ok(read.verify(read.publicKey) && read.issuer === read.subject);
    assert.deepEqual(read.keyUsage, ["1.3.6.1.5.5.7.3.1"], "only for a server");
    const days = (read.validToDate.getTime() - read.validFromDate.getTime()) / (24 * 60 * 60 * 1000);
    assert.ok(days <= 825 && read.validFromDate.getTime() < Date.now(), `${days} days`);
    assert.deepEqual(readdirSync(FOLDER).map((name) => readFileSync(join(FOLDER, name), "utf8")), [cert, key]);
    if (process.platform !== "win32") {
        assert.equal(statSync(join(FOLDER, "key.pem")).mode & 0o77, 0, "nobody else can read the key");
    }
});

test("a server with it is trusted by whoever trusts the certificate, and by nobody else", async () => {
    const both = await certificate(ADDRESSES, FOLDER), server = createServer(both, (_req, res) => res.end("hello"));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    const ask = (host: string, ca?: string): Promise<string> => new Promise((done) => {
        get({ host: "127.0.0.1", port, servername: host, ...(ca === undefined ? {} : { ca }) }, (res) => {
            res.setEncoding("utf8").on("data", done);
        }).on("error", (e) => done((e as NodeJS.ErrnoException).code!));
    });
    assert.deepEqual([await ask("localhost", both.cert), await ask("localhost"), await ask("example.com", both.cert)], ["hello", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID"]);
    server.close();
});

test("it stays the same while the addresses do, also if one is gone; a new address needs a new one", async () => {
    const first = await certificate(ADDRESSES, FOLDER);
    assert.deepEqual(await certificate(ADDRESSES, FOLDER), first);
    assert.deepEqual(await certificate(ADDRESSES.slice(1), FOLDER), first);
    const second = await certificate([...ADDRESSES, "10.0.0.7"], FOLDER);
    assert.notEqual(second.cert, first.cert);
    assert.equal(new X509Certificate(second.cert).checkIP("10.0.0.7"), "10.0.0.7");
});
