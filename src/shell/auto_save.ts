// The switch "Save automatically" (option `auto_save`; decomp repo, docs/port/autosave.md). It is on at first, but never overwrites a saved game of the player's own without his consent.
import { ownSavesInAutoSlots, readSaveFile } from "../game/shared/save_file.ts";
import type { Settings } from "./settings.ts";
import { describeSave } from "./saves.ts";

/** The option with these saved games: as the player has chosen; without that it's on, unless slot 9 or 10 is one of his own. */
export const autoSaves = ({ autoSave }: Pick<Settings, "autoSave">, saves: Uint8Array | undefined): boolean => autoSave ?? ownSavesInAutoSlots(saves).length === 0;

/** His own saved games in slots 9 and 10, in words: "9: Ernst in Amsterdam, May/17/1522; 10: ...". Undefined: there is none. */
export function describeOwnSaves(data: Uint8Array | undefined): string | undefined {
    const own = ownSavesInAutoSlots(data), saves = data ? readSaveFile(data) : [];
    const known = typeof saves === "string" ? [] : saves.filter(({ number }) => own.includes(number)).map(describeSave);
    return own.length > 0 ? (known.length > 0 ? known : own).join("; ") : undefined;
}
