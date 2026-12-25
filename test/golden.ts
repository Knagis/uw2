// Recorded sessions of the original (decomp repo, docs/port/goldens.md: how to record them). They are not in git.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import type { Checkpoint, Recording } from "../src/game/machine/replay_host.ts";

export interface Golden {
    readonly recording: Recording;
    readonly manifest: {
        readonly format: string;
        readonly version: number;
        readonly counts: Readonly<Record<"key" | "fm" | "io" | "async" | "checkpoints", number>>;
        /** The addresses ("DS:C1CC") and sizes of the globals in the checkpoints. */
        readonly regions: { readonly globals: Readonly<Record<string, readonly [address: string, size: number]>> };
        /** Files that weren't the game's own, e.g. a save file with the game that the session begins with. `path`: in the session's folder. */
        readonly start?: { readonly files?: Readonly<Record<string, { readonly path: string }>> };
        /** The files that the original has written, as they are at the end. Older recordings don't say. */
        readonly end?: { readonly stop_reason?: string; readonly files?: Readonly<Record<string, { readonly sha1: string }>> };
    };
    /** The contents of `manifest.start.files`. */
    readonly files: readonly (readonly [name: string, data: Uint8Array])[];
}

const FOLDER = process.env.UW2_GOLDENS_DIR ?? resolve(homedir(), "uw2/work/goldens");
/** The sessions of slice 4 (goldens.md section 12) have a folder of their own beside the others. */
const BATTLES = `${FOLDER}_battle`;
/** And those with a mouse driver (section 11). */
const MOUSE = `${FOLDER}_mouse`;
export const FOLDERS = [FOLDER, BATTLES, MOUSE] as const;

export function goldenFolder(name: string): string {
    const others = FOLDERS.map((folder) => resolve(folder, name));
    return (name !== "" && others.find((folder) => existsSync(folder))) || resolve(FOLDER, name);
}

/** undefined: not recorded on this PC. */
export function loadGolden(name: string): Golden | undefined {
    const folder = goldenFolder(name);
    if (!existsSync(folder)) {
        return undefined;
    }
    const text = (file: string): string => readFileSync(resolve(folder, file), "utf8");
    const manifest = JSON.parse(text("manifest.json")) as Golden["manifest"];
    if (manifest.format !== "uw2-golden" || manifest.version !== 1) {
        throw new Error(`${folder} is no recording of format 1`);
    }
    const streams = JSON.parse(gunzipSync(readFileSync(resolve(folder, "streams.json.gz"))).toString()) as Omit<Recording, "checkpoints">;
    const checkpoints = text("checkpoints.jsonl").trimEnd().split("\n").map((line) => JSON.parse(line) as Checkpoint);
    const files = Object.entries(manifest.start?.files ?? {}).map(([name, file]) => [name, new Uint8Array(gunzipSync(readFileSync(resolve(folder, file.path))))] as const);
    return { recording: { ...streams, checkpoints }, manifest, files };
}
