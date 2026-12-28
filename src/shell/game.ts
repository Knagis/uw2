// One run of the game: its Worker, the memory that the page shares with it, and its sound.
import { Sound } from "../audio/sound.ts";
import { opt, type OptionId } from "../game/main_exe/options.ts";
import { RAM_SIZE } from "../game/machine/mem.ts";
import type { SavedGame } from "../game/main_exe/live_game.ts";
import { thisBuild } from "../game/shared/build.ts";
import { FrontBuffer } from "../game/shared/front_buffer.ts";
import { type Delays, InputRing } from "../game/shared/input_ring.ts";
import type { FromWorker, GameEnd, GoBackMessage, Place, StartMessage } from "../game/shared/messages.ts";
import type { MusicNow } from "../game/shared/music_now.ts";
import type { Report } from "../game/shared/report.ts";
import { Timings } from "../game/shared/timings.ts";
import type { LoadedFile } from "./files.ts";
import { optionsOf } from "./kept_game.ts";

const OPTIONS = Object.keys(opt) as OptionId[];
/** The game has hung if it gives no sign of life for this many milliseconds. Its longest work without a pause is far shorter. */
const PATIENCE = 5000;

/** Who wants to hear what. */
export interface GameListener {
    /** The game has ended by itself, or a fault has ended it. */
    readonly ended: (end: GameEnd) => void;
    /** The game as it is now, every few seconds and after input.askToKeep(). */
    readonly keep: (game: SavedGame, place: Place) => void;
    /** The game has written KOUKAI2.DAT. */
    readonly saved: (saveFile: Uint8Array) => void;
    /** A battle begins. `game`: a moment before it. */
    readonly battleBegan: (game: SavedGame, place: Place) => void;
    /** He has lost it, and the title menu comes. */
    readonly battleLost: () => void;
    /** It has ended in another way, e.g. by End Game, and the title menu comes. */
    readonly over: () => void;
    /** After input.watch(true), with every picture. */
    readonly report: (report: Report) => void;
    /** KOEI.COM beeps as the player starts the game. `sound.beep()` plays it. */
    readonly beep: () => void;
    /** The music does something else now. */
    readonly music: (now: MusicNow) => void;
}

export class Game {
    /** The PC's memory. Only the diagnostics panel looks into it, and never changes anything. */
    public readonly memory = new SharedArrayBuffer(RAM_SIZE);
    public readonly input = new InputRing();
    public readonly screen = new FrontBuffer();
    public readonly timings = new Timings();
    public readonly sound = new Sound();
    readonly #worker: Worker;
    /** The options that the game knows to be on. */
    readonly #optionsOn: Set<OptionId>;
    /** What the player has changed of the game's delays in the page, and the number of the last such input, until the game has taken it. */
    #delaysSent: { readonly now: Partial<Delays>; readonly number: number; readonly isTaken: boolean } | undefined;
    #lastSign = { count: -1, at: 0, seen: 0 };
    /** It has told the page why it doesn't go on. */
    #stopped = false;

    /** `mouse`: the game finds one. `from`: a kept game to go on with. */
    public constructor(files: readonly LoadedFile[], listener: GameListener, mouse: boolean, from?: SavedGame) {
        this.#optionsOn = from ? optionsOf(from) : new Set();
        this.#worker = new Worker(new URL("../game/worker/game.worker.ts", import.meta.url), { type: "module" });
        this.#worker.onmessage = ({ data }: MessageEvent<FromWorker>) => {
            if ("otherBuild" in data) {
                this.#stopped = true;
                listener.ended({ why: "other build" });
            } else if ("end" in data) {
                this.#stopped = true;
                listener.ended(data.end);
            } else if ("keep" in data) {
                listener.keep(data.keep, data.place);
            } else if ("saveFile" in data) {
                listener.saved(data.saveFile);
            } else if ("beforeBattle" in data) {
                listener.battleBegan(data.beforeBattle, data.place);
            } else if ("lost" in data) {
                listener.battleLost();
            } else if ("over" in data) {
                listener.over();
            } else if ("beep" in data) {
                listener.beep();
            } else if ("music" in data) {
                listener.music(data.music);
            } else {
                listener.report(data.report);
            }
        };
        this.#worker.onerror = (e) => // not even loaded (a plain Event), or a fault outside of the game
            listener.ended(e.message ? { why: "error", message: e.message, stack: `${e.filename}:${e.lineno}`, session: undefined } : { why: "not loaded" });
        this.#worker.onmessageerror = () => listener.ended({ why: "error", message: "a message from the game's program could not be read", stack: "", session: undefined });
        const { port, clock } = this.sound;
        const start: StartMessage = { build: thisBuild(), files, memory: this.memory, input: this.input.memory, screen: this.screen.memory, timings: this.timings.memory, sound: { port, clock }, mouse, from };
        this.#worker.postMessage(start, [port]);
    }

    /** Tells the game which options are on now. Call it once per frame: what finds no room in the ring goes with the next call. */
    public sendOptions(on: readonly OptionId[]): void {
        for (const option of OPTIONS) {
            const value = on.includes(option);
            if (value !== this.#optionsOn.has(option) && this.input.send({ option, value })) {
                if (value) {
                    this.#optionsOn.add(option);
                } else {
                    this.#optionsOn.delete(option);
                }
            }
        }
    }

    /** The game's own settings Graphics Delay and Sail Delay. Undefined: nothing runs that has them. Call it once per frame. */
    public get delays(): Delays | undefined {
        const sent = this.#delaysSent;
        if (sent && this.input.taken >= sent.number) {
            this.#delaysSent = sent.isTaken ? undefined : { ...sent, isTaken: true }; // not at the first look: the game takes it a moment before it says what the settings are now
        }
        const now = this.#stopped ? undefined : this.input.delays;
        return now && { ...now, ...this.#delaysSent?.now };
    }
    public setDelays(changed: Partial<Delays>): void {
        if (this.input.send({ delays: changed })) {
            this.#delaysSent = { now: { ...this.#delaysSent?.now, ...changed }, number: this.input.sent, isTaken: false };
        }
    }

    /** Has it stopped answering? Call it once per frame while the game should be running. `now`: milliseconds. */
    public hangs(now: number): boolean {
        const last = this.#lastSign;
        const pageSlept = now - last.seen > 1000; // hidden, or stopped by the debugger: that doesn't count
        last.seen = now;
        if (last.count !== this.screen.signsOfLife || pageSlept || this.#stopped || this.input.speed === 0) {
            last.count = this.screen.signsOfLife;
            last.at = now;
        }
        return now - last.at > PATIENCE;
    }

    /** Plays on from the last place in the streets or at sea, if the game has ended with `canGoBack`. */
    public goBack(): void {
        this.#stopped = false;
        this.#worker.postMessage("go back" satisfies GoBackMessage);
    }

    /** Ends it, whatever it is doing. */
    public stop(): void {
        this.#worker.terminate();
        void this.sound.close();
    }
}
