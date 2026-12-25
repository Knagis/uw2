// Who says what is written in a window, for those who draw it in another way, read it aloud or keep a log of it (decomp repo,
// docs/port/architecture.md 12.1 G9 and 12.4 P8). Read-only, like gfx_trace.ts.
//
// The game opens the window of a person, with the portrait, and writes the words into it afterwards, from a hundred places. So the window is
// noted here when it opens, and as long as it is the topmost one, everything that is drawn has its person as `speaker` in gfxContext.current.
import { g } from "../gen/globals.ts";
import type { PersonId } from "../gen/ids.ts";
import type { u16 } from "../x86/int.ts";
import type { TextSource } from "./text_trace.ts";

export type Speaker =
    /** Someone in the table of persons: the hero himself, one of his mates, or a sailor whom he meets. */
    | { readonly who: "hero" | "mate" | "person"; readonly person: PersonId }
    /**
     * A barmaid, a collector, a cartographer, ..., or a king: number of the portrait, and the name as it is written in the window. In a story people who
     * aren't in the table have no `name`; it can be in what they say first.
     */
    | { readonly who: "named" | "ruler"; readonly face: u16; readonly name: TextSource | undefined }
    /** Someone without a name, with a face of random parts. */
    | { readonly who: "stranger" }
    /** Whoever serves the hero in the building, or stops him there; the building is in the same context. He has no portrait. */
    | { readonly who: "vendor" };

interface SpeakerWindow {
    /** g.window_stack_top while it is the topmost window. */
    readonly top: u16;
    readonly speaker: Speaker;
}

/** The panel of a story scene where texts go now: its number, and g.window_stack_top while nothing else is open above it. */
interface CurrentPanel {
    readonly number: number;
    readonly top: u16;
}

class Speakers {
    #windows: SpeakerWindow[] = [];
    /** A story scene has up to two panels, for two people who talk to each other (story/panels.ts). */
    #panel: CurrentPanel | undefined;
    #in_panels: Readonly<Record<number, Speaker | undefined>> = {};
    /** The king whose panel is at the bottom of the palace. It is drawn over everything, not a window that can be closed. */
    public ruler: Speaker | undefined;

    /** The window that has just been opened belongs to this person. */
    public opened(speaker: Speaker): void {
        this.#windows.push({ top: g.window_stack_top, speaker });
    }
    /** Another window opens above those that end at `top` in the window stack. The ones beyond have been closed. */
    public covered(top: u16): void {
        while ((this.#windows.at(-1)?.top ?? 0) > top) {
            this.#windows.pop();
        }
    }
    /** In a story scene this panel is the one where texts go now; undefined: none. */
    public choosePanel(number: number | undefined): void {
        this.#panel = number === undefined ? undefined : { number, top: g.window_stack_top };
    }
    /** This person is in that panel now; undefined: nobody, e.g. in a picture. */
    public inPanel(speaker: Speaker | undefined): void {
        if (this.#panel) {
            this.#in_panels = { ...this.#in_panels, [this.#panel.number]: speaker };
        }
    }
    /** Who speaks in the topmost window, or in the current panel of a story scene; undefined: nobody, it's another kind of window. */
    public get current(): Speaker | undefined {
        const last = this.#windows.at(-1);
        if (last?.top === g.window_stack_top) {
            return last.speaker;
        }
        return this.#panel?.top === g.window_stack_top ? this.#in_panels[this.#panel.number] : undefined;
    }

    public save() {
        return { windows: [...this.#windows], ruler: this.ruler, panel: this.#panel, in_panels: this.#in_panels };
    }
    public restore({ windows, ruler, panel, in_panels }: ReturnType<Speakers["save"]>): void {
        this.#windows = [...windows];
        this.ruler = ruler;
        this.#panel = panel;
        this.#in_panels = in_panels;
    }
}
export const speakers = new Speakers();
