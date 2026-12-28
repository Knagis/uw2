// Option `ship_directions`: at sea a ship looks like where it sails to, in eight directions. The game has pictures of its ships at sea only for north, east, south and west; those in battles (HDAT.PUT)
// are the same ships, and among their six directions are the four between (decomp repo, docs/port/ship_icons.md).
import { g } from "../../gen/globals.ts";
import type { Fleet } from "../../gen/types.ts";
import { dos } from "../../machine/dos.ts";
import { s16 } from "../../x86/int.ts";
import { RouteFlag } from "../world/fleets.ts";
import { next_goal } from "../world/navigation.ts";
import { SeaState } from "./sea_state.ts";

/** A direction: 0 north, then clockwise up to 7. The odd ones are diagonal. */
export type Direction = number;
/** How far each of them goes to the right and down. */
const WAYS: readonly (readonly [right: number, down: number])[] = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];

// ------------------------------------------------------------ where a ship points
/** A way in tiles, seen from the fleet. */
type Way = readonly [right: number, down: number];
/** So near to the point that a fleet sails for, one tile more or less is another direction. */
const NEAR = 2;

/** Where the fleet sails for, as seen from it, in tiles. Undefined: it doesn't steer by itself, has no way yet, or is almost there. */
function way_ahead(fleet: Fleet): Way | undefined {
    const by_hand = fleet.p === g.hero_fleet.p && (g.sea_state & SeaState.to_destination) === 0;
    const { flags } = fleet.route;
    if (by_hand || ((flags & RouteFlag.needs_route) !== 0 && (flags & (RouteFlag.to_dest | RouteFlag.to_waypoint)) === 0)) {
        return undefined;
    }
    const to = next_goal(fleet), [right, down] = [s16(to.x - fleet.x), s16(to.y - fleet.y)];
    return Math.max(Math.abs(right), Math.abs(down)) < NEAR ? undefined : [right, down];
}

/** The direction that is nearest to this way: a diagonal one if its shorter side is more than 5/12 of the longer one, the tangent of 22.5 degrees. */
function nearest([right, down]: Way): Direction {
    const [far_right, far_down] = [Math.abs(right), Math.abs(down)];
    const is_diagonal = 12 * Math.min(far_right, far_down) > 5 * Math.max(far_right, far_down);
    const [to_right, to_down] = [is_diagonal || far_right > far_down ? Math.sign(right) : 0, is_diagonal || far_right <= far_down ? Math.sign(down) : 0];
    return WAYS.findIndex(([x, y]) => x === to_right && y === to_down);
}

/** Is this way less than 30 degrees (tangent 4/7) off the direction? Another one would be nearer from 22.5 degrees on. */
function is_along([right, down]: Way, direction: Direction): boolean {
    const [to_right, to_down] = WAYS[direction]!;
    const along = right * to_right + down * to_down, across = Math.abs(right * to_down - down * to_right);
    return 7 * across < 4 * along;
}

/** Are these two the same or neighbours? */
const is_beside = (a: Direction, b: Direction): boolean => ((a - b + 1) & 7) <= 2;

/**
 * Which way the ships point. On the way to a destination a fleet goes a straight line in steps of its eight headings, so its heading changes between two of them nearly all the time; there a ship
 * points to where the line leads, and turns only when that is clearly another direction. Steered by hand, it points where it is steered.
 */
class ShownDirections {
    readonly #last = new Map<number, Direction>();

    public of(fleet: Fleet): Direction {
        const heading = fleet.heading & 7, way = way_ahead(fleet), last = this.#last.get(fleet.p);
        let shown = way ? nearest(way) : heading;
        if (last !== undefined && (way ? is_along(way, last) : fleet.p !== g.hero_fleet.p || (g.sea_state & SeaState.to_destination) !== 0)) {
            shown = last;
        }
        if (!is_beside(shown, heading)) { // it goes around something
            shown = heading;
        }
        this.#last.set(fleet.p, shown);
        return shown;
    }

    /** The view is built anew: nothing was shown before. */
    public clear(): void {
        this.#last.clear();
    }
}

/** @unsaved only for drawing: a game that goes on begins with the nearest direction */
export const shown_directions = new ShownDirections();

// ------------------------------------------------------------ pictures
const FILE = "HDAT.PUT";
/** The ships in it: 32 x 32 pixels, first a mask (1 = transparent), then for every 8 pixels a byte of each of the four planes. Six directions each of the hero's ship with sails, of others, and the same with oars. */
const SHIPS = 0x1A00, SHIP_BYTES = 0x280, FACINGS = 6, MASK_BYTES = 0x80;
const SIZE = 32, CLEAR = 0xFF;
/** Which of the six is this diagonal direction. */
const FACING: Readonly<Record<Direction, number>> = { 1: 1, 3: 2, 5: 4, 7: 5 };

/** The colours of a ship as it is in battles, row by row, or CLEAR. */
function battle_ship(file: Uint8Array, set: number, facing: number): Uint8Array {
    const mask = SHIPS + (set * FACINGS + facing) * SHIP_BYTES, picture = mask + MASK_BYTES;
    return Uint8Array.from({ length: SIZE * SIZE }, (_, i) => {
        const [row, byte, bit] = [i >> 5, (i & 31) >> 3, 7 - (i & 7)];
        const plane = (n: number): number => ((file[picture + 16 * row + 4 * byte + n]! >> bit) & 1) << n;
        return (file[mask + 4 * row + byte]! >> bit) & 1 ? CLEAR : plane(0) + plane(1) + plane(2);
    });
}

/** Rows of the sea at the foot of the picture. */
const WATER_ROW = 29;
/** Where the pennant of a ship with oars moves: x, y, width, height. */
const PENNANTS: Readonly<Record<Direction, readonly [x: number, y: number, w: number, h: number]>> = { 1: [23, 2, 5, 4], 3: [24, 6, 4, 4], 5: [4, 6, 6, 4], 7: [3, 3, 7, 4] };

/**
 * The second picture, which takes turns with the first one. Battles have none, so it is made as those at sea differ: a ship with sails goes down a row, into the water; of one with oars, the oars
 * move at their ends, and the pennant.
 */
function second_picture(first: Uint8Array, has_sails: boolean, direction: Direction): Uint8Array {
    const second = first.slice();
    const copy = (x: number, y: number, from_x: number, from_y: number): void => {
        second[SIZE * y + x] = from_x < 0 || from_x >= SIZE || from_y < 0 ? CLEAR : first[SIZE * from_y + from_x]!;
    };
    for (let x = 0; x < SIZE; x++) {
        for (let y = 0; y < SIZE; y++) {
            if (has_sails && y < WATER_ROW) {
                copy(x, y, x, y - 1);
            } else if (!has_sails && y >= WATER_ROW) {
                copy(x, y, direction < 4 ? x - 1 : x + 1, y);
            }
        }
    }
    const [left, top, w, h] = PENNANTS[direction]!;
    for (let y = top; !has_sails && y < top + h; y++) {
        for (let x = left; x < left + w; x++) {
            copy(x, y, x, y + 1);
        }
    }
    return second;
}

const PACKED_BYTES = 0x200;
/** As gfx_put_sprite_masked wants it: for each 16 pixels a mask and three planes. */
function packed(colours: Uint8Array): Uint8Array {
    const bytes = new Uint8Array(PACKED_BYTES);
    colours.forEach((colour, i) => {
        const at = (i >> 5) * 16 + ((i & 31) >> 4) * 8 + ((i & 15) >> 3), bit = 0x80 >> (i & 7);
        if (colour === CLEAR) {
            bytes[at]! |= bit;
        } else {
            [0, 1, 2].filter((plane) => colour & (1 << plane)).forEach((plane) => (bytes[at + 2 + 2 * plane]! |= bit));
        }
    });
    return bytes;
}

/** @unsaved always the same */
const pictures = new Map<string, Uint8Array>();

/** A ship that points in this diagonal direction, for gfx_put_sprite_masked. `step`: 0 or 1, the two pictures take turns. */
export function diagonal_ship(is_hero: boolean, has_sails: boolean, direction: Direction, step: number): Uint8Array {
    const key = `${is_hero} ${has_sails} ${direction} ${step}`;
    let picture = pictures.get(key);
    if (!picture) {
        const first = battle_ship(dos.contents(FILE)!, (is_hero ? 0 : 1) + (has_sails ? 0 : 2), FACING[direction]!);
        picture = packed(step === 0 ? first : second_picture(first, has_sails, direction));
        pictures.set(key, picture);
    }
    return picture;
}
