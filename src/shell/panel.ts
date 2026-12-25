// The panel beside the picture: speeds, volume, the saved games as a file, and the changes to the original that the player wants. The full
// options menu comes in slice 6. The switches of the keyboard and the mouse are made here as well, but they are on the screen Controls (#keyboard and #mouse there).
import { FIX_GROUPS, opt, OPTION_TEXTS, type OptionId } from "../game/main_exe/options.ts";
import type { Delays } from "../game/shared/input_ring.ts";
import { SAVE_FILE } from "../game/shared/save_file.ts";
import type { u8 } from "../game/x86/int.ts";
import { DetailsPage } from "./details_page.ts";
import { kindIsOn, kindOf, type Kind, KINDS, optionsOfKind, PAGE_SETTINGS } from "./kinds.ts";
import { element } from "./page.ts";
import { describeSaves } from "./saves.ts";
import type { Settings } from "./settings.ts";

const OPTIONS = (Object.keys(opt) as OptionId[]).filter((id) => OPTION_TEXTS[id].kind !== "experiment");
/** Where in the page the switches of the options are that aren't fixes. */
const PLACES: Readonly<Record<string, (id: OptionId) => boolean>> = {
    picture: (id) => OPTION_TEXTS[id].kind === "picture",
    saving: (id) => id === "auto_save",
    conveniences: (id) => kindOf(id) === "conveniences",
    balance: (id) => kindOf(id) === "balance",
    keyboard: (id) => OPTION_TEXTS[id].kind === "keyboard",
    mouse: (id) => OPTION_TEXTS[id].kind === "mouse",
};

/** The switches of the page's own settings, by their place in the page. */
const PAGE_SWITCHES = [["walk-on", "walkOn"], ["smooth", "smooth"], ["clouds-on", "clouds"], ["has-mouse", "mouse"], ["pointer-in-picture", "pointerInPicture"]] as const;

export interface PanelUser {
    /** The panel has been opened or closed. */
    readonly toggled: (open: boolean) => void;
    /** The player has changed something in the settings. */
    readonly changed: () => void;
    /** The player has switched `auto_save`. Nothing is changed until setOption is called. */
    readonly switchAutoSave: (on: boolean) => void;
    /** The player has changed one of the game's own settings Graphics Delay and Sail Delay. */
    readonly changeDelays: (changed: Partial<Delays>) => void;
    /** KOUKAI2.DAT as it is now. */
    readonly saveFile: () => Uint8Array | undefined;
    /** The player has downloaded this KOUKAI2.DAT. */
    readonly downloaded: (data: Uint8Array) => void;
    /** The player has chosen this file with saved games and wants to play with it. */
    readonly importSaves: (fileName: string, data: Uint8Array) => void;
}

export class Panel {
    readonly #panel = element("panel");
    readonly #button = element<HTMLButtonElement>("panel-button");
    readonly #user: PanelUser;
    readonly #settings: Settings;
    readonly #switches: ReadonlyMap<OptionId, Switch>;
    readonly #details = new DetailsPage(this.#panel);
    readonly #graphicsDelay = element<HTMLInputElement>("graphics-delay");
    readonly #sailDelay = element<HTMLInputElement>("sail-delay");
    /** Shows again what has changed in the settings: the switches of the kinds, how many small fixes are on. */
    readonly #shown: (() => void)[] = [];

    /** Shows these settings and changes them when the player does. */
    public constructor(settings: Settings, user: PanelUser) {
        this.#user = user;
        this.#settings = settings;
        this.#button.onclick = () => this.toggle();
        for (const [place, name] of [["speeds", "speed"], ["sea-speeds", "atSea"]] as const) {
            for (const button of element(place).querySelectorAll<HTMLInputElement>("input")) {
                button.checked = Number(button.value) === settings[name]; // else Firefox may show what was chosen before the page was loaded again
                button.onchange = () => {
                    settings[name] = Number(button.value);
                    user.changed();
                };
            }
        }
        for (const name of ["music", "effects"] as const) {
            const slider = element<HTMLInputElement>(name);
            slider.value = String(settings[name] * 100);
            slider.oninput = () => {
                settings[name] = Number(slider.value) / 100;
                user.changed();
            };
        }
        for (const [id, name] of PAGE_SWITCHES) {
            const box = element<HTMLInputElement>(id);
            box.checked = settings[name];
            box.onchange = () => {
                settings[name] = box.checked;
                this.#changed();
            };
        }
        this.#graphicsDelay.onchange = () => user.changeDelays({ graphics: this.#graphicsDelay.checked });
        this.#sailDelay.oninput = () => user.changeDelays({ sail: this.#sailDelay.valueAsNumber as u8 });
        const change = (id: OptionId, on: boolean): void => (id === "auto_save" ? user.switchAutoSave(on) : this.#set([id], on));
        const switches = new Map(OPTIONS.map((id) => [id, optionSwitch(id, settings.options.includes(id), (on) => change(id, on), this.#details.linkFor(id))]));
        this.#switches = switches;
        for (const [place, isThere] of Object.entries(PLACES)) {
            element(place).append(...OPTIONS.filter(isThere).map((id) => switches.get(id)!.label));
        }
        element("kinds").append(this.kindSwitches());
        element("balance-part").hidden = optionsOfKind("balance").length === 0;
        for (const { title, main, small } of FIX_GROUPS) {
            const heading = document.createElement("h3");
            heading.textContent = title;
            const rest = new CollapsedSwitches(small.map((id) => switches.get(id)!));
            this.#shown.push(() => rest.count());
            element("fixes").append(heading, ...main.map((id) => switches.get(id)!.label), rest.element);
        }
        element("save-download").onclick = () => {
            const data = user.saveFile();
            if (data) {
                download(SAVE_FILE, data);
                user.downloaded(data);
            }
        };
        const chosen = element<HTMLInputElement>("save-file");
        element("save-upload").onclick = () => chosen.click();
        chosen.onchange = () => {
            const file = chosen.files?.[0];
            chosen.value = ""; // so that the same file can be chosen again
            void file?.arrayBuffer().then((data) => user.importSaves(file.name, new Uint8Array(data)));
        };
    }

    /** Switches an option, in the panel and in the settings. */
    public setOption(id: OptionId, on: boolean): void {
        this.#set([id], on);
    }

    /** New switches for all options of each kind; they follow every change in the settings. */
    public kindSwitches(): HTMLElement {
        const all = document.createElement("div");
        all.className = "options kinds";
        for (const { kind, title, text } of KINDS) {
            const { label, box } = labelledSwitch(title, text, (on) => this.#setKind(kind, on));
            box.dataset["kind"] = kind;
            const partly = document.createElement("em");
            partly.textContent = " (partly on)";
            label.querySelector("small")!.before(partly);
            const show = (): void => {
                const on = kindIsOn(kind, this.#settings);
                box.checked = on === true;
                box.indeterminate = on === undefined;
                partly.hidden = on !== undefined;
            };
            show();
            this.#shown.push(show);
            all.append(label);
        }
        return all;
    }

    #setKind(kind: Kind, on: boolean): void {
        for (const [id, name] of PAGE_SWITCHES) {
            if (name === PAGE_SETTINGS[kind]) {
                this.#settings[name] = element<HTMLInputElement>(id).checked = on;
            }
        }
        this.#set(optionsOfKind(kind), on);
    }

    #set(ids: readonly OptionId[], on: boolean): void {
        for (const id of ids) {
            this.#switches.get(id)!.box.checked = on;
        }
        this.#settings.options = [...this.#settings.options.filter((id) => !ids.includes(id)), ...(on ? ids : [])];
        this.#changed();
    }

    #changed(): void {
        for (const show of this.#shown) {
            show();
        }
        this.#user.changed();
    }

    /** Shows the game's own settings Graphics Delay and Sail Delay, which the player can change there, too. Undefined: nothing runs that has them. Call it once per frame. */
    public showDelays(now: Delays | undefined): void {
        const [box, slider] = [this.#graphicsDelay, this.#sailDelay];
        if (box.disabled !== (now === undefined)) {
            box.disabled = slider.disabled = now === undefined;
            element("delays-when").hidden = now !== undefined;
        }
        if (now && box.checked !== now.graphics) {
            box.checked = now.graphics;
        }
        if (now && slider.valueAsNumber !== now.sail) {
            slider.valueAsNumber = now.sail;
        }
    }

    /** Says what is in the file with the saved games. */
    public showSaves(data: Uint8Array | undefined): void {
        element("saves").textContent = data ? `${SAVE_FILE}: ${describeSaves(data)}.` : "";
    }

    /** Says that the server has a copy of the saved games (server_saves.ts), or that it didn't get the last ones. */
    public showCopy(isKept: boolean): void {
        element("on-server").textContent = isKept
            ? `The server has a copy beside the game's files, where the DOS game finds it.`
            : "The server hasn't got your last saves. The page tries again.";
        element("on-server").hidden = false;
    }

    /** Says why nothing is kept in this browser or this tab. */
    public showKeepingProblem(text: string): void {
        element("not-kept").textContent = text;
        element("not-kept").hidden = false;
    }

    /** `focus`: the player opens it with the keyboard and goes on with it there. */
    public toggle(focus = false): void {
        this.#details.close(false);
        this.#panel.hidden = !this.#panel.hidden;
        this.#button.ariaExpanded = String(!this.#panel.hidden);
        this.#user.toggled(!this.#panel.hidden);
        if (focus && !this.#panel.hidden) {
            this.#panel.querySelector("input")?.focus();
        }
    }

    /** Opens it if it isn't, at its beginning, and goes on there. */
    public open(): void {
        if (this.#panel.hidden) {
            this.toggle();
        }
        this.#details.close(false);
        this.#panel.scrollTop = 0;
        this.#panel.querySelector("input")?.focus();
    }

    public showSoundProblem(): void {
        element("no-sound").hidden = false;
    }
}

function download(name: string, data: Uint8Array): void {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>]));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000); // the browser may still be reading it
}

interface Switch {
    /** With its text, and under it the link to the details if it has some. */
    readonly label: HTMLElement;
    readonly box: HTMLInputElement;
}

/** The switches that nobody needs to think about. They are out of sight until somebody opens them, so the line above them says how many are on. */
class CollapsedSwitches {
    public readonly element = document.createElement("details");
    readonly #summary = document.createElement("summary");
    readonly #switches: readonly Switch[];

    public constructor(switches: readonly Switch[]) {
        this.#switches = switches;
        this.element.append(this.#summary, ...switches.map(({ label }) => label));
        this.count();
    }

    /** To be called after one of them has changed. */
    public count(): void {
        this.#summary.textContent = `Small things (${this.#switches.filter(({ box }) => box.checked).length} of ${this.#switches.length} on)`;
    }
}

function optionSwitch(id: OptionId, checked: boolean, change: (on: boolean) => void, details: HTMLElement | undefined): Switch {
    const { label, box } = labelledSwitch(OPTION_TEXTS[id].title, OPTION_TEXTS[id].on, change);
    box.name = id;
    box.checked = checked;
    if (!details) {
        return { label, box };
    }
    const both = document.createElement("div"); // a click on the link isn't one on the switch
    both.append(label, details);
    return { label: both, box };
}

function labelledSwitch(title: string, more: string, change: (on: boolean) => void): Switch {
    const label = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.onchange = () => change(box.checked);
    const text = document.createElement("span");
    text.textContent = title;
    const small = document.createElement("small");
    small.textContent = more;
    text.append(small);
    label.append(box, text);
    return { label, box };
}
