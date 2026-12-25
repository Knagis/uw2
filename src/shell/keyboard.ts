// The player's keyboard while the game is on the screen: which keys go to the game, which are for the page, and which stay with the
// browser.
import { Arrow, arrowsAmong } from "../game/shared/arrows.ts";
import type { u16, u8 } from "../game/x86/int.ts";
import { keyWord } from "./keys.ts";

/** A key for the game, as the browser reported it. */
export interface Pressed {
    readonly word: u16;
    /** The browser sends it again, because it is held. */
    readonly repeat: boolean;
    /** When the key was pressed, and when we heard of it, in milliseconds of performance.now(). */
    readonly at: number;
    readonly heard: number;
}

export interface KeyboardUser {
    /** Do keys go to the game now? Otherwise there is a message on the screen. */
    readonly playing: () => boolean;
    readonly press: (key: Pressed) => void;
    /** The player holds another direction than before, or none. */
    readonly directionChanged: () => void;
    /** Does Shift with this key (KeyboardEvent.code) look around now (option `look_around`)? */
    readonly looksWith: (code: string) => boolean;
    /** Enter, while there is a message. */
    readonly confirm: () => void;
    /** Esc or an arrow (KeyboardEvent.code) while there is a message. False: the message has nothing for it. */
    readonly answer: (code: string) => boolean;
    readonly toggleFullScreen: () => void;
    readonly togglePanel: () => void;
    readonly toggleInspector: () => void;
    readonly toggleTimings: () => void;
}

/** Held: the game runs fast. */
const FAST_FORWARD = "Tab";
/** Keys that look around with Shift, by their place on the keyboard: the arrows, and W A S D (Z Q S D on a French keyboard). */
export const LOOK_KEYS: Readonly<Record<string, u8>> = {
    ArrowUp: Arrow.up, ArrowRight: Arrow.right, ArrowDown: Arrow.down, ArrowLeft: Arrow.left, KeyW: Arrow.up, KeyD: Arrow.right, KeyS: Arrow.down, KeyA: Arrow.left,
};

/** Keys for the buttons and switches of a message, besides Enter: Esc, and the arrows that choose one. */
const ANSWERS: readonly string[] = ["Escape", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"];

/** Keys that open and close something on the page. */
const TOGGLES: Readonly<Record<string, "togglePanel" | "toggleInspector" | "toggleTimings">> = { F7: "toggleTimings", F8: "toggleInspector", F9: "togglePanel" };
/** The keys of the page itself, as controls.ts says them. */
export const PAGE_KEYS: readonly string[] = [FAST_FORWARD, ...Object.keys(TOGGLES), "Alt+Enter"];

export class Keyboard {
    readonly #user: KeyboardUser;
    /**
     * The keys that went down while the game was listening, by `code`, the last one at the end; with their words for the game. The browser repeats a held
     * key, and the game gets only those.
     */
    readonly #down = new Map<string, u16>();
    /** When the keys in #down were pressed, by `code`: performance.now(). */
    readonly #since = new Map<string, number>();
    /** The keys that look around (LOOK_KEYS) and are held, by `code`, with their arrows. */
    readonly #looks = new Map<string, u8>();

    public constructor(user: KeyboardUser) {
        this.#user = user;
        addEventListener("keydown", (e) => {
            if (this.#take(e)) {
                e.preventDefault();
            }
        });
        addEventListener("keyup", (e) => {
            this.#looks.delete(e.code);
            this.#since.delete(e.code);
            if (this.#down.delete(e.code)) {
                user.directionChanged();
            }
        });
        addEventListener("blur", () => { // another window gets the keyup
            this.#down.clear();
            this.#since.clear();
            this.#looks.clear();
        });
    }

    /** Is the key for it held? */
    public get fastForward(): boolean {
        return this.#down.has(FAST_FORWARD);
    }

    /** The keys for the game that are held, the one pressed last at the end. */
    public get held(): u16[] {
        return [...this.#down.values()];
    }

    /** When the newest of the held keys for the game that `is` accepts was pressed: performance.now(). Undefined: none is held. */
    public pressedAt(is: (word: u16) => boolean): number | undefined {
        let at: number | undefined;
        for (const [code, word] of this.#down) { // in the order in which they were pressed
            if (is(word)) {
                at = this.#since.get(code);
            }
        }
        return at;
    }

    /** The arrows of the keys that look around and are held; of two that contradict each other the last one. */
    public get lookArrows(): u8 {
        let arrows: u8 = 0;
        for (const arrow of this.#looks.values()) {
            arrows = (arrows & ~(arrow & (Arrow.up | Arrow.down) ? Arrow.up | Arrow.down : Arrow.left | Arrow.right)) | arrow;
        }
        return arrows;
    }

    /** The arrow keys that are held (shared/arrows.ts). */
    public get arrows(): u8 {
        return arrowsAmong(this.#down.values());
    }

    /** False: the key is for the browser. */
    #take(e: KeyboardEvent): boolean {
        if (e.ctrlKey || e.metaKey) {
            return false;
        }
        if (e.altKey) {
            if (e.code === "Enter" && !e.repeat) {
                this.#user.toggleFullScreen();
            }
            return e.code === "Enter";
        }
        const toggle = TOGGLES[e.code];
        if (toggle) {
            if (!e.repeat) {
                this.#user[toggle]();
            }
            return true;
        }
        const control = controlAt(e.target);
        if (!this.#user.playing()) {
            const inMessage = !control || control.closest("[role=dialog]") !== null;
            if (ANSWERS.includes(e.code) && !e.repeat && inMessage && this.#user.answer(e.code)) {
                return true;
            }
            const confirms = e.key === "Enter" && !e.repeat && inMessage;
            if (confirms) {
                this.#user.confirm();
            }
            return confirms;
        }
        if (control) {
            if (e.code === "Escape") {
                control.blur(); // back to the game
            }
            return e.code === "Escape";
        }
        const look = LOOK_KEYS[e.code];
        if (look !== undefined && e.shiftKey && (this.#looks.has(e.code) || this.#user.looksWith(e.code))) {
            this.#looks.set(e.code, look);
            return true;
        }
        if (e.code === FAST_FORWARD) {
            if (!e.shiftKey && !e.repeat) {
                this.#down.set(e.code, 0);
            }
            return !e.shiftKey; // Shift+Tab goes to the buttons of the page
        }
        const word = keyWord(e);
        if (word === undefined) {
            return false;
        }
        if (!e.repeat) {
            this.#down.delete(e.code); // to the end, if its keyup got lost
            this.#down.set(e.code, word);
            this.#since.set(e.code, performance.now());
        }
        if (this.#down.has(e.code)) {
            this.#user.press({ word, repeat: e.repeat, at: e.timeStamp, heard: performance.now() });
            this.#user.directionChanged();
        }
        return true;
    }
}

/** The button or slider of the page that the player is using, if any. */
function controlAt(target: EventTarget | null): HTMLElement | null {
    return target instanceof HTMLElement ? target.closest<HTMLElement>("button, input, select, summary") : null;
}
