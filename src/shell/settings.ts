// What the player has set in the panel. The browser keeps it; it is never part of a saved game.
import { opt, type OptionId } from "../game/main_exe/options.ts";
import { kindIsOn, kindOf, KINDS } from "./kinds.ts";
import { SPEEDS, type Speeds } from "./speeds.ts";

/** Speed and Speed at sea are remembered like the volume. */
export interface Settings extends Speeds {
    /** Loudness from 0 to 1. */
    music: number;
    effects: number;
    /** The hero walks on as long as a direction is held. Off, as on a PC: he waits after his first step until the keyboard sends the key again. */
    walkOn: boolean;
    /** The browser smooths the picture when it makes it larger. Off: every pixel stays a sharp square. */
    smooth: boolean;
    /** Clouds drift over the view at sea and show the wind (clouds.ts). */
    clouds: boolean;
    /** The game has a mouse; each game keeps what it began with. Off, as on a PC without one: YES / NO is in the corner of the picture. */
    mouse: boolean;
    /** The game draws the mouse pointer into its picture, as on a PC. Off: the browser shows the same pointer, without delay and flicker. */
    pointerInPicture: boolean;
    /**
     * What the player has chosen for the option `auto_save`. Undefined: nothing, then it depends on his saved games (auto_save.ts). As long as these aren't loaded, the option isn't in `options`
     * without his choice.
     */
    autoSave?: boolean | undefined;
    /** The options that are on. All others are as in the original. */
    options: OptionId[];
}

const NAME = "uw2.settings";
const OPTIONS = Object.keys(opt) as OptionId[];
/** Options for the keyboard and the mouse that are on unless the player has switched them off. */
const AT_FIRST: readonly OptionId[] = [
    "intro_one_key", "ending_skip", "town_any_key_walks", "menu_keys", "more_shortcuts", "arrow_keys_steer", "battle_course_keys", "number_pad_steps",
    "click_walks_there", "click_beside_closes", "keys_ignore_pointer", "hover_selects", "number_pad_drag", "mouse_wheel", "hold_less_more", "town_diagonals", "click_on_bars", "look_around",
    "name_keys_move",
];

/**
 * Does the page play KOEI.COM's beep at the start (option `launcher_beep` off)? The page decides it: the Worker tells of the beep before the game has read its first
 * input, so before it has the options.
 */
export const beepsAtStart = ({ options }: Pick<Settings, "options">): boolean => !options.includes("launcher_beep");

/** Anything missing or unknown, also from another version of the port, is as if it had never been set. */
export function loadSettings(storage: Pick<Storage, "getItem"> | undefined = browserStorage()): Settings {
    let saved: Partial<Record<keyof Settings | "off" | "kindsOn" | "kindsOff", unknown>> = {};
    try {
        saved = Object(JSON.parse(storage?.getItem(NAME) ?? "{}")) as typeof saved;
    } catch {
        // not ours, or damaged
    }
    const volume = (value: unknown): number => (typeof value === "number" && value >= 0 && value <= 1 ? value : 1);
    const speed = (value: unknown): number => (SPEEDS.includes(value as number) ? value as number : 1);
    const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
    const on = list(saved.options), off = list(saved.off), kindsOn = list(saved.kindsOn), kindsOff = list(saved.kindsOff);
    const autoSave = typeof saved.autoSave === "boolean" ? saved.autoSave : undefined;
    const isOn = (id: OptionId): boolean => (id === "auto_save" ? autoSave === true
        : on.includes(id) || kindsOn.includes(kindOf(id)) || (AT_FIRST.includes(id) && !off.includes(id) && !kindsOff.includes(kindOf(id))));
    return {
        speed: speed(saved.speed), atSea: speed(saved.atSea), music: volume(saved.music), effects: volume(saved.effects), walkOn: saved.walkOn !== false, smooth: saved.smooth === true, clouds: saved.clouds === true,
        mouse: saved.mouse !== false, pointerInPicture: saved.pointerInPicture === true,
        ...(autoSave !== undefined && { autoSave }), options: OPTIONS.filter(isOn),
    };
}

/** `kindsOn`, `kindsOff`: where the player has all or nothing of a kind (kinds.ts), it stays so when a new version of the port has more options of it. */
export function saveSettings(settings: Settings, storage: Pick<Storage, "setItem"> | undefined = browserStorage()): void {
    const kinds = (on: boolean): string[] => KINDS.filter(({ kind }) => kindIsOn(kind, settings) === on).map(({ kind }) => kind);
    try {
        storage?.setItem(NAME, JSON.stringify({ ...settings, off: AT_FIRST.filter((id) => !settings.options.includes(id)), kindsOn: kinds(true), kindsOff: kinds(false) }));
    } catch {
        // full or forbidden: then they last until the page is closed
    }
}

/** Does the browser keep the settings for the next visit? Not if it forbids this page its storage (cookies blocked; Firefox's `dom.storage.enabled`), or has no room. */
export function settingsAreKept(storage: Pick<Storage, "setItem" | "removeItem"> | undefined = browserStorage()): boolean {
    try {
        storage?.setItem(`${NAME}.probe`, "");
        storage?.removeItem(`${NAME}.probe`);
        return storage !== undefined;
    } catch {
        return false;
    }
}

/** Some browser settings forbid even looking at it, others make it null. */
function browserStorage(): Storage | undefined {
    try {
        return localStorage ?? undefined;
    } catch {
        return undefined;
    }
}
