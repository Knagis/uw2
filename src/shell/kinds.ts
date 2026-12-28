// The switches for all options of a kind, on the welcome screen and at the top of the settings: what each of them means, and whether it is on.
import { opt, OPTION_TEXTS, type OptionId } from "../game/main_exe/options.ts";
import type { Settings } from "./settings.ts";

export type Kind = "controls" | "fixes" | "conveniences" | "balance" | "visuals";

interface KindTexts {
    readonly kind: Kind;
    readonly title: string;
    readonly text: string;
}

const ALL: readonly KindTexts[] = [
    { kind: "controls", title: "Better controls", text: "Smooth walking, shortcuts, better mouse, a gamepad." },
    { kind: "fixes", title: "Fixes", text: "Corrects the original's mistakes." },
    { kind: "balance", title: "Balance", text: "Market limitation, better guild jobs, more useful skills." },
    { kind: "conveniences", title: "Conveniences", text: "Less typing, less to write down, quicker battles." },
    { kind: "visuals", title: "Visual flourish", text: "Varied land and ship directions." },
];

const KIND_OF = { keyboard: "controls", mouse: "controls", convenience: "conveniences", balance: "balance", picture: "visuals", experiment: undefined } as const;

/**
 * Undefined: `auto_save`, which has a switch of its own only; it is on or off by the player's saved games (auto_save.ts), and switching it on may ask him something. And the experiments, which the
 * page doesn't show at all.
 */
export function kindOf(id: OptionId): Kind | undefined {
    const { kind } = OPTION_TEXTS[id];
    return id === "auto_save" ? undefined : kind ? KIND_OF[kind] : "fixes";
}

const OPTIONS = Object.keys(opt) as OptionId[];
export const optionsOfKind = (kind: Kind): OptionId[] => OPTIONS.filter((id) => kindOf(id) === kind);

/**
 * Settings of the page that belong to a kind, too, though they aren't options of the game: smooth walking. Those under Picture (smoothing, the clouds, the original's pointer) belong to none: they are
 * a matter of taste, or a step back.
 */
export const PAGE_SETTINGS: Partial<Readonly<Record<Kind, "walkOn">>> = { controls: "walkOn" };

/** Those that have options. */
export const KINDS = ALL.filter(({ kind }) => optionsOfKind(kind).length > 0);

/** Is everything of this kind on (true) or off (false)? Undefined: some of it is on. */
export function kindIsOn(kind: Kind, settings: Pick<Settings, "options" | "walkOn">): boolean | undefined {
    const ofPage = PAGE_SETTINGS[kind];
    const all = [...optionsOfKind(kind).map((id) => settings.options.includes(id)), ...(ofPage ? [settings[ofPage]] : [])];
    return all.every((on) => on) ? true : all.some((on) => on) ? undefined : false;
}

/** The three ways to start on the welcome screen: everything on, nothing on, or as the switches are. */
export type Way = "modern" | "original" | "custom";

/** How the player plays by his settings. At first they are those of the page, which nobody has chosen: then modern. `isNew`: he hasn't played here yet. */
export function wayOf(settings: Pick<Settings, "options" | "walkOn">, isNew: boolean): Way {
    const on = KINDS.map(({ kind }) => kindIsOn(kind, settings));
    if (on.every((all) => all === true) || (isNew && KINDS.every(({ kind }, i) => on[i] === (kind === "controls")))) {
        return "modern";
    }
    return on.every((all) => all === false) ? "original" : "custom";
}
