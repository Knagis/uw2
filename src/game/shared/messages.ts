// The messages between the page and the Worker. To the Worker: one to start the game, and perhaps one to go back a little and play on. While the
// game runs the Worker never looks at messages, so everything else goes through the shared memory (input_ring.ts, front_buffer.ts). The
// Worker can send at any time. The page and the Worker can be of different builds (build.ts): `build` and `otherBuild` must stay as they are.
import type { LoggedInput } from "../machine/input_log.ts";
import type { SavedGame } from "../main_exe/live_game.ts";
import type { MusicNow } from "./music_now.ts";
import type { Report } from "./report.ts";

/** Starts the game. */
export interface StartMessage {
    /** The page's build (thisBuild). A Worker of another one doesn't start: it answers with `otherBuild`. */
    readonly build: string;
    /** All files the game may open, by name. */
    readonly files: readonly (readonly [name: string, data: Uint8Array])[];
    /** The PC's memory, RAM_SIZE bytes. It is shared so that the diagnostics panel can look at it. */
    readonly memory: SharedArrayBuffer;
    /** Memory of the InputRing. */
    readonly input: SharedArrayBuffer;
    /** Memory of the FrontBuffer. */
    readonly screen: SharedArrayBuffer;
    /** Memory of the Timings. */
    readonly timings: SharedArrayBuffer;
    /** The line to the audio thread and its clock, for the AudioLink. */
    readonly sound: { readonly port: MessagePort; readonly clock: SharedArrayBuffer };
    /** Has the PC a mouse? A kept game goes on with or without one, as it was. */
    readonly mouse: boolean;
    /** A game that was kept, to go on with. Undefined: from the start of the program. */
    readonly from: SavedGame | undefined;
}

/** After "not ported" with canGoBack: go on from the last place in the streets or at sea. */
export type GoBackMessage = "go back";

/** What the Worker sends. */
export type FromWorker =
    | { readonly end: GameEnd }
    /**
     * The Worker is of another build than the page, which is older or newer than the server's files now, and it hasn't started. `end` is for pages from before this check, which
     * know only that: a "fatal" with words for the player.
     */
    | { readonly otherBuild: string; readonly end: GameEnd }
    /** The game as it is now. The page keeps the last one, for a player who closes it without saving. */
    | { readonly keep: SavedGame; readonly place: Place }
    /** The game has written its save file. All of its contents. */
    | { readonly saveFile: Uint8Array }
    /** A battle begins. The page keeps this moment from before it, for a player who loses. */
    | { readonly beforeBattle: SavedGame; readonly place: Place }
    /** The battle is lost, and the game comes to the title menu. Now the page can offer to go back. */
    | { readonly lost: true }
    /** The game has ended in another way, and the title menu comes: there is nothing left to go on with. */
    | { readonly over: true }
    /** With every picture, while the diagnostics panel is open. */
    | { readonly report: Report }
    /** KOEI.COM beeps as the player starts it. */
    | { readonly beep: true }
    /** The music does something else now. */
    | { readonly music: MusicNow };

/** Where a kept game is, in words for the player. */
export interface Place {
    readonly hero: string;
    /** The name of the port. Undefined: at sea. */
    readonly port: string | undefined;
    /** "May 17, 1522" */
    readonly date: string;
}

/** Why the game doesn't go on. Its last picture is in the FrontBuffer. */
export type GameEnd =
    /** The program has ended by itself, as after Quit Game. 0: normally. */
    | { readonly why: "exit"; readonly code: number }
    /** The original would show this message and hang. */
    | { readonly why: "fatal"; readonly message: string }
    /** The game needs a function that isn't ported yet; the message names it. canGoBack: a GoBackMessage is possible now. */
    | { readonly why: "not ported"; readonly message: string; readonly canGoBack: boolean }
    /** The Worker is of another build than the page (FromWorker, `otherBuild`): the page has to be loaded again. */
    | { readonly why: "other build" }
    /** The Worker's program could not be loaded: the server has another build now, whose files have other names, or it can't be reached. */
    | { readonly why: "not loaded" }
    /** A fault in the port. With `session` it can be played again (LiveHost.playAgain). */
    | { readonly why: "error"; readonly message: string; readonly stack: string; readonly session: Session | undefined };

/** Everything that made this game different from another one. */
export interface Session {
    /** BIOS ticks since midnight at the start. */
    readonly startTicks: number;
    readonly reads: number;
    readonly inputs: readonly LoggedInput[];
    /** It began with a kept game, so it can't be played again with this alone. */
    readonly continued: boolean;
    /** It began with KOEI.COM's beep and the intro (LiveGame.launch), not at the title menu (LiveGame.start). */
    readonly launched: boolean;
}
