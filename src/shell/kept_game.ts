// The running game as the browser keeps it, for a player who leaves the page without saving (store.ts).
import { unpack } from "../game/machine/input_log.ts";
import type { SavedGame } from "../game/main_exe/live_game.ts";
import type { OptionId } from "../game/main_exe/options.ts";
import { thisBuild } from "../game/shared/build.ts";
import type { Place } from "../game/shared/messages.ts";

/** Any version of the port can read `port`, `time` and `place`, so that it can say what it refuses. */
export interface KeptGame {
    /** The build of the port that has kept it (thisBuild). What is in `game` only fits the same program: it is full of the port's own variables. */
    readonly port: string;
    /** Milliseconds since 1970. */
    readonly time: number;
    readonly place: Place;
    readonly game: SavedGame;
    /** The game from before a battle that the player has lost. */
    readonly lost?: true;
}

/** Can this version go on with it? */
export const isOurs = (kept: KeptGame, port = thisBuild()): boolean => kept.port === port;

/** The options that are on when the game goes on: those of its snapshot, with what the player has switched since. */
export function optionsOf({ snapshot, inputs }: SavedGame): Set<OptionId> {
    const on = new Set(snapshot.device.options);
    for (const { input } of unpack(inputs)) {
        if ("option" in input) {
            on[input.value ? "add" : "delete"](input.option);
        }
    }
    return on;
}

/** "On Dec 16, 2026, 2:05 PM you left Joao Franco in Lisbon, May 17, 1522." Or: at sea. Or that he has lost a battle, and where the game goes on then if this version can go on with it. */
export function describeKept(kept: KeptGame, port = thisBuild()): string {
    const { time, place, lost } = kept;
    const left = new Date(time).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
    if (!lost) {
        return `On ${left} you left ${place.hero} ${describePlace(place)}.`;
    }
    return `On ${left} you lost a battle as ${place.hero}.${isOurs(kept, port) ? ` The game will automatically go back to before it: ${describePlace(place)}.` : ""}`;
}

/** "in Lisbon, May 17, 1522" */
export const describePlace = ({ port, date }: Place): string => `${port === undefined ? "at sea" : `in ${port}`}, ${date}`;
