// The one place where original game data enters the state tables, and where data fixes can be applied later
// (docs/port/limits.md section 3). There are no patches now, and the 1:1 mode never has any.

/**
 * exe:     the data built into MAIN.EXE, which the first new game uses directly
 * newgame: DATA1.LZW #15, reloaded after a game over (identical to `exe`)
 * save:    a KOUKAI2.DAT slot
 */
export type StateSource = "exe" | "newgame" | "save";

export interface StatePatch {
    readonly id: string;
    readonly sources: readonly StateSource[];
    /** Sets absolute values through the typed views, so applying it twice is harmless. */
    apply(): void;
}

/** @unsaved a setting of the host, not of the game */
let patches: readonly StatePatch[] = [];

/** Use these patches from the next load on. Only the host calls this, before the program starts. */
export function setStatePatches(list: readonly StatePatch[]): void {
    patches = list;
}

/** Call after every load of the state tables. */
export function onStateImage(source: StateSource): void {
    for (const p of patches) {
        if (p.sources.includes(source)) {
            p.apply();
        }
    }
}
