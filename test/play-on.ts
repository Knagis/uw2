// A new process that goes on with a session from a saved moment, for fresh-process.ts.
//   node test/play-on.ts QUESTION ANSWER        two files: the arguments, and what it found out
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { deserialize, serialize } from "node:v8";
import { NotPorted } from "../src/game/machine/exit.ts";
import type { LoggedInput } from "../src/game/machine/input_log.ts";
import type { SavedGame } from "../src/game/main_exe/live_game.ts";
import { loadGolden } from "./golden.ts";
import { Player } from "./live-player.ts";
import { Enough, type LiveEnd, liveGame, nothingAtSea, pictureNow, type Picture, playUntil } from "./live-walk.ts";
import { type Moment, playGolden } from "./play-golden.ts";

const [question, answer] = process.argv.slice(2) as [string, string];
const [kind, ...args] = deserialize(readFileSync(question)) as [string, ...unknown[]];

/** `points`: how many more places to go on from there are in the session after this one. */
function golden(name: string, from: Moment, points: number): object {
    let last: Moment | undefined;
    const { checkpoints, end } = playGolden(name, loadGolden(name)!, { from, onResumable: (n, take) => (last = n === points ? take() : last) });
    return { checkpoints, end: end.message, last };
}

/** `from`: a saved game, or just all inputs from the start of the program on. Plays to the first resumable point after that many reads. `saves`: KOUKAI2.DAT. `no_sea`: see nothingAtSea. `mouse`: there was one. */
function live(from: SavedGame | { readonly inputs: readonly LoggedInput[]; readonly reads: number; readonly mouse?: true }, until: number, saves?: Uint8Array, no_sea = false): LiveEnd {
    if (no_sea) {
        nothingAtSea();
    }
    const { game, live: host } = liveGame(new Player(), saves, "mouse" in from);
    let last: SavedGame | undefined;
    playUntil(game, () => {
        if ("snapshot" in from) {
            return game.continue(from);
        }
        host.playAgain(from.inputs, from.reads);
        return game.start();
    }, () => {
        last = game.save();
        return host.reads >= until;
    });
    return { last };
}

/** Goes on with a saved game just up to the moment when it was saved. Returns what is on the screen and in the game's memory then. */
function picture(from: SavedGame): Picture {
    const player = new Player();
    const { game, live: host } = liveGame(player);
    let found: Picture | undefined;
    player.onPublish = () => {
        if (!host.playsAgain) {
            found = pictureNow();
            throw new Enough();
        }
    };
    assert.throws(() => game.continue(from), Enough);
    return found!;
}

/** How far a recorded session came. */
export interface PlayedSession {
    readonly checkpoints: readonly number[];
    /** How many the recording has. */
    readonly all: number;
    /** Why it ended, or the first difference. */
    readonly end: string;
    /** The function that isn't ported yet. */
    readonly stoppedAt?: string;
    readonly failed?: true;
}

function sessions(names: readonly string[]): Map<string, PlayedSession> {
    return new Map(names.map((name): [string, PlayedSession] => {
        const recorded = loadGolden(name)!, all = recorded.recording.checkpoints.length;
        try {
            const { checkpoints, end } = playGolden(name, recorded);
            return [name, { checkpoints, all, end: end.message, ...(end instanceof NotPorted && { stoppedAt: end.addr }) }];
        } catch (e) {
            return [name, { checkpoints: [], all, end: e instanceof Error ? e.stack ?? e.message : String(e), failed: true }];
        }
    }));
}

const KINDS: Record<string, (...args: never[]) => object> = { golden, live, picture, sessions };
writeFileSync(answer, serialize(KINDS[kind]!(...args as never[])));
