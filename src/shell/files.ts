// Fetches the game's files and checks that they are those of the English DOS release.
import { hasSaveFileSize, SAVE_FILE } from "../game/shared/save_file.ts";
import { GAME_FILES, type GameFile } from "./manifest.ts";

/** Some files are missing or wrong. `problems` has a sentence for each. */
export class WrongFiles extends Error {
    public readonly problems: readonly string[];

    public constructor(problems: readonly string[]) {
        super(problems.join("\n"));
        this.problems = problems;
    }
}

export type LoadedFile = readonly [name: string, data: Uint8Array];

/**
 * All files for the game, by name. `saved`: KOUKAI2.DAT with the player's saved games. Until he has saved something, the game gets the file of
 * the release, with its empty slots; without any file it makes a new one. `get` fetches "game/KAO.LZW" etc.
 */
export async function loadGameFiles(saved?: Uint8Array, get: (url: string) => Promise<Response> = (url) => fetch(url)): Promise<LoadedFile[]> {
    const files: LoadedFile[] = [];
    const problems: string[] = [];
    await Promise.all(GAME_FILES.map(async (file) => {
        const data = (file.name === SAVE_FILE ? saved : undefined) ?? await download(file.name, get);
        const problem = data ? await problemWith(file, data) : file.name === SAVE_FILE ? undefined : "is missing";
        if (problem) {
            problems.push(`${file.name} ${problem}.`);
        } else if (data) {
            files.push([file.name, data]);
        }
    }));
    if (problems.length > 0) {
        throw new WrongFiles(problems.sort());
    }
    return files;
}

/** The same files, but with these saved games. */
export function withSaveFile(files: readonly LoadedFile[], data: Uint8Array): LoadedFile[] {
    return [...files.filter(([name]) => name !== SAVE_FILE), [SAVE_FILE, data]];
}

/** Undefined: the server doesn't have it, or can't be reached. */
async function download(name: string, get: (url: string) => Promise<Response>): Promise<Uint8Array | undefined> {
    try {
        const response = await get(`game/${name}`);
        return response.ok ? new Uint8Array(await response.arrayBuffer()) : undefined;
    } catch {
        return undefined;
    }
}

async function problemWith(file: GameFile, data: Uint8Array): Promise<string | undefined> {
    if (file.name === SAVE_FILE ? !hasSaveFileSize(data) : data.length !== file.size) {
        return `has ${data.length} bytes instead of ${file.size}`;
    }
    if (file.sha256 !== undefined && await sha256(data) !== file.sha256) {
        return "has the right size but other contents: it was changed, or belongs to another release";
    }
    return undefined;
}

async function sha256(data: Uint8Array): Promise<string> {
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>));
    return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
