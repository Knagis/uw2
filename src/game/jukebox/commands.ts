// What the page of the jukebox can ask for. It reaches the Worker as keys, because keys are all that a running game takes:
// high byte = one of these, low byte = which song or effect.
import { u16 } from "../x86/int.ts";

export const Command = {
    /** A song, by its SongId. */
    play: 1,
    stop: 2,
    fade: 3,
    /** An effect, by its place in EFFECTS. */
    effect: 4,
    silence: 5,
} as const;
export type Command = (typeof Command)[keyof typeof Command];

export const commandKey = (command: Command, which = 0): u16 => u16(command << 8 | which);
