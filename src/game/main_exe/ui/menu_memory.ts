// Option `menus_remember`: a menu or a list to which the player comes back has the cursor on what he chose there last (decomp repo, docs/port/conveniences.md). The original
// begins at the first item each time. What a menu remembers depends on the way to it: the menus that have led there, and what was chosen in each; so a menu that another item leads to begins
// at the top. All is forgotten in the street, at sea and at the menu of a turn in a battle, which are the only places where a snapshot is taken: nothing of it needs to be saved.
import type { s16, u8 } from "../../x86/int.ts";

/** Where the cursor of a menu was, and for a list how far it was scrolled. */
export interface MenuPlace {
    readonly cursor: s16;
    /** The list's first row in the window. */
    readonly first?: s16;
}

/** A menu that is shown now: what to give chose(). */
export interface Recalled {
    readonly menu: string;
    readonly key: string;
    /** Where its cursor was the last time on the same way. */
    readonly place: MenuPlace | undefined;
}

class MenuMemory {
    /** The menus that have led to the one that is shown now, since forget(), and what was chosen in each. */
    #way: { readonly menu: string; readonly item: number }[] = [];
    /** The last choice in each menu, by the way to it. */
    readonly #chosen = new Map<string, MenuPlace>();

    /** Back in the street, at sea, or at the menu of a turn in a battle. */
    public forget(): void {
        this.#way = [];
        this.#chosen.clear();
    }

    /** The menu that `menu` describes is shown. If it has been shown on the way to here, the player has come back to it, and the menus after it are left. */
    public recall(menu: string): Recalled {
        const back = this.#way.findIndex((step) => step.menu === menu);
        if (back >= 0) {
            this.#way.length = back;
        }
        const key = [...this.#way.map((step) => `${step.menu}\n${step.item}`), menu].join("\n\n");
        return { menu, key, place: this.#chosen.get(key) };
    }

    /** The player has chosen in that menu: the cursor is there, and for a list it was scrolled so far. Esc is no choice. */
    public chose({ menu, key }: Recalled, place: MenuPlace): void {
        this.#chosen.set(key, place);
        this.#way.push({ menu, item: place.cursor + (place.first ?? 0) });
    }
}

/** @unsaved forgotten where a snapshot can be taken: town_loop, calendar_day_loop at sea and battle_player_turn_menu */
export const menu_memory = new MenuMemory();

/**
 * The list of saved games is the same in Save and Load, also the Load of the title menu: they share one place, the slot of the game that was saved or loaded last. It is
 * there in the street, too, so it is kept in snapshots.
 */
class SlotMemory {
    #slot: u8 | undefined;

    /** The slot chosen last; undefined: none yet. */
    public get slot(): u8 | undefined {
        return this.#slot;
    }
    public set slot(slot: u8 | undefined) {
        this.#slot = slot;
    }

    public save(): { readonly slot?: u8 } {
        return this.#slot === undefined ? {} : { slot: this.#slot };
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: { readonly slot?: u8 } | undefined): void {
        this.#slot = state?.slot;
    }
}

export const slot_memory = new SlotMemory();
