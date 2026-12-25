// How a program of the game ends before its main function returns. They unwind the whole call stack, as DOS would.
import type { u8 } from "../x86/int.ts";

/** The program ends with this exit code (C's `exit`). The launcher catches it and decides what runs next. */
export class ProgramExit extends Error {
    public readonly code: u8;

    public constructor(code: u8) {
        super(`the program ended with exit code ${code}`);
        this.code = code;
    }
}

/** The original shows an error and then hangs for good. The page shows the message instead. */
export class DosFatal extends Error {}

/**
 * Option `ending_skip`: the player has answered Yes to "Skip the ending?", and END.EXE ends at once, wherever it is. LiveHost throws it at the read that gets the answer
 * (`{ skip: true }` in the log); the launcher catches it and goes on as after the ending's last click.
 */
export class EndingSkipped extends Error {
    public constructor() {
        super("the player has skipped the ending");
    }
}

/** The game wants to call a function that isn't ported yet: here the next part of the port begins. */
export class NotPorted extends Error {
    /** The original's address, "0000:8B01". */
    public readonly addr: string;

    public constructor(addr: string, name: string) {
        super(`not ported yet: ${name} (${addr})`);
        this.addr = addr;
    }
}

/** Stands for the call of a function that isn't ported yet. */
export function not_ported(addr: string, name: string): never {
    throw new NotPorted(addr, name);
}

/** In a comparison test: what a function that isn't ported yet returns at its next call, with these arguments. Undefined: it has no stand-in. */
export type StandIn = (addr: string, args: readonly number[]) => number | undefined;
/** @unsaved for comparison tests only */
let standIn: StandIn | undefined;
export function setStandIn(answer: StandIn | undefined): void {
    standIn = answer;
}

/**
 * not_ported() for a function that is complete apart from this call: `const goes_in = not_ported_yet("2DFF:5A04", "snr_run_shared") !== 0`. A comparison
 * test can go past it, because the bridge's stand_in() gives the original and the port the same result and compares the arguments.
 */
export function not_ported_yet(addr: string, name: string, ...args: readonly number[]): number {
    return stand_in_for(addr, args) ?? not_ported(addr, name);
}

/**
 * What the stand-in of this function returns, if a comparison test has given it one. Calls through a table ask this too, so a test can leave out
 * what is behind them even if it is ported; and so do mouse_hide and mouse_show, because only so a test notices them.
 */
export function stand_in_for(addr: string, args: readonly number[]): number | undefined {
    return standIn?.(addr, args);
}
