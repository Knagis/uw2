// Option `ruler_ships` (decomp repo, docs/port/ruler_ships.md): a ship from the ruler for each new title. Which titles still have one for the hero, and which one it is. Kept beside the game's memory, and with a
// saved game behind the slots of KOUKAI2.DAT. How the hero gets it is in palace.ts, the ship itself in the dock (moor.ts) and so in the original's own tables.
import { g } from "../../gen/globals.ts";
import type { ShipTypeId } from "../../gen/ids.ts";
import { FLEET_SHIPS } from "../../gen/limits.ts";
import { RULER_HULLS, RULER_RAISES_TO, RULER_SHIPS, SHIPS, type Track, TRACKS } from "../../shared/rules.ts";
import { is_object } from "../../shared/save_extras.ts";
import { u8 } from "../../x86/int.ts";
import type { KeptWithSave } from "../core/save_extras.ts";
import { fame_ptr, ship_ptr, ship_slot_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { is_ship } from "./ships.ts";

/** From Squire to Duke. */
const TITLES_WITH_SHIP: readonly u8[] = RULER_SHIPS.flatMap(({ titles }) => titles);

/** A ship that the ruler has for the hero. */
export interface RulerShip {
    /** The title for which it is. */
    readonly title: u8;
    readonly tier: u8;
    readonly type: ShipTypeId;
    /** The wood of its hull. */
    readonly hull: u8;
}
interface RulerShipsState {
    readonly counted: u8;
    readonly since: u8;
    readonly waiting: readonly u8[];
    readonly last: u8;
}

const FAME_OF = { trade: "trade", war: "piracy", adventure: "adventure" } as const satisfies Record<Track, string>;
/** The track of the hero's greatest fame; of equal ones the first. */
function best_track(): Track {
    const fame = fame_ptr(g.hero_id);
    return TRACKS.reduce((best, track) => (fame[FAME_OF[track]] > fame[FAME_OF[best]] ? track : best));
}

/** The tier of a type of ship on this track. One that isn't there counts with the lowest that it has on the others. */
function tier_on(track: Track, type: ShipTypeId): number {
    const ship = SHIPS[type]!;
    return ship[track] ?? Math.min(...TRACKS.flatMap((other) => ship[other] ?? []));
}
/** The lowest tier in the hero's fleet, without the docks. 0: he has no ship. */
function worst_tier(track: Track): number {
    const tiers: number[] = [];
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const place = ship_slot_ptr(slot);
        if (is_ship(place)) {
            tiers.push(tier_on(track, ship_ptr(place.ship).type));
        }
    }
    return tiers.length > 0 ? Math.min(...tiers) : 0;
}

class RulerShipsWaiting {
    /** The highest title that has had its ship; also if the hero never asked for it. */
    #counted: u8 = 0;
    /** Titles below this one don't count: the one that he had when the option was switched on. */
    #since: u8 = 0;
    /** The titles for which a ship waits, the lowest first. */
    #waiting: readonly u8[] = [];
    /** The tier of the last ship that he got. 0: none yet. */
    #last: u8 = 0;

    /** Counts the hero's new titles. To be called whenever he gets one, with the option off, too, and before anybody wants to know what waits. */
    public count(): void {
        const { title } = fame_ptr(g.hero_id);
        if (!opt.ruler_ships || title < this.#since) {
            this.#since = title;
        }
        if (opt.ruler_ships) {
            const added = TITLES_WITH_SHIP.filter((one) => one > this.#counted && one >= this.#since && one <= title);
            this.#waiting = [...this.#waiting, ...added];
            this.#counted = added.at(-1) ?? this.#counted;
        }
    }

    /** The ship that he gets if he asks now, by his fame and his fleet of today. Undefined: none waits. */
    public get next(): RulerShip | undefined {
        this.count();
        const [title] = this.#waiting, own = RULER_SHIPS.find(({ titles }) => title !== undefined && titles.includes(title));
        if (title === undefined || !own) {
            return undefined;
        }
        const track = best_track(), tier = Math.max(own.tier, this.#last, Math.min(worst_tier(track), RULER_RAISES_TO));
        const row = RULER_SHIPS.find((one) => one.tier >= tier)!;
        return { title, tier: row.tier, type: row[track], hull: RULER_HULLS[own.titles[0] === title ? 0 : 1] };
    }
    /** He has got it. */
    public take({ title, tier }: RulerShip): void {
        this.#waiting = this.#waiting.filter((one) => one !== title);
        this.#last = tier;
    }
    /** His country doesn't like him any more: what still waits is gone. */
    public lose(): void {
        this.count();
        this.#waiting = [];
    }

    /** Another game, new or loaded: its title is the first that counts. */
    public forget(): void {
        this.restore(undefined);
    }
    public save(): RulerShipsState {
        return { counted: this.#counted, since: this.#since, waiting: this.#waiting, last: this.#last };
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: RulerShipsState | undefined): void {
        this.#counted = state?.counted ?? 0;
        this.#since = state?.since ?? fame_ptr(g.hero_id).title;
        this.#waiting = state?.waiting ?? [];
        this.#last = state?.last ?? 0;
    }
}
export const ruler_ships = new RulerShipsWaiting();

const FILE_VERSION = 1;

/** For a saved game: `{ v: 1, counted: 4, waiting: [3, 4], last: 2 }`. With the option off, too, or each title could bring its ship again. */
export const ruler_ships_in_file: KeptWithSave = {
    save() {
        ruler_ships.count();
        const { counted, waiting, last } = ruler_ships.save();
        return counted > 0 ? { v: FILE_VERSION, counted, waiting, last } : undefined;
    },
    /** What doesn't look right is left out. */
    load(data) {
        const { counted, waiting, last } = is_object(data) && data.v === FILE_VERSION ? data : {};
        const highest = TITLES_WITH_SHIP.find((title) => title === counted);
        if (highest !== undefined) {
            ruler_ships.restore({
                ...ruler_ships.save(), counted: highest, waiting: TITLES_WITH_SHIP.filter((title) => title <= highest && Array.isArray(waiting) && waiting.includes(title)),
                last: RULER_SHIPS.find(({ tier }) => tier === last)?.tier ?? u8(0),
            });
        }
    },
};
