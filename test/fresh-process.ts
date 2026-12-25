// Goes on with a session in a new process (play-on.ts), which knows nothing but what it is given.
import assert from "node:assert/strict";
import { execFile, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { deserialize, serialize } from "node:v8";
import type { PlayedSession } from "./play-on.ts";

/** Returns what the process found out. The arguments and the answer are copied, as between two threads. */
export function playOn<T>(...args: readonly [kind: "golden" | "live" | "picture", ...unknown[]]): T {
    const folder = mkdtempSync(resolve(tmpdir(), "uw2-play-on-"));
    try {
        const [question, answer] = [resolve(folder, "question"), resolve(folder, "answer")];
        writeFileSync(question, serialize(args));
        const { status, stderr } = spawnSync(process.execPath, [resolve(import.meta.dirname, "play-on.ts"), question, answer], { encoding: "utf8" });
        assert.equal(status, 0, stderr);
        return deserialize(readFileSync(answer)) as T;
    } finally {
        rmSync(folder, { recursive: true });
    }
}

/** Plays these recorded sessions to their ends, in a new process beside this one. */
export async function playSessions(names: readonly string[]): Promise<Map<string, PlayedSession>> {
    if (names.length === 0) {
        return new Map(); // none are recorded on this PC
    }
    const folder = mkdtempSync(resolve(tmpdir(), "uw2-sessions-"));
    try {
        const [question, answer] = [resolve(folder, "question"), resolve(folder, "answer")];
        writeFileSync(question, serialize(["sessions", names]));
        await promisify(execFile)(process.execPath, [resolve(import.meta.dirname, "play-on.ts"), question, answer]);
        return deserialize(readFileSync(answer)) as Map<string, PlayedSession>;
    } finally {
        rmSync(folder, { recursive: true });
    }
}
