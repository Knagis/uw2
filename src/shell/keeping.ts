// Whether the browser keeps anything for the page, and its answers about it: a browser that forbids a page its storage (cookies or site data blocked) refuses the
// locks as well as IndexedDB, and one that doesn't answer mustn't keep the page waiting (decomp repo, docs/port/storage_off.md). Nothing here needs the browser's own types,
// so that the tests can use it.
import { hasSaves, sameFile } from "../game/shared/save_file.ts";

/** The lock of the tab that keeps the games: the name of the database. */
const LOCK = "uw2";

/** A browser that hasn't answered in this time won't: a page that waits for ever would only say "Loading …". */
const PATIENCE_MS = 10_000;

/** What answer() needs of an IDBRequest (named so that tests without the browser's types can make one). */
export interface Answering<T> {
    readonly result: T;
    readonly error: unknown;
    onsuccess: ((event: never) => unknown) | null;
    onerror: ((event: never) => unknown) | null;
}

/** The answer to a request, or an error if the browser refuses or doesn't answer in time. */
export function answer<T>(request: Answering<T>, patience = PATIENCE_MS): Promise<T> {
    return new Promise((done, fail) => {
        const late = setTimeout(() => fail(new Error(`the browser hasn't answered in ${patience / 1000} s`)), patience);
        request.onsuccess = () => {
            clearTimeout(late);
            done(request.result);
        };
        request.onerror = () => {
            clearTimeout(late);
            fail(request.error);
        };
    });
}

/**
 * Two tabs with the game would overwrite each other's saved games, so only the first one keeps anything. True: this is the first, until it is
 * closed. False: another one is open. It waits a moment for that answer, because after a reload the old page may still be there. Undefined: the
 * browser has no locks for this page, e.g. because it keeps nothing for it (cookies blocked); then nobody knows.
 */
export function isFirstTab(patience = 1000): Promise<boolean | undefined> {
    return new Promise((done) => {
        try {
            navigator.locks.request(LOCK, { signal: AbortSignal.timeout(patience) }, () => {
                done(true);
                return new Promise(() => {}); // the browser ends this when the page is closed
            }).catch((e: unknown) => done(e instanceof DOMException && ["TimeoutError", "AbortError"].includes(e.name) ? false : undefined));
        } catch {
            done(undefined); // no navigator.locks at all
        }
    });
}

/**
 * Where nothing is kept, closing the page loses the games saved in it; then the browser shall ask "Leave page?". Not if KOUKAI2.DAT has no saved game, or is the one
 * that the player has outside the page: what the page began with, what he has downloaded last, a file of his own that he has chosen, or the one that the server has kept.
 */
export class Downloads {
    /** The file that the player has, as far as the page knows. Undefined: none. */
    #has: Uint8Array | undefined;

    /** The player has this file now, or the page begins with it. */
    public has(file: Uint8Array | undefined): void {
        this.#has = file;
    }

    /** Would closing the page lose saved games? `kept`: the browser keeps KOUKAI2.DAT for the page. `file`: KOUKAI2.DAT as it is now. */
    public wouldLose(kept: boolean, file: Uint8Array | undefined): boolean {
        return !kept && hasSaves(file) && file !== this.#has && !sameFile(file, this.#has);
    }
}
