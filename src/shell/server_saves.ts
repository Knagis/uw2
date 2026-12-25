// The copy of the saved games that the port's own server keeps beside the game's files (scripts/saves.ts). Other servers don't, and then nothing here does anything.
import { hasSaves, sameFile, SAVE_FILE } from "../game/shared/save_file.ts";

/** The server's answers have this header where it keeps saved games. */
export const KEEPS_SAVES = "uw2-keeps-saves";
const URL_THERE = `game/${SAVE_FILE}`;
/** After so long the page tries again, if the server didn't answer. */
const AGAIN_MS = 30_000;

export type Newest = "the same" | "ours" | "the server's" | "nobody knows";

/** Which KOUKAI2.DAT was saved last? `both`: the last one that the browser and the server both had. If only one of them has another one since, it is newer. */
export function newest(ours: Uint8Array | undefined, servers: Uint8Array | undefined, both: Uint8Array | undefined): Newest {
    if (!hasSaves(servers)) {
        return hasSaves(ours) ? "ours" : "the same";
    }
    if (!hasSaves(ours)) {
        return "the server's";
    }
    if (sameFile(ours, servers)) {
        return "the same";
    }
    return sameFile(both, servers) ? "ours" : sameFile(both, ours) ? "the server's" : "nobody knows";
}

type Fetch = (url: string, options?: { readonly method: string; readonly body: Uint8Array<ArrayBuffer> }) => Promise<Response>;

export class ServerSaves {
    /** What the server had when the page was loaded. Undefined: no saved games. */
    public readonly file: Uint8Array | undefined;
    readonly #fetch: Fetch;
    readonly #told: (kept: Uint8Array | undefined) => void;
    /** To be sent. Only the newest one counts. */
    #next: Uint8Array | undefined;
    #sending = false;

    /** From find(). */
    public constructor(file: Uint8Array | undefined, get: Fetch, told: (kept: Uint8Array | undefined) => void) {
        this.file = file;
        this.#fetch = get;
        this.#told = told;
    }

    /** Undefined: this server keeps no saved games. `told`: hears of every file that it has kept, and undefined if it hasn't. */
    public static async find(told: (kept: Uint8Array | undefined) => void, get: Fetch = (url, options) => fetch(url, options)): Promise<ServerSaves | undefined> {
        try {
            const response = await get(URL_THERE);
            const data = response.ok ? new Uint8Array(await response.arrayBuffer()) : undefined; // else it has none yet
            return response.headers.has(KEEPS_SAVES) ? new ServerSaves(hasSaves(data) ? data : undefined, get, told) : undefined;
        } catch {
            return undefined; // the page can't be reached any more; the game's files will tell
        }
    }

    /** Sends the newest KOUKAI2.DAT, unless it has no saved games. */
    public send(data: Uint8Array, again = AGAIN_MS): void {
        if (hasSaves(data)) {
            this.#next = data;
            if (!this.#sending) {
                void this.#sendAll(again);
            }
        }
    }

    async #sendAll(again: number): Promise<void> {
        this.#sending = true;
        while (this.#next) {
            const data = this.#next;
            this.#next = undefined;
            const kept = await this.#put(data);
            this.#told(kept ? data : undefined);
            if (kept === undefined) { // no answer: again later, or what has been saved by then
                await new Promise((done) => setTimeout(done, again));
                this.#next ??= data;
            }
        }
        this.#sending = false;
    }

    /** Undefined: it didn't answer. */
    async #put(data: Uint8Array): Promise<boolean | undefined> {
        try {
            return (await this.#fetch(URL_THERE, { method: "PUT", body: data as Uint8Array<ArrayBuffer> })).ok;
        } catch {
            return undefined;
        }
    }
}
