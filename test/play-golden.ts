// Plays a recorded session of the original (golden.ts) through the port: the game gets the recorded keys and times, has to ask for them in
// the same order, and at every checkpoint its state tables, palette, picture and the writes to the sound chip must be those of the
// original, and at the end the saved games. It starts with MAIN.EXE's main function.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { G } from "../src/game/gen/globals.ts";
import { STATE_BASE, STATE_SIZE } from "../src/game/gen/limits.ts";
import { dos } from "../src/game/machine/dos.ts";
import { NotPorted, ProgramExit } from "../src/game/machine/exit.ts";
import { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import type { DriverState } from "../src/game/machine/fmdrv/state.ts";
import { setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { type Device, host } from "../src/game/machine/host.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { type Checkpoint, describePosition, EndOfRecording, type Position, ReplayHost, type ReplayState } from "../src/game/machine/replay_host.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { dac, screen } from "../src/game/machine/vga.ts";
import { main } from "../src/game/main_exe/core/main.ts";
import { type ResumePoint, setResumable } from "../src/game/main_exe/core/resume.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { restoreSnapshot, type Snapshot, takeSnapshot } from "../src/game/main_exe/snapshot.ts";
import { attachGameFiles, gameFile } from "./dos-state.ts";
import { Log } from "./driver-runner.ts";
import { goldenFolder, type Golden } from "./golden.ts";

export interface Played {
    /** Numbers of the checkpoints where everything was right. */
    readonly checkpoints: readonly number[];
    /** Where the port ended: at the end of the recording, there with the end of the program, or at a function that isn't ported yet. */
    readonly end: EndOfRecording | ProgramExit | NotPorted;
    readonly position: Position;
}

const sha1 = (data: Uint8Array): string => createHash("sha1").update(data).digest("hex");

/** A moment of a session that is played, from which it can go on later (main_exe/snapshot.ts). Plain data. */
export interface Moment {
    readonly snapshot: Snapshot<ReplayState, DriverState>;
    /** What went to the sound chip since the last checkpoint. */
    readonly writes: Uint8Array;
}

export interface PlayOptions {
    /** Goes on from here instead of the start of the program. */
    readonly from?: Moment;
    /** Called at every resumable point of the game, with the number of such points before it. `where`: what kind of point. */
    readonly onResumable?: (n: number, take: () => Moment, where: ResumePoint) => void;
    /** The game gets this in place of the recording, to look at what it does. */
    readonly watched?: (replay: ReplayHost) => Device;
}

/** Throws at the first difference. The golden's name is only needed to say more about it. */
export function playGolden(name: string, golden: Golden, { from, onResumable, watched = (replay) => replay }: PlayOptions = {}): Played {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    attachGameFiles(golden.files);
    loadMainResources(gameFile("MAIN.EXE"));
    screen.restore(new Uint8Array(screen.save().length));
    dac.write(new Uint8Array(dac.readCopy().length));
    setGfxTrace(undefined);
    setTextShown(undefined);
    const chip = new Log();
    const sound = new Fmdrv(chip);
    chip.takeWrites(); // the recording starts after the setup of the chip

    const passed: number[] = [];
    const replay: ReplayHost = new ReplayHost({
        recording: golden.recording,
        sound,
        onCheckpoint: (checkpoint) => {
            compare(name, golden, checkpoint, chip.takeWrites());
            passed.push(checkpoint.i);
        },
        onCall: (checkpoint) => { // the state was another one at the call, so only the sound counts
            report(checkpoint, [compareWrites(checkpoint, chip.takeWrites())]);
            passed.push(checkpoint.i);
        },
    });
    host.attach(watched(replay));
    let points = 0;
    setResumable(onResumable && ((point) => {
        onResumable(points++, () => ({ snapshot: takeSnapshot(point, replay, sound), writes: chip.writesSoFar() }), point);
    }));
    if (from) {
        restoreSnapshot(from.snapshot, replay, sound);
        chip.continueWith(from.writes);
    }
    try {
        main(from?.snapshot.from);
    } catch (e) {
        const endsToo = e instanceof ProgramExit && golden.manifest.end?.stop_reason === "exit" && replay.atEnd;
        if (!(e instanceof EndOfRecording || endsToo || e instanceof NotPorted)) {
            throw e;
        }
        if (!(e instanceof NotPorted)) {
            compareFiles(golden);
        }
        // a checkpoint of the recording at the call of just this function
        const here = golden.recording.checkpoints.find(({ at }) => e instanceof NotPorted && at.chan === "call" && at.addr === e.addr);
        if (here) {
            report(here, [["position", describePosition(replay.position), describePosition(here.pos)]]);
            compare(name, golden, here);
            passed.push(here.i);
        }
        return { checkpoints: passed, end: e, position: replay.position };
    }
}

/** Is what the port has saved what the original has saved? */
function compareFiles({ manifest }: Golden): void {
    for (const [name, { sha1: original }] of Object.entries(manifest.end?.files ?? {})) {
        const port = sha1(dos.contents(name)!);
        if (port !== original) {
            throw new Error(`${name} at the end is ${port}, original ${original}`);
        }
    }
}

/** Compares everything that a checkpoint says about the state (goldens.md section 4.3). */
function compare(name: string, golden: Golden, checkpoint: Checkpoint, writes?: Buffer): void {
    const state = ds.readCopy(STATE_BASE, STATE_SIZE);
    const colors = dac.readCopy().subarray(0, 48);
    const { regions } = golden.manifest;
    const globals = Object.entries(checkpoint.globals).map(([key, value]): [string, unknown, unknown] => {
        const [address, size] = regions.globals[key]!;
        const bytes = Buffer.from(ds.readCopy(parseInt(address.slice(3), 16), size));
        return [key, bytes.readUIntLE(0, size), value];
    });
    report(checkpoint, [
        ...globals,
        ["state", sha1(state), checkpoint.state, () => differences(name, checkpoint.i, state)],
        ["palette", Buffer.from(colors).toString("hex"), checkpoint.palette],
        ["screen", sha1(screen.readCopy()), checkpoint.screen],
        ...(writes ? [compareWrites(checkpoint, writes)] : []),
    ]);
}

type Comparison = readonly [what: string, port: unknown, original: unknown, details?: () => string];

const compareWrites = ({ opl }: Checkpoint, writes: Buffer): Comparison =>
    ["writes to the sound chip", `${writes.length / 6} ${sha1(writes)}`, `${opl.n} ${opl.sha1}`];

function report(checkpoint: Checkpoint, all: readonly Comparison[]): void {
    for (const [what, port, original, details] of all) {
        if (port !== original) {
            const where = `checkpoint #${checkpoint.i} ${checkpoint.name ?? ""} (after ${describePosition(checkpoint.pos)})`;
            throw new Error(`${where}: ${what} is ${port}, original ${original}${details ? ` ${details()}` : ""}`);
        }
    }
}

/** The first addresses that differ, if the session was recorded with --dump. */
function differences(name: string, checkpoint: number, state: Uint8Array): string {
    const file = resolve(goldenFolder(name), `state/${String(checkpoint).padStart(4, "0")}.bin`);
    if (!existsSync(file)) {
        return "(record it again with --dump to see where)";
    }
    const original = readFileSync(file);
    const found = [...state.keys()].filter((i) => state[i] !== original[i]);
    const names = Object.entries(G).sort(([, a], [, b]) => a - b);
    return found.slice(0, 8).map((i) => {
        const at = STATE_BASE + i;
        const [global, start] = names.findLast(([, address]) => address <= at)!;
        return `\n    ${global}+${at - start}: ${state[i]}, original ${original[i]}`;
    }).join("") + (found.length > 8 ? `\n    ... ${found.length} bytes` : "");
}
