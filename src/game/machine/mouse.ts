// The mouse and its driver (INT 33h), as far as the game asks it. The answers are those of DOSBox-X, which were measured (decomp repo, HARNESS.md, "The mouse"); tools/emu/mouse.py has
// the same. Who moves it is the device behind `host`.
import { s16, type u16, type u8 } from "../x86/int.ts";
import type { MouseAnswer } from "./host.ts";

export interface MouseState {
    /** The pointer's place in the picture of 640 x 480. */
    x: number;
    y: number;
    /** 1 the left, 2 the right one. */
    buttons: u8;
    /** The pointer stays inside: left, right, top, bottom. */
    limits: [number, number, number, number];
    /** So many steps of the mouse are 8 pixels, to the side and up or down. */
    steps: [number, number];
    /** How far it has moved since the game asked the last time, in eighths of a step. */
    moved: [number, number];
    /** Does the game want to know when the mouse moves? */
    tells: boolean;
    /** It has moved, and the game hasn't been told yet. */
    news: boolean;
    /** Where the pointer was when a button went down the last time. */
    pressed?: { readonly x: number; readonly y: number };
}

/** The driver after its reset. */
const initial = (): MouseState => ({ x: 320, y: 240, buttons: 0, limits: [0, 639, 0, 479], steps: [8, 16], moved: [0, 0], tells: false, news: false });

const BUTTONS = 3;

export class Mouse {
    #state = initial();

    public get x(): u16 {
        return this.#state.x as u16;
    }
    public get y(): u16 {
        return this.#state.y as u16;
    }
    public get buttons(): u8 {
        return this.#state.buttons;
    }
    /** Where the pointer was when a button went down the last time. */
    public get pressed(): { readonly x: u16; readonly y: u16 } | undefined {
        return this.#state.pressed as { readonly x: u16; readonly y: u16 } | undefined;
    }

    // ------------------------------------------------------------ the hand
    /** The mouse goes there. At a limit the pointer stays, but the way counts; not if it `jumps`. */
    public moveTo(x: number, y: number, jumps = false): void {
        const state = this.#state, [dx, dy] = [x - state.x, y - state.y];
        if (dx === 0 && dy === 0) {
            return;
        }
        if (!jumps) {
            state.moved = [state.moved[0] + dx * state.steps[0], state.moved[1] + dy * state.steps[1]];
        }
        state.news = true;
        this.#put(x, y);
    }

    /** These buttons are pressed now. The game isn't told, it has to ask. `goesOn`: one of them has been pressed all the time, but the game saw it released for a moment. */
    public press(buttons: u8, goesOn = false): void {
        const { x, y } = this.#state;
        if ((buttons & ~this.#state.buttons) !== 0 && !goesOn) {
            this.#state.pressed = { x, y };
        }
        this.#state.buttons = buttons;
    }

    /** Is it time to tell the game that the mouse has moved? Then that is done with this. */
    public takeNews(): boolean {
        const { news, tells } = this.#state;
        this.#state.news = false;
        return news && tells;
    }

    #put(x: number, y: number): void {
        const { limits: [left, right, top, bottom] } = this.#state;
        this.#state.x = Math.min(Math.max(x, left), right);
        this.#state.y = Math.min(Math.max(y, top), bottom);
    }

    // ------------------------------------------------------------ the game's questions
    /** See Device.mouse in host.ts. */
    public answer(ax: u16, cx: u16, dx: u16): MouseAnswer {
        const state = this.#state;
        switch (ax) {
            case 0x00:
                this.#state = { ...initial(), buttons: state.buttons };
                return { buttons: BUTTONS, x: 0, y: 0 };
            case 0x01:
            case 0x02:
                // show and hide the driver's own pointer: END.EXE hides it once more than it shows it, so it never appears, and the port has none
                break;
            case 0x03:
                return state;
            case 0x04:
                this.#put(s16(cx), s16(dx));
                break;
            case 0x07:
            case 0x08: {
                const at = 2 * (ax - 0x07);
                [state.limits[at], state.limits[at + 1]] = [Math.min(s16(cx), s16(dx)), Math.max(s16(cx), s16(dx))];
                this.#put(state.x, state.y);
                break;
            }
            case 0x0B: {
                const [x, y] = state.moved.map((eighths) => s16(Math.trunc(eighths / 8))) as [number, number];
                state.moved = [0, 0];
                return { buttons: 0, x, y };
            }
            case 0x0C:
                state.tells = (cx & 1) !== 0; // the game has only one function for it
                break;
            case 0x0F:
                if (cx !== 0 && dx !== 0) {
                    state.steps = [cx, dx];
                }
                break;
            default:
                throw new Error(`INT 33h AX=${ax.toString(16)} is not supported`);
        }
        return { buttons: 0, x: cx, y: dx };
    }

    public save(): MouseState {
        return structuredClone(this.#state);
    }
    public restore(state: MouseState): void {
        this.#state = structuredClone(state);
    }
}
