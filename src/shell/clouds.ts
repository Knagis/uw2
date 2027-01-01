// The switch "Clouds" (decomp repo, docs/port/clouds.md): clouds that drift over the view at sea and show the wind. The page draws them above the game's picture, which stays as it is, but beside its
// menus and windows; the game only tells the wind, the weather, the place of the view and where windows are over it. While they are off, or no sea is shown, nothing happens here.
import type { Picture } from "../game/shared/front_buffer.ts";
import type { InputRing, Sky } from "../game/shared/input_ring.ts";
import { CloudCanvas } from "./cloud_canvas.ts";
import { CloudSky } from "./cloud_sky.ts";
import { makeClouds } from "./cloud_shapes.ts";
import type { Settings } from "./settings.ts";

/** What it needs of its canvas while there is nothing to draw. */
export interface CloudElement {
    hidden: boolean | string;
    width: number;
    height: number;
}
/** Where the game's picture is in the window. */
export interface PicturePlace {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

export class Clouds {
    readonly #element: CloudElement;
    /** Both are made when there is something to draw for the first time, and thrown away when the player switches the clouds off. */
    #drawn: { readonly sky: CloudSky; readonly canvas: CloudCanvas } | undefined;
    /** When the browser showed its last picture with them, and the sky as the game has told it then. */
    #last = 0;
    #sky: Sky | undefined;

    /** `element`: a canvas over the game's picture that takes no clicks. */
    public constructor(element: CloudElement) {
        this.#element = element;
    }

    /**
     * Once per frame of the browser. `game`: undefined, no game runs. `place`: where its picture is in the window. `picture`: what is in that; the same list of windows as long as it is the same
     * picture. `now`: milliseconds.
     */
    public frame(
        now: number, game: Pick<InputRing, "sails" | "skyNow" | "speed"> | undefined, place: () => PicturePlace, picture: Pick<Picture, "palette" | "windows">,
        { clouds, filter }: Pick<Settings, "clouds" | "filter">,
    ): void {
        const sails = clouds && game ? game.sails : false, open = sails !== false;
        if (!open && this.#element.hidden) {
            if (!clouds && this.#drawn) {
                this.#drawn = undefined;
                this.#element.width = this.#element.height = 0; // gives the memory back
            }
            return;
        }
        this.#drawn ??= this.#make();
        this.#sky = open || !this.#sky ? game!.skyNow : this.#sky;
        const { sky, canvas } = this.#drawn, passed = this.#element.hidden ? 0 : Math.max(now - this.#last, 0) / 1000;
        this.#last = now;
        const moved = sky.pass(passed, open && sails !== true ? 0 : game?.speed ?? 0, this.#sky, open); // with a menu over the view they stay where they are, beside it
        this.#element.hidden = !open && sky.seen === 0;
        const changed = open && canvas.prepare(place(), picture, filter !== "none"); // while they go they keep their colours: what opens there may bring its own
        if ((moved || changed) && !this.#element.hidden) {
            canvas.draw(sky);
        }
    }

    #make(): { readonly sky: CloudSky; readonly canvas: CloudCanvas } {
        const shapes = makeClouds();
        return { sky: new CloudSky(shapes), canvas: new CloudCanvas(this.#element as HTMLCanvasElement, shapes) };
    }
}
