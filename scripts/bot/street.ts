// The hero's way through the streets, and where the doors are.
import { g } from "../../src/game/gen/globals.ts";
import { town_is_night, town_walker_is_blocked } from "../../src/game/main_exe/port/town.ts";
import { s16, u16 } from "../../src/game/x86/int.ts";
import { Keys } from "./device.ts";

/** The map has 96 x 96 tiles, a person covers 2 x 2 of them, and the view 24 x 24. */
const WIDTH = 96, PLACES = 95, LAST_VIEW = 72;
const BUILDINGS = 12;
const FIRST_STANDING = 4, ACTORS = 8;
const STEPS = [[0, -1, Keys.up], [1, 0, Keys.right], [0, 1, Keys.down], [-1, 0, Keys.left]] as const;

const place = (x: number, y: number): number => y * WIDTH + x;
const hero_at = (): number => place(g.town_view_x + g.town_player_x, g.town_view_y + g.town_player_y);
const door_at = (building: number): number => {
    const { x, y } = g.building_entrances.e(building);
    return place(x, y);
};

/** Does this port have such a building? If not its door is at 255, 255; in a supply port, which has only a Harbor, at 0, 0. */
export const has_door = (building: number): boolean => {
    const { x } = g.building_entrances.e(building);
    return x > 0 && x < PLACES;
};

/** Can he stand there? People who stand still are in his way, the walkers will have gone on. */
function is_free(at: number): boolean {
    const x = at % WIDTH, y = (at - x) / WIDTH;
    if (x >= PLACES || y >= PLACES || town_walker_is_blocked(u16(at + WIDTH))) {
        return false;
    }
    for (let i = FIRST_STANDING; i < ACTORS && !town_is_night(); i++) {
        const actor = g.town_actors(i);
        if (Math.abs(actor.x - x) <= 1 && Math.abs(actor.y - y) <= 1) {
            return false;
        }
    }
    return true;
}

/** The next key on the shortest way to this building's door, without stepping on another one. Undefined: there is no way. */
export function way_to(building: number): number | undefined {
    const from = hero_at(), door = door_at(building);
    const closed = new Set<number>();
    for (let i = 0; i < BUILDINGS; i++) {
        if (has_door(i) && i !== building) {
            closed.add(door_at(i));
        }
    }
    const first = new Map<number, number>([[from, 0]]);
    for (const at of first.keys()) { // new ones come behind it
        for (const [dx, dy, key] of STEPS) {
            const next = at + dy * WIDTH + dx;
            if (next < 0 || first.has(next) || closed.has(next) || !(next === door ? dy === -1 : is_free(next))) {
                continue;
            }
            const began = at === from ? key : first.get(at)!;
            if (next === door) {
                return began;
            }
            first.set(next, began);
        }
    }
    return undefined;
}

/** Is somebody on this door or in front of it? He would be in the hero's way, and speak to him. */
export function is_door_blocked(building: number): boolean {
    const { x, y } = g.building_entrances.e(building);
    for (let i = 0; i < ACTORS && !town_is_night(); i++) {
        const actor = g.town_actors(i);
        if (Math.abs(actor.x - x) <= 1 && actor.y >= y - 1 && actor.y <= y + 2) {
            return true;
        }
    }
    return false;
}

/** The hero stands in front of this door at once: walking takes no time of the day. */
export function stand_before(building: number): void {
    const { x, y } = g.building_entrances.e(building);
    const [view_x, view_y] = [Math.min(Math.max(x - 12, 0), LAST_VIEW), Math.min(Math.max(y + 1 - 13, 0), LAST_VIEW)];
    Object.assign(g, { town_view_x: s16(view_x), town_view_y: s16(view_y), town_player_x: s16(x - view_x), town_player_y: s16(y + 1 - view_y) });
}
