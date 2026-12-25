// The mouse wheel, for options: `mouse_wheel` in lists, the journal and the maps, `number_pad_steps` on the number pad. The original knows no wheel. The page sends its notches as inputs of
// their own, not as keys, because for the original any key means "go on" (decomp repo, docs/port/conveniences.md). The game takes them only where it waits for them, inside
// with_wheel; LiveHost throws away at once those that come elsewhere, also a trackpad that goes on turning after a list has closed.
import { g } from "../../gen/globals.ts";
import { host } from "../../machine/host.ts";
import type { OwnMeaning } from "./shortcuts.ts";

/** @unsaved 0 outside of with_wheel, and no snapshot is taken where the game waits for input */
let depth = 0;
/** Notches that have come, but haven't been taken yet. @unsaved as `depth` */
let pending = 0;
/** What a notch means in the picker that is open now. @unsaved as `depth` */
let meaning: ((down: boolean) => OwnMeaning | undefined) | undefined;

/** `run` waits for input, and the wheel means something meanwhile. Call it only if an option says so: then the device keeps the notches. */
export function with_wheel<T>(run: () => T): T {
    if (depth++ === 0) {
        host.wheel(true);
    }
    try {
        return run();
    } finally {
        if (--depth === 0) {
            host.wheel(false);
            pending = 0;
        }
    }
}

/** The next notch: 1 down (towards the player), -1 up, 0 none; always 0 outside of with_wheel, also when an option was switched on meanwhile. */
export function next_notch(): number {
    if (depth === 0) {
        return 0;
    }
    pending += host.wheel(true);
    const notch = Math.sign(pending);
    pending -= notch;
    return notch;
}

/**
 * `run` shows a picker in which the wheel means this: `turn(down)` says where the cursor goes and which key it is, as for own_keys, or does what it means itself and says { key: 0 }. Undefined:
 * nothing. Call it only if an option says so.
 */
export function with_wheel_meaning<T>(turn: (down: boolean) => OwnMeaning | undefined, run: () => T): T {
    return with_wheel(() => {
        const before = meaning;
        meaning = turn;
        try {
            return run();
        } finally {
            meaning = before;
        }
    });
}

/** For `poll`, when no key was pressed: what the wheel means now, if it has turned in a picker of with_wheel_meaning. It's no click, so g.mouse_pressed is 0 then. */
export function wheel_in_picker(): OwnMeaning | undefined {
    if (!meaning) {
        return undefined;
    }
    const notch = next_notch();
    const turned = notch === 0 ? undefined : meaning(notch > 0);
    if (turned) {
        g.mouse_pressed = 0;
    }
    return turned;
}
