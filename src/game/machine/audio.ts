// What the sound driver tells the outside: every write to the sound chip, and beside it what those writes mean (decomp repo,
// docs/port/architecture.md 12.2). The chip writes are the original sound and the only verified output. The events are for
// other sound made later, such as recorded music.
// Everything is stamped with the number of timer interrupts so far, the running one included: 291.3 are one second.
import type { s8, u16, u8 } from "../x86/int.ts";
import type { EffectId, SongId, VoiceId } from "./fmdrv/sounds.ts";

/** Channels 0..3 of the driver play the music. The two effect channels only appear in effectStart and effectStop. */
export type MusicChannel = 0 | 1 | 2 | 3;

/** An ID is undefined if the song bank or the voice is not one of the game's own. Volumes say how much quieter: 0 = full, 127 = silent. */
export type AudioEvent =
    /** `repeat` is still the previous song's: the game sets it after the start, which gives a `repeat` event. */
    | { readonly type: "songStart"; readonly song: SongId | undefined; readonly repeat: boolean }
    /** The song ended, was stopped, or has faded out. */
    | { readonly type: "songStop"; readonly song: SongId | undefined }
    | { readonly type: "repeat"; readonly on: boolean }
    /** The music gets quieter in `steps` steps of 4 wobble ticks (65 ms), slowly at first: after step k by (k / steps)^2. Then it stops. */
    | { readonly type: "fade"; readonly steps: u8 }
    /** Quarter notes per minute. One is 48 ticks. */
    | { readonly type: "tempo"; readonly bpm: u8 }
    /** The song has been played `times` times and jumps back to its loop point (its start, if it has none). */
    | { readonly type: "loop"; readonly song: SongId | undefined; readonly times: number }
    | { readonly type: "voice"; readonly channel: MusicChannel; readonly voice: VoiceId | undefined }
    | { readonly type: "volume"; readonly channel: MusicChannel; readonly volume: u8 }
    /** The next note slides by this many semitones, for `ticks` wobble ticks (1/61 s). */
    | { readonly type: "slide"; readonly channel: MusicChannel; readonly semitones: s8; readonly ticks: u16 }
    /**
     * `note`: semitones, 12 per octave; 48 is middle C. `fnum` and `octave`: the same as the chip wants it. `volume`: with the
     * channel's volume and the fade, but without the voice's own. `tied`: the note goes on from the last one without a new attack.
     */
    | {
        readonly type: "noteOn"; readonly channel: MusicChannel; readonly note: u8; readonly octave: u8; readonly fnum: u16;
        readonly volume: u8; readonly tied: boolean;
    }
    | { readonly type: "noteOff"; readonly channel: MusicChannel }
    | { readonly type: "effectStart"; readonly effect: EffectId | undefined; readonly note: u8 }
    /** The effect was released or cut off. Most effects fade by themselves and may be silent long before. */
    | { readonly type: "effectStop"; readonly effect: EffectId | undefined };

export interface AudioListener {
    /** One write to the OPL2 chip. */
    write(interrupts: number, register: u8, value: u8): void;
    event(interrupts: number, event: AudioEvent): void;
    /**
     * Forget everything from before: the chip must get all these register values (index = register). For a driver that continues
     * from a saved state, and for sound that starts in the middle of the game.
     */
    restore(interrupts: number, registers: ArrayLike<u8>): void;
}

/**
 * Something that makes sound from what the driver does: an emulated OPL2 chip, or later recorded music. It lives in the browser's
 * audio thread (src/audio/), which calls write, event and restore exactly when they are due and render for the time in between.
 * It only listens; the game never waits for it or asks it anything. Several can run at once, for example one for the music and
 * one for the effects.
 */
export interface AudioBackend extends AudioListener {
    /**
     * Adds its sound to the samples `from` up to `to`, without `to` itself. Full loudness is -1..1. Music and effects are separate
     * because each has its own volume.
     */
    render(music: Float32Array, effects: Float32Array, from: number, to: number): void;
    /** Leaves these channels of the driver (0..5) out until the next call: to find out by ear what each of them plays. */
    mute?(channels: readonly number[]): void;
}
