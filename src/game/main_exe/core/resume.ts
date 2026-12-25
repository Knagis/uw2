// Where a snapshot of the running game can be taken (decomp repo, docs/port/architecture.md 12.4 P1). JavaScript can't save the
// functions that are running, so the game says when it comes to a place where they can be called again and go on as before:
// main(from), calendar_day_loop(from) and so on skip what is already done. What they remember there and the game's memory doesn't hold
// is in `locals`.
import type { FleetId } from "../../gen/ids.ts";
import { ID_NONE } from "../../gen/limits.ts";
import type { s16, u8 } from "../../x86/int.ts";

/**
 * "town": in town_loop, before it looks for the next key. "sea": in calendar_day_loop, before a step of the time at sea, which is in g.time_tick. "battle": in battle_player_turn_menu, before the menu
 * of the hero's flagship opens.
 */
export type ResumePoint = "town" | "sea" | "battle";

/** Local variables of the running functions. */
class Locals {
    /** main: days of the running month. */
    public days_in_month: u8 = 0;
    /** calendar_day_loop: when the present step of time began. In a battle g.time_tick goes on, and afterwards the fleets whose turn it was meanwhile have it. */
    public tick: u8 = 0;
    /** town_loop: where the hero would go if a key were pressed now: 1 up, 2 right, 3 down, 4 left, 0 nowhere. */
    public walk: u8 = 0;
    /** town_loop: where he looks while he stands: 0 up, 1 right, 2 down, 3 left. */
    public looks: s16 = 2;
    /** battle_start: the base of the experience after the battle; -1 if it didn't come to one. */
    public battle_base: s16 = 0;
    /** battle_turn_loop: how many turns of 20 minutes have begun in this battle, and the round of the present one, 0 to 9. */
    public battle_turns: u8 = 0;
    public battle_round: u8 = 0;
    /** tick_at_sea: the fleet of the computer that has attacked the hero in this step of time. ID_NONE: none has, so if there is a battle, it began in the menu Navigation. */
    public attacking_fleet: FleetId = ID_NONE;

    public save(): LocalsState {
        return { ...this };
    }
    public restore(state: LocalsState): void {
        Object.assign(this, state);
    }
}
export type LocalsState = Omit<Locals, "save" | "restore">;

export const locals = new Locals();

/**
 * Tells that the game is at such a place: `resumable?.("town")`. A listener may take a snapshot before it returns.
 * @unsaved listeners don't belong to the game
 */
export let resumable: ((point: ResumePoint) => void) | undefined;

/** Hear of every such place, or of none with undefined. */
export function setResumable(listener: ((point: ResumePoint) => void) | undefined): void {
    resumable = listener;
}
