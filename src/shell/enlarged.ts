// Shows the game's picture in the pixels of the screen, on a canvas exactly over the one that has it pixel for pixel. Every pixel of the game gets the same width, whatever the size of the window, or a
// filter draws it with rounder outlines: on the graphics card (filters/drawing.ts). Where the browser has none that is quick enough, it is nearly the same without the filters.
import { to8Bits } from "./colors.ts";
import { FilterDrawing, type Filter } from "./filters/drawing.ts";
import { hq4xTable } from "./filters/hq4x/hq4x.ts";

/** The colours of the water at sea, in towns and in battles. */
const SEA = [0, 12, 15] as const;
/** Without a graphics card the picture is drawn in squares of at most so many pixels, and the browser makes that as large as it has to be. */
const LARGEST_SQUARES = 6;

/** Something that draws on the canvas. */
interface Drawing {
    /** The next picture, as it is on the canvas below. */
    take(image: ImageData): void;
    /** The canvas has this many pixels now. Draws the last picture. */
    draw(width: number, height: number, filter: Filter, water: readonly number[]): void;
}

export class Enlarged {
    /** The canvas with the game's picture. */
    readonly #picture: HTMLCanvasElement;
    #canvas: HTMLCanvasElement;
    /** Undefined: the browser has taken the graphics card away for now. */
    #drawing: Drawing | undefined;
    #onCard = false;
    /** In pixels of the screen. */
    #size: readonly [width: number, height: number] = [1, 1];
    /** Where the picture was in the window when the canvas was laid over it. */
    #placedFor = "";
    #filter: Filter = "none";
    #water: readonly number[] = [];
    /** Undefined: nobody has needed it. */
    #table: Promise<ImageBitmap | undefined> | undefined;

    public constructor(picture: HTMLCanvasElement) {
        this.#picture = picture;
        this.#canvas = this.#begin();
    }

    /** The picture has changed: this one is on the canvas below now. `palette`: its colours, as in Picture. */
    public show(image: ImageData, palette: Uint8Array): void {
        this.#water = waterIn(palette);
        this.#drawing?.take(image);
        if (!this.fit()) {
            this.#draw();
        }
    }

    public get filter(): Filter {
        return this.#filter;
    }
    public set filter(filter: Filter) {
        if (filter === this.#filter) {
            return;
        }
        this.#filter = filter;
        if (filter !== "none" && !this.#onCard) { // the player wants it, be it slow
            this.#canvas.remove();
            this.#canvas = this.#begin();
            this.#takeAgain();
        } else {
            this.#draw();
        }
    }

    /** False: this browser can't draw with a filter. It is known only when one has been chosen. */
    public get filterWorks(): boolean {
        return this.#filter === "none" || this.#onCard;
    }

    /** Once per frame of the browser: the picture may have another place or size now. True: then it has been drawn again. */
    public fit(): boolean {
        const { left, top, right, bottom } = this.#picture.getBoundingClientRect(), dots = devicePixelRatio, place = [left, top, right, bottom, dots].join();
        if (!this.#drawing || place === this.#placedFor) {
            return false;
        }
        this.#placedFor = place;
        const [x, y] = [Math.round(left * dots), Math.round(top * dots)], [width, height] = [Math.max(Math.round(right * dots) - x, 1), Math.max(Math.round(bottom * dots) - y, 1)];
        const around = this.#canvas.parentElement!.getBoundingClientRect();
        Object.assign(this.#canvas.style, { left: `${x / dots - around.left}px`, top: `${y / dots - around.top}px`, width: `${width / dots}px`, height: `${height / dots}px` });
        this.#canvas.hidden = false;
        this.#size = [width, height];
        this.#draw();
        return true;
    }

    #draw(): void {
        const [width, height] = this.#size;
        this.#drawing?.draw(width, height, width < this.#picture.width ? "none" : this.#filter, this.#water); // where pixels are lost there is nothing to make rounder
    }

    /** On a canvas that is new, or has come back. */
    #takeAgain(): void {
        const { width, height } = this.#picture;
        this.#drawing?.take(this.#picture.getContext("2d")!.getImageData(0, 0, width, height));
        this.#placedFor = "";
        this.fit();
    }

    /** A new canvas, and what draws on it. */
    #begin(): HTMLCanvasElement {
        const canvas = document.createElement("canvas");
        canvas.id = "enlarged";
        canvas.hidden = true;
        canvas.setAttribute("aria-hidden", "true");
        canvas.addEventListener("webglcontextlost", (e) => {
            e.preventDefault(); // then it comes back
            canvas.hidden = true;
            this.#drawing = undefined;
        });
        canvas.addEventListener("webglcontextrestored", () => {
            this.#drawing = this.#onTheCard(canvas);
            this.#takeAgain();
        });
        this.#picture.after(canvas);
        this.#drawing = this.#onTheCard(canvas);
        this.#onCard = this.#drawing !== undefined;
        this.#drawing ??= inSquares(canvas, this.#picture);
        canvas.classList.toggle("squares", !this.#onCard);
        return canvas;
    }

    #onTheCard(canvas: HTMLCanvasElement): Drawing | undefined {
        const gl = canvas.getContext("webgl2", { antialias: false, depth: false, failIfMajorPerformanceCaveat: this.#filter === "none" });
        if (!gl) {
            return undefined;
        }
        const drawing = new FilterDrawing(gl, this.#picture.width, this.#picture.height);
        let asked = false;
        return {
            take: (image) => drawing.take(image),
            draw: (width, height, filter, water) => {
                if (canvas.width !== width || canvas.height !== height) {
                    [canvas.width, canvas.height] = [width, height];
                }
                drawing.draw(filter, water);
                if (filter === "hq4x" && !asked) {
                    asked = true;
                    void this.#loadTable().then((table) => {
                        if (table && !gl.isContextLost()) {
                            drawing.takeTable(table);
                            this.#draw();
                        }
                    });
                }
            },
        };
    }

    #loadTable(): Promise<ImageBitmap | undefined> {
        this.#table ??= hq4xTable().catch((e: unknown) => {
            console.warn("the table of the filter hq4x:", e);
            return undefined;
        });
        return this.#table;
    }
}

/** Without a graphics card: as many whole pixels for each of the picture's as its size needs, and the browser does the rest. */
function inSquares(canvas: HTMLCanvasElement, picture: HTMLCanvasElement): Drawing | undefined {
    const context = canvas.getContext("2d");
    return context ? {
        take: () => {}, // it is on the other canvas
        draw: (width) => {
            const times = Math.min(Math.max(Math.ceil(width / picture.width), 1), LARGEST_SQUARES);
            [canvas.width, canvas.height] = [picture.width * times, picture.height * times];
            context.imageSmoothingEnabled = false;
            context.drawImage(picture, 0, 0, canvas.width, canvas.height);
        },
    } : undefined;
}

/** The sea's colours in this palette, as 0xRRGGBB. None if it has other colours in their place, as in the intro. */
export function waterIn(palette: Uint8Array): readonly number[] {
    const levels = SEA.map((color) => [...palette.subarray(3 * color, 3 * color + 3)]);
    const isBlue = ([red, green, blue]: readonly number[]): boolean => blue! > red! && blue! > green!;
    return isBlue(levels[1]!) && isBlue(levels[2]!) ? levels.map((parts) => parts.reduce((all, level) => all << 8 | to8Bits(level), 0)) : [];
}
