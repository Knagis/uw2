// The saved games in words.
import { readSaveFile, type SavedSlot } from "../game/shared/save_file.ts";

/** "5: Ernst in Amsterdam, May/17/1522" */
export const describeSave = ({ number, hero, port, date, automatic }: SavedSlot): string => `${number}: ${hero} ${port ? `in ${port}` : "at sea"}, ${date}${automatic ? ", automatic" : ""}`;

/** "1 saved game (5: Ernst in Amsterdam, May/17/1522)" */
export function describeSaves(data: Uint8Array): string {
    const saves = readSaveFile(data);
    if (typeof saves === "string") {
        return saves;
    }
    if (saves.length === 0) {
        return "no saved games";
    }
    return `${saves.length} saved ${saves.length === 1 ? "game" : "games"} (${saves.map(describeSave).join("; ")})`;
}
