// Keeps the last day at sea, so that a player who has lost a battle can go back to before it (decomp repo, docs/port/slice4/README.md 7.6). The page has to keep that moment: this Worker may be gone
// when the battle is lost, because the page was closed in the meantime. It also tells the page when a game has ended in another way: then there is nothing left to go on with.
import { g } from "../gen/globals.ts";
import type { Fleet } from "../gen/types.ts";
import { type GameEvent, setGameListener } from "../machine/game_events.ts";
import { ds } from "../machine/mem.ts";
import { Ending } from "../main_exe/core/ending.ts";
import { fleet_ptr, person_ptr } from "../main_exe/core/tables.ts";
import type { LiveGame, LiveSnapshot, SavedGame } from "../main_exe/live_game.ts";
import { WORLD_W } from "../main_exe/sea/position.ts";
import type { Place } from "../shared/messages.ts";
import { placeNow } from "./keeper.ts";

/** So many of LiveGame's moments at sea: they are 8 steps of 20 minutes apart, so this is more than a day. Each has less than 2 MB. */
const KEPT = 12;
/** Somebody who attacks comes from at least so many tiles away: there he is just in the picture, which shows 12 to each side. From there he needs most of a day. */
const FAR = 10;

interface Moment {
    readonly game: SavedGame;
    readonly place: Place;
}

export interface BattleListener {
    /** A battle begins. `game`: a moment before it. */
    readonly began: (game: SavedGame, place: Place) => void;
    /** He has lost it, and the original has shown how the game ends. Now the title menu comes. */
    readonly lost: () => void;
    /** The game has ended in another way, e.g. by End Game, and the title menu comes. */
    readonly over: () => void;
}

export class BeforeBattle {
    readonly #game: LiveGame;
    readonly #tell: BattleListener;
    /** The oldest first; or only one in a town. */
    #moments: Moment[] = [];
    #is_lost = false;
    /** Has the running game come to a moment from which it can go on? */
    #has_begun = false;

    public constructor(game: LiveGame, tell: BattleListener) {
        this.#game = game;
        this.#tell = tell;
        setGameListener((event) => this.#hear(event), "game");
    }

    /** Call it at every moment from which the game can go on (LiveGame.onResumable). */
    public look(): void {
        const { lastGame: now } = this.#game, from = now?.snapshot.from;
        this.#has_begun = true;
        if (!now || from === "battle") {
            return;
        }
        this.#moments = from === "town" ? [] : this.#moments.filter(({ game }) => game.reads < now.reads).slice(1 - KEPT); // later ones: the game has gone back
        this.#moments.push({ game: now, place: placeNow() });
    }

    #hear(event: GameEvent): void {
        switch (event.kind) {
            case "newGame":
            case "gameLoaded":
                this.#forget();
                break;
            case "battleBegan": {
                const moment = event.attacker === g.hero_id ? this.#moments.at(-1) : this.#before(fleet_ptr(person_ptr(event.attacker).fleet));
                if (moment) {
                    this.#tell.began(moment.game, moment.place);
                }
                break;
            }
            case "gameOver":
                this.#is_lost = event.reason === Ending.defeated;
                break;
            case "titleMenu":
                if (this.#is_lost || this.#has_begun) {
                    this.#forget();
                    this.#tell[this.#is_lost ? "lost" : "over"]();
                }
                this.#is_lost = this.#has_begun = false;
        }
    }

    /** Nothing from before belongs to the game that begins now. */
    #forget(): void {
        this.#moments = [];
        this.#game.forget();
    }

    /** The last moment when this fleet wasn't near the hero yet; or else the first one there is. */
    #before(attacker: Fleet): Moment | undefined {
        return this.#moments.findLast(({ game: { snapshot } }) => distance(snapshot, attacker, g.hero_fleet) >= FAR) ?? this.#moments[0];
    }
}

/** How many tiles these two were from each other at that moment, to the side or up and down. */
function distance({ parts: { memory } }: LiveSnapshot, one: Fleet, other: Fleet): number {
    const at = ({ p }: Fleet): [x: number, y: number] => { // they are the first two fields of fleet_t
        const [x_low, x_high, y_low, y_high] = memory.subarray((ds.number << 4) + p) as unknown as [number, number, number, number];
        return [x_low | x_high << 8, y_low | y_high << 8];
    };
    const [[x, y], [other_x, other_y]] = [at(one), at(other)];
    const dx = Math.abs(x - other_x);
    return Math.max(Math.min(dx, WORLD_W - dx), Math.abs(y - other_y));
}
