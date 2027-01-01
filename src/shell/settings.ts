// What the player has set in the panel. The browser keeps it, and a KOUKAI2.DAT that he downloads has it, too, so that it comes back with the file; the game itself never reads it there.
import { opt, type OptionId } from "../game/main_exe/options.ts";
import { is_object } from "../game/shared/save_extras.ts";
import { settingsIn, withSettings } from "../game/shared/save_file.ts";
import { type Filter, FILTERS } from "./filters/drawing.ts";
import { type Kind, kindIsOn, kindOf, KINDS } from "./kinds.ts";
import { FORMAT_OPTIONS, type FormatId, isFormat, isUsual } from "./locale.ts";
import { SPEEDS, type Speeds } from "./speeds.ts";

/** Speed and Sailing speed are remembered like the volume. */
export interface Settings extends Speeds {
    /** Loudness from 0 to 1. */
    music: number;
    effects: number;
    /** The CD soundtrack in place of the game's own music, where the server has it (audio/cd_music.ts). */
    cd: boolean;
    /** The hero walks on as long as a direction is held. Off, as on a PC: he waits after his first step until the keyboard sends the key again. */
    walkOn: boolean;
    /** How the picture is made larger than the game's 640 x 480. */
    filter: Filter;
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
    /** The player has started a game from the welcome screen: what is set is his choice. */
    begun: boolean;
    /** Start modern has asked him whether he wants the balance changes, too. */
    askedBalance: boolean;
    /** The options that are on. All others are as in the original. */
    options: OptionId[];
}

const NAME = "uw2.settings";
const OPTIONS = Object.keys(opt) as OptionId[];
/** Options for the keyboard and the mouse that are on unless the player has switched them off. */
const AT_FIRST: readonly OptionId[] = [
    "intro_one_key", "ending_skip", "town_any_key_walks", "menu_keys", "more_shortcuts", "arrow_keys_steer", "battle_course_keys", "number_pad_steps",
    "click_walks_there", "compass_reach", "click_one_step", "held_opens_nothing", "click_beside_closes", "keys_ignore_pointer", "hover_selects", "click_between_items", "number_pad_drag", "list_drag", "mouse_wheel", "hold_less_more", "town_diagonals", "click_on_bars", "look_around",
    "name_keys_move",
];

/**
 * Does the page play KOEI.COM's beep at the start (option `launcher_beep` off)? The page decides it: the Worker tells of the beep before the game has read its first
 * input, so before it has the options.
 */
export const beepsAtStart = ({ options }: Pick<Settings, "options">): boolean => !options.includes("launcher_beep");

/** Anything missing or unknown, also from another version of the port, is as if it had never been set. `locale`: undefined for that of the browser. */
export function loadSettings(storage: Pick<Storage, "getItem"> | undefined = browserStorage(), locale?: string): Settings {
    try {
        return settingsFrom(JSON.parse(storage?.getItem(NAME) ?? "{}"), locale);
    } catch {
        return settingsFrom({}, locale); // not ours, or damaged
    }
}

/** The settings of the player whose file with saved games this is. Undefined: it has none. */
export function settingsOfFile(file: Uint8Array): Settings | undefined {
    const kept = settingsIn(file);
    return is_object(kept) ? { ...settingsFrom(kept), begun: true } : undefined;
}

/** The file with saved games as the player downloads it: with his settings. */
export const fileToDownload = (file: Uint8Array, settings: Settings): Uint8Array => withSettings(file, { ...toKeep(settings), begun: undefined, askedBalance: undefined });

/** Out of what toKeep has made, or of anything else. */
function settingsFrom(kept: unknown, locale?: string): Settings {
    const saved = Object(kept) as Partial<Record<keyof ReturnType<typeof toKeep>, unknown>>;
    const volume = (value: unknown): number => (typeof value === "number" && value >= 0 && value <= 1 ? value : 1);
    const speed = (value: unknown): number => (SPEEDS.includes(value as number) ? value as number : 1);
    const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
    const on = list(saved.options), off = list(saved.off), kindsOn = list(saved.kindsOn), kindsOff = list(saved.kindsOff);
    const autoSave = typeof saved.autoSave === "boolean" ? saved.autoSave : undefined;
    const formats = Object(saved.formats) as Partial<Record<FormatId, unknown>>;
    const isOn = (id: OptionId): boolean => (id === "auto_save" ? autoSave === true : isFormat(id) ? (typeof formats[id] === "boolean" ? formats[id] : isUsual(id, locale))
        : on.includes(id) || kindsOn.includes(kindOf(id)) || (AT_FIRST.includes(id) && !off.includes(id) && !kindsOff.includes(kindOf(id))));
    return {
        speed: speed(saved.speed), atSea: speed(saved.atSea), music: volume(saved.music), effects: volume(saved.effects), cd: saved.cd !== false, walkOn: saved.walkOn !== false, filter: FILTERS.find((name) => name === saved.filter) ?? "none", clouds: saved.clouds === true,
        mouse: saved.mouse !== false, pointerInPicture: saved.pointerInPicture === true, begun: saved.begun === true, askedBalance: saved.askedBalance === true,
        ...(autoSave !== undefined && { autoSave }), options: OPTIONS.filter(isOn),
    };
}

/**
 * What is kept of the settings. `off`: options that are on at first, and the player has switched them off. `kindsOn`, `kindsOff`: where he has all or nothing of a kind (kinds.ts), it stays so when a
 * new version of the port has more options of it. `formats`: only those that aren't as usual in the browser's locale, so that the others go on following it, also in another browser.
 */
function toKeep(settings: Settings, locale?: string): Settings & { readonly off: OptionId[]; readonly kindsOn: Kind[]; readonly kindsOff: Kind[]; readonly formats: Partial<Record<FormatId, boolean>> } {
    const kinds = (on: boolean): Kind[] => KINDS.filter(({ kind }) => kindIsOn(kind, settings) === on).map(({ kind }) => kind);
    const formats = Object.fromEntries(FORMAT_OPTIONS.map((id) => [id, settings.options.includes(id)] as const).filter(([id, on]) => on !== isUsual(id, locale)));
    return { ...settings, options: settings.options.filter((id) => !isFormat(id)), formats, off: AT_FIRST.filter((id) => !settings.options.includes(id)), kindsOn: kinds(true), kindsOff: kinds(false) };
}

export function saveSettings(settings: Settings, storage: Pick<Storage, "setItem"> | undefined = browserStorage(), locale?: string): void {
    try {
        storage?.setItem(NAME, JSON.stringify(toKeep(settings, locale)));
    } catch {
        // full or forbidden: then they last until the page is closed
    }
}

/** Are these the same for the player? The automatic saves don't count: they go with the saved games. */
export function sameSettings(a: Settings, b: Settings): boolean {
    const [one, other] = [a, b].map((settings) => JSON.stringify(settingsFrom({ ...toKeep(settings), autoSave: undefined, begun: undefined, askedBalance: undefined })));
    return one === other;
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
