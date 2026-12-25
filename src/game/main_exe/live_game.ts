// A game that someone plays, in the Worker. It remembers the last moment from which it can go on, so the player can go back there when the
// game has come to something that isn't ported yet, and a game can be kept when the page is closed (architecture.md 12.4 P1, P2).
import { dos } from "../machine/dos.ts";
import type { DriverState } from "../machine/fmdrv/state.ts";
import { host } from "../machine/host.ts";
import type { PackedInputs } from "../machine/input_log.ts";
import type { LiveHost, LiveState } from "../machine/live_host.ts";
import { koei_com, type LauncherHooks, type Programs } from "../launcher.ts";
import { SAVE_FILE } from "../shared/save_file.ts";
import { main } from "./core/main.ts";
import { type ResumePoint, setResumable } from "./core/resume.ts";
import { sea_time_stands } from "./sea/sea_keys.ts";
import { restoreSnapshot, type Saves, type Snapshot, takeSnapshot } from "./snapshot.ts";

/** A game as it is at one moment. Plain data: it can be sent to the page, stored, and played on later. */
export interface SavedGame {
    readonly snapshot: Snapshot<LiveState, DriverState>;
    /** What the player has done since the snapshot, and the number of the game's read that the moment belongs to. */
    readonly inputs: PackedInputs;
    readonly reads: number;
    /** How long the game has run since the last automatic save (LiveHost.played). */
    readonly played: number;
    /** KOUKAI2.DAT at the time of the snapshot: what the player has done since may have read or changed it. */
    readonly saveFile: Uint8Array | undefined;
}

/**
 * At sea a snapshot is taken after so many steps of the time, which are up to 60 a second. Not in the first ones after a town: if something there isn't ported, the
 * player goes back to where he came from.
 */
const SEA_STEPS = 8;

/** A snapshot of a live game, for goBack. */
export type LiveSnapshot = SavedGame["snapshot"];

/**
 * start, continue and goBack run the game. Like `main` they never return but throw, e.g. ProgramExit or NotPorted; after that, goBack is
 * still possible. The program must have been loaded. (Declare it as `const game: LiveGame = ...`, or TypeScript doesn't see that they never
 * return.)
 *
 * The saved games in KOUKAI2.DAT don't go back with the rest: what is saved stays saved, as on a real disk.
 */
export class LiveGame {
    readonly #live: LiveHost;
    readonly #sound: Saves<DriverState>;
    /** Less than 2 MB, taken up to 8 times a second. That takes one millisecond each time. */
    #last: LiveSnapshot | undefined;
    /** KOUKAI2.DAT at that moment. Not a copy: the game's writing never changes these bytes (dos.ts). */
    #saveFile: Uint8Array | undefined;

    /** Steps at sea since the last one that was remembered, or since the hero was in a town. */
    #seaSteps = 0;

    /** Called at each of these moments, after it has been remembered. */
    public onResumable: ((from: ResumePoint) => void) | undefined;

    /** `sound`: the driver that `live` has. */
    public constructor(live: LiveHost, sound: Saves<DriverState>) {
        this.#live = live;
        this.#sound = sound;
        host.attach(live);
        live.timeStands = sea_time_stands;
        setResumable((from) => {
            if (from === "sea") {
                live.sailsOn();
                if (++this.#seaSteps < SEA_STEPS && this.#last) {
                    return;
                }
            }
            this.#seaSteps = 0;
            this.#remember(takeSnapshot(from, live, sound), dos.contents(SAVE_FILE));
            if (from === "town") {
                live.stepDone();
            }
            this.onResumable?.(from);
        });
    }

    /** From the start of the program: MAIN.EXE's title menu. */
    public start(): never {
        main();
    }

    /** As the player starts the game: KOEI.COM with its beep and the intro (OPEN.EXE), then the title menu. */
    public launch(programs: Programs, hooks: LauncherHooks): never {
        koei_com(programs, hooks);
    }

    /** Goes on with a saved game, also one from another process: at first without waiting for the real time, up to the saved moment. */
    public continue({ snapshot, inputs, reads, played, saveFile }: SavedGame): never {
        const now = dos.contents(SAVE_FILE);
        restoreSnapshot(snapshot, this.#live, this.#sound);
        this.#exchange(saveFile);
        this.#remember(snapshot, saveFile);
        this.#live.playAgain(inputs, reads, () => {
            this.#exchange(now);
            this.#live.played = played;
        });
        this.#goOn(snapshot.from);
    }

    #goOn(from: ResumePoint): never {
        this.#seaSteps = -1; // the first one is the moment of the snapshot once more
        main(from);
    }

    #remember(snapshot: LiveSnapshot, saveFile: Uint8Array | undefined): void {
        this.#last = snapshot;
        this.#saveFile = saveFile;
    }

    /** The disk with the saved games is another one now. */
    #exchange(saveFile: Uint8Array | undefined): void {
        if (saveFile) {
            dos.replace(SAVE_FILE, saveFile);
        }
    }

    /** Is there a moment to go back to? Not before the hero has been in a street, or at sea for a while. */
    public get canGoBack(): boolean {
        return this.#last !== undefined;
    }

    /**
     * Back to the last such moment: in a town before the last key, so in front of the door, or before one of the menus; at sea a few steps before; in a battle before the last menu of the flagship. The
     * clock and the music go back with it. Keys pressed since are forgotten. `last`: the snapshot of a SavedGame, if the game ran in another Worker.
     */
    public goBack(last = this.#last): never {
        if (!last) {
            throw new Error("the game hasn't come to a place yet where it could go on");
        }
        const now = dos.contents(SAVE_FILE);
        restoreSnapshot(last, { save: () => last.device, restore: (state) => this.#live.goBack(state) }, this.#sound);
        this.#exchange(now);
        this.#remember(last, now);
        this.#goOn(last.from);
    }

    /** Another game begins: there is no such moment until it comes to the first one. */
    public forget(): void {
        this.#last = undefined;
    }

    /** The last such moment. */
    public get last(): LiveSnapshot | undefined {
        return this.#last;
    }

    /** The game as it was at that moment. A player who goes on from it starts with no key or button pressed: a waiting one would open the same menu again. */
    public get lastGame(): SavedGame | undefined {
        const snapshot = this.#last;
        if (!snapshot) {
            return undefined;
        }
        const { device } = snapshot, released = device.mouse && { mouse: { ...device.mouse, buttons: 0 as const } };
        return { snapshot: { ...snapshot, device: { ...device, keys: [], ...released } }, inputs: new Float64Array(), reads: snapshot.device.reads, played: this.#live.played, saveFile: this.#saveFile };
    }

    /** The game as it is now, if it can be saved. Call it from LiveHost's `publish` or when the game has ended. */
    public save(): SavedGame | undefined {
        const snapshot = this.#last;
        if (!snapshot) {
            return undefined;
        }
        return {
            snapshot, inputs: this.#live.inputsAfter(snapshot.device.reads), reads: this.#live.reads, played: this.#live.played, saveFile: this.#saveFile,
        };
    }
}
