// The clouds over the view at sea and how they move (decomp repo, docs/port/clouds.md), without drawing: cloud_canvas.ts does that. They drift over the view where the wind blows, however the ship
// sails: with the map, which a fast ship moves by 350 pixels a second and the strongest wind the clouds by 42, they always seemed to go against the ship.
import type { Sky } from "../game/shared/input_ring.ts";
import { LOOK } from "./cloud_look.ts";

/** The view, in pixels of the game's picture. */
export const VIEW = 384;
const TILE = 16, WORLD_WIDTH = 2160;
/** Tiles. A view that is farther away than this isn't the same one any more: the fleet has come into another part of the world, or it's another game. Not even eight times as fast it gets so far at once. */
const ELSEWHERE = 16;
/** Seconds: after a longer pause between two pictures of the browser they go on as if it had been so long. */
const LONGEST_STEP = 0.1;
/** Seconds in which they come to a stop when the game stands still, and go on. */
const STOPPING = 0.12;
/** The strength that counts for their number stays until the wind is so many points away from it. */
const CLEARLY = 0.8;
/** So many places are tried for a new cloud; it gets the first one that is so many pixels away from all others, or else the one that is farthest from them. */
const TRIES = 12, FAR_ENOUGH = 170;
/** Clouds are wide: one above another one is as near as one beside it that is so many times as far away. */
const WIDER = 1.8;

/** Colours of the game's palette: white is the same in every light of the day, the light one follows it. */
export const WHITE = 7, LIGHT = 15;

/** How strong the shadows are in this light, from 0 at night to 1. */
export function sunIn(palette: Uint8Array): number {
    const bright = (color: number): number => palette.subarray(3 * color, 3 * color + 3).reduce((sum, part) => sum + part, 0), { none, full } = LOOK.sun;
    return Math.min(Math.max((bright(LIGHT) / (bright(WHITE) || 1) - none) / (full - none), 0), 1);
}

export interface Point {
    x: number;
    y: number;
}

export interface Cloud extends Point {
    /** Its number among the shapes. `x` and `y` are its upper left corner in the view. */
    shape: number;
    mirrored: boolean;
    readonly kind: "fair" | "storm";
    /** Its own share of the others' speed. */
    readonly speed: number;
    /** From 0, not to be seen, to 1. */
    shown: number;
    /** It is one too many, and goes. */
    leaves: boolean;
}

interface Size {
    readonly width: number;
    readonly height: number;
}

/** What approaches its goal: this share of the way is done after `seconds`, if most of it takes `time`. */
const share = (seconds: number, time: number): number => 1 - Math.exp(-seconds / time);
/** From `from` towards `to`, by at most `step`. */
const towards = (from: number, to: number, step: number): number => (from < to ? Math.min(from + step, to) : Math.max(from - step, to));

export class CloudSky {
    /** How much of all this can be seen: 1, or less while they go because something opens over the view, and come back. */
    public seen = 0;
    /** The same for the mist alone. */
    public mist = 0;
    /** How far the two layers of the mist have drifted. */
    public readonly mistAt: readonly [Point, Point] = [{ x: 0, y: 0 }, { x: 150, y: 210 }];
    readonly #sizes: readonly Size[];
    readonly #random: () => number;
    #clouds: Cloud[] = [];
    /** Pixels in a second, by the wind. */
    #drift: Point = { x: 0, y: 0 };
    /** The strength of the last winds together, and the one by which their number goes: another one only when the first is clearly nearer to that. */
    #strength = 0;
    #counts = 0;
    /** Where the view was at the last picture, in tiles. Undefined: nowhere yet. */
    #place: Pick<Sky, "x" | "y"> | undefined;
    /** How fast time goes for them: 1 as in the original, 0 they stand still. */
    #pace = 0;

    /** `sizes`: of the shapes. `random`: numbers from 0 to 1. */
    public constructor(sizes: readonly Size[], random: () => number = Math.random) {
        this.#sizes = sizes;
        this.#random = random;
    }

    public get clouds(): readonly Readonly<Cloud>[] {
        return this.#clouds;
    }

    /**
     * The browser shows its next picture, so many seconds after the last one. `speed`: how fast the game runs, 0 it stands still. `open`: nothing covers the view. Returns whether anything
     * looks different now.
     */
    public pass(seconds: number, speed: number, sky: Sky, open: boolean): boolean {
        const passed = Math.min(seconds, LONGEST_STEP), before = this.seen;
        if (this.seen === 0 && open) {
            this.#comeBack(sky);
        }
        this.seen = towards(this.seen, open ? 1 : 0, passed / (open ? LOOK.backInView : LOOK.leavingView));
        const pace = Math.min(speed, LOOK.fastest);
        this.#pace = Math.abs(pace - this.#pace) < 0.02 ? pace : this.#pace + (pace - this.#pace) * share(passed, STOPPING);
        if (this.#pace > 0) {
            this.#move(passed, sky);
            this.#change(passed * this.#pace, sky);
        }
        return this.#pace > 0 || this.seen !== before;
    }

    /** They can be seen again, or for the first time. */
    #comeBack(sky: Sky): void {
        if (this.#isElsewhere(sky)) {
            this.#clouds = [];
        }
        this.#place = sky;
        this.#drift = driftIn(sky);
        this.#strength = this.#counts = sky.wind & 7;
        this.#change(Infinity, sky);
    }

    /** Is the view somewhere else than at the last picture? In x the world has no edge. */
    #isElsewhere({ x, y }: Sky): boolean {
        const from = this.#place, across = from && (x - from.x + WORLD_WIDTH * 1.5) % WORLD_WIDTH - WORLD_WIDTH / 2;
        return across === undefined || Math.max(Math.abs(across), Math.abs(y - from!.y)) > ELSEWHERE;
    }

    #move(passed: number, sky: Sky): void {
        const time = passed * this.#pace, blows = driftIn(sky), turned = share(time, LOOK.turning), blown = { x: 0, y: 0 };
        this.#place = sky;
        for (const axis of ["x", "y"] as const) {
            this.#drift[axis] += (blows[axis] - this.#drift[axis]) * turned;
            blown[axis] = this.#drift[axis] * time;
            this.mistAt[0][axis] += blown[axis];
            this.mistAt[1][axis] += blown[axis] * 1.7;
        }
        for (const cloud of this.#clouds) {
            cloud.x += blown.x * cloud.speed;
            cloud.y += blown.y * cloud.speed;
        }
    }

    /** Clouds come and go, in this time. */
    #change(time: number, sky: Sky): void {
        const step = time / LOOK.appearing, kind = sky.weather === "storm" ? "storm" : "fair";
        this.mist = towards(this.mist, sky.weather === "fog" ? 1 : 0, step);
        this.#strength += ((sky.wind & 7) - this.#strength) * share(time, LOOK.counting);
        if (Math.abs(this.#strength - this.#counts) > CLEARLY) {
            this.#counts = Math.round(this.#strength);
        }
        for (const cloud of this.#clouds) {
            cloud.leaves ||= cloud.kind !== kind;
        }
        const stay = this.#clouds.filter(({ leaves }) => !leaves), wanted = numberIn(sky.weather, this.#counts);
        stay.sort((a, b) => this.#fromShip(b, sky) - this.#fromShip(a, sky)).slice(0, Math.max(stay.length - wanted, 0)).forEach((cloud) => (cloud.leaves = true));
        for (let missing = wanted - stay.length; missing > 0; missing--) {
            this.#clouds.push(this.#newCloud(kind, sky));
        }
        for (const cloud of this.#clouds) {
            cloud.shown = towards(cloud.shown, cloud.leaves ? 0 : 1, step);
            if (this.#isOutside(cloud)) {
                cloud.leaves ? cloud.shown = 0 : this.#enter(cloud);
            }
        }
        this.#clouds = this.#clouds.filter(({ leaves, shown }) => !leaves || shown > 0);
    }

    /** With its shadow. */
    #sizeOf(shape: number): Size {
        const { width, height } = this.#sizes[shape]!;
        return { width: width + LOOK.shadow.right, height: height + LOOK.shadow.below };
    }
    #isOutside({ shape, x, y }: Cloud): boolean {
        const { width, height } = this.#sizeOf(shape);
        return x <= -width || x >= VIEW || y <= -height || y >= VIEW;
    }

    /** A shape that no other cloud has now, or, if there are more clouds than shapes, one that none has in the same way round. */
    #shapeOf(kind: Cloud["kind"]): Pick<Cloud, "shape" | "mirrored"> {
        const all = [...this.#sizes.keys()].filter((shape) => kind === "fair" || shape >= LOOK.firstInStorm).flatMap((shape) => [{ shape, mirrored: false }, { shape, mirrored: true }]);
        const used = (one: Pick<Cloud, "shape" | "mirrored">, alsoMirrored: boolean): boolean => this.#clouds.some(({ shape, mirrored }) => shape === one.shape && (alsoMirrored || mirrored === one.mirrored));
        const free = [true, false].map((alsoMirrored) => all.filter((one) => !used(one, alsoMirrored))).find((some) => some.length > 0) ?? all;
        return free[Math.floor(this.#random() * free.length)]!;
    }

    /** One that appears somewhere over the view, not above the hero's ship. */
    #newCloud(kind: Cloud["kind"], sky: Sky): Cloud {
        const cloud: Cloud = { ...this.#shapeOf(kind), kind, x: 0, y: 0, speed: 1 + LOOK.uneven * (2 * this.#random() - 1), shown: 0, leaves: false };
        const { width, height } = this.#sizeOf(cloud.shape);
        return Object.assign(cloud, this.#best(cloud, () => ({ x: this.#along(width), y: this.#along(height) }), (at) => (this.#fromShip({ ...cloud, ...at }, sky) >= LOOK.fromShip ? 1 : 0)));
    }

    /** It has left the view and comes in again on the other side, as another one. */
    #enter(cloud: Cloud): void {
        const { x, y } = cloud, sideways = x <= -this.#sizeOf(cloud.shape).width || x >= VIEW;
        Object.assign(cloud, this.#shapeOf(cloud.kind));
        const { width, height } = this.#sizeOf(cloud.shape), JUST_INSIDE = 0.01;
        const start = (from: number, size: number): number => (from >= VIEW ? JUST_INSIDE - size : VIEW - JUST_INSIDE);
        Object.assign(cloud, this.#best(cloud, () => (sideways ? { x: start(x, width), y: this.#along(height) } : { x: this.#along(width), y: start(y, height) }), () => 1));
    }

    /** Somewhere, with more than half of this size over the view. */
    #along(size: number): number {
        return this.#random() * (VIEW - size * 0.2) - size * 0.4;
    }

    /** Of some places the one that is farthest from the other clouds, among those that are the most `suitable`. */
    #best(cloud: Cloud, place: () => Point, suitable: (at: Point) => number): Point {
        const others = this.#clouds.filter((other) => other !== cloud);
        const rate = (at: Point): number => suitable(at) * 10 * FAR_ENOUGH + Math.min(FAR_ENOUGH, ...others.map((other) => Math.hypot(at.x - other.x, (at.y - other.y) * WIDER)));
        return Array.from({ length: TRIES }, place).map((at) => ({ at, rate: rate(at) })).reduce((a, b) => (b.rate > a.rate ? b : a)).at;
    }

    /** How far the ship is from the cloud with its shadow; 0: under it. */
    #fromShip({ shape, x, y }: Cloud, { shipX, shipY }: Sky): number {
        const { width, height } = this.#sizeOf(shape), SHIP = 2 * TILE; // a ship's picture begins at its tile and is two tiles wide and high
        const gap = (from: number, size: number, ship: number): number => Math.max(from - (ship + SHIP), ship - (from + size), 0);
        return Math.hypot(gap(x, width, shipX * TILE), gap(y, height, shipY * TILE));
    }
}

/** How many clouds there are in a wind of this strength. */
export const numberIn = (weather: Sky["weather"], strength: number): number => (weather === "storm" ? LOOK.inStorm : weather === "ordinary" ? LOOK.number[strength]! : 0);

/** Which way they drift, in pixels in a second. */
export function driftIn({ wind, weather }: Sky): Point {
    const strength = wind & 7, turn = (wind >> 3 & 7) * Math.PI / 4;
    const speed = weather === "fog" ? LOOK.mistSpeed : strength * LOOK.speed * (weather === "storm" ? LOOK.stormSpeed : 1);
    return { x: Math.sin(turn) * speed, y: -Math.cos(turn) * speed };
}
