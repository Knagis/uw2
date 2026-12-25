// The hero at sea: Auto Sail to a port that he knows, or steering with the number keys, as a player does who knows from a guide where a port is. In both cases he goes in with Port Call.
import { g } from "../../src/game/gen/globals.ts";
import type { PortId } from "../../src/game/gen/ids.ts";
import { port_ptr } from "../../src/game/main_exe/core/tables.ts";
import { SeaState } from "../../src/game/main_exe/sea/sea_state.ts";
import { List } from "../../src/game/main_exe/ui/list.ts";
import { Keys, Stuck } from "./device.ts";
import type { Script } from "./game.ts";
import { describe, type Hands } from "./hands.ts";
import { FAR, HEIGHT, is_sea, type Way, way_to, way_to_port, WIDTH } from "./world.ts";

/** The menu Navigation, under way and at anchor. */
const NAVIGATION = [29, 46] as const;
const Command = { auto_sail: 0, anchor: 1, port_call: 2 } as const;

/** Opens the menu Navigation at sea and chooses. The game can lose the key, e.g. after a storm has sunk a ship; then he presses it again. */
function* navigation(h: Hands, item: number): Script {
    for (let tries = 0; tries < 10 && (tries === 0 || h.now.kind === "sea"); tries++) {
        yield* h.answer({ key: Keys.f4 });
    }
    const open = NAVIGATION.find((id) => h.sees_menu(id));
    if (open === undefined) {
        throw new Stuck(`the menu Navigation was expected, not ${describe(h.now)}`);
    }
    yield* h.choose(open, item);
}

/** The first mate takes the fleet to this port. False: he can't (Celestial Navigation), or the hero doesn't know it. */
export function* auto_sail(h: Hands, port: PortId): Script<boolean> {
    yield* navigation(h, Command.auto_sail);
    if (!h.sees_list(List.port)) {
        return false;
    }
    const chosen = yield* h.choose_in_list(List.port, port);
    if (!chosen) {
        yield* h.answer({ key: Keys.esc });
    }
    return chosen;
}

/** The port is on the hero's map (port_t.flags). */
const KNOWN = 0x10;
export const is_known = (port: PortId): boolean => (port_ptr(port).flags & KNOWN) !== 0;

/** 0 to 7, north first and clockwise: the steps, and the keys of the number pad that steer there. */
const STEPS = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;
const STEER = [0x4838, 0x4939, 0x4D36, 0x5133, 0x5032, 0x4F31, 0x4B34, 0x4737] as const;

const steps_left = (way: Way, x: number, y: number): number => (y < 0 || y >= HEIGHT ? FAR : way[y * WIDTH + ((x + WIDTH) % WIDTH)]!);

/** The best heading from here: each step of it brings the fleet nearer. Of several the present one, else the one that is good for the longest time. Undefined: there is no way. */
function best_heading(way: Way, x: number, y: number, present: number): number | undefined {
    const left = steps_left(way, x, y);
    let best: number | undefined, longest = 0;
    for (const [heading, [dx, dy]] of STEPS.entries()) {
        let n = 0;
        while (n < 40 && n < left && steps_left(way, x + dx * (n + 1), y + dy * (n + 1)) === left - n - 1) {
            n++;
        }
        if (n > 0 && heading === present) {
            return heading;
        }
        if (n > longest) {
            [best, longest] = [heading, n];
        }
    }
    return best;
}

/** One step of the time under his own command: steers for the port, or goes in when he is beside it. */
function* steer(h: Hands, port: PortId, way: Way): Script {
    if (steps_left(way, g.hero_fleet.x, g.hero_fleet.y) === 0 && is_known(port)) {
        yield* navigation(h, Command.port_call);
    } else {
        yield* steer_along(h, way);
    }
}
/** One step of the time on this way. */
function* steer_along(h: Hands, way: Way): Script {
    const { x, y, heading } = g.hero_fleet;
    if (!is_sea(x, y) || steps_left(way, x, y) === FAR) {
        throw new Stuck(`no way by sea from ${x}, ${y}`);
    }
    const best = best_heading(way, x, y, heading);
    const goes_there = best === heading && (g.sea_state & (SeaState.anchored | SeaState.to_destination)) === 0;
    yield* h.answer(best === undefined || goes_there ? undefined : { key: STEER[best]! });
}

/** Steers to within so many places of this one; the hero is at sea. */
export function* sail_near(h: Hands, x: number, y: number, near: number): Script {
    for (const way = way_to([[x, y]]); steps_left(way, g.hero_fleet.x, g.hero_fleet.y) > near;) {
        yield* (h.now.kind === "sea" ? steer_along(h, way) : h.interrupt(h));
    }
}

/**
 * Sails to this port and goes in; the hero is at sea. With Auto Sail if he knows it and his first mate can, else, or when that finds no way, he steers himself. What comes between is answered by
 * h.interrupt.
 */
export function* sail_to(h: Hands, port: PortId, { by_hand = false } = {}): Script {
    let auto = !by_hand && is_known(port) && (yield* auto_sail(h, port));
    while (h.now.kind !== "street") {
        if (h.sees_yes_no && g.cur_port === port) {
            yield* h.say(true); // "Commodore, we're going to stop in Lisbon. Is this OK?"
        } else if (h.now.kind === "sea" && auto && (g.sea_state & SeaState.to_destination) === 0) {
            auto = false; // he has stopped, e.g. after a battle or because there is no way over the points that he knows
        } else if (h.now.kind === "sea" && !auto) {
            yield* steer(h, port, way_to_port(port));
        } else {
            yield* h.interrupt(h);
        }
    }
}
