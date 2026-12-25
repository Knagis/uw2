// Option `wheel_position`: the hero can wear a quadrant, a sextant or a theodolite, if he knows Celestial Navigation himself. Which one he wears is
// kept in the save where the DOS game never looks: an instrument with the worn bit of item_t could only be taken off there by putting on a weapon or an armour, and
// couldn't be sold until then (decomp repo, docs/port/part3d.md).
import { g } from "../../gen/globals.ts";
import type { ItemId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE } from "../../gen/limits.ts";
import { u32, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { navigator_knows } from "./crew.ts";
import { item_ptr } from "./tables.ts";

/** item_t.kind: the lower four bits; a quadrant, a sextant or a theodolite. */
const KIND = 0x0F, INSTRUMENT = 7;
/** person_t.skills */
const CELESTIAL_NAVIGATION = 0x10;

/** Is this item one that can be worn as the instrument? The hero must know how to use it, too. */
export const is_instrument = (item: ItemId): boolean => (item_ptr(item).kind & KIND) === INSTRUMENT;
export const hero_knows_instruments = (): boolean => (g.hero.skills & CELESTIAL_NAVIGATION) !== 0;

/**
 * Option `wheel_position`: the instrument that the hero wears, if it is in his bag. Undefined: none, or the option is off. It is the lowest byte of snr_state_t.spare
 * of the shared story; 0 is a dagger, so it means none.
 */
export function worn_instrument(): ItemId | undefined {
    if (!opt.wheel_position) {
        return undefined;
    }
    const item = u8(g.snr_shared.spare);
    if ((item_ptr(item).kind & KIND) !== INSTRUMENT) {
        return undefined;
    }
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        if (g.inventory(i) === item) {
            return item;
        }
    }
    return undefined;
}

/**
 * Can the fleet's place be measured: is there an instrument in the bag, and does the hero or his chief navigator know Celestial Navigation? The instrument needn't be worn. For Item > Use
 * any mate will do (item_use_instrument).
 */
export function can_measure_position(): boolean {
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const item = g.inventory(i);
        if (item !== ID_NONE && (item_ptr(item).kind & KIND) === INSTRUMENT) {
            return navigator_knows(CELESTIAL_NAVIGATION);
        }
    }
    return false;
}

/** The hero wears this instrument from now on, or none (ID_NONE). */
export function wear_instrument(item: ItemId): void {
    g.snr_shared.spare = u32(item === ID_NONE ? 0 : item);
}
