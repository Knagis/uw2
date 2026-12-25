// Sends the running game to the page, which keeps it for a player who closes the page without saving (decomp repo,
// docs/port/architecture.md 12.4 P2). Every two seconds, because a page that is being closed has no time to ask for it, and when the page
// asks.
import { g } from "../gen/globals.ts";
import { ID_NONE } from "../gen/limits.ts";
import { plainText } from "../machine/text_trace.ts";
import { port_ptr } from "../main_exe/core/tables.ts";
import type { LiveGame, SavedGame } from "../main_exe/live_game.ts";
import type { InputRing } from "../shared/input_ring.ts";
import type { Place } from "../shared/messages.ts";

const EVERY_MS = 2000;
const FIRST_YEAR = 1501;

export class Keeper {
    readonly #ring: InputRing;
    readonly #game: LiveGame;
    readonly #send: (game: SavedGame, place: Place) => void;
    #asked = 0;
    #next = 0;
    #sent: SavedGame | undefined;

    public constructor(ring: InputRing, game: LiveGame, send: (game: SavedGame, place: Place) => void) {
        this.#ring = ring;
        this.#game = game;
        this.#send = send;
    }

    /** Call it with every picture. */
    public look(): void {
        const now = performance.now(), asks = this.#ring.keepAsked, asked = asks !== this.#asked;
        if (now < this.#next && !asked) {
            return;
        }
        this.#asked = asks;
        this.#next = now + EVERY_MS;
        const game = this.#game.save();
        // In a menu where the player does nothing, only time passes. The moment after his last key is as good, and sooner reached again
        if (game && (asked || game.snapshot !== this.#sent?.snapshot || game.inputs.length !== this.#sent.inputs.length)) {
            this.#sent = game;
            this.#send(game, placeNow());
        }
    }
}

/** Where the game is now. */
export function placeNow(): Place {
    const { year, month, day } = g.date;
    return {
        hero: `${plainText(g.hero.given_name)} ${plainText(g.hero.family_name)}`,
        port: g.cur_port === ID_NONE ? undefined : plainText(port_ptr(g.cur_port).name),
        date: `${plainText(g.month_abbrev_ptrs(month))} ${day + 1}, ${year + FIRST_YEAR}`,
    };
}
