// What the bot's game has in place of a player and a PC. The game's own code runs as it is; when it wants something from the player it comes to a question, the bot's script answers it, and the
// answer becomes keys. FastDevice: a PC on which time costs nothing, and the key is there as soon as the game looks for one. SlowDevice: the port's live game, with its real clock, sound driver and
// pictures, and somebody who takes his time to press the same keys; for making the start and for checks.
import { g } from "../../src/game/gen/globals.ts";
import { type Device, Io, type MouseAnswer } from "../../src/game/machine/host.ts";
import { type Focus, itemLabels, setFocusChanged } from "../../src/game/machine/menu_trace.ts";
import type { LiveHost } from "../../src/game/machine/live_host.ts";
import { ds, ram } from "../../src/game/machine/mem.ts";
import { type ResumePoint, setResumable } from "../../src/game/main_exe/core/resume.ts";
import { textOrigin } from "../../src/game/machine/text_trace.ts";
import type { u16, u32, u8 } from "../../src/game/x86/int.ts";
import type { Player } from "../../test/live-player.ts";

/** What the game waits for. */
export type Question =
    /** The hero stands in the street; the next key is a step. */
    | { readonly kind: "street" }
    /** The next step of the time at sea begins, 20 minutes. */
    | { readonly kind: "sea" }
    /**
     * A menu, a list, a grid of buttons or YES / NO, with the cursor on an item. `menu`: its number in MENU.DAT; `list`: the kind of the list (ui/list.ts, List); `yes_no`: the question; none of
     * them: another grid.
     */
    | { readonly kind: "menu"; readonly menu?: number; readonly list?: number; readonly yes_no?: true; readonly focus: Focus }
    /** The number pad, or something else that waits for a key without saying so. */
    | { readonly kind: "number" }
    /** The keyboard for a name. */
    | { readonly kind: "name" };

/** What the script does about it. */
export type Answer =
    /** Nothing: the time goes on. For the street and the sea. */
    | undefined
    /** This key: scan code << 8 | ASCII. */
    | { readonly key: u16 }
    /** The cursor goes to this item, and Enter. `columns`: of a grid; those of a menu, a list and YES / NO are known. */
    | { readonly item: number; readonly columns?: number }
    /** This number, or this name, and Enter. */
    | { readonly number: number }
    | { readonly name: string };

export const Keys = { up: 0x4800, down: 0x5000, left: 0x4B00, right: 0x4D00, enter: 0x1C0D, esc: 0x011B, f1: 0x3B00, f2: 0x3C00, f3: 0x3D00, f4: 0x3E00 } as const;
const DIGITS = [0x0B30, 0x0231, 0x0332, 0x0433, 0x0534, 0x0635, 0x0736, 0x0837, 0x0938, 0x0A39] as const;

/** timer_wait_or_key of ui_wait_key_caret, the blinking arrow under a text: nothing else waits so long and can be ended by a key. */
const BLINK_TICKS = 24;
/**
 * A key comes at the so-many-th look at the keyboard since something else has happened: the looks before only throw old keys away, and a new one would be lost there. In a menu each look takes a
 * random number. BARE: the game waits for a key, but it's no menu; then it is the number pad.
 */
const LOOKS_IN_MENU = 4, BARE_LOOKS = 30;
/** So many looks without an end: the script doesn't understand something. */
const ENDLESS = 20_000;

/** Called in the street before each look for a key, at sea before each step of 20 minutes, in a battle before each menu of the flagship, and whenever the cursor of a menu is drawn. */
export type EachStep = (from: ResumePoint | "menu") => void;

/** The game waits for something that the script can't give it. */
export class Stuck extends Error {}

/** See Question.menu, list, yes_no. */
function question_of(focus: Focus): Question {
    const labels = itemLabels.save().at(-1);
    if (labels && "list" in labels) {
        return { kind: "menu", list: g.list_type, focus };
    }
    if (labels && "names" in labels) {
        const [first] = labels.names, count = labels.names.length;
        if (first === "Yes" && count === 2) {
            return { kind: "menu", yes_no: true, focus };
        }
        if (first === "Esc" && count > 60) {
            return { kind: "name" };
        }
    }
    const source = labels && "texts" in labels ? textOrigin(ds.rd16(labels.texts)).source : undefined;
    return { kind: "menu", focus, ...(source?.kind === "menu" && { menu: source.menu }) };
}

/** Hears what the game waits for, asks the script, and says which key comes next. */
class Answerer {
    /** Asked for each question; returns the answer. */
    readonly #ask: (question: Question) => Answer;
    /** What the game waits for now; undefined: nothing that a key could answer. */
    #question: Question | "text" | undefined;
    /** Looks at the keyboard since something else happened. */
    #looks = 0;

    public constructor(ask: (question: Question) => Answer, each_step?: EachStep) {
        this.#ask = ask;
        setFocusChanged((focus) => {
            if (focus) {
                each_step?.("menu");
            }
            this.#looks = 0;
            this.#question = focus && question_of(focus);
            if (!focus) {
                this.#last_key = undefined;
            }
        });
        setResumable((from) => {
            each_step?.(from);
            if (from !== "battle") { // there the menu follows
                this.#looks = 0;
                this.#question = { kind: from === "sea" ? "sea" : "street" };
            }
        });
    }

    /** The game asks the sound driver, which has the countdown: so it doesn't only wait for a key. */
    public sound(ax: u16, ticks: u16): void {
        this.#looks = 0;
        if (ax === SET_TIMER && ticks === BLINK_TICKS && this.#question === undefined) {
            this.#question = "text";
        }
    }

    /** The game has got a key: what it asked before is answered. */
    public key_taken(): void {
        this.#question = undefined;
        this.#looks = 0;
    }

    /** The game looks for a key: the one that the script wants to press now, or 0. */
    public next_key(): u16 {
        const question = this.#question;
        if (typeof question === "object" && (question.kind === "menu" || question.kind === "name") && ++this.#looks < LOOKS_IN_MENU) {
            return 0;
        }
        this.#question = undefined;
        if (question === "text") {
            return Keys.enter;
        }
        if (question === undefined) {
            if (++this.#looks < BARE_LOOKS) {
                return 0;
            }
            if (this.#looks > ENDLESS) {
                throw new Stuck("the game waits for a key, and the script has none");
            }
            return this.#looks % BARE_LOOKS === 0 ? this.#key_of({ kind: "number" }) : 0;
        }
        this.#looks = 0;
        if (question.kind === "menu") {
            return this.#key_in_menu(question);
        }
        if (question.kind === "name") {
            return this.#key_of(question);
        }
        const answer = this.#ask(question);
        return answer && "key" in answer ? answer.key : 0;
    }

    // ------------------------------------------------------------ menus
    /** Where the cursor is to go, and the key to press there. */
    #target: { readonly item: number; readonly columns: number } | undefined;
    #last_key: u16 | undefined;
    #keys_left = 0;

    #key_in_menu(question: Question & { kind: "menu" }): u16 {
        if (this.#last_key === undefined) {
            const answer = this.#ask(question);
            if (answer && "item" in answer) {
                this.#target = { item: answer.item, columns: answer.columns ?? (question.yes_no ? 2 : 1) };
                this.#keys_left = 500;
                this.#last_key = Keys.enter;
            } else if (answer && "key" in answer) {
                this.#target = undefined;
                this.#last_key = answer.key;
            } else {
                throw new Stuck(`a menu can't be answered with ${JSON.stringify(answer)}`);
            }
        }
        const { item, count } = question.focus, target = this.#target;
        if (target && target.item !== item) {
            if (target.item < 0 || target.item >= count || --this.#keys_left === 0) {
                throw new Stuck(`no way to item ${target.item} among ${count}`);
            }
            if (target.item % target.columns !== item % target.columns) {
                return Keys.right;
            }
            return target.item > item ? Keys.down : Keys.up;
        }
        const last = this.#last_key!;
        this.#last_key = undefined;
        return last;
    }

    // ------------------------------------------------------------ the number pad, and names
    /** What is left of the last number or name. */
    #typing: u16[] = [];

    #key_of(question: Question): u16 {
        const next = this.#typing.shift();
        if (next !== undefined) {
            return next;
        }
        const answer = this.#ask(question);
        if (answer && "key" in answer) {
            return answer.key;
        }
        if (answer && question.kind === "number" && "number" in answer) {
            this.#typing = [...String(answer.number)].map((digit) => DIGITS[Number(digit)]!);
        } else if (answer && question.kind === "name" && "name" in answer) {
            this.#typing = [...answer.name].map((letter) => letter.charCodeAt(0) as u16);
        } else {
            throw new Stuck(`a ${question.kind} can't be answered with ${JSON.stringify(answer)}`);
        }
        this.#typing.push(Keys.enter);
        return this.#typing.shift()!;
    }
}

export interface BotDevice extends Device {
    /** The listeners belong to nobody any more. */
    detach(): void;
}

const detach = (): void => {
    setFocusChanged(undefined);
    setResumable(undefined);
};
/** AX of INT 66h: the game sets a countdown, and asks how much of it is left. */
const SET_TIMER = 0xF101, GET_TIMER = 0xF100;
/** Timer interrupts in a tick of 1/60 s. */
const IRQ0_PER_TICK = 5;

export class FastDevice implements BotDevice {
    readonly #player: Answerer;
    /** The key that the game has seen and not taken yet. */
    #key: u16 = 0;
    #countdown = 0;
    #irq0 = 0;

    public constructor(ask: (question: Question) => Answer, each_step?: EachStep) {
        this.#player = new Answerer(ask, each_step);
    }
    public detach(): void {
        detach();
    }

    public key(ah: u8): u16 {
        switch (ah) {
            case 0: {
                const key = this.#key;
                if (key === 0) {
                    throw new Stuck("the game waits for a key without having looked for one");
                }
                this.#key = 0;
                this.#player.key_taken();
                return key;
            }
            case 1:
                this.#key ||= this.#player.next_key();
                return this.#key;
            default:
                return ram.rd8(0x40, 0x17);
        }
    }

    /** A countdown is over at the second look at it: the game may look for a key once. There is no music. */
    public sound(ax: u16, bx: u16): u16 {
        this.#player.sound(ax, bx);
        switch (ax) {
            case SET_TIMER:
                this.#countdown = 1;
                this.#irq0 += bx * IRQ0_PER_TICK;
                return bx;
            case GET_TIMER:
                return this.#countdown > 0 ? this.#countdown-- as u16 : 0;
            default:
                return 0;
        }
    }

    public io(what: Io): u32 {
        return what === Io.retrace ? ((++this.#irq0 & 1) << 3) as u32 : 0;
    }
    public get irq0(): number {
        return this.#irq0;
    }
}

/** So long somebody looks at a menu or a text until he presses the next key, and in the street and at sea, in milliseconds. */
const THINKS = 400, WALKS = 20;

export class SlowDevice implements BotDevice {
    readonly #live: LiveHost;
    readonly #hands: Player;
    readonly #player: Answerer;
    /** A key is on its way to the game. */
    #pressed = false;
    #hurries = false;

    readonly #at_once: boolean;
    /** With `at_once`: the key that the game has seen and not taken yet. */
    #key: u16 = 0;

    /** `hands`: the input of `live`. `at_once`: he doesn't take his time; the game gets each key at the same look as from FastDevice. */
    public constructor(live: LiveHost, hands: Player, ask: (question: Question) => Answer, each_step?: EachStep, at_once = false) {
        this.#at_once = at_once;
        this.#live = live;
        this.#hands = hands;
        this.#player = new Answerer((question) => {
            this.#hurries = question.kind === "street" || question.kind === "sea";
            return ask(question);
        }, each_step);
    }
    public detach(): void {
        detach();
    }

    public key(ah: u8): u16 {
        if (this.#at_once && ah < 2) {
            if (ah === 1) {
                this.#live.key(ah); // it takes its time
                this.#key ||= this.#player.next_key();
                return this.#key;
            }
            const key = this.#key;
            this.#key = 0;
            this.#player.key_taken();
            return key;
        }
        if (ah === 0) {
            this.#pressed = false;
            this.#player.key_taken();
        } else if (ah === 1 && !this.#pressed) {
            this.#hurries = false;
            const key = this.#player.next_key();
            if (key !== 0) {
                this.#pressed = true;
                this.#hands.plan({ at: this.#hands.real + (this.#hurries ? WALKS : THINKS), input: { key } });
            }
        }
        return this.#live.key(ah);
    }
    public sound(ax: u16, bx: u16, dx: u16, ds: u16): u16 {
        this.#player.sound(ax, bx);
        return this.#live.sound(ax, bx, dx, ds);
    }
    public io(what: Io): u32 {
        return this.#live.io(what);
    }
    public busy(clocks: number): void {
        this.#live.busy(clocks);
    }
    public get hasMouse(): boolean {
        return this.#live.hasMouse;
    }
    public mouse(ax: u16, cx: u16, dx: u16): MouseAnswer {
        return this.#live.mouse(ax, cx, dx);
    }
    public get irq0(): number {
        return this.#live.irq0;
    }
    public get saveDue(): boolean {
        return this.#live.saveDue;
    }
    public setSaveDue(due: boolean): void {
        this.#live.setSaveDue(due);
    }
}
