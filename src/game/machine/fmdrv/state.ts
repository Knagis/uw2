// Everything the driver remembers, as plain data, so that it can be saved and compared. The original keeps the same in its own
// memory (decomp repo, symbols/types/sound.h); the addresses here are offsets in there.
import type { s16, s8, u16, u8 } from "../../x86/int.ts";

/** What the wobble of a channel does next. */
export const Wobble = {
    off: 0,
    /** Counts down to its start. */
    waiting: 1,
    running: 2,
    /** A new note began, or there is nothing to wobble: starts again with the next tick. */
    restarting: 3,
} as const;
export type Wobble = (typeof Wobble)[keyof typeof Wobble];

/** One of the six channels: 0..3 play the music, 4 and 5 the effects. The chip's other channels, for drums, are never used. */
export interface Channel {
    readonly index: number;
    /** Next command of the track, in the song bank's segment. 0 = no track, or it has ended. */
    next: u16;
    /** Where the track jumps back to when the song repeats. */
    loopPoint: u16;
    /** The track hasn't played a note yet. If it ends like this, it doesn't repeat. */
    fresh: boolean;
    /** The next note slides (command F7). */
    slideArmed: boolean;
    voiceCanWobble: boolean;
    /** The track asked for the wobble (command F8). */
    wobbleWanted: boolean;
    /** The last note is held into the next one. */
    tied: boolean;
    /** A note was started; it may have been released since. */
    sounding: boolean;
    keyOn: boolean;
    /** How much quieter, 0..127. */
    volume: u8;
    /** 0xFF = a rest. */
    lastNote: u8;
    /** Of the last note, in ticks; for commands that repeat it. */
    length: u8;
    /** How many ticks the last note is held. 0 = a rest; more than `length` = tied to the next note. */
    hold: u8;
    ticksToNext: u8;
    ticksToRelease: u8;
    /** Rounds left in the current loop, and where the loop starts and ends. 0 = no loop. */
    rounds: u8;
    roundStart: u16;
    roundEnd: u16;
    /** Pitch of the note without wobble and slide: frequency number, and octave << 10. */
    pitch: u16;
    /** Level of the two operators (modulator, carrier) after the volume. */
    level: [u8, u8];
    /** How much the wobble makes them quieter now, 0..127. */
    wobbleLevel: [u8, u8];
    /** Far pointer to the voice. 0:0 = none. */
    voiceOff: u16;
    voiceSeg: u16;
    /** Semitones that the voice adds to every note. */
    voiceTranspose: s8;
    wobble: Wobble;
    wobbleOn: boolean;
    sliding: boolean;
    slidingDown: boolean;
    // The wobble and the slide share these; a channel never does both at once.
    speed: u16;
    range: u16;
    count: u16;
    direction: s16;
    value: s16;
    /** What was last sent to the chip: level of both operators, pitch, and key (0x2000). */
    sentLevel: [u8, u8];
    sentPitch: u16;
    /** From outside (AH 80h): how much quieter; 0x80 = no new notes. */
    volumeOffset: u8;
    /** From outside (AH 81h): semitones. */
    transpose: s8;
}

export interface DriverState {
    /** Timer interrupts since the driver was loaded, with the running one. */
    interrupts: number;
    /** Every sixteenth interrupt belongs to the BIOS clock. [0121] */
    toBiosClock: u8;
    tempoStep: u16; // [0118]
    tempoSum: u16; // [011A]
    songTicksDue: number; // [011C]
    wobbleSum: u8; // [0120]
    wobbleTicksDue: number; // [011E]
    /** For AH F0h and F1h. */
    countdownSum: [u8, u8]; // [0122]
    countdown: [u16, u16]; // [0124]
    /** Far pointer to the song bank. 0:0 = none. */
    bankOff: u16; // [0484]
    bankSeg: u16;
    channels: Channel[]; // [048C]
    /** AH 80h for the drums. */
    drumVolumeOffset: u8; // [05CC]
    wobbleTicks: u16; // [05CE]
    /** Of the random wobble. */
    random: u16; // [05D0]
    /** Number of steps of the running fade. 0 = none. */
    fadeSteps: u8; // [05D2]
    fadeTicks: u8; // [05D3]
    fadeStep: u8; // [05D4]
    /** How much quieter the music is now, 0..255. */
    fadeLevel: u8; // [05D5]
    repeat: u8; // [05D6]
    /** 0 = none. */
    song: u8; // [05D7]
    queuedRepeat: u8; // [05D8]
    /** Played when the song ends. 0 = none. */
    queuedSong: u8; // [05D9]
    /** The chip's vibrato and tremolo depth, as in its register BDh. */
    depth: u8; // [05E4]
    /** Our own: how often the song has been played, for the `loop` event. */
    timesPlayed: number;
    /** Our own: the last value written to each of the chip's registers. */
    registers: u8[];
}

/** What a reset doesn't touch: what was last sent to the chip, and what was set from outside. */
type Kept = "index" | "sentLevel" | "sentPitch" | "volumeOffset" | "transpose";

const idle = (): Omit<Channel, Kept> => ({
    next: 0, loopPoint: 0, fresh: true, slideArmed: false, voiceCanWobble: false, wobbleWanted: false, tied: false, sounding: false,
    keyOn: false, volume: 0, lastNote: 0xFF, length: 0x30, hold: 0x2D, ticksToNext: 1, ticksToRelease: 0, rounds: 0, roundStart: 0,
    roundEnd: 0, pitch: 0, level: [0, 0], wobbleLevel: [0, 0], voiceOff: 0, voiceSeg: 0, voiceTranspose: 0, wobble: Wobble.off,
    wobbleOn: false, sliding: false, slidingDown: false, speed: 0, range: 0, count: 0, direction: 1, value: 0,
});

/** Takes the channel's track and voice away. 0x08A3 */
export function resetChannel(c: Channel): void {
    Object.assign(c, idle());
}

const newChannel = (index: number): Channel => ({ index, ...idle(), sentLevel: [0, 0], sentPitch: 0, volumeOffset: 0, transpose: 0 });

/** The state right after loading FMDRV.COM, before it has set up the chip. */
export function newState(): DriverState {
    return {
        interrupts: 0, toBiosClock: 1, tempoStep: 0, tempoSum: 0, songTicksDue: 0, wobbleSum: 0, wobbleTicksDue: 0,
        countdownSum: [0, 0], countdown: [0, 0], bankOff: 0, bankSeg: 0, channels: [0, 1, 2, 3, 4, 5].map(newChannel),
        drumVolumeOffset: 0, wobbleTicks: 0, random: 0x37D, fadeSteps: 0, fadeTicks: 0, fadeStep: 0, fadeLevel: 0, repeat: 0,
        song: 0, queuedRepeat: 0, queuedSong: 0, depth: 0, timesPlayed: 0, registers: new Array<u8>(256).fill(0),
    };
}
