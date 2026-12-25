// KOEI.COM, the program that the player starts (decomp repo, docs/re/open_end.md section 1): it beeps, sets the screen mode, loads the sound
// driver, and runs the intro (OPEN.EXE), then the game (MAIN.EXE), and after the end of a story the endings (END.EXE). The sound driver of the port
// is always there. INT 65h, by which MAIN tells END about the ending, is machine/launcher.ts.
import { end_main, end_skipped } from "./end_exe/main.ts";
import { loadEndResources } from "./end_exe/load.ts";
import { EndingSkipped, ProgramExit } from "./machine/exit.ts";
import { runningProgram } from "./machine/programs.ts";
import { screen, SCREEN_H, SCREEN_W } from "./machine/vga.ts";
import { main } from "./main_exe/core/main.ts";
import { loadMainResources } from "./main_exe/load.ts";
import { loadOpenResources } from "./open_exe/load.ts";
import { open_main } from "./open_exe/main.ts";

/** The programs that KOEI.COM starts, as their files. */
export interface Programs {
    readonly open: Uint8Array;
    readonly main: Uint8Array;
    readonly end: Uint8Array;
}

/** What KOEI.COM does that the page shows or plays. */
export interface LauncherHooks {
    /** INT 10h writes BEL: the BIOS beeps. */
    readonly beep: () => void;
}

/**
 * KOEI.COM from its start: the beep, the screen mode 12h (an empty screen), the intro, and the game from its title menu. The intro's exit code
 * doesn't count. Never returns: MAIN.EXE ends with ProgramExit; see after_main.
 */
export function koei_com(programs: Programs, hooks: LauncherHooks): never {
    hooks.beep();
    screen.write(new Uint8Array(SCREEN_W * SCREEN_H));
    loadOpenResources(programs.open);
    try {
        open_main();
    } catch (e) {
        if (!(e instanceof ProgramExit)) {
            throw e;
        }
    }
    loadMainResources(programs.main);
    main();
}

/**
 * END.EXE until it ends: it returns from its main function, or exits (a missing file). Its exit code doesn't count. Option `ending_skip`: or the player skips
 * the rest (EndingSkipped), and it ends as after its last click.
 */
function end_exe(programs: Programs): void {
    loadEndResources(programs.end);
    try {
        end_main();
    } catch (e) {
        if (e instanceof EndingSkipped) {
            end_skipped();
        } else if (!(e instanceof ProgramExit)) {
            throw e;
        }
    }
}

/**
 * What KOEI.COM does when a program has ended with `exit`: after MAIN.EXE with code 0 (Quit) it ends too, which is what `exit` says. Any other code is the
 * end of a story or a Duke's ending, which END.EXE shows (what it is, MAIN.EXE has left with INT 65h); then the game begins again with its title menu,
 * where the original went back to DOS (slice5/README.md section 5, answer 2). Returns how to go on, or undefined: the end.
 */
export function after_main(exit: ProgramExit, programs: Programs): (() => never) | undefined {
    if (runningProgram() !== "MAIN" || exit.code === 0) {
        return undefined;
    }
    return () => {
        end_exe(programs);
        loadMainResources(programs.main);
        main();
    };
}
