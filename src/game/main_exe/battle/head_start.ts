// Option `flee_head_start`: after the hero has fled or given up, nobody attacks him for a while, and whoever he got away from has lost sight of him. Kept beside the game's memory, and with a saved game
// behind the slots of KOUKAI2.DAT.
import type { FleetId } from "../../gen/ids.ts";
import { FLEETS } from "../../gen/limits.ts";
import { HEAD_START } from "../../shared/rules.ts";
import { is_object } from "../../shared/save_extras.ts";
import { u8 } from "../../x86/int.ts";
import type { KeptWithSave } from "../core/save_extras.ts";
import { opt } from "../options.ts";

interface Escape {
    /** So many steps of the time at sea it still counts. */
    readonly left: u8;
    /** From whom. */
    readonly from: FleetId;
}

class HeadStart {
    #now: Escape | undefined;

    /** The hero has got away from this fleet. */
    public begins(from: FleetId): void {
        this.#now = opt.flee_head_start ? { left: HEAD_START, from } : undefined;
    }
    /** A step of the time at sea. */
    public passes(): void {
        this.#now = this.#now && this.#now.left > 1 ? { ...this.#now, left: u8(this.#now.left - 1) } : undefined;
    }
    /** Nobody can attack the hero now. */
    public get counts(): boolean {
        return this.#now !== undefined;
    }
    /** Does this fleet look for him in vain? */
    public has_lost_him(fleet: FleetId): boolean {
        return this.#now?.from === fleet;
    }

    /** Another game, new or loaded. */
    public forget(): void {
        this.#now = undefined;
    }
    public save(): Escape | null {
        return this.#now ?? null;
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: Escape | null | undefined): void {
        this.#now = state ?? undefined;
    }
}
export const head_start = new HeadStart();

const FILE_VERSION = 1;
const is_number_below = (value: unknown, end: number): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < end;

/** For a saved game: `{ v: 1, left: 40, from: 65 }`. */
export const head_start_in_file: KeptWithSave = {
    save() {
        const now = head_start.save();
        return opt.flee_head_start && now ? { v: FILE_VERSION, ...now } : undefined;
    },
    /** Nothing that doesn't look right. */
    load(data) {
        if (is_object(data) && data.v === FILE_VERSION && is_number_below(data.left, HEAD_START + 1) && data.left > 0 && is_number_below(data.from, FLEETS.count)) {
            head_start.restore({ left: u8(data.left), from: data.from as FleetId });
        }
    },
};
