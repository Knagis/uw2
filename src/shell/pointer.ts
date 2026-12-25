// The player's hand on the game's picture: a mouse, a pen, or fingers on the screen (decomp repo, docs/port/slice4/mouse.md section 4). The game gets the place of the mouse and every change of
// its buttons. A finger is a mouse, too: a tap is a click, a second finger or a long press is the right button, and whatever moves holds the left one. And the notches of the wheel, which only
// some options use (game/main_exe/ui/wheel.ts).
import { ELSEWHERE, type Input, mousePlace, placeOf } from "../game/shared/input_ring.ts";
import type { u8 } from "../game/x86/int.ts";

const LEFT: u8 = 1, RIGHT: u8 = 2;
/** A mouse that only lies there counts again when it has moved so many pixels: a table can shake. */
const MOVED = 4;
/** A finger that moves less than this many pixels of the page lies still, and after so many milliseconds it is a long press. */
const FINGER_MOVED = 10, LONG_PRESS_MS = 500;
/** A button can be released beside the picture, and then the game may ask where that was. So the mouse has only left it after so many milliseconds. */
const LEAVES_AFTER = 300;
/** The streets look at the mouse at least this often, and a window with held buttons publishes its pictures more often. */
const HOLDS_MS = 300;
/** Pixels of a trackpad that make a notch of the wheel, and a line and a page of WheelEvent.deltaMode in pixels. After so many milliseconds without a turn a new one begins. */
const NOTCH_PX = 40, LINE_PX = 16, PAGE_PX = 400, NEW_TURN_MS = 300;

/** What it needs of the canvas, and of the Presenter that draws there. */
export interface Surface {
    addEventListener(type: string, listener: (e: Event) => void, options?: AddEventListenerOptions): void;
    setPointerCapture(pointerId: number): void;
}
export interface Pixels {
    /** The pixel of the game's picture that is nearest to this place of the window. */
    nearestPixel(x: number, y: number): Place;
}

/** What the game gets: InputRing. */
export interface PointerInput {
    mouseTo(place: number): void;
    /** False: there is no room, so try again later. */
    send(input: Input): boolean;
}

/** A button that was pressed, for the timing strip. */
export interface Click {
    /** In milliseconds of performance.now(). */
    readonly at: number;
    readonly heard: number;
}

export interface PointerUser {
    readonly game: () => PointerInput | undefined;
    /** Does what he does go to the game now? Otherwise there is a message on the screen. */
    readonly playing: () => boolean;
    /** Called before the game gets it. */
    readonly clicked: (click: Click) => void;
    /** The mouse is there now, in pixels of the window. */
    readonly movedTo: (x: number, y: number) => void;
}

interface Place {
    readonly x: number;
    readonly y: number;
}

const distance = (a: Place, b: Place): number => Math.hypot(a.x - b.x, a.y - b.y);

/** Turns of the mouse wheel as notches. Each event of a wheel is one, however far the browser would scroll with it; the small steps of a trackpad add up to one. */
export class WheelNotches {
    #pixels = 0;
    #at = -Infinity;

    /** `deltaY` and `deltaMode` of a WheelEvent, at `now` milliseconds. Returns the notches that it makes, + down. */
    public add(deltaY: number, deltaMode: number, now: number): number {
        const pixels = deltaY * (deltaMode === 1 ? LINE_PX : deltaMode === 2 ? PAGE_PX : 1);
        if (pixels === 0) {
            return 0;
        }
        if (now - this.#at > NEW_TURN_MS || Math.sign(pixels) !== Math.sign(this.#pixels)) {
            this.#pixels = 0;
        }
        this.#at = now;
        if (Math.abs(pixels) >= NOTCH_PX) {
            this.#pixels = 0;
            return Math.sign(pixels);
        }
        this.#pixels += pixels;
        const notches = Math.trunc(this.#pixels / NOTCH_PX) + 0; // not -0
        this.#pixels -= notches * NOTCH_PX;
        return notches;
    }
}

export class HandOnPicture {
    readonly #canvas: Surface;
    readonly #pixels: Pixels;
    readonly #user: PointerUser;
    /** The game that has got all this. */
    #game: PointerInput | undefined;
    /** Changes of the buttons, and notches of the wheel, for which it had no room. */
    #waiting: Input[] = [];
    /** Where the mouse is, as for InputRing.mouseTo, and what it holds. */
    #at = ELSEWHERE;
    /** The pixel under the hand, and how far the game's pointer begins to the left of it and above: the wheel with which one chooses a destination has the hand in its middle. */
    #pixel: Place = { x: 0, y: 0 };
    #hotSpot = 0;
    #buttons: u8 = 0;
    /** When it left the picture. */
    #leftAt: number | undefined;
    /** The mouse lies there and doesn't count, until it has moved away from this place of the PC's screen; undefined: from wherever it is seen first. */
    #resting = true;
    #restsAt: Place | undefined;
    #last: Place | undefined;
    readonly #fingers = new Set<number>();
    /** The finger that came first: "new" until it's clear what it wants, "done" if the other ones decide nothing more. */
    #finger: { readonly id: number; readonly from: Place; readonly since: number; does: "new" | "left" | "right" | "done" } | undefined;
    readonly #wheel = new WheelNotches();
    /** The last change of FrontBuffer.fingerHolds, and when it was. */
    #holds = 0;
    #holdsAt = -Infinity;

    public constructor(canvas: Surface, pixels: Pixels, user: PointerUser) {
        this.#canvas = canvas;
        this.#pixels = pixels;
        this.#user = user;
        const on = (types: readonly string[], mouse: (e: PointerEvent) => void, finger: (e: PointerEvent) => void): void => {
            for (const type of types) {
                canvas.addEventListener(type, (e) => ((e as PointerEvent).pointerType === "touch" ? finger : mouse)(e as PointerEvent));
            }
        };
        on(["pointerdown"], (e) => this.#pressed(e), (e) => this.#fingerDown(e));
        on(["pointermove"], (e) => this.#moved(e), (e) => this.#fingerMoved(e));
        on(["pointerup"], (e) => this.#moved(e), (e) => this.#fingerUp(e));
        on(["pointercancel", "lostpointercapture"], () => this.release(), (e) => this.#fingerLost(e));
        on(["pointerleave"], () => (this.#leftAt = performance.now()), () => {}); // a finger leaves wherever it goes up
        canvas.addEventListener("contextmenu", (e) => e.preventDefault());
        canvas.addEventListener("wheel", (e) => this.#turned(e as WheelEvent), { passive: false });
        addEventListener("blur", () => this.release()); // another window gets the rest
    }

    /** Is the mouse over the picture, or held since it was? */
    public get isOver(): boolean {
        return this.#at !== ELSEWHERE && this.#leftAt === undefined;
    }

    /** It lies still while the player uses the keyboard: he doesn't want to see it. */
    public get isResting(): boolean {
        return this.#resting;
    }

    /**
     * The player has pressed a key. Call it before the game gets that. `ignores`: until the mouse moves again, it is as if it weren't over the picture: else the game would ask YES or NO wherever it
     * happens to lie.
     */
    public keyPressed(ignores: boolean): void {
        if (this.#buttons !== 0) {
            return;
        }
        this.#resting = true;
        this.#restsAt = this.#last;
        if (ignores) {
            this.#at = ELSEWHERE;
            this.#leftAt = undefined;
            this.#tell();
        }
    }

    /** Nothing is pressed any more. */
    public release(): void {
        this.#press(0);
        if (this.#finger) {
            this.#finger.does = "done";
        }
    }

    /** Once per frame of the browser. `holds`: FrontBuffer.fingerHolds. `hotSpot`: that of the game's pointer. `now`: milliseconds. */
    public frame(now: number, holds: number, hotSpot = 0): void {
        if (hotSpot !== this.#hotSpot) {
            this.#hotSpot = hotSpot;
            this.#at = this.#at === ELSEWHERE ? ELSEWHERE : this.#placeOfPointer();
        }
        if (holds !== this.#holds) {
            this.#holds = holds;
            this.#holdsAt = now;
        }
        const finger = this.#finger;
        if (finger?.does === "new" && now - finger.since >= LONG_PRESS_MS) {
            finger.does = "right";
            this.#press(RIGHT);
        }
        if (this.#buttons !== 0 && !this.#user.playing()) {
            this.release();
        }
        if (this.#leftAt !== undefined && now - this.#leftAt >= LEAVES_AFTER) {
            this.#leftAt = undefined;
            this.#at = ELSEWHERE;
        }
        this.#tell();
    }

    // ------------------------------------------------------------ the mouse
    #pressed(e: PointerEvent): void {
        this.#canvas.setPointerCapture(e.pointerId); // dragging goes on beside the picture
        this.#resting = false;
        this.#moved(e);
    }

    /** Also when a button is pressed while another one is held, and when one is released. */
    #moved(e: PointerEvent): void {
        const here = { x: e.screenX, y: e.screenY };
        this.#last = here;
        if (this.#resting) {
            this.#restsAt ??= here; // the browser also says where the mouse is when only the page has changed
            if (distance(here, this.#restsAt) < MOVED) {
                return;
            }
            this.#resting = false;
        }
        this.#goTo({ x: e.clientX, y: e.clientY });
        this.#press((e.buttons & (LEFT | RIGHT)) as u8, e.timeStamp);
    }

    /** The wheel, or two fingers on a trackpad. With Ctrl it's the browser's zoom. */
    #turned(e: WheelEvent): void {
        if (e.ctrlKey) {
            return;
        }
        e.preventDefault(); // the page mustn't scroll under the game
        const notches = this.#wheel.add(e.deltaY, e.deltaMode, e.timeStamp);
        if (notches !== 0 && this.#user.playing()) {
            this.#waiting.push({ wheel: Math.min(Math.max(notches, -128), 127) });
            this.#tell();
        }
    }

    // ------------------------------------------------------------ fingers
    #fingerDown(e: PointerEvent): void {
        this.#fingers.add(e.pointerId);
        this.#resting = true; // no cursor
        if (this.#fingers.size === 1) {
            const from = { x: e.clientX, y: e.clientY }, since = performance.now();
            const holds = since - this.#holdsAt < HOLDS_MS; // the right button means nothing there, so the hero can go at once, and a button go on
            this.#finger = { id: e.pointerId, from, since, does: holds ? "left" : "new" };
            this.#goTo(from);
            this.#press(holds ? LEFT : 0, e.timeStamp);
        } else if (this.#finger && this.#finger.does !== "done") {
            const { does } = this.#finger;
            this.#finger.does = "done";
            if (does !== "right") {
                this.#press(0);
                this.#press(RIGHT, e.timeStamp);
            }
            this.#press(0);
        }
    }

    #fingerMoved(e: PointerEvent): void {
        const finger = this.#finger, here = { x: e.clientX, y: e.clientY };
        if (finger?.id !== e.pointerId || finger.does === "done") {
            return;
        }
        if (finger.does === "new") {
            if (distance(here, finger.from) < FINGER_MOVED) {
                return;
            }
            finger.does = "left";
            this.#press(LEFT, e.timeStamp); // where it was put down
        }
        this.#goTo(here);
    }

    #fingerUp(e: PointerEvent): void {
        if (this.#finger?.id === e.pointerId && this.#finger.does === "new") {
            this.#press(LEFT, e.timeStamp);
        }
        this.#fingerLost(e);
    }

    /** It went up, or the browser has taken it for something of its own. */
    #fingerLost(e: PointerEvent): void {
        this.#fingers.delete(e.pointerId);
        if (this.#finger?.id === e.pointerId) {
            this.#press(0);
            this.#finger.does = "done";
        }
        if (this.#fingers.size === 0) {
            this.#finger = undefined;
        }
    }

    // ------------------------------------------------------------ to the game
    #goTo({ x, y }: Place): void {
        this.#user.movedTo(x, y);
        this.#pixel = this.#pixels.nearestPixel(x, y);
        this.#at = this.#placeOfPointer();
        this.#leftAt = undefined;
        this.#tell();
    }

    /** The game's place of the mouse is the corner of its pointer. */
    #placeOfPointer(): number {
        return mousePlace(Math.max(this.#pixel.x - this.#hotSpot, 0), Math.max(this.#pixel.y - this.#hotSpot, 0));
    }

    /** These buttons are pressed now. `at`: the browser's time of it. */
    #press(buttons: u8, at = performance.now()): void {
        if (buttons === this.#buttons || (buttons !== 0 && !this.#user.playing())) {
            return;
        }
        if ((buttons & ~this.#buttons) !== 0) {
            this.#user.clicked({ at, heard: performance.now() });
        }
        this.#buttons = buttons;
        this.#waiting.push({ ...placeOf(this.#at), buttons });
        this.#tell();
    }

    /** The place first: the game goes on to the newest one as soon as it has a button. */
    #tell(): void {
        const game = this.#user.game();
        if (game !== this.#game) { // another one, in which nothing is pressed
            this.#game = game;
            this.#waiting = [];
            this.#buttons = 0;
        }
        if (game) {
            game.mouseTo(this.#at);
            while (this.#waiting[0] && game.send(this.#waiting[0])) {
                this.#waiting.shift();
            }
        }
    }
}
