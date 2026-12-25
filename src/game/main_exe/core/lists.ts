// Filling g.list_result, the one list that the whole game shares: builders write the entries from 0 on and return how many, and a list window
// (ui/list.ts) shows them. Nothing clears it, so entries of older lists stay behind the new ones.
import { g } from "../../gen/globals.ts";
import type { ItemId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE } from "../../gen/limits.ts";
import { ds } from "../../machine/mem.ts";
import { type s16, type u16, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { item_ptr } from "./tables.ts";

/** Puts these entries into g.list_result and returns how many, e.g. for `choose_from_list(List.port, fill_list(ports))`. */
export function fill_list(entries: Iterable<s16>): u16 {
    let count: u16 = 0;
    for (const entry of entries) {
        g.set_list_result(count++, entry);
    }
    return count;
}

/** Lists the items that the hero carries, as item IDs; returns how many. @addr 0FC4:335C */
export function inventory_count_items(): u16 {
    const items: s16[] = [];
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const item = g.inventory(i);
        if (item !== ID_NONE) {
            items.push(item);
        }
    }
    return fill_list(items);
}

/** The first place in the inventory with this item, or with nothing for ID_NONE. -1: there is none. */
export function find_in_inventory(item: ItemId): s16 {
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        if (g.inventory(i) === item) {
            return i;
        }
    }
    return -1;
}

/** An item's name in capital letters. */
function capital_name(item: ItemId): string {
    let name = "";
    for (let at = item_ptr(item).name, c = ds.rd8(at); c !== 0; c = ds.rd8(++at)) {
        name += String.fromCharCode(c >= 0x61 && c <= 0x7A ? c & ~0x20 : c);
    }
    return name;
}

/**
 * Option `items_sorted`: the first `count` entries of g.list_result, items of the hero, in alphabetical order of their names, without regard to capital letters; the same item twice
 * keeps its place. Returns `count`, so that it can stand around the builder of a list that shows them: `items_by_name(inventory_count_items())`.
 */
export function items_by_name(count: u16): u16 {
    if (!opt.items_sorted) {
        return count;
    }
    const items: { item: s16; name: string }[] = [];
    for (let i: u16 = 0; i < count; i++) {
        items.push({ item: g.list_result(i), name: capital_name(u8(g.list_result(i))) });
    }
    items.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    return fill_list(items.map(({ item }) => item));
}
