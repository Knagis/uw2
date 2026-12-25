// The shapes of the page's clouds (decomp repo, docs/port/clouds.md): pixel art in the game's resolution, made here from heaps of balls that the light meets from above. They have no colours yet
// but levels, for which cloud_canvas.ts takes colours from the game's palette. The same shapes in every visit.
import { LOOK } from "./cloud_look.ts";

/** How dense and how bright a pixel is: 0 nothing, 1 the thin rim, 2 the shaded underside, 3 the body, 4 where the light falls. For the mist only how dense. */
type Level = 0 | 1 | 2 | 3 | 4;
export const LEVELS = 5;

export interface Shape {
    readonly width: number;
    readonly height: number;
    /** A Level for each pixel, row by row. */
    readonly levels: Uint8Array;
}

/** Numbers from 0 to 1 that are the same each time (mulberry32). */
export function numbers(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), state | 1);
        mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 0x100000000;
    };
}

/** The order in which the pixels of 4 x 4 get the next level, from 0 to 1: between two levels they alternate, as in the game's own pictures. */
const DITHER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((order) => (order + 0.5) / 16);
const dither = (x: number, y: number): number => DITHER[(y & 3) * 4 + (x & 3)]!;

/** Smooth hills from 0 to 1 over a square of `size` pixels, which fits together with itself on all sides. `cells`: hills in a row. */
function hills(size: number, cells: number, random: () => number): Float32Array {
    const corners = Float32Array.from({ length: cells * cells }, random);
    const at = (column: number, row: number): number => corners[(row % cells) * cells + column % cells]!;
    const soft = (t: number): number => t * t * (3 - 2 * t);
    return Float32Array.from({ length: size * size }, (_, i) => {
        const [x, y] = [(i % size) * cells / size, Math.trunc(i / size) * cells / size];
        const [column, row] = [Math.trunc(x), Math.trunc(y)], [right, down] = [soft(x - column), soft(y - row)];
        const upper = at(column, row) * (1 - right) + at(column + 1, row) * right, lower = at(column, row + 1) * (1 - right) + at(column + 1, row + 1) * right;
        return upper * (1 - down) + lower * down;
    });
}

interface Ball {
    readonly x: number;
    readonly y: number;
    readonly radius: number;
}

/** A row of large balls, highest somewhere near the middle, and smaller ones on their shoulders. */
function heap(width: number, height: number, random: () => number): readonly Ball[] {
    const between = (least: number, most: number): number => least + (most - least) * random();
    const count = Math.round(width / 15), top = between(0.35, 0.65), base = height * 0.74;
    const row = Array.from({ length: count }, (_, i): Ball => {
        const along = (i + 0.5) / count, far = Math.abs(along - top) / Math.max(top, 1 - top);
        const radius = height * (0.44 - 0.26 * far ** 1.4) * between(0.85, 1.1);
        return { x: width * (0.09 + 0.82 * along) + between(-2, 2), y: base - radius * between(0.5, 0.8), radius };
    });
    const shoulders = row.map(({ x, y, radius }): Ball => ({ x: x + radius * between(-0.8, 0.8), y: y - radius * between(0.1, 0.45), radius: radius * between(0.45, 0.65) }));
    return [...row, ...shoulders];
}

function cloud(width: number, random: () => number): Shape {
    const height = Math.round(width * LOOK.height), balls = heap(width, height, random), size = 128, bumps = hills(size, 16, random);
    const levels = new Uint8Array(width * height), base = height * 0.8;
    for (let i = 0; i < levels.length; i++) {
        const [x, y] = [i % width, Math.trunc(i / width)], bump = bumps[y * size + x]! - 0.5;
        let [inside, light] = [0, 0];
        for (const ball of balls) {
            const [dx, dy] = [(x - ball.x) / ball.radius, (y - ball.y) / ball.radius];
            const depth = 1 - dx * dx - dy * dy + bump * 0.5; // 1 in the middle, 0 at the edge
            if (depth > inside) {
                inside = depth;
                light = 0.62 - dy * 0.6 + bump * 0.5;
            }
        }
        const under = (y - base) / (height - base); // the underside is flat and frayed
        inside = Math.min(inside, under > 0 ? 0.45 - under + bump * 0.5 : 1);
        if (inside > 0.02) {
            const lit = light - 0.55 * Math.max(y / height - 0.35, 0) + (dither(x, y) - 0.5) * 0.24;
            levels[i] = inside < 0.16 ? 1 : lit < 0.32 ? 2 : lit < 0.72 ? 3 : 4;
        }
    }
    return { width, height, levels };
}

export const makeClouds = (): readonly Shape[] => {
    const random = numbers(LOOK.seed);
    return LOOK.widths.map((width) => cloud(width, random));
};

/** Banks of mist, a square that fits together with itself on all sides. */
export function makeMist(size: number): Shape {
    const random = numbers(LOOK.seed), [banks, wisps, threads] = [hills(size, 4, random), hills(size, 9, random), hills(size, 24, random)];
    const levels = new Uint8Array(size * size);
    for (let i = 0; i < levels.length; i++) {
        const dense = banks[i]! * 0.55 + wisps[i]! * 0.3 + threads[i]! * 0.15; // most of it between 0.25 and 0.75
        levels[i] = Math.min(Math.max(Math.floor((dense - 0.24) * 9 + dither(i % size, Math.trunc(i / size))), 0), LEVELS - 1);
    }
    return { width: size, height: size, levels };
}
