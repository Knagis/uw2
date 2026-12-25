// The hero's gold. Both functions bring the side panels of the town up to date.
import { g } from "../../gen/globals.ts";
import { s16, s32, u32 } from "../../x86/int.ts";
import { ui_refresh_panels } from "./side_panels.ts";

const MOST_GOLD: s32 = s32(600_000_000);

/**
 * Pays. Returns 0 and takes nothing if there isn't enough gold, else 1. The amount has only 16 bits: from 32,768 on it counts as a negative
 * number, and then there is never enough.
 * @addr 1E5F:760D
 */
export function gold_spend(amount: s16): s16 {
    if (u32(amount) > g.gold) {
        return 0;
    }
    g.gold = u32(g.gold - amount);
    ui_refresh_panels();
    return 1;
}

/** The hero gets gold, at most up to 600,000,000. A negative amount takes it away without asking whether there is enough. @addr 1E5F:7633 */
export function gold_add(amount: s16): void {
    const gold = s32(g.gold + amount);
    g.gold = u32(gold > MOST_GOLD ? MOST_GOLD : gold);
    ui_refresh_panels();
}

// The functions above take 16 bits. Where a price can be higher, the original compares and subtracts itself:
/** Is there that much gold? */
export const has_gold = (price: s32): boolean => price <= s32(g.gold);
/** Takes gold away, without looking whether there is enough. The panels stay as they are. */
export function take_gold(price: s32): void {
    g.gold = u32(g.gold - price);
}
/** The hero gets gold, at most up to 600,000,000. The panels stay as they are. */
export function receive_gold(amount: s32): void {
    g.gold = u32(Math.min(s32(g.gold + amount), MOST_GOLD));
}
