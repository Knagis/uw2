// The player's saved games on the server: the page sends its KOUKAI2.DAT after every save, and the server keeps the last one beside the game's files, so that MAIN.EXE can be
// started there in DOSBox and finds it. For one player: whoever saves last is right. Only `npm run dev` and the server of the current main do it, not the tests.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hasSaves, readSaveFile, SAVE_FILE, sameFile } from "../src/game/shared/save_file.ts";

/** Saved games that didn't come from the page, before they are overwritten. */
export const BACKUP = "KOUKAI2.BAK";

export class SavesFolder {
    readonly #folder: string;
    /** What the page has sent last. */
    #fromPage: Uint8Array | undefined;

    public constructor(folder: string) {
        this.#folder = folder;
    }

    /** Undefined: there are no saved games, or something that isn't a KOUKAI2.DAT. */
    public read(): Uint8Array | undefined {
        const path = join(this.#folder, SAVE_FILE);
        const data = existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined;
        return hasSaves(data) ? data : undefined;
    }

    /** Keeps this file, or says in words why not. If somebody else has written the one that is there, e.g. DOSBox, that one stays as KOUKAI2.BAK. */
    public write(data: Uint8Array): string | undefined {
        const saves = readSaveFile(data);
        if (typeof saves === "string" || saves.length === 0) {
            return typeof saves === "string" ? `the file ${saves}` : "the file has no saved games";
        }
        mkdirSync(this.#folder, { recursive: true });
        const path = join(this.#folder, SAVE_FILE), there = this.read();
        if (there && !sameFile(there, data) && !sameFile(there, this.#fromPage)) {
            renameSync(path, join(this.#folder, BACKUP));
        }
        writeFileSync(`${path}.new`, data);
        renameSync(`${path}.new`, path); // so that nobody finds half a file
        this.#fromPage = data;
        return undefined;
    }
}
