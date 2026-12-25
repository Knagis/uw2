// "Graphics Delay" and "Sail Delay" of the game's own Options > Settings, for the page, which shows and changes them beside its speeds. They stay the game's, kept with each saved game.
import { g } from "../gen/globals.ts";
import { runningProgram } from "../machine/programs.ts";
import type { Delays } from "../shared/input_ring.ts";
import { u8 } from "../x86/int.ts";

const ANIMATED = 1; // g.options

/** What they are now. Undefined: nothing runs that has them; the intro and the endings don't. */
export const delays_now = (): Delays | undefined => (runningProgram() === "MAIN" ? { graphics: (g.options & ANIMATED) !== 0, sail: g.sea_speed } : undefined);

/** As in the game's Settings, but at any read of the game. Whoever looks at one of them more than once for one thing must do that before the first read: harbor_depart. */
export function set_delays({ graphics, sail }: Partial<Delays>): void {
    if (runningProgram() !== "MAIN") {
        return;
    }
    if (graphics !== undefined) {
        g.options = u8(graphics ? g.options | ANIMATED : g.options & ~ANIMATED);
    }
    if (sail !== undefined) {
        g.sea_speed = sail;
    }
}
