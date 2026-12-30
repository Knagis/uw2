// Makes the bot's start: Ali in Istanbul, after the first chapter of his story has given him his ship, his friend Salim and 4,500 gold. Played from New Game on through the game's menus and streets, with
// the live game's clock and a player who takes his time, so that it is a game that somebody could have saved. Always the same, bit by bit.
//   node scripts/bot/make_start.ts        writes scripts/bot/start/KOUKAI2.DAT
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { g } from "../../src/game/gen/globals.ts";
import { Building } from "../../src/game/main_exe/port/town.ts";
import { fleet_count_active_ships } from "../../src/game/main_exe/port/ships.ts";
import { onlyArguments } from "../arguments.ts";
import { Keys, Stuck } from "./device.ts";
import { play, savesNow, type Script } from "./game.ts";
import { Hands, save } from "./hands.ts";
import { way_to } from "./street.ts";

export const START = resolve(import.meta.dirname, "start/KOUKAI2.DAT");
const NEW_GAME = 1, TITLE_MENU = 56, ALI = 5;

/** Walks through the streets into this building, and leaves it as soon as nobody has anything more to say. */
function* walk_in(h: Hands, building: number): Script {
    const { tick, day } = g.date;
    for (let steps = 0; g.date.tick === tick && g.date.day === day; steps++) {
        if (steps > 2000) {
            throw new Stuck(`no way to building ${building}`);
        }
        const key = way_to(building);
        yield* h.answer(key === undefined ? undefined : { key: key as typeof Keys.up });
        // what a story asks is accepted; in the building itself there is nothing to do
        yield* h.until((now) => now.kind === "street");
    }
}

/** YES and "Accept" to all that the first chapter asks, and Esc in the buildings' menus. */
function* first_chapter(h: Hands): Script {
    yield* h.answer(h.now.kind === "street" ? undefined : h.now.kind === "menu" && (h.now.yes_no || h.now.menu === undefined) ? { item: 0 } : { key: Keys.esc });
}

function* begin(h: Hands): Script {
    h.now = yield undefined;
    yield* h.choose(TITLE_MENU, NEW_GAME);
    for (let hero = 0; hero < ALI; hero++) {
        yield* h.answer({ key: Keys.right });
    }
    yield* h.answer({ key: Keys.enter });
    yield* h.say(true);
    yield* h.answer({ name: "" }); // his own names
    yield* h.answer({ name: "" });
    yield* h.say(true);
    yield* h.until((now) => now.kind === "street");

    // the wreck of Salim's father; then everybody who might give money; then the ship is ready
    for (const building of [Building.shipyard, Building.lodge, Building.pub, Building.harbor, Building.bank, Building.shipyard]) {
        yield* walk_in(h, building);
    }
    if (fleet_count_active_ships() !== 1) {
        throw new Stuck("he has no ship");
    }
    yield* save(h);
}

/** Returns KOUKAI2.DAT with the start in its first slot, and how long the player has played, in seconds. */
export function make_start(): { readonly saves: Uint8Array; readonly seconds: number } {
    const { seconds } = play(undefined, begin(new Hands(first_chapter)), { slowly: true });
    return { saves: savesNow(), seconds: seconds! };
}

if (import.meta.main) {
    onlyArguments([]);
    const { saves, seconds } = make_start();
    mkdirSync(resolve(START, ".."), { recursive: true });
    writeFileSync(START, saves);
    console.log(`${START}: ${saves.length} bytes, ${Math.round(seconds)} s of playing; ${g.gold} gold, tick ${g.date.tick}`);
}
