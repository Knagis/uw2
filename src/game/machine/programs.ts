// Which of KOEI.COM's programs runs: MAIN.EXE, OPEN.EXE (the intro) or END.EXE (the endings). They share the KOEI library, which keeps its
// state at other places in each program's DGROUP (architecture.md 8.1).
import { type Program, useGlobalsOf } from "../gen/globals.ts";
import { useCodeOf } from "../kl/gfx/code_segment.ts";
import { type Functions, setFunctions } from "./far_call.ts";
import { ds, ram } from "./mem.ts";

/** What the game needs to know of a program while it runs. */
export interface ProgramPlace {
    readonly name: Program;
    /** Segment of its DGROUP. */
    readonly dgroup: number;
    /** Its ported functions by their address in it, for the far pointers in its data. */
    readonly functions: Functions;
}

/** @unsaved the launcher sets it again when it loads a program */
let running: Program | undefined;

/**
 * From now on this program runs: `ds` is its DGROUP, `g` and `G` show the library's globals where it has them, and C (kl/gfx/code_segment.ts) its
 * variables in the code segment; `call_far` finds its functions.
 */
export function runProgram({ name, dgroup, functions }: ProgramPlace): void {
    ram.attachSegment(ds, dgroup);
    useGlobalsOf(name);
    useCodeOf(name);
    setFunctions(functions);
    running = name;
}

/** The program that runs now. Undefined: none was loaded yet, so there is no DGROUP. */
export const runningProgram = (): Program | undefined => running;
