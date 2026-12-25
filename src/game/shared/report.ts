// What the Worker tells the diagnostics panel with every picture, while the panel is open (decomp repo, docs/port/architecture.md 12.4 P9). The
// game's memory isn't in here: the page sees that by itself, because it is shared.
import type { AudioEvent } from "../machine/audio.ts";
import type { Source } from "../machine/assets.ts";
import type { DriverState } from "../machine/fmdrv/state.ts";
import type { SongId, VoiceId } from "../machine/fmdrv/sounds.ts";
import type { GameEvent } from "../machine/game_events.ts";
import type { DrawContext, DrawOp } from "../machine/gfx_trace.ts";
import type { Focus } from "../machine/menu_trace.ts";
import type { TextShown } from "../machine/text_trace.ts";
import type { OptionId } from "../main_exe/options.ts";
import type { u16 } from "../x86/int.ts";

/** Something and when it happened, in timer interrupts. */
export interface Stamped<T> {
    readonly at: number;
    readonly what: T;
}

/** One drawing operation, with what was known about it at that moment. */
export interface Drawn {
    readonly op: DrawOp;
    /** Where its pixels come from. */
    readonly source: Source | undefined;
    /** The text that a character belongs to. */
    readonly text: TextShown | undefined;
    readonly context: DrawContext | undefined;
}

export interface Report {
    /** Segment of the running program's DGROUP: where `ds` is in the memory. */
    readonly dgroup: u16;
    /** Virtual time in clocks of the timer chip, timer interrupts and reads so far. */
    readonly now: number;
    readonly irq0: number;
    readonly reads: number;
    /** Milliseconds that the Worker needed for this picture. */
    readonly worked: number;
    /** How many seconds the game can go back. 0: not at all. */
    readonly canGoBack: number;
    /** The options that are on. */
    readonly options: readonly OptionId[];
    /** Red, green and blue of the 16 colours, 0..63. */
    readonly palette: Uint8Array;
    readonly drawn: readonly Stamped<Drawn>[];
    readonly texts: readonly Stamped<TextShown>[];
    readonly events: readonly Stamped<GameEvent>[];
    readonly sounds: readonly Stamped<AudioEvent>[];
    readonly driver: DriverState;
    readonly song: SongId | undefined;
    /** The instrument of each of the six channels. */
    readonly voices: readonly (VoiceId | undefined)[];
    /** The menu item that the cursor is on. Undefined: in no menu, or the cursor hasn't moved since the panel was opened. */
    readonly focus: Focus | undefined;
}
