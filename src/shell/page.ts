// The parts of index.html that the code uses, and the box in the middle of the picture with messages for the player.
import type { GameEnd } from "../game/shared/messages.ts";

export function element<T extends HTMLElement = HTMLElement>(id: string): T {
    const found = document.getElementById(id);
    if (!found) {
        throw new Error(`index.html has no element "${id}"`);
    }
    return found as T;
}

export interface Message {
    readonly title: string;
    /** A picture in place of the title. */
    readonly logo?: HTMLElement | undefined;
    /** Something with switches, above the lines. */
    readonly content?: HTMLElement;
    /** One paragraph each. */
    readonly lines: readonly string[];
    /** For someone who wants to repair it. */
    readonly details?: string;
    /** Enter presses it, unless Tab, an arrow key or the gamepad's cross has chosen another one, or a switch. */
    readonly button?: Choice;
    /** A second one. */
    readonly otherButton?: Choice;
    /** A third one, right of them. */
    readonly thirdButton?: Choice;
    /** The second button stands left of the first one: Yes and No, with No for Enter. */
    readonly otherFirst?: boolean;
    /** More switches below these buttons, and a button below them; then Enter presses that one. */
    readonly more?: { readonly content: HTMLElement; readonly button: Choice };
    /** What Esc (the gamepad's B) does. Without it, nothing. */
    readonly escape?: () => void;
}

interface Choice {
    readonly text: string;
    readonly click: () => void;
}

export class MessageBox {
    readonly #box = element("message");
    readonly #button = element<HTMLButtonElement>("message-button");
    readonly #otherButton = element<HTMLButtonElement>("message-other-button");
    readonly #thirdButton = element<HTMLButtonElement>("message-third-button");
    readonly #content = element("message-content");
    readonly #more = element("message-more");
    readonly #moreButton = element<HTMLButtonElement>("message-more-button");
    #current: Message | undefined;

    public get isOpen(): boolean {
        return !this.#box.hidden;
    }

    /** The message that is open. */
    public get current(): Message | undefined {
        return this.#current;
    }

    public show(message: Message): void {
        const { title, logo, content, lines, details, button, otherButton, thirdButton, more } = this.#current = message;
        element("message-title").replaceChildren(logo ?? title);
        this.#content.replaceChildren(...(content ? [content] : []));
        element("message-lines").replaceChildren(...lines.map((line) => {
            const paragraph = document.createElement("p");
            paragraph.textContent = line;
            return paragraph;
        }));
        const forRepair = element("message-details");
        forRepair.textContent = details ?? "";
        forRepair.hidden = !details;
        this.#more.replaceChildren(...(more ? [more.content] : []));
        for (const [shown, choice] of [[this.#button, button], [this.#otherButton, otherButton], [this.#thirdButton, thirdButton], [this.#moreButton, more?.button]] as const) {
            shown.hidden = !choice;
            shown.textContent = choice?.text ?? "";
            shown.onclick = choice ? () => choice.click() : null; // without the event
        }
        this.#thirdButton.before(...this.#inOrder().filter((shown) => shown !== this.#thirdButton));
        this.#box.classList.toggle("choice", this.#shown().length > 1);
        this.#box.hidden = false;
        this.#first.focus(); // Enter presses it
    }

    /** The button for Enter, as long as nothing else is chosen. */
    get #first(): HTMLButtonElement {
        return this.#moreButton.hidden ? this.#button : this.#moreButton;
    }

    public hide(): void {
        this.#box.hidden = true;
        this.#current = undefined;
    }

    /** Presses the button or the switch that is chosen (has the focus), or else the one for Enter, if there is one. */
    public confirm(): void {
        const chosen = this.#lines().flat().find((one) => one === document.activeElement) ?? this.#first;
        if (this.isOpen && !chosen.hidden) {
            chosen.click();
        }
    }

    /** Esc: what the message does then. False: it does nothing, or there is no message. */
    public escape(): boolean {
        const escape = this.isOpen ? this.#current?.escape : undefined;
        escape?.();
        return escape !== undefined;
    }

    /** Left (-1) or Right (1): chooses the next button on that side, if there is one. */
    public choose(side: -1 | 1): void {
        const shown = this.#shown();
        if (this.isOpen && shown.length > 1) {
            const now = shown.findIndex((one) => one === document.activeElement);
            shown[(now < 0 ? shown.indexOf(this.#button) : now) + side]?.focus();
        }
    }

    /** Up (-1) or Down (1): chooses the next switch in that direction, or the buttons. False: the message has no switches. */
    public step(by: -1 | 1): boolean {
        const lines = this.isOpen ? this.#lines() : [];
        if (lines.length < 2) {
            return false;
        }
        const at = (chosen: Element | null): number => lines.findIndex((line) => line.some((one) => one === chosen));
        const now = at(document.activeElement), next = lines[(now < 0 ? at(this.#first) : now) + by];
        (next?.find((one) => one === this.#button) ?? next?.[0])?.focus();
        return true;
    }

    /** What can be chosen, from top to bottom: each switch is a line of its own, and the buttons beside each other are one. */
    #lines(): readonly (readonly HTMLElement[])[] {
        const switches = (place: HTMLElement): HTMLElement[][] => [...place.querySelectorAll<HTMLElement>("input")].map((one) => [one]);
        return [...switches(this.#content), [...this.#shown()], ...switches(this.#more), ...(this.#moreButton.hidden ? [] : [[this.#moreButton]])].filter((line) => line.length > 0);
    }

    /** The buttons from left to right. */
    #inOrder(): readonly HTMLButtonElement[] {
        return this.#current?.otherFirst ? [this.#otherButton, this.#button, this.#thirdButton] : [this.#button, this.#otherButton, this.#thirdButton];
    }

    #shown(): readonly HTMLButtonElement[] {
        return this.#inOrder().filter((one) => !one.hidden);
    }
}

/** What the player reads when the game has ended. */
export function describeEnd(end: GameEnd): Pick<Message, "title" | "lines" | "details"> {
    switch (end.why) {
        case "exit":
            return end.code === 0
                ? { title: "The game has ended", lines: ["You have left the game."] }
                : { title: "The game has ended", lines: [`The program ended with the code ${end.code}.`] };
        case "fatal":
            return { title: "The game can't go on", lines: [`It says: ${end.message}`] };
        case "not ported":
            return {
                title: "This is as far as the port goes",
                lines: ["The next part of the game isn't ported yet.", `(${end.message})`],
            };
        case "other build":
            return {
                title: "The page has been updated",
                lines: ["A new version of the port has come to the server since this page was loaded, and the game can't start with parts of both. Load the page again."],
            };
        case "not loaded":
            return {
                title: "The game's program could not be loaded",
                lines: ["Perhaps a new version of the port has come to the server since this page was loaded, or the server can't be reached. Load the page again."],
            };
        case "error":
            return {
                title: "The game has stopped because of a fault",
                lines: [`${end.message}.`, "The browser's console (F12) has more, for a report."],
                details: end.stack,
            };
    }
}
