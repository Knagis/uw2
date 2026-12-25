// Getting into a building also when something is in the way: it's closed, or guards stand at the Harbor.
import { g } from "../../src/game/gen/globals.ts";
import { is_open } from "../../src/game/main_exe/port/doors.ts";
import { Building } from "../../src/game/main_exe/port/town.ts";
import { sleep } from "./crew.ts";
import type { Script } from "./game.ts";
import type { Hands } from "./hands.ts";
import { has_door, way_to } from "./street.ts";

/**
 * In the port of a nation that blockades the hero's, three guards stand around him when he lands by day, and he gets no farther than the Harbor. They go home at 20:00, and after one of three visits to the Harbor
 * between 18:00 and 6:20. So he goes there again and again; each visit takes 40 to 80 minutes. True: the way is free now.
 */
export function* wait_for_guards(h: Hands): Script<boolean> {
    yield* h.leave();
    for (let visits = 0; way_to(Building.lodge) === undefined; visits++) {
        if (visits === 100 || !(yield* h.enter(Building.harbor))) {
            return false;
        }
        yield* h.leave();
    }
    return true;
}

/** Goes into this building; if it's closed, he sleeps in the Lodge until 8:00 first. Afterwards the hero is inside. False: there is none, or he was sent away. */
export function* visit(h: Hands, building: number): Script<boolean> {
    yield* h.leave();
    if (!has_door(building) || (way_to(building) === undefined && !(yield* wait_for_guards(h)))) {
        return false;
    }
    if (!is_open(building, g.time_tick)) {
        if (!(yield* h.enter(Building.lodge))) {
            return false;
        }
        yield* sleep(h);
    }
    return yield* h.enter(building);
}
