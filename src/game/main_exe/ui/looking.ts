// Option `look_around` (decomp repo, docs/port/conveniences.md): the player moves the view with Shift and the arrows or the gamepad's right stick. The page holds where he looks, and
// LiveHost makes a step of the view of it each time the game asks (host.look), as an input of its own in the log. The game asks only where it waits for him anyway: in the street (walk.ts), and in a
// battle while a picker waits, inside with_looking.
import { host } from "../../machine/host.ts";
import { Arrow } from "../../shared/arrows.ts";
import { LET_GO, LooksHere } from "../../shared/input_ring.ts";
import type { s16, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";

export { LET_GO };

/** @unsaved set only while a picker waits inside with_looking, and no snapshot is taken there */
let around: ((first: u8) => void) | undefined;

/**
 * Option `look_around`: while `run` waits for the player in a picker, he can look around. `look` does that, beginning with this step of host.look and asking for the next ones until he lets
 * go.
 */
export function with_looking<T>(look: (first: u8) => void, run: () => T): T {
    if (!opt.look_around) {
        return run();
    }
    const before = around;
    around = look;
    try {
        return run();
    } finally {
        around = before;
    }
}

/**
 * For `poll`, when no key was pressed: looks around inside with_looking, if the player wants to. Tells the page that Shift with W A S D doesn't look here, for they are
 * letters, nor Shift with the arrows outside with_looking.
 */
export function look_in_picker(): void {
    if (opt.look_around) {
        host.looksHere(around === undefined ? LooksHere.none : LooksHere.arrows);
    }
    if (around === undefined) {
        return;
    }
    const step = host.look();
    if (step !== 0 && step !== LET_GO) {
        around(step);
    }
}

/** How far a step goes: right and down, -1, 0 or 1. */
export const look_offset = (step: u8): readonly [s16, s16] =>
    [step & Arrow.right ? 1 : step & Arrow.left ? -1 : 0, step & Arrow.down ? 1 : step & Arrow.up ? -1 : 0];
