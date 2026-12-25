// The port's game in Node, played by a script: no page, no real time, no sound. A script is a generator: `yield answer` gives the answer to what the game waits for and comes back with the next
// question. Meanwhile the game runs, with all its rules, random numbers, days and other fleets.
import { g } from "../../src/game/gen/globals.ts";
import { dos } from "../../src/game/machine/dos.ts";
import { setGameListener } from "../../src/game/machine/game_events.ts";
import { host } from "../../src/game/machine/host.ts";
import { ram, RAM_SIZE } from "../../src/game/machine/mem.ts";
import { setTextShown, type TextShown } from "../../src/game/machine/text_trace.ts";
import { screen, vga } from "../../src/game/machine/vga.ts";
import { loadMainResources } from "../../src/game/main_exe/load.ts";
import { main } from "../../src/game/main_exe/core/main.ts";
import { SAVE_FILE } from "../../src/game/shared/save_file.ts";
import { attachGameFiles, gameFile } from "../../test/dos-state.ts";
import { Player, start } from "../../test/live-player.ts";
import { type Answer, type BotDevice, type EachStep, FastDevice, type Question, SlowDevice, Stuck } from "./device.ts";

/** Something that plays. */
export type Script<T = void> = Generator<Answer, T, Question>;

/** What was written on the screen last. */
let last_text: TextShown | undefined;
/** The number of the message that was written last (text_trace.ts, TextSource), e.g. to know which question YES / NO belongs to. Undefined: it was another text. */
export const last_message = (): number | undefined => (last_text?.source?.kind === "message" ? last_text.source.number : undefined);
/** What was written last, e.g. the question of a story. */
export const last_words = (): string => last_text?.text ?? "";
/** UW2_SHOW_TEXTS=1: the texts are printed as they come, with the date and the step of the day. */
const SHOW_TEXTS = process.env.UW2_SHOW_TEXTS !== undefined;
function hear(text: TextShown): void {
    last_text = text;
    if (SHOW_TEXTS && /[a-z]{2}/i.test(text.text)) {
        console.log(`${g.date.month + 1}/${g.date.day + 1} ${g.date.tick} ${JSON.stringify(text.text)}`);
    }
}

/** The script is at its end, or the game. */
class Over extends Error {}

/** The graphics card when the PC is switched on. */
const SWITCHED_ON = vga.save();

/** What is drawn goes nowhere, see How.blind. */
const BLIND = { put: () => {}, put8: () => {}, writeByte: () => {}, read8: () => 0, readPlane: () => 0, get: () => 0 };
export function draws(on: boolean): void {
    for (const [name, nothing] of Object.entries(BLIND)) {
        if (on) {
            delete (screen as unknown as Record<string, unknown>)[name];
        } else {
            (screen as unknown as Record<string, unknown>)[name] = nothing;
        }
    }
}

export interface Played {
    /** Why the hero's story is over: see Ending in core/ending.ts, e.g. 25 without sailors. 0: the script had enough. */
    readonly ending: number;
    /** How long it took, in seconds of the player's time; only with `slowly`. */
    readonly seconds?: number;
}

export interface How {
    /**
     * Doesn't draw, which saves a third of the time. The rules are the same, but not every detail: a computer fleet at the edge of the loaded piece of the map takes the pixels that an old window has left in memory for
     * distances, as in the original (world/local_route.ts, `spread`), and sails around something in another way; from then on the random numbers are others.
     */
    readonly blind?: boolean;
    /** With the clock, the sound driver and the pictures of the live game, and a player who takes his time, or with "at_once" one who doesn't (SlowDevice). */
    readonly slowly?: boolean | "at_once";
    readonly each_step?: EachStep;
}

/** Starts the program with this KOUKAI2.DAT and lets the script play from the title menu on, until it returns or the game is over. */
export function play(saves: Uint8Array | undefined, script: Script, { blind = false, slowly = false, each_step }: How = {}): Played {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    vga.restore(SWITCHED_ON);
    attachGameFiles(saves && [[SAVE_FILE, saves]]);
    loadMainResources(gameFile("MAIN.EXE"));
    draws(!blind);
    const next = (result: IteratorResult<Answer, void>): Answer => {
        if (result.done) {
            throw new Over();
        }
        return result.value;
    };
    let begun = false, ending = 0;
    setGameListener((event) => {
        ending = event.kind === "gameOver" ? event.reason : ending;
    }, "game");
    setTextShown(hear);
    const ask = (question: Question): Answer => {
        if (ending !== 0) {
            throw new Over();
        }
        if (!begun) {
            next(script.next()); // up to its first yield, which only asks for the first question
            begun = true;
        }
        return next(script.next(question));
    };
    const hands = slowly ? new Player() : undefined;
    const device: BotDevice = hands ? new SlowDevice(start(hands).live, hands, ask, each_step, slowly === "at_once") : new FastDevice(ask, each_step);
    host.attach(device);
    try {
        main();
    } catch (error) {
        if (!(error instanceof Over)) {
            throw error;
        }
    } finally {
        device.detach();
        setGameListener(undefined, "game");
        setTextShown(undefined);
        draws(true);
    }
    return { ending, ...(hands && { seconds: hands.real / 1000 }) };
}

/** KOUKAI2.DAT as the game has left it. */
export const savesNow = (): Uint8Array => dos.contents(SAVE_FILE)!;
export { Stuck };
