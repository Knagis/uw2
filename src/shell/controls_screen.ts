// The screen Controls: everything from the list in controls.ts, by device and by where it works, over the picture of the game, which stands still meanwhile. The link in the settings opens it, too. The button Controls, Esc, the
// gamepad's B or Start, or a click beside it close it. The tabs Keyboard and Mouse (and Touch) begin with the switches of their options, which Panel makes.
import { OPTION_TEXTS, type OptionId } from "../game/main_exe/options.ts";
import { type Binding, BINDINGS, BUTTON_NAMES, type Device, keyName, type Where } from "./controls.ts";
import { element } from "./page.ts";

const DEVICES: readonly (readonly [Device, string])[] = [["keyboard", "Keyboard"], ["mouse", "Mouse"], ["gamepad", "Gamepad"], ["touch", "Touch"]];
const PLACES: readonly (readonly [Where, string])[] = [
    ["everywhere", "Everywhere"], ["name", "Typing a name"], ["town", "In a town"], ["sea", "At sea"], ["battle", "In a battle"], ["duel", "In a duel"], ["page", "The page"],
];
const SVG = "http://www.w3.org/2000/svg";

export class ControlsScreen {
    readonly #screen = element("controls");
    readonly #button = element<HTMLButtonElement>("controls-button");
    readonly #tabs = element("controls-tabs");
    readonly #list = element("controls-list");
    /** The switches, in parts with the devices whose tab shows them (data-devices). */
    readonly #switches = element("controls-switches");
    readonly #options: () => readonly OptionId[];
    readonly #toggled: (open: boolean) => void;
    /** The device that the player used last; its part is open at first. */
    #device: Device = "keyboard";
    /** The device whose tab is shown. */
    #shown: Device = "keyboard";

    /** `options`: those that are on now. `toggled`: it has been opened or closed. */
    public constructor(options: () => readonly OptionId[], toggled: (open: boolean) => void) {
        this.#options = options;
        this.#toggled = toggled;
        this.#button.onclick = () => this.toggle();
        element("controls-link").onclick = () => this.toggle(true); // in the settings
        this.#screen.onclick = (e) => {
            if (e.target === this.#screen) { // beside the box
                this.toggle(false);
            }
        };
        addEventListener("keydown", (e) => {
            if (this.isOpen && e.code === "Escape") {
                e.stopImmediatePropagation();
                e.preventDefault();
                this.toggle(false);
            }
        }, { capture: true });
        addEventListener("keydown", () => {
            if (!this.isOpen) {
                this.#device = "keyboard";
            }
        }, { capture: true });
        addEventListener("pointerdown", (e) => {
            if (!(e.target instanceof Element && e.target.closest("#tools, #controls, #panel"))) { // the buttons and the settings say nothing about how the game is played
                this.#device = e.pointerType === "touch" ? "touch" : "mouse";
            }
        }, { capture: true });
    }

    public get isOpen(): boolean {
        return !this.#screen.hidden;
    }

    /** The gamepad has been used. */
    public gamepadUsed(): void {
        this.#device = "gamepad";
    }

    /** An option has been switched: the lines that it gives are grey or not any more. */
    public refresh(): void {
        if (this.isOpen) {
            this.#show(this.#shown);
        }
    }

    public toggle(open = !this.isOpen): void {
        if (open === this.isOpen) {
            return;
        }
        if (open) {
            this.#show(this.#device);
        }
        this.#screen.hidden = !open;
        this.#button.setAttribute("aria-expanded", String(open));
        this.#toggled(open);
    }

    #show(device: Device): void {
        this.#shown = device;
        for (const part of this.#switches.querySelectorAll<HTMLElement>(":scope > [data-devices]")) {
            part.hidden = !(part.dataset["devices"] ?? "").split(" ").includes(device);
        }
        this.#tabs.replaceChildren(...DEVICES.map(([id, name]) => {
            const tab = document.createElement("button");
            tab.type = "button";
            tab.textContent = name;
            tab.setAttribute("role", "tab");
            tab.setAttribute("aria-selected", String(id === device));
            tab.onclick = () => this.#show(id);
            return tab;
        }));
        const on = this.#options();
        const parts: Node[] = device === "gamepad" ? [padPicture(on)] : [];
        for (const [where, title] of PLACES) {
            const bindings = BINDINGS.filter((binding) => binding.device === device && binding.where === where);
            if (bindings.length === 0) {
                continue;
            }
            const heading = document.createElement("h2");
            heading.textContent = title;
            const list = document.createElement("dl");
            for (const binding of bindings) {
                list.append(...row(binding, on, device));
            }
            parts.push(heading, list);
        }
        this.#list.replaceChildren(...parts);
    }
}

/** The four buttons of the gamepad's cross. */
const CROSS = [12, 13, 14, 15];

/** What the player presses for it. All four arrows of the cross are "cross". */
function inputs({ device, input }: Binding): string {
    const cross = device === "gamepad" && CROSS.every((button) => input.includes(button));
    const shown = cross ? ["cross", ...input.filter((one) => !CROSS.includes(Number(one)))] : input;
    return shown.map((one) => (device === "keyboard" ? keyName(String(one)) : typeof one === "number" ? BUTTON_NAMES[one] ?? String(one) : one)).join(", ");
}

/** A line of the list; grey with the name of its option if that is off. */
function row(binding: Binding, on: readonly OptionId[], device: Device): HTMLElement[] {
    const [term, text] = [document.createElement("dt"), document.createElement("dd")];
    term.textContent = inputs(binding);
    text.textContent = binding.does;
    if (binding.option && !on.includes(binding.option)) {
        const note = document.createElement("small");
        note.textContent = ` (with "${OPTION_TEXTS[binding.option].title}" ${whereSwitched(binding.option, device)})`;
        text.append(note);
        term.className = text.className = "off";
    }
    return [term, text];
}

/** Where the player switches this option on: on this tab, on another one, or in the settings. */
function whereSwitched(option: OptionId, device: Device): string {
    const kind = OPTION_TEXTS[option].kind;
    const tab = kind === "keyboard" ? ["keyboard"] : kind === "mouse" ? ["mouse", "touch"] : undefined;
    return tab === undefined ? "in Settings" : tab.includes(device) ? "above" : `under ${kind === "keyboard" ? "Keyboard" : "Mouse"}`;
}

/** Where the buttons are on the picture of the pad, and on which side their texts are; the cross by its first button. */
const ON_PAD: readonly (readonly [input: number | string, x: number, y: number, side: "left" | "right", name?: string])[] = [
    [6, 205, 38, "left"], [4, 210, 62, "left"], [8, 290, 112, "left"], ["left stick", 220, 118, "left"], [12, 258, 175, "left", "cross"],
    [7, 435, 38, "right"], [5, 430, 62, "right"], [9, 350, 112, "right"], [3, 420, 92, "right"], [2, 396, 116, "right"], [1, 444, 116, "right"], [0, 420, 140, "right"],
    ["right stick", 372, 175, "right"],
];

/** A picture of an Xbox pad, with a line from each button to what it does. Lines of an option that is off are grey. */
function padPicture(on: readonly OptionId[]): SVGSVGElement {
    const svg = document.createElementNS(SVG, "svg");
    svg.setAttribute("viewBox", "-70 0 780 250");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "The buttons of an Xbox pad");
    const add = (name: string, attributes: Readonly<Record<string, string | number>>, text?: string): SVGElement => {
        const node = document.createElementNS(SVG, name);
        for (const [key, value] of Object.entries(attributes)) {
            node.setAttribute(key, String(value));
        }
        if (text !== undefined) {
            node.textContent = text;
        }
        svg.append(node);
        return node;
    };
    add("path", { d: "M235 70 Q320 52 405 70 Q470 82 488 170 Q498 232 455 236 Q425 238 400 196 L240 196 Q215 238 185 236 Q142 232 152 170 Q170 82 235 70 Z", class: "pad" });
    add("rect", { x: 190, y: 28, width: 40, height: 18, rx: 6, class: "key" });
    add("rect", { x: 410, y: 28, width: 40, height: 18, rx: 6, class: "key" });
    add("rect", { x: 195, y: 54, width: 52, height: 14, rx: 6, class: "key" });
    add("rect", { x: 393, y: 54, width: 52, height: 14, rx: 6, class: "key" });
    add("circle", { cx: 220, cy: 118, r: 20, class: "key" });
    add("circle", { cx: 372, cy: 175, r: 20, class: "key" });
    add("path", { d: "M250 150 h16 v17 h17 v16 h-17 v17 h-16 v-17 h-17 v-16 h17 Z", class: "key" });
    add("circle", { cx: 290, cy: 112, r: 7, class: "key" });
    add("circle", { cx: 350, cy: 112, r: 7, class: "key" });
    for (const [button, x, y, color] of [[0, 420, 140, "#3a3"], [1, 444, 116, "#c33"], [2, 396, 116, "#36c"], [3, 420, 92, "#cb3"]] as const) {
        add("circle", { cx: x, cy: y, r: 11, fill: color, class: "face" });
        add("text", { x, y: y + 4, "text-anchor": "middle", class: "letter" }, BUTTON_NAMES[button]);
    }
    const pad = BINDINGS.filter((binding) => binding.device === "gamepad");
    const sides = { left: 0, right: 0 };
    for (const [input, x, y, side, name = typeof input === "number" ? BUTTON_NAMES[input]! : input] of ON_PAD) {
        const binding = pad.find((one) => one.input.includes(input) && (!one.option || on.includes(one.option))) ?? pad.find((one) => one.input.includes(input));
        if (!binding) {
            continue;
        }
        const row_y = 30 + 26 * sides[side]++;
        const text_x = side === "left" ? -64 : 704;
        const grey = binding.option && !on.includes(binding.option) ? " off" : "";
        add("polyline", { points: `${x},${y} ${side === "left" ? 150 : 490},${row_y - 4} ${side === "left" ? 140 : 500},${row_y - 4}`, class: `line${grey}` });
        add("text", { x: text_x, y: row_y, "text-anchor": side === "left" ? "start" : "end", class: `label${grey}` }, `${name}: ${binding.does.split(/[;(:]/)[0]!.trim()}`);
    }
    return svg;
}
