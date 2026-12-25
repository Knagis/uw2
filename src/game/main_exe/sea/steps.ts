// What the steps of all fleets in the loaded piece of the sea have in common (sea.md sections 4 and 5; JohanLi's at-sea.md). A tile has 60 parts in x and
// in y, and a fleet with a speed of 40 half knots sails 40 of them in a tick. So it goes to the next tile every few ticks, one at most.
import { g } from "../../gen/globals.ts";
import type { Fleet } from "../../gen/types.ts";
import { imul16, irem16, s16, type s8, u16, u8 } from "../../x86/int.ts";
import { PART_WIDTH, WORLD_HEIGHT, WORLD_WIDTH } from "../world/local_route.ts";

/** Parts of a tile, the same in x and y: fleet_t.sub_x and sub_y are 0 to 59. */
export const TILE_PARTS = 60;

/** fleet_t.heading of a fleet that doesn't sail. 0 to 7: north, then clockwise. */
export const STOPPED = 8;

/** Where the wind or the current goes to, like fleet_t.heading, and how strong it is. `flow`: g.wind or g.current. */
export const direction_of = (flow: u8): u8 => (flow & 0x38) >> 3;
export const strength_of = (flow: u8): u8 => flow & 7;

/** What a step does in x, or in y. */
export interface Advance {
    /** Parts of a tile that the fleet goes in this step, negative to the west and north. */
    readonly velocity: s8;
    /** Where it is then, in parts of a tile: below 0 or above 59 if that's on another tile. */
    readonly sub: u8;
    /** Does it come to the next tile (1), to the one before (-1), or does it stay on its own (0)? */
    readonly tiles: s16;
}

/** The fleet is on this tile now: `x` counts from where the loaded part of the world begins. In the east the world goes on in the west, and 1 above 0. */
export function arrive_on_tile(fleet: Fleet, x: s16, y: s16, across: Advance, down: Advance): void {
    fleet.x = u16(irem16(s16(x + imul16(g.map_part, PART_WIDTH) + WORLD_WIDTH), WORLD_WIDTH));
    fleet.y = u16(irem16(s16(y + WORLD_HEIGHT), WORLD_HEIGHT));
    fleet.sub_x = u8(across.sub - imul16(across.tiles, TILE_PARTS));
    fleet.sub_y = u8(down.sub - imul16(down.tiles, TILE_PARTS));
}

/** There is land in front of the fleet, but not in the direction as a whole: it goes as near to the land as it can and slides along the coast. */
export function slide_along_coast(fleet: Fleet, across: Advance, down: Advance): void {
    const sub = ({ velocity, sub: there, tiles }: Advance): u8 => (tiles === 0 ? there : velocity > 0 ? TILE_PARTS - 1 : 0);
    fleet.sub_x = sub(across);
    fleet.sub_y = sub(down);
}

/**
 * Tries a step in the direction `heading`; if there is land, in the one to the right of it, then in the one to the left. `step` returns true for land.
 * Returns true if there is land in all three.
 */
export function step_or_turn(heading: u8, step: (heading: u8) => boolean): boolean {
    return step(heading) && step(u8((heading + 1) & 7)) && step(u8((heading - 1) & 7));
}
