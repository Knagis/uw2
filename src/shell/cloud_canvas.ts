// Draws the clouds (cloud_sky.ts) on a canvas of their own exactly over the view at sea. Their pixels are as large as the game's, but they glide from one pixel of the screen to the next, and in
// between. For that each shape is scaled once, smoothly if the picture has a filter, and then only copied.
import { LOOK, type Tint } from "./cloud_look.ts";
import { makeMist, type Shape } from "./cloud_shapes.ts";
import { type CloudSky, LIGHT, sunIn, VIEW, WHITE } from "./cloud_sky.ts";
import type { PicturePlace } from "./clouds.ts";
import { rgbaColors } from "./colors.ts";
import { type Area, HEIGHT, type Picture, WIDTH } from "../game/shared/front_buffer.ts";

/** Where the view at sea is in the game's picture. */
const VIEW_LEFT = 96, VIEW_TOP = 48;
/** Colours of the game's palette. */
const BLACK = 0, SEA = 12;

type Rgba = readonly [red: number, green: number, blue: number, alpha: number];
/** The colours of a kind of picture, by its levels; the first one is never drawn. */
type Colors = readonly Rgba[];

/** The colours of the game's picture now. */
interface Tints {
    readonly fair: Colors;
    readonly storm: Colors;
    readonly mist: Colors;
}
const NOTHING: Rgba = [0, 0, 0, 0];
const SHADOW: Colors = [NOTHING, ...[LOOK.shadow.rim, LOOK.shadow.inside, LOOK.shadow.inside, LOOK.shadow.inside].map((alpha): Rgba => [0, 0, 0, alpha])];

export function tintsOf(palette: Uint8Array): Tints {
    const colors = rgbaColors(palette);
    const rgb = (color: number): number[] => [0, 8, 16].map((shift) => colors[color]! >>> shift & 0xFF);
    const [light, others] = [rgb(LIGHT), { sea: rgb(SEA), black: rgb(BLACK), white: rgb(WHITE) }];
    const tint = ({ mixed, share, covers }: Tint): Rgba => [...light.map((part, i) => Math.round(part * (1 - share) + others[mixed][i]! * share)), covers] as unknown as Rgba;
    return { fair: [NOTHING, ...LOOK.fair.map(tint)], storm: [NOTHING, ...LOOK.storm.map(tint)], mist: [NOTHING, ...LOOK.mist.map(tint)] };
}

export class CloudCanvas {
    readonly #canvas: HTMLCanvasElement;
    readonly #context: CanvasRenderingContext2D;
    readonly #clouds: readonly Shape[];
    #mist: Shape | undefined;
    /** The game's picture on the page, and the pixels of the screen in one of the page, for which the canvas and the pictures were made. */
    #placedFor = "";
    /** Pixels of the screen for one of the game's. */
    #scale = 1;
    #smooth = false;
    #paletteOf = "";
    #tints: Tints | undefined;
    #sun = 0;
    /** Nothing is drawn there: in pixels of the canvas. */
    #windows: readonly Area[] = [];
    #windowsOf: readonly Area[] = [];
    /** The place of the canvas in the game's picture, in pixels of the screen. */
    #corner = { left: 0, top: 0 };
    /** The shapes in these colours and this size, each made when it is first needed. */
    readonly #pictures = new Map<string, HTMLCanvasElement>();

    /** `clouds`: their shapes. */
    public constructor(canvas: HTMLCanvasElement, clouds: readonly Shape[]) {
        this.#canvas = canvas;
        this.#context = canvas.getContext("2d")!;
        this.#clouds = clouds;
    }

    /** The game's picture is at this place of the window, with these colours and windows. Returns whether anything is different from the last time. */
    public prepare(picture: PicturePlace, { palette, windows }: Pick<Picture, "palette" | "windows">, smooth: boolean): boolean {
        const place = [picture.left, picture.top, picture.width, picture.height, devicePixelRatio].join();
        const colors = [BLACK, WHITE, SEA, LIGHT].flatMap((color) => [...palette.subarray(3 * color, 3 * color + 3)]).join();
        const [moved, repainted] = [place !== this.#placedFor || smooth !== this.#smooth, colors !== this.#paletteOf];
        if (moved) {
            this.#placedFor = place;
            this.#smooth = smooth;
            this.#lay(picture);
            this.#pictures.clear();
        }
        if (repainted) {
            this.#paletteOf = colors;
            this.#tints = tintsOf(palette);
            this.#sun = sunIn(palette);
            for (const name of [...this.#pictures.keys()].filter((name) => !name.startsWith("shadow"))) {
                this.#pictures.delete(name);
            }
        }
        const covered = moved || windows !== this.#windowsOf;
        if (covered) {
            this.#windowsOf = windows;
            this.#windows = windows.map((window) => this.#placed(window));
        }
        return repainted || covered;
    }

    /** This part of the game's picture on the canvas, in whole pixels of the screen. */
    #placed({ left, top, width, height }: Area): Area {
        const at = (from: number, corner: number): number => Math.round(from * this.#scale - corner), { left: x, top: y } = this.#corner;
        const [across, down] = [at(left, x), at(top, y)];
        return { left: across, top: down, width: at(left + width, x) - across, height: at(top + height, y) - down };
    }

    /** Lays the canvas over the view, with a pixel for each one of the screen, and never beyond the view's edge. */
    #lay(picture: PicturePlace): void {
        const dots = devicePixelRatio, [across, down] = [picture.width / WIDTH * dots, picture.height / HEIGHT * dots];
        const [left, top] = [Math.ceil(picture.left * dots + VIEW_LEFT * across - 0.01), Math.ceil(picture.top * dots + VIEW_TOP * down - 0.01)];
        const right = Math.floor(picture.left * dots + (VIEW_LEFT + VIEW) * across + 0.01), bottom = Math.floor(picture.top * dots + (VIEW_TOP + VIEW) * down + 0.01);
        this.#scale = across;
        this.#corner = { left: left - picture.left * dots, top: top - picture.top * dots };
        this.#canvas.width = Math.max(right - left, 1);
        this.#canvas.height = Math.max(bottom - top, 1);
        const around = this.#canvas.parentElement!.getBoundingClientRect();
        Object.assign(this.#canvas.style, {
            left: `${left / dots - around.left}px`, top: `${top / dots - around.top}px`, width: `${this.#canvas.width / dots}px`, height: `${this.#canvas.height / dots}px`,
        });
    }

    /** All shadows lie below all clouds, and all of them below the game's windows. */
    public draw(sky: CloudSky): void {
        const context = this.#context, { shadow } = LOOK;
        context.clearRect(0, 0, this.#canvas.width, this.#canvas.height);
        for (const cloud of sky.clouds) {
            this.#put(this.#picture("shadow", cloud.shape, cloud.mirrored, SHADOW), cloud.x + shadow.right, cloud.y + shadow.below, cloud.shown * sky.seen * this.#sun);
        }
        for (const cloud of sky.clouds) {
            this.#put(this.#picture(cloud.kind, cloud.shape, cloud.mirrored, this.#tints![cloud.kind]), cloud.x, cloud.y, cloud.shown * sky.seen);
        }
        if (sky.mist > 0) {
            this.#mist ??= makeMist(VIEW);
            const picture = this.#scaled("mist", this.#mist, false, this.#tints!.mist);
            context.globalAlpha = sky.mist * sky.seen;
            for (const { x, y } of sky.mistAt) { // in whole pixels of the screen: slow and faint as it is, nobody sees that, and it takes a fraction of the time
                const from = (at: number, size: number): number => (Math.round(at * this.#scale) % size + size) % size - size;
                for (let left = from(x, picture.width); left < this.#canvas.width; left += picture.width) {
                    for (let top = from(y, picture.height); top < this.#canvas.height; top += picture.height) {
                        context.drawImage(picture, left, top);
                    }
                }
            }
        }
        context.globalAlpha = 1;
        for (const { left, top, width, height } of this.#windows) {
            context.clearRect(left, top, width, height);
        }
    }

    /** `x`, `y`: in the view, in pixels of the game's picture. */
    #put(picture: HTMLCanvasElement, x: number, y: number, alpha: number): void {
        if (alpha > 0) {
            this.#context.globalAlpha = alpha;
            this.#context.drawImage(picture, x * this.#scale, y * this.#scale);
        }
    }

    #picture(kind: "shadow" | "fair" | "storm", shape: number, mirrored: boolean, colors: Colors): HTMLCanvasElement {
        return this.#scaled(`${kind} ${shape} ${mirrored}`, this.#clouds[shape]!, mirrored, colors);
    }

    /** This shape in these colours, in pixels of the screen. */
    #scaled(name: string, shape: Shape, mirrored: boolean, colors: Colors): HTMLCanvasElement {
        let picture = this.#pictures.get(name);
        if (!picture) {
            const small = paint(shape, mirrored, colors);
            picture = document.createElement("canvas");
            picture.width = Math.round(shape.width * this.#scale);
            picture.height = Math.round(shape.height * this.#scale);
            const context = picture.getContext("2d")!;
            context.imageSmoothingEnabled = this.#smooth;
            context.drawImage(small, 0, 0, picture.width, picture.height);
            this.#pictures.set(name, picture);
        }
        return picture;
    }
}

/** This shape in these colours, in pixels of the game's picture. */
function paint({ width, height, levels }: Shape, mirrored: boolean, colors: Colors): HTMLCanvasElement {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d")!, image = context.createImageData(width, height), pixels = new Uint32Array(image.data.buffer);
    const values = colors.map(([red, green, blue, alpha]) => (Math.round(alpha * 255) << 24 | blue << 16 | green << 8 | red) >>> 0);
    for (let i = 0; i < pixels.length; i++) {
        pixels[i] = values[levels[mirrored ? i - i % width + width - 1 - i % width : i]!]!;
    }
    context.putImageData(image, 0, 0);
    return canvas;
}
