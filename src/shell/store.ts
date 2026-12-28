// What the browser keeps from one visit to the next: the saved games (KOUKAI2.DAT), and the running game as it was when the page was left
// (decomp repo, docs/port/architecture.md 7 and 12.4 P2).
//
// It is in IndexedDB and not in the browser's private folder (OPFS): a write there is complete or doesn't happen at all, also when the page is
// closed in the middle of it, and it takes the saved game as it is, a tree of objects and bytes. OPFS would need a file format for that.
import type { SavedGame } from "../game/main_exe/live_game.ts";
import { thisBuild } from "../game/shared/build.ts";
import type { Place } from "../game/shared/messages.ts";
import { answer } from "./keeping.ts";
import type { KeptGame } from "./kept_game.ts";

const DATABASE = "uw2";
/** The names in the one table. */
const TABLE = "kept", SAVE_FILE = "save file", ON_SERVER = "save file on the server", LAST_GAME = "last game", BEFORE_BATTLE = "before battle";

/**
 * Write the running game at least so often. Leaving the page writes it too, but a browser that closes or reloads the page doesn't always finish that (3 of 12 times
 * in Chromium), and it may crash. It's about 2 MB.
 */
const EVERY_MS = 5000;

export class Store {
    readonly #database: IDBDatabase;
    readonly #onProblem: (e: unknown) => void;
    /** The last game that has come from the Worker, if it isn't written yet. */
    #latest: KeptGame | undefined;
    #written = performance.now();

    /** `database`: from open(). */
    public constructor(database: IDBDatabase, onProblem: (e: unknown) => void) {
        this.#database = database;
        this.#onProblem = onProblem;
    }

    /** `onProblem`: something could not be written, e.g. because the disk is full. */
    public static async open(onProblem: (e: unknown) => void): Promise<Store> {
        const opening = indexedDB.open(DATABASE);
        opening.onupgradeneeded = () => opening.result.createObjectStore(TABLE);
        return new Store(await answer(opening), onProblem);
    }

    public saveFile(): Promise<Uint8Array | undefined> {
        return this.#read<Uint8Array>(SAVE_FILE);
    }

    public keepSaveFile(data: Uint8Array): void {
        this.#write(SAVE_FILE, data, "strict");
    }

    /** The last KOUKAI2.DAT that both the browser and the server had (server_saves.ts). */
    public saveFileOnServer(): Promise<Uint8Array | undefined> {
        return this.#read<Uint8Array>(ON_SERVER);
    }

    public keepSaveFileOnServer(data: Uint8Array): void {
        this.#write(ON_SERVER, data, "default");
    }

    public lastGame(): Promise<KeptGame | undefined> {
        return this.#read<KeptGame>(LAST_GAME);
    }

    /** The moment before the battle in which the last game is, if it is in one. */
    public beforeBattle(): Promise<KeptGame | undefined> {
        return this.#read<KeptGame>(BEFORE_BATTLE);
    }

    public keepBeforeBattle(kept: KeptGame): void {
        this.#write(BEFORE_BATTLE, kept, "default");
    }

    /** He has lost the battle: from now on the last game is this one from before it, until another one has come into a town or to sea. */
    public keepLost(before: KeptGame): void {
        this.#latest = { ...before, time: Date.now(), lost: true };
        this.writeGame();
    }

    /** The running game as it is now. Most of them are never written: only the last one counts. */
    public keepGame(game: SavedGame, place: Place): void {
        this.#latest = { port: thisBuild(), time: Date.now(), place, game };
        if (document.hidden || performance.now() - this.#written > EVERY_MS) {
            this.writeGame();
        }
    }

    /** The game has ended: there is none to go on with until the next one begins. */
    public forgetGame(): void {
        this.#latest = undefined;
        this.#write(LAST_GAME, undefined, "default");
    }

    /** The page may be closed now. */
    public writeGame(): void {
        if (this.#latest) {
            this.#write(LAST_GAME, this.#latest, "default");
            this.#latest = undefined;
            this.#written = performance.now();
        }
    }

    #read<T>(name: string): Promise<T | undefined> {
        return answer(this.#database.transaction(TABLE).objectStore(TABLE).get(name) as IDBRequest<T | undefined>);
    }

    /** `durability` "strict": it is really on the disk before the browser says so. */
    #write(name: string, value: KeptGame | Uint8Array | undefined, durability: IDBTransactionDurability): void {
        try {
            const transaction = this.#database.transaction(TABLE, "readwrite", { durability });
            transaction.onabort = () => this.#onProblem(transaction.error);
            transaction.objectStore(TABLE).put(value, name);
            transaction.commit(); // without it the browser would wait for us once more, and we may be gone
        } catch (e) {
            this.#onProblem(e);
        }
    }
}
