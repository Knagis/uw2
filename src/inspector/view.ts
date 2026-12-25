// What a view of the diagnostics panel is. A new one for a later part of the game, e.g. the sea: write a class like those in views/ and add it to
// the list in inspector.ts. Nothing else has to change, as long as the game's memory and the Report have what it shows.
import type { Report } from "../game/shared/report.ts";
import type { Area } from "./drawn.ts";

export interface View {
    /** On its button. */
    readonly title: string;
    /** Builds its part of the page. Called once, when the view is opened for the first time. */
    build(place: HTMLElement): void;
    /** Shows how everything is now. Called four times a second while the view is open, and with every step while the game stands still. */
    refresh(): void;
    /** News from the game, 60 times a second, also while another view is open. */
    receive?(report: Report): void;
    /** What happened after this timer interrupt is no longer true: the game has gone back there, or another one has begun (-1). */
    forget?(after: number): void;
    /** Another view was opened, or the panel was closed. */
    leave?(): void;
}

/** What the panel does for its views. */
export interface Tools {
    /** The last news. */
    readonly report: Report | undefined;
    /** The pixel of the picture that the mouse is on. */
    readonly mouse: { readonly x: number; readonly y: number } | undefined;
    /** Shows where this is on the picture. Undefined: no longer. */
    mark(area: Area | undefined): void;
    /** These channels of the sound driver (0 to 5) are not to be heard. */
    mute(channels: readonly number[]): void;
    /** Milliseconds between the last pictures of the browser, the newest last. */
    readonly frames: readonly number[];
    /** Opens the memory at this address of DGROUP. */
    showMemory(address: number): void;
}

/** A new element with these properties and contents. */
export function make<K extends keyof HTMLElementTagNameMap>(
    tag: K, properties: Partial<HTMLElementTagNameMap[K]> = {}, ...contents: readonly (Node | string)[]
): HTMLElementTagNameMap[K] {
    const made = Object.assign(document.createElement(tag), properties);
    made.append(...contents);
    return made;
}

/** Changes a text only if it's different: the browser then has nothing to do, and what the user has selected stays so. */
export function setText(element: Element, text: string): void {
    if (element.textContent !== text) {
        element.textContent = text;
    }
}

/**
 * Brings the rows of a table to these texts and reuses the old rows. `change`: called for every row, for a class, a title and the like.
 */
export function setRows(body: HTMLTableSectionElement, rows: readonly (readonly string[])[], change?: (row: HTMLTableRowElement, i: number) => void): void {
    while (body.rows.length > rows.length) {
        body.deleteRow(-1);
    }
    rows.forEach((texts, i) => {
        const row = body.rows[i] ?? body.insertRow();
        while (row.cells.length > texts.length) {
            row.deleteCell(-1);
        }
        texts.forEach((text, column) => setText(row.cells[column] ?? row.insertCell(), text));
        change?.(row, i);
    });
}

/** A table with these headings, ready for setRows. */
export function makeTable(place: HTMLElement, headings: readonly string[], className = ""): HTMLTableSectionElement {
    const body = make("tbody");
    const head = headings.length > 0 ? [make("thead", {}, make("tr", {}, ...headings.map((text) => make("th", {}, text))))] : [];
    place.append(make("table", { className }, ...head, body));
    return body;
}

const IRQ0_PER_SECOND = 291.304;
/** Timer interrupts as seconds: "12.34". */
export const seconds = (irq0: number): string => (irq0 / IRQ0_PER_SECOND).toFixed(2);
