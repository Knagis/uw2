// The documents that a ruler gives the hero, and where they go: among his items.
import { g } from "../../gen/globals.ts";
import type { ItemId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE } from "../../gen/limits.ts";
import type { u16 } from "../../x86/int.ts";

/** The first one of each kind is that of nation 0, Portugal. */
export const LETTERS_OF_MARQUE: ItemId = 29, TAX_FREE_PERMITS: ItemId = 35;

/** The original takes the last free place, not the first one. Undefined: there is none. */
export function last_free_place(): u16 | undefined {
    for (let i = INVENTORY_SIZE - 1; i >= 0; i--) {
        if (g.inventory(i) === ID_NONE) {
            return i;
        }
    }
    return undefined;
}
