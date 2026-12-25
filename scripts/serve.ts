// Minimal static file server for dist/ (development only; reload the page by hand after a rebuild).
//   node scripts/serve.ts        serves dist/ on http://127.0.0.1:8080/ (PORT=... to change)
import { createServer, type IncomingMessage, type RequestListener } from "node:http";
import { createServer as createSecureServer } from "node:https";
import { createServer as createTcpServer } from "node:net";
import { readFile } from "node:fs/promises";
import { networkInterfaces } from "node:os";
import { extname, join, posix, resolve } from "node:path";
import { SAVE_FILE } from "../src/game/shared/save_file.ts";
import { KEEPS_SAVES } from "../src/shell/server_saves.ts";
import { certificate } from "./certificate.ts";
import { SavesFolder } from "./saves.ts";

const TYPES: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".map": "application/json",
    ".json": "application/json",
    ".wasm": "application/wasm",
    ".png": "image/png",
    ".svg": "image/svg+xml",
};

export interface ServeOptions {
    readonly port?: number;
    /** Folders outside of root, by the name of the folder on the server. */
    readonly more?: Readonly<Record<string, string>>;
    /** The folder with the game's files where the player's saved games are kept, too (saves.ts). Without it the server keeps nothing. */
    readonly saves?: string;
}

const SAVES_PATH = `/game/${SAVE_FILE}`;
/** Longer than any KOUKAI2.DAT. */
const MOST_BYTES = 1 << 20;

/** Undefined: too long. It is read to its end all the same, or the browser wouldn't get the answer. */
async function bodyOf(req: IncomingMessage): Promise<Uint8Array | undefined> {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req as AsyncIterable<Buffer>) {
        size += part.length;
        if (size <= MOST_BYTES) {
            parts.push(part);
        }
    }
    return size <= MOST_BYTES ? new Uint8Array(Buffer.concat(parts)) : undefined;
}

/** Which file a request asks for, always with "/" and from the root on: "/" is "/index.html". Not by the rules of the system's own paths, which on Windows have "\\". */
function fileOf(url: string): string {
    // normalize() of an absolute path drops leading ".." segments (also ones decoded from %2F and %5C), so the file cannot lie outside root
    const path = posix.normalize(decodeURIComponent(new URL(url, "http://localhost").pathname).replaceAll("\\", "/"));
    return path.endsWith("/") ? `${path}index.html` : path;
}

/** Answers with the files in root; keeps the saved games that the page sends. Pages of other origins can't send any: the browser asks first whether they may, and gets a 404. */
export function files(root: string, { more = {}, saves }: ServeOptions = {}): RequestListener {
    const kept = saves === undefined ? undefined : new SavesFolder(saves);
    return async (req, res) => {
        if (kept) {
            res.setHeader(KEEPS_SAVES, "yes");
        }
        try {
            if (req.method === "PUT" && req.url === SAVES_PATH && kept) {
                const data = await bodyOf(req);
                const problem = data ? kept.write(data) : "the file is too long";
                res.writeHead(problem ? 400 : 204).end(problem);
                return;
            }
            if (req.method !== "GET" && req.method !== "HEAD") {
                res.writeHead(404).end("not found");
                return;
            }
            const path = fileOf(req.url ?? "/");
            const [, folder = "", ...rest] = path.split("/");
            const body = (path === SAVES_PATH ? kept?.read() : undefined) ?? await readFile(folder in more ? join(more[folder]!, ...rest) : join(root, path));
            res.writeHead(200, {
                "Content-Type": TYPES[extname(path)] ?? "application/octet-stream",
                "Cache-Control": "no-store",
                // cross-origin isolation: required for SharedArrayBuffer (the game worker blocks with Atomics.wait)
                "Cross-Origin-Opener-Policy": "same-origin",
                "Cross-Origin-Embedder-Policy": "require-corp",
            });
            res.end(body);
        } catch {
            res.writeHead(404).end("not found");
        }
    };
}

const defaultPort = (): number => Number(process.env.PORT) || 8080;

/** For this machine only, over http: browsers trust 127.0.0.1. */
export function serve(root: string, { port = defaultPort(), ...options }: ServeOptions = {}): void {
    createServer(files(root, options)).listen(port, "127.0.0.1", () => console.log(`serving ${root} at http://127.0.0.1:${port}/`));
}

const TLS_HANDSHAKE = 0x16; // the first byte of a connection over https

/** Also for other PCs, over https: without it browsers give the page no shared memory there. Who comes over http is sent on to https. */
export async function serveEverywhere(root: string, { port = defaultPort(), ...options }: ServeOptions = {}): Promise<void> {
    const addresses = Object.values(networkInterfaces()).flatMap((all) => all ?? []).filter((a) => a.family === "IPv4").map((a) => a.address);
    const secure = createSecureServer(await certificate(addresses), files(root, options));
    const toHttps = createServer((req, res) => {
        res.writeHead(307, { Location: `https://${req.headers.host}${req.url}`, "Cache-Control": "no-store" }).end();
    });
    createTcpServer((socket) => {
        socket.on("error", () => socket.destroy()); // the browser has gone away
        socket.once("data", (first) => {
            socket.pause();
            socket.unshift(first);
            (first[0] === TLS_HANDSHAKE ? secure : toHttps).emit("connection", socket);
            process.nextTick(() => socket.resume());
        });
    }).listen(port, "0.0.0.0", () => console.log(`serving ${root} at ${addresses.map((address) => `https://${address}:${port}/`).join(" and ")}`));
}

if (import.meta.main) {
    serve(resolve(import.meta.dirname, "../dist"));
}
