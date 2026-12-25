// A new game in Lisbon in which the hero goes into a building at once, and the player answers what is said there: for the conveniences of part 3a (decomp repo, docs/port/conveniences.md).
import assert from "node:assert/strict";
import { g } from "../src/game/gen/globals.ts";
import { ID_NONE } from "../src/game/gen/limits.ts";
import { ds } from "../src/game/machine/mem.ts";
import { setTextShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { ship_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { Player } from "./live-player.ts";
import { Enough, liveGame, STREET, toStreet } from "./live-walk.ts";

export const UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00, ENTER = 0x1C0D, ESC = 0x011B;
/** So long after a text the first key comes, and the next ones so far apart. */
const FIRST = 1000, PAUSE = 400;
/** g.options: the hero's own story. Off, so that it doesn't send him out of the buildings. */
const STORY_ON = 0x40;
/** Town actors, walkers and those who stand. */
const ACTORS = 8;
const LAST_VIEW = 72;
/** UW2_SHOW_TEXTS=1: the texts are printed as they come, with the time, to find out what to answer. */
const SHOW_TEXTS = process.env.UW2_SHOW_TEXTS !== undefined;

/** Joao commands a ship in the first place of his fleet: a Latin rig named "Lisboa", 20 sailors on board, room for 20, and 30 barrels of water and food. At the start he has none. */
export function giveShip(): void {
    const LATIN_RIG = 2, SHIP = 0x10, NAME = "Lisboa";
    Object.assign(ship_slot_ptr(0), { sailors: 20, durability: 60, max_durability: 60, turn: 60, power: 60, guns: 0, ship: 0, status: SHIP });
    Object.assign(supply_ptr(0), { water: 300, food: 300, captain: g.hero_id, morale: 100 });
    const ship = ship_ptr(0);
    [...NAME, "\0"].forEach((c, i) => ds.wr8(ship.name + i, c.charCodeAt(0)));
    Object.assign(ship, { type: LATIN_RIG, flags: 0, max_guns: 0, max_sailors: 20, max_cargo: 200 });
}

/** When a text begins with `said`, the player presses these keys. The steps come in this order; a step waits until the one before has come. A key 0 is a pause. */
export type Step = readonly [said: string, ...keys: number[]];

export interface Visit {
    /** What was written on the screen after the hero went in. */
    readonly texts: string[];
    /** The same with their sources. */
    readonly shown: TextShown[];
    /** What `look` returned at the end. */
    readonly seen: unknown;
}

/** In the street the game is changed by `setup`. */
export interface Where {
    readonly setup?: () => void;
    /** Called at the end, two seconds after the keys of the last step. */
    readonly look?: () => unknown;
    /** These options are on. */
    readonly options?: readonly OptionId[];
}

/**
 * Joao goes into `building` of Lisbon (port/town.ts, Building) right after the start, with nobody in his way and without his story; undefined: he stays in the street. Then the
 * player answers `steps`, the first one from the start on. The test fails if a step doesn't come within two minutes.
 */
export function visit(building: number | undefined, steps: readonly Step[], { setup, look, options = [] }: Where = {}): Visit {
    const player = toStreet(new Player());
    if (building !== undefined) {
        player.plan({ at: STREET + 1000, input: { key: UP } });
    }
    const { game } = liveGame(player);
    options.forEach((id) => setOption(id, true));
    const shown: TextShown[] = [];
    let [begun, next, end] = [false, 0, Infinity];
    let seen: unknown;
    setTextShown((text) => {
        if (!begun) {
            return;
        }
        shown.push(text);
        if (SHOW_TEXTS) {
            console.log(Math.round(player.real), JSON.stringify(text.text));
        }
        if (steps[next] && text.text.startsWith(steps[next]![0])) {
            answer();
        }
    });
    /** The player presses the keys of the next step. */
    const answer = (): void => {
        const keys = steps[next]!.slice(1) as number[];
        keys.forEach((key, i) => key !== 0 && player.plan({ at: player.real + FIRST + PAUSE * i, input: { key } }));
        next++;
        if (next === steps.length) {
            end = player.real + FIRST + PAUSE * keys.length + 2000;
        }
    };
    player.onPublish = () => {
        if (!begun && player.real > STREET) {
            begun = true;
            if (building !== undefined) {
                const door = g.building_entrances.e(building);
                const [view_x, view_y] = [Math.min(Math.max(door.x - 12, 0), LAST_VIEW), Math.min(Math.max(door.y + 1 - 13, 0), LAST_VIEW)];
                Object.assign(g, { town_view_x: view_x, town_view_y: view_y, town_player_x: door.x - view_x, town_player_y: door.y + 1 - view_y });
                for (let i = 0; i < ACTORS; i++) {
                    Object.assign(g.town_actors(i), { x: ID_NONE, y: ID_NONE });
                }
            }
            g.options &= ~STORY_ON;
            setup?.();
            if (building === undefined && steps.length > 0) {
                answer();
            }
        }
        if (player.real > end) {
            seen = look?.();
            throw new Enough();
        }
        assert.ok(player.real < STREET + 120_000, `"${steps[next]?.[0]}" didn't come; the last texts: ${shown.slice(-5).map(({ text }) => text).join(" | ")}`);
    };
    try {
        assert.throws(() => game.start(), Enough);
    } finally {
        setTextShown(undefined);
        options.forEach((id) => setOption(id, false));
    }
    return { texts: shown.map(({ text }) => text), shown, seen };
}
