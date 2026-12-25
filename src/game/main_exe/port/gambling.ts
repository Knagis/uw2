// What the two games in the Pub share (port.md section 5): Black Jack (blackjack.ts) and Dice (dice.ts).
import { g } from "../../gen/globals.ts";
import { text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { s16, s32, type u16 } from "../../x86/int.ts";
import { ldiv, lrem } from "../../x86/longmath.ts";
import { text_print_message } from "../core/messages.ts";
import { opt } from "../options.ts";
import { has_gold } from "./gold.ts";

export const LEAST_BET = 10, MOST_BET = 500;
/** Somebody who has won or lost more than this gets another goodbye. */
export const MUCH = 500;

const INGOT = 10_000; // pieces

/** The most that the hero can bet: all he has, up to 500. @addr 2DFF:0D40 */
export function gamble_max_bet(): s32 {
    return has_gold(MOST_BET + 1) ? MOST_BET : s32(g.gold);
}

/** Can the hero play at all? */
export const can_bet = (): boolean => has_gold(LEAST_BET);

/** Option `pad_last_bet`: the hero's last bet at the table. */
class LastBet {
    #bet: s32 | undefined;

    public placed(bet: s32): void {
        this.#bet = bet;
    }
    /** What the number pad begins with: the last bet, at most `most`; undefined in the first round, and without the option. */
    public start(most: s32): s32 | undefined {
        return opt.pad_last_bet && this.#bet !== undefined ? s32(Math.min(this.#bet, most)) : undefined;
    }
    public forget(): void {
        this.#bet = undefined;
    }
}
/** @unsaved forgotten when the hero sits down at Dice or Black Jack; a game is never saved at the table */
export const last_bet = new LastBet();

/** "Gold Pieces 1234" and 20 rows below it "Gold Ingots 12". */
export function write_gold(x_col: s16, y: s16): void {
    text_set_pos(x_col, y);
    text_print_message(959, lrem(g.gold, INGOT));
    text_set_pos(x_col, s16(y + 20));
    text_print_message(960, ldiv(g.gold, INGOT));
}

/** Only the numbers again, which are 12 columns further right. `pieces`, `ingots`: formats, "%4ld". */
export function write_gold_numbers(x_col: s16, y: s16, pieces: u16, ingots: u16): void {
    text_set_pos(s16(x_col + 12), y);
    text_printf(pieces, lrem(g.gold, INGOT));
    text_set_pos(s16(x_col + 12), s16(y + 20));
    text_printf(ingots, ldiv(g.gold, INGOT));
}

/** Somebody at the table says what `write` writes. Nobody there has a name. */
export function gambler_says<T>(write: () => T): T {
    return gfxContext.during({ speaker: { who: "stranger" } }, write);
}

/** Has the hero won or lost much since he sat down? `gold_before`: what he had then. */
export function result_of_visit(gold_before: s32): "won" | "lost" | undefined {
    const won = s32(g.gold - gold_before);
    return won > MUCH ? "won" : won < -MUCH ? "lost" : undefined;
}
