// Option `merchant_gives_up_fame`: which merchants have already given up to the hero this month without a battle, because he gets fame for that only once a month from each. Kept beside the game's memory, and
// with a saved game behind the slots of KOUKAI2.DAT.
import { g } from "../../gen/globals.ts";
import type { FleetId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST } from "../../gen/limits.ts";
import { is_object } from "../../shared/save_extras.ts";
import type { u16 } from "../../x86/int.ts";
import type { KeptWithSave } from "../core/save_extras.ts";
import { opt } from "../options.ts";

/** A month, as g.date counts, and the fleets that have given up in it. */
interface MonthOfFleets {
    readonly year: u16;
    readonly month: u16;
    readonly fleets: readonly FleetId[];
}

class MerchantsGivenUp {
    #now: MonthOfFleets | undefined;

    /** A merchant gives up. True: for the first time this month. */
    public gives_up(fleet: FleetId): boolean {
        const { year, month } = g.date, now = this.#now;
        const fleets = now?.year === year && now.month === month ? now.fleets : [];
        this.#now = { year, month, fleets: fleets.includes(fleet) ? fleets : [...fleets, fleet] };
        return !fleets.includes(fleet);
    }

    /** Another game, new or loaded. */
    public forget(): void {
        this.#now = undefined;
    }
    public save(): MonthOfFleets | null {
        return this.#now ?? null;
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: MonthOfFleets | null | undefined): void {
        this.#now = state ?? undefined;
    }
}
export const merchants_given_up = new MerchantsGivenUp();

const FILE_VERSION = 1, MOST_YEARS = 256, MONTHS = 12;
const is_number_below = (value: unknown, end: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < end;

/** For a saved game: `{ v: 1, year: 22, month: 5, fleets: [3, 17] }`. */
export const merchants_given_up_in_file: KeptWithSave = {
    save() {
        const now = merchants_given_up.save();
        return opt.merchant_gives_up_fame && now ? { v: FILE_VERSION, ...now } : undefined;
    },
    /** What doesn't look right is left out. */
    load(data) {
        if (!is_object(data) || data.v !== FILE_VERSION || !is_number_below(data.year, MOST_YEARS) || !is_number_below(data.month, MONTHS + 1) || !Array.isArray(data.fleets)) {
            return;
        }
        const fleets = data.fleets.filter((fleet: unknown): fleet is FleetId => is_number_below(fleet, FLEET_PIRATE_FIRST));
        merchants_given_up.restore({ year: data.year, month: data.month, fleets });
    },
};
