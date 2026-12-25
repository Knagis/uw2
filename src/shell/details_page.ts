// The exact rules of an option in the panel, in place of the settings: opened by the link "Details" under its text, and left by Back or Esc for where the player was.
import { OPTION_TEXTS, type OptionId } from "../game/main_exe/options.ts";
import { type Block, DETAILS } from "./details.ts";
import { element } from "./page.ts";

export class DetailsPage {
    readonly #page = element("details");
    readonly #settings = element("settings");
    /** What scrolls. */
    readonly #panel: HTMLElement;
    #from: { readonly link: HTMLElement; readonly scrolled: number } | undefined;

    public constructor(panel: HTMLElement) {
        this.#panel = panel;
        element("details-back").onclick = () => this.close(true);
        this.#page.addEventListener("keydown", (e) => {
            if (e.code === "Escape" && !e.ctrlKey && !e.altKey && !e.metaKey) {
                e.preventDefault();
                e.stopPropagation(); // else keyboard.ts goes back to the game
                this.close(true);
            }
        });
    }

    /** The link that opens them, for an option that has some. */
    public linkFor(id: OptionId): HTMLElement | undefined {
        const details = DETAILS[id];
        if (!details) {
            return undefined;
        }
        const link = document.createElement("button");
        link.type = "button";
        link.className = "link";
        link.textContent = "Details";
        link.ariaLabel = `Details: ${OPTION_TEXTS[id].title}`;
        link.onclick = () => this.#open(link, OPTION_TEXTS[id].title, details);
        return link;
    }

    #open(link: HTMLElement, title: string, details: readonly Block[]): void {
        this.#from = { link, scrolled: this.#panel.scrollTop };
        element("details-title").textContent = title;
        element("details-text").replaceChildren(...details.map(shown));
        this.#show(true);
        this.#panel.scrollTop = 0;
        element("details-back").focus({ preventScroll: true });
    }

    /** To the settings, if they aren't there. `back`: to the place where the player was. */
    public close(back: boolean): void {
        const from = this.#from;
        this.#from = undefined;
        if (!from) {
            return;
        }
        this.#show(false);
        if (back) {
            this.#panel.scrollTop = from.scrolled;
            from.link.focus({ preventScroll: true });
        }
    }

    #show(details: boolean): void {
        this.#page.hidden = !details;
        this.#settings.hidden = details;
    }
}

function shown(block: Block): HTMLElement {
    if (typeof block === "string") {
        return withText("p", block);
    }
    if ("head" in block) {
        const table = document.createElement("table");
        table.createTHead().insertRow().append(...block.head.map((text) => withText("th", text)));
        const body = table.createTBody();
        for (const row of block.rows) {
            body.insertRow().append(...row.map((text) => withText("td", text)));
        }
        return table;
    }
    const list = document.createElement("ul");
    list.append(...block.map((text) => withText("li", text)));
    return list;
}

function withText(tag: string, text: string): HTMLElement {
    const made = document.createElement(tag);
    made.textContent = text;
    return made;
}
