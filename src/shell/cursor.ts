// The game's mouse pointer as the browser's cursor: it follows the hand at once, whatever the game does (decomp repo, docs/port/slice4/mouse.md section 3).
//
// Chromium and Firefox take pictures of up to 128 pixels as a cursor. One of more than 32 they don't show where it would reach over the edge of the window, so that no page can paint over the
// browser. There, and where the game is shown so large that a cursor would be too small for it, an element of the page is moved in its place. That is a picture behind the hand.
import { type Pointer, POINTER_SIZE, type Tip } from "../game/shared/front_buffer.ts";
import { cssColor } from "./present.ts";

/** Pixels of the page. */
const LARGEST = 128, ALWAYS_SHOWN = 32;
/** The element takes over so many pixels before the edge, because the mouse is faster than the page. */
const BEFORE_EDGE = 30;
/** The game takes its pointer away whenever it draws. That counts only after so many milliseconds, if it was there. */
const HIDDEN_MS = 300;
/** So many looks are kept: a few pictures, in every brightness of a day. */
const KEPT = 64;

const WHITE = 7, BLACK = 0;

/** One look of the pointer, in pixels of the page. */
interface Look {
    readonly image: HTMLCanvasElement;
    readonly width: number;
    readonly height: number;
    /** What is under the hand. */
    readonly spot: Tip;
    /** For the style of the canvas. */
    readonly cursor: string;
}

/** What it needs of the game's picture: the style of its cursor. */
export interface CursorCanvas {
    readonly style: { cursor: string };
}
/** What it needs of the element that it moves: whether it is seen, and its picture. */
export interface CursorElement {
    hidden: boolean | string;
    replaceChildren(...nodes: unknown[]): void;
}

export class Cursor {
    readonly #canvas: CursorCanvas;
    readonly #element: CursorElement;
    readonly #looks = new Map<string, Look>();
    #look: Look | undefined;
    #hiddenSince: number | undefined;
    /** Where the mouse is in the window. */
    #x = 0;
    #y = 0;
    #over = false;

    /** `canvas`: the game's picture. `element`: what is moved where the browser shows no cursor; the size of the window, and nothing can be clicked there. */
    public constructor(canvas: CursorCanvas, element: CursorElement) {
        this.#canvas = canvas;
        this.#element = element;
    }

    /** The mouse is there now (clientX, clientY). */
    public moveTo(x: number, y: number): void {
        this.#x = x;
        this.#y = y;
        this.#put();
    }

    /**
     * Once per frame of the browser. `pointer`: the game's; undefined: the mouse has nothing to do with the game now, so the browser shows its own arrow. `palette`: the colours of its picture. `scale`:
     * pixels of the page for one of the picture. `resting`: nobody wants to see the mouse. `over`: it is over the picture, or held since it was.
     */
    public show(now: number, pointer: Pointer | undefined, palette: Uint8Array, scale: number, { resting, over }: { readonly resting: boolean; readonly over: boolean }): void {
        const hidden = pointer?.state === "hidden";
        this.#hiddenSince = hidden ? this.#hiddenSince ?? now : undefined;
        this.#over = over;
        if (!pointer) {
            this.#use(undefined, "");
        } else if (pointer.state === "none") {
            this.#use(undefined, resting ? "none" : "");
        } else if (resting || pointer.state === "in picture" || (hidden && (this.#look === undefined || now - this.#hiddenSince! >= HIDDEN_MS))) {
            this.#use(undefined, "none");
        } else if (!hidden) {
            this.#use(this.#lookOf(pointer, palette, scale), "");
        }
    }

    #use(look: Look | undefined, otherwise: string): void {
        if (look) {
            if (this.#look !== look) {
                this.#look = look;
                this.#element.replaceChildren(look.image);
            }
            this.#put();
            return;
        }
        this.#look = undefined;
        this.#element.hidden = true;
        this.#setCursor(otherwise);
    }

    /** Shows the pointer where the mouse is, in one way or the other. */
    #put(): void {
        const look = this.#look;
        if (!look) {
            return;
        }
        const { width, height, spot } = look, [left, top] = [this.#x - spot[0], this.#y - spot[1]];
        const nearEdge = (spot[0] > 0 && left < BEFORE_EDGE) || (spot[1] > 0 && top < BEFORE_EDGE) || left + width > innerWidth - BEFORE_EDGE || top + height > innerHeight - BEFORE_EDGE;
        const largest = Math.max(width, height), byElement = largest > LARGEST || (largest > ALWAYS_SHOWN && nearEdge);
        this.#element.hidden = !byElement || !this.#over;
        if (byElement) {
            look.image.style.transform = `translate(${left}px, ${top}px)`;
        }
        this.#setCursor(byElement ? "none" : look.cursor);
    }

    #setCursor(cursor: string): void {
        if (this.#canvas.style.cursor !== cursor) {
            this.#canvas.style.cursor = cursor;
        }
    }

    #lookOf({ image, hotSpot, tip }: Pointer, palette: Uint8Array, scale: number): Look {
        const dots = devicePixelRatio, size = Math.max(Math.round(POINTER_SIZE * scale * dots), 1);
        const [white, black] = [cssColor(palette, WHITE), cssColor(palette, BLACK)];
        const spot: Tip = [(hotSpot + tip[0]) * scale, (hotSpot + tip[1]) * scale];
        const name = [...image, size, dots, ...spot, white, black].join();
        let look = this.#looks.get(name);
        if (!look) {
            look = draw(image, size, dots, spot, white, black);
            if (this.#looks.size === KEPT) {
                this.#looks.delete(this.#looks.keys().next().value!);
            }
            this.#looks.set(name, look);
        }
        return look;
    }
}

/** `size`: of all 24 pixels, in those of the screen; `dots` of them are one of the page. What is transparent at the right and below is left out, so that the browser has less reason to refuse it. */
function draw(bits: Uint8Array, size: number, dots: number, hotSpot: Tip, white: string, black: string): Look {
    const HALF = bits.length / 2;
    const bit = (from: number, x: number, y: number): boolean => ((bits[from + y * (POINTER_SIZE / 8) + (x >> 3)]! << (x & 7)) & 0x80) !== 0;
    const pixels = Array.from({ length: POINTER_SIZE ** 2 }, (_, i) => ({ x: i % POINTER_SIZE, y: Math.trunc(i / POINTER_SIZE) })).flatMap(({ x, y }) =>
        bit(HALF, x, y) ? [{ x, y, color: white }] : bit(0, x, y) ? [] : [{ x, y, color: black }]);
    /** The first pixel of the screen that belongs to this one of the pointer. */
    const at = (pixel: number): number => Math.round(pixel * size / POINTER_SIZE);
    const [width, height] = [at(Math.max(...pixels.map(({ x }) => x)) + 1), at(Math.max(...pixels.map(({ y }) => y)) + 1)];

    const image = document.createElement("canvas");
    image.width = width;
    image.height = height;
    image.style.width = `${width / dots}px`;
    image.style.height = `${height / dots}px`;
    const context = image.getContext("2d")!;
    for (const { x, y, color } of pixels) {
        context.fillStyle = color;
        context.fillRect(at(x), at(y), at(x + 1) - at(x), at(y + 1) - at(y));
    }
    const spot: Tip = [Math.round(hotSpot[0]), Math.round(hotSpot[1])];
    return {
        image, width: width / dots, height: height / dots, spot,
        cursor: `image-set(url("${image.toDataURL()}") ${dots}x) ${spot[0]} ${spot[1]}, none`,
    };
}
