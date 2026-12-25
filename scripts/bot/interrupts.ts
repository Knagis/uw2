// What comes between: questions that no action has asked for. The story is ignored, enemies are fled from, and mates who want to leave get their raise.
import { duel, ENCOUNTER, flee, is_duel, turn, TURN } from "./battle.ts";
import { Keys } from "./device.ts";
import { last_message, type Script } from "./game.ts";
import type { Hands } from "./hands.ts";

/** In the Harbor: "Should I try to convince him to stay?", the same of the first mate about himself, and "I'll stay if you pay me so much". */
const RAISES: readonly (number | undefined)[] = [799, 800, 801];
const YES = 0, NO = 1;

export function* handle_interrupts(h: Hands): Script {
    const { now } = h;
    switch (now.kind) {
        case "street":
        case "sea":
            yield* h.answer(undefined);
            return;
        case "number":
            yield* h.answer({ key: Keys.esc });
            return;
        case "name":
            yield* h.answer({ name: "Ali" });
            return;
        case "menu":
            if (h.sees_menu(ENCOUNTER)) {
                yield* flee(h);
                return;
            }
            if (h.sees_menu(TURN)) {
                yield* turn(h);
                return;
            }
            if (is_duel(h)) {
                yield* duel(h);
                return;
            }
            yield* h.answer(now.yes_no ? { item: RAISES.includes(last_message()) ? YES : NO } : { key: Keys.esc });
    }
}
