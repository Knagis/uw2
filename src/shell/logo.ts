// The game's logo above the welcome screen: the two pictures with which the intro names the game, one below the other (open_exe/logo.ts).
import { CLEAR, LOGO_FILES, logo_pictures, type LogoPicture } from "../game/open_exe/logo.ts";
import type { LoadedFile } from "./files.ts";
import { rgbaColors } from "./present.ts";

/** The intro shows it on black. Here its dark blue would sink into the box, so it has a black rim, so many pixels wide. "New Horizons" is bright enough. */
const RIM = 3, RIM_COLOR = 0xFF000000; // ABGR
/** "Uncharted Waters" is narrower and begins above "New Horizons", whose rays end behind it. Its picture has 20 empty rows at the top. */
const WATERS = { x: 52, y: RIM - 20 }, HORIZONS = { x: 0, y: RIM + 160 };

/** Undefined: one of the files isn't there. */
export function drawLogo(files: readonly LoadedFile[]): HTMLCanvasElement | undefined {
    const [exe, opgraph] = LOGO_FILES.map((name) => files.find(([other]) => other === name)?.[1]);
    if (!exe || !opgraph) {
        return undefined;
    }
    const { waters, horizons } = logo_pictures(exe, opgraph);
    const canvas = document.createElement("canvas");
    canvas.width = horizons.width;
    canvas.height = HORIZONS.y + horizons.height;
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Uncharted Waters: New Horizons");
    const context = canvas.getContext("2d")!;
    const image = context.createImageData(canvas.width, canvas.height), pixels = new Uint32Array(image.data.buffer);
    put(horizons, HORIZONS, pixels, canvas.width);
    putRim(waters, WATERS, pixels, canvas.width);
    put(waters, WATERS, pixels, canvas.width);
    context.putImageData(image, 0, 0);
    return canvas;
}

type Place = { readonly x: number; readonly y: number };

/** All that is at most RIM pixels away from the picture; the picture itself comes over it. */
function putRim(picture: LogoPicture, { x, y }: Place, to: Uint32Array, width: number): void {
    picture.pixels.forEach((color, i) => {
        if (color === CLEAR) {
            return;
        }
        for (let down = -RIM; down <= RIM; down++) {
            for (let right = -RIM; right <= RIM; right++) {
                if (Math.hypot(right, down) < RIM + 0.5) {
                    to[(y + Math.floor(i / picture.width) + down) * width + x + i % picture.width + right] = RIM_COLOR;
                }
            }
        }
    });
}

function put(picture: LogoPicture, { x, y }: Place, to: Uint32Array, width: number): void {
    const colors = rgbaColors(picture.palette);
    picture.pixels.forEach((color, i) => {
        const row = y + Math.floor(i / picture.width);
        if (color !== CLEAR && row >= 0) {
            to[row * width + x + i % picture.width] = colors[color]!;
        }
    });
}
