// Which item of a menu the cursor is on, for a screen reader (decomp repo, docs/port/architecture.md 12.4 P8). Read-only, like
// text_trace.ts. All menus, grids of buttons and lists of the game go through the cursor functions in main_exe/ui/picker.ts, so they are
// all reported from there. Only their labels need help: see `itemLabels`.
import type { s16, u16 } from "../x86/int.ts";
import { ds } from "./mem.ts";
import { plainText, textOrigin, type TextShown, type TextSource } from "./text_trace.ts";

export interface ItemLabel {
    readonly text: string;
    /** Undefined: the label is part of a picture, or the player typed it, or it is a row of a list. */
    readonly source: TextSource | undefined;
    /** Only for a row of a list: the texts it was put together from, each with its source, e.g. a ship's name and its number of sailors. */
    readonly parts?: readonly TextShown[];
}

/** The cursor is on an item. x, y, w, h: the item in pixels of the whole 640 x 480 picture. */
export interface Focus {
    /** 0 = the first of `count`. In a list window both count the whole list, also what doesn't fit into the window. */
    readonly item: s16;
    readonly count: s16;
    /** False: it's shown in grey and can't be chosen. */
    readonly enabled: boolean;
    /** Undefined: nobody said. Then the texts that were shown in this area may tell (textShown). */
    readonly label: ItemLabel | undefined;
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
}
/** Undefined: the menu is over. */
export type FocusListener = (focus: Focus | undefined) => void;

/**
 * Called whenever the cursor has been drawn on an item, also if that's the same as before. While it's undefined, nothing is looked up.
 * @unsaved listeners don't belong to the game
 */
export let focusChanged: FocusListener | undefined;

/** Listen to the cursor, or stop listening with undefined. */
export function setFocusChanged(listener: FocusListener | undefined): void {
    focusChanged = listener;
}

/** What a list window shows: which part of the list, and what its rows say. */
export interface ShownRows {
    /** The first row in the window is this entry of the list. */
    readonly first: s16;
    /** Number of entries in the whole list. */
    readonly total: s16;
    /** What was written in each row, as far as someone listened. */
    readonly rows: readonly (readonly TextShown[])[];
}

/**
 * What the items of a menu are called:
 * - `texts`: address of the list of their texts, as the menu functions get it
 * - `names`: in English, for items that are only pictures
 * - `list`: the rows of a list window, which keeps it up to date by itself
 */
export type ItemLabels = { readonly texts: u16 } | { readonly names: readonly string[] } | { readonly list: ShownRows };

/** A row as one text, with single spaces. */
function rowLabel(parts: readonly TextShown[] | undefined): ItemLabel | undefined {
    const text = parts?.map((part) => part.text).join("").replace(/\s+/g, " ").trim();
    return text ? { text, source: undefined, parts } : undefined;
}

/** The labels of the current menu. A function that runs a picker says them once, whether someone listens or not. */
class LabelScope {
    #stack: ItemLabels[] = [];

    /** The items have these labels while `run` runs. */
    public during<T>(labels: ItemLabels, run: () => T): T {
        this.#stack.push(labels);
        try {
            return run();
        } finally {
            this.#stack.pop();
        }
    }

    public of(item: s16): ItemLabel | undefined {
        const labels = this.#stack.at(-1);
        if (!labels) {
            return undefined;
        }
        if ("texts" in labels) {
            const p = ds.rd16(labels.texts + 2 * item);
            return { text: plainText(p).trim(), source: textOrigin(p).source };
        }
        if ("list" in labels) {
            return rowLabel(labels.list.rows[item]);
        }
        const text = labels.names[item];
        return text === undefined ? undefined : { text, source: undefined };
    }

    /** What the current list window shows. Undefined: the current menu is no list. */
    public get list(): ShownRows | undefined {
        const labels = this.#stack.at(-1);
        return labels && "list" in labels ? labels.list : undefined;
    }
    /** The current list window has been drawn anew. */
    public set list(list: ShownRows) {
        if (this.list) {
            this.#stack[this.#stack.length - 1] = { list };
        }
    }

    public save(): ItemLabels[] {
        return [...this.#stack];
    }
    public restore(stack: readonly ItemLabels[]): void {
        this.#stack = [...stack];
    }
}

export const itemLabels = new LabelScope();
