// Puts the files of the original game into game/, from your own copy of the English DOS release: a folder, a zip file, or the address of a zip file.
//   npm run original -- ~/games/uw2             a folder; the files may be in folders inside of it
//   npm run original -- uw2.zip                 a zip file
//   npm run original -- https://.../uw2.zip     the same from a server
//   npm run original                            only says whether game/ is complete
// Each file is recognised by its name, and right only with its SHA-256. If one is missing or wrong, nothing is written.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { SAVE_FILE } from "../src/game/shared/save_file.ts";
import { GAME_FILES } from "../src/shell/manifest.ts";
import { onlyArguments } from "./arguments.ts";
import { entriesOf, isZip, type ZipEntry } from "./zip.ts";

interface Wanted {
    readonly name: string;
    readonly size: number;
    readonly sha256: string;
    /** The game can be played without it. */
    readonly optional?: boolean;
}

/** Saved games, all empty: for the page and the tests. It goes to release/, because the one in game/ is the player's (saves.ts). */
const NO_SAVES: Wanted = { name: SAVE_FILE, size: 319_591, sha256: "689ce030f3ccf59e1c939bc46ed1f7c10159336e12feebc83f6472998e86012b", optional: true };
/** Only for playing in DOSBox: KOEI.COM starts everything, FMDRV.COM is the sound. */
const FOR_DOS: readonly Wanted[] = [
    { name: "KOEI.COM", size: 776, sha256: "81968de0d3ced479d77d3b9d60c571bde74f850948f6fc6d02cebea2557a1d36", optional: true },
    { name: "FMDRV.COM", size: 5055, sha256: "eec697595070ee6aae0fdd520e27e4e5849f5123584e1c3a99171f4b845418fe", optional: true },
];
const WANTED: readonly Wanted[] = [...GAME_FILES.flatMap(({ name, size, sha256 }) => (sha256 === undefined ? [] : [{ name, size, sha256 }])), ...FOR_DOS, NO_SAVES];

const isRight = (data: Uint8Array, { sha256 }: Wanted): boolean => createHash("sha256").update(data).digest("hex") === sha256;

/** All files in a folder and the folders inside of it. */
const filesIn = (folder: string): ZipEntry[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => {
    const path = join(one.parentPath, one.name);
    return { path, size: statSync(path).size, read: () => new Uint8Array(readFileSync(path)) };
});

async function download(address: string): Promise<Uint8Array> {
    const answer = await fetch(address);
    if (!answer.ok) {
        throw new Error(`the server answers ${answer.status} ${answer.statusText}`);
    }
    return new Uint8Array(await answer.arrayBuffer());
}

/** The files in a folder or a zip file, or in one that a server has. */
export async function contentsOf(source: string): Promise<ZipEntry[]> {
    const isAddress = /^https?:\/\//.test(source);
    if (!isAddress && !existsSync(source)) {
        throw new Error(`${source} doesn't exist`);
    }
    if (!isAddress && statSync(source).isDirectory()) {
        return filesIn(source);
    }
    const data = isAddress ? await download(source) : new Uint8Array(readFileSync(source));
    if (!isZip(data)) {
        throw new Error(isAddress ? "what the server sends is no zip file. Perhaps it is a page with a button: download the file in the browser and give its name instead" : `${source} is no zip file`);
    }
    return entriesOf(data);
}

export interface Result {
    /** A sentence for each required file that isn't right. If there is one, nothing was written. */
    readonly problems: readonly string[];
    /** Files that are missing or different, and that the port can do without. */
    readonly without: readonly string[];
    readonly written: readonly string[];
}

/** Copies the game's files from there to `port`/game and `port`/release. */
export async function takeOriginal(source: string, port: string): Promise<Result> {
    const contents = await contentsOf(source);
    const found: (readonly [Wanted, Uint8Array])[] = [], problems: string[] = [], without: string[] = [];
    for (const wanted of WANTED) {
        const same = contents.filter(({ path }) => basename(path.replaceAll("\\", "/")).toUpperCase() === wanted.name); // several, if there are patched ones as well
        const data = same.filter(({ size }) => size === wanted.size).map((one) => one.read()).find((one) => isRight(one, wanted));
        if (data) {
            found.push([wanted, data]);
        } else if (wanted.optional) {
            without.push(wanted.name);
        } else {
            problems.push(`${wanted.name} ${same.length > 0 ? "is there, but isn't that of the English DOS release" : "is missing"}`);
        }
    }
    if (problems.length > 0) {
        return { problems, without, written: [] };
    }
    for (const [{ name }, data] of found) {
        const folder = join(port, name === SAVE_FILE ? "release" : "game");
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, name), data);
    }
    return { problems, without, written: found.map(([{ name }]) => name) };
}

/** Is this one of the original's files? */
export const isOriginal = (data: Uint8Array): boolean => WANTED.some((wanted) => data.length === wanted.size && isRight(data, wanted));

/** The files of the game that are missing in `port`/game or aren't right. */
export function missingIn(port: string): string[] {
    return WANTED.filter((wanted) => {
        const path = join(port, wanted === NO_SAVES ? "release" : "game", wanted.name);
        return !existsSync(path) || !isRight(new Uint8Array(readFileSync(path)), wanted);
    }).map(({ name }) => name);
}

async function main(source: string | undefined): Promise<void> {
    const port = resolve(import.meta.dirname, "..");
    if (source === undefined) {
        const missing = missingIn(port);
        console.log(missing.length === 0 ? `All ${WANTED.length} files of the game are there and right.`
            : `Missing or not those of the English DOS release: ${missing.join(", ")}.\nGive your copy of the game: npm run original -- <folder, zip file or address of a zip file>`);
        process.exitCode = missing.length === 0 ? 0 : 1;
        return;
    }
    const { problems, without, written } = await takeOriginal(source, port);
    if (problems.length > 0) {
        console.error(`Nothing was copied:\n${problems.map((one) => `  ${one}`).join("\n")}`);
        process.exitCode = 1;
        return;
    }
    console.log(`${written.length} files copied, all of them right.${without.length > 0 ? ` Not found, but not needed: ${without.join(", ")}.` : ""}`);
}

if (import.meta.main) {
    onlyArguments([], 1);
    await main(process.argv[2]).catch((e: unknown) => {
        console.error(e instanceof Error ? e.message : e);
        process.exitCode = 1;
    });
}
