// Shows the game's pictures on the page (decomp repo, docs/port/architecture.md 4.3).
import { rgbaColors } from "./colors.ts";
import { Enlarged } from "./enlarged.ts";
import type { Filter } from "./filters/drawing.ts";
import { type Area, BELOW_WHEEL, HEIGHT, type Picture, WIDTH } from "../game/shared/front_buffer.ts";

/**
 * Puts the game's picture on the page. It alone knows how large the canvas is and how the picture is scaled, so an HD renderer can take the place of CanvasPresenter.
 */
export interface Presenter {
    /** Called once per frame of the browser, and only if the picture or its colours have changed. */
    show(picture: Picture): void;
    /** Called once per frame of the browser: the picture may have another place or size in the window now. */
    fit(): void;
    /** How the picture is made larger. */
    filter: Filter;
    /** False: this browser can't draw with the filter that has been chosen. */
    readonly filterWorks: boolean;
    /** Which pixel of the game's picture is at this place of the window (clientX, clientY). Undefined: none. */
    pixelAt(x: number, y: number): { x: number; y: number } | undefined;
    /** The pixel of the game's picture that is nearest to this place of the window. */
    nearestPixel(x: number, y: number): { x: number; y: number };
    /** Where the game's picture is in the window now; all of it, also if its black rows aren't shown (layout.ts). */
    place(): DOMRect;
    /** The black rows above and below aren't shown: what stands there is drawn into the picture. */
    trimmed: boolean;
}

/** Where the fleet's position goes in a trimmed picture: over the lower end of the steering wheel. */
const ON_WHEEL: Area = { ...BELOW_WHEEL, top: 423 };
/** What the original has there at sea, always the same: checksum() of the colour numbers. Where another picture or a window covers the wheel, nothing is written. */
const WHEEL_BOTTOM = 0x46168F42;

/** The pixels of this part of the picture, row by row. */
function* pixelsIn({ left, top, width, height }: Area): Generator<number> {
    for (let y = top; y < top + height; y++) {
        for (let x = left; x < left + width; x++) {
            yield y * WIDTH + x;
        }
    }
}

/** FNV-1a of the colour numbers there. */
function checksum(pixels: Uint8Array, area: Area): number {
    let sum = 0x811C9DC5;
    for (const i of pixelsIn(area)) {
        sum = Math.imul(sum ^ pixels[i]!, 0x01000193);
    }
    return sum >>> 0;
}

/** The position of the fleet, if it stands under the wheel and the wheel can be seen: the places of its lit pixels, moved up to ON_WHEEL. */
export function positionOnWheel(pixels: Uint8Array): readonly number[] {
    const lit = [...pixelsIn(BELOW_WHEEL)].filter((i) => pixels[i] !== 0);
    return lit.length > 0 && checksum(pixels, ON_WHEEL) === WHEEL_BOTTOM ? lit.map((i) => i - (BELOW_WHEEL.top - ON_WHEEL.top) * WIDTH) : [];
}

/**
 * Draws pixel for pixel on a canvas of 640 x 480; the page's style sheet scales that to the window, and what the player sees is another canvas above it (Enlarged). The VGA's pixels are square on a 4:3
 * screen, so nothing needs to be stretched.
 */
export class CanvasPresenter implements Presenter {
    readonly #canvas: CanvasRenderingContext2D;
    readonly #enlarged: Enlarged;
    readonly #image = new ImageData(WIDTH, HEIGHT);
    /** The image as one number per pixel: alpha, blue, green, red from the highest byte on. */
    readonly #pixels = new Uint32Array(this.#image.data.buffer);
    /** The last picture's position of the fleet (positionOnWheel) and its colour, for a trimmed one. */
    #position: readonly number[] = [];
    #positionColor = 0;
    readonly #palette = new Uint8Array(16 * 3);
    #trimmed = false;

    public constructor(canvas: HTMLCanvasElement) {
        canvas.width = WIDTH;
        canvas.height = HEIGHT;
        const context = canvas.getContext("2d"); // not { alpha: false }: with the clip-path of a small window Chromium then shows a hole in the page until the first picture comes
        if (!context) {
            throw new Error("The browser has no 2D canvas.");
        }
        this.#canvas = context;
        this.#enlarged = new Enlarged(canvas);
    }

    public show({ pixels, palette }: Picture): void {
        const colors = rgbaColors(palette);
        for (let i = 0; i < pixels.length; i++) {
            this.#pixels[i] = colors[pixels[i]! & 15]!;
        }
        this.#position = positionOnWheel(pixels);
        this.#positionColor = colors[POSITION_COLOR]!;
        this.#palette.set(palette);
        this.#draw();
    }

    public get trimmed(): boolean {
        return this.#trimmed;
    }
    public set trimmed(trimmed: boolean) {
        if (trimmed !== this.#trimmed) {
            this.#trimmed = trimmed;
            this.#draw();
        }
    }

    public get filter(): Filter {
        return this.#enlarged.filter;
    }
    public set filter(filter: Filter) {
        this.#enlarged.filter = filter;
    }
    public get filterWorks(): boolean {
        return this.#enlarged.filterWorks;
    }

    public fit(): void {
        this.#enlarged.fit();
    }

    #put(): void {
        this.#canvas.putImageData(this.#image, 0, 0);
        this.#enlarged.show(this.#image, this.#palette);
    }

    #draw(): void {
        if (!this.#trimmed || this.#position.length === 0) {
            this.#put();
            return;
        }
        const plain = this.#pixels.slice();
        for (const i of this.#position) { // a black edge around each letter
            for (const row of [-WIDTH, 0, WIDTH]) {
                this.#pixels.fill(BLACK, i + row - 1, i + row + 2);
            }
        }
        for (const i of this.#position) {
            this.#pixels[i] = this.#positionColor;
        }
        this.#put();
        this.#pixels.set(plain);
    }

    public place(): DOMRect {
        return this.#canvas.canvas.getBoundingClientRect();
    }

    public pixelAt(x: number, y: number): { x: number; y: number } | undefined {
        const { left, top, right, bottom } = this.place();
        return x >= left && x < right && y >= top && y < bottom ? this.nearestPixel(x, y) : undefined;
    }

    public nearestPixel(x: number, y: number): { x: number; y: number } {
        const { left, top, width, height } = this.place();
        const pixel = (from: number, size: number, count: number): number => Math.min(Math.max(Math.floor(from * count / size), 0), count - 1);
        return { x: pixel(x - left, width, WIDTH), y: pixel(y - top, height, HEIGHT) };
    }
}

/** The light colour of the panels, in which the position is written, and black as an ImageData keeps it. */
const POSITION_COLOR = 7, BLACK = 0xFF000000;
