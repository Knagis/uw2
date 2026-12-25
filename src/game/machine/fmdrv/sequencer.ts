// The songs: reading the tracks of a song bank, notes, repeats and the fade (decomp repo, docs/re/sound.md sections 4 and 5).
import { ram } from "../mem.ts";
import { idiv16, irem16, s8, u16, u8, udiv16 } from "../../x86/int.ts";
import {
    applyDrumVolume, applyVolume, applyVolumeWithoutWobble, DRUMS, keyOff, keyOn, loadVoice, setPitch, silence, silenceDrums, wholeVolume,
} from "./chip.ts";
import { type Core, musicChannel } from "./core.ts";
import { type Channel, resetChannel, Wobble } from "./state.ts";
import { SLIDE_RANGE } from "./wobble.ts";

/**
 * Frequency numbers of the 12 semitones. A note of 256 and more (only possible with a transposition from outside) reads on into
 * the driver's code, which is the second row. 0x0620
 */
const FNUM = [
    0x157, 0x16B, 0x181, 0x198, 0x1B0, 0x1CA, 0x1E5, 0x202, 0x220, 0x241, 0x263, 0x287,
    0x5150, 0xBA52, 0x0388, 0x04B9, 0xEC00, 0xFDE2, 0x595A, 0xC358, 0x5150, 0xBA52, 0x0388, 0x17B9,
];
const REST = 0xFF;

/** The first track of every song; its jumps back count as the song's. */
const LEADING_CHANNEL = 0;

/** 0 = leave it as it is. 0x07FB */
function setTempo(d: Core, bpm: u8): void {
    if (bpm !== 0) {
        d.state.tempoStep = udiv16(bpm * 17998, 100);
        d.state.tempoSum = 0;
        d.event({ type: "tempo", bpm });
    }
}

/** Stops the music at once. The effects go on. 0x0833 */
export function stopSong(d: Core): void {
    if (d.state.song !== 0) {
        d.event({ type: "songStop", song: d.song });
    }
    d.state.song = 0;
    d.state.fadeSteps = 0;
    d.state.fadeLevel = 0;
    for (const c of d.musicChannels) {
        silence(d, c);
        c.next = 0;
    }
    silenceDrums(d);
}

/** Song `n` of the bank, 1 = first; 0 = none. 0x02A2 */
export function startSong(d: Core, n: u8): void {
    if (n === 0) {
        return;
    }
    const s = d.state;
    s.song = n;
    s.fadeSteps = 0;
    s.fadeTicks = 0;
    s.fadeStep = 0;
    s.fadeLevel = 0;
    const entry = u16(s.bankOff + (n - 1) * 10);
    const trackStart = (i: number): u16 => {
        const offset = ram.rd16(s.bankSeg, entry + 2 * i);
        return offset === 0 ? 0 : u16(entry + offset);
    };
    for (const c of d.musicChannels) {
        resetChannel(c);
        c.next = trackStart(c.index);
        c.loopPoint = c.next;
    }
    if (trackStart(4) !== 0) {
        throw new Error(`song ${n} has a drum track; no song of the game has one, so the port can't play it`);
    }
    s.depth = 0;
    d.write(DRUMS, 0);
    s.timesPlayed = 0;
    d.event({ type: "songStart", song: d.song, repeat: s.repeat !== 0 });
    setTempo(d, 120);
}

/** Goes on with the queued song, if there is one. 0x0858 */
function songEnds(d: Core): void {
    const s = d.state;
    if (s.song !== 0) {
        d.event({ type: "songStop", song: d.song });
    }
    s.song = s.queuedSong;
    if (s.song !== 0) {
        s.repeat = s.queuedRepeat;
        startSong(d, s.song);
    }
    s.queuedSong = 0;
}

/** One tick of the music: 48 are a quarter note. 0x0C79 */
export function playSong(d: Core): void {
    const s = d.state;
    if (s.song !== 0) {
        for (const c of d.musicChannels) {
            if (c.next !== 0) {
                playTrack(d, c);
            }
        }
        if (d.musicChannels.every((c) => c.next === 0)) {
            songEnds(d);
        }
    }
    if (s.song === 0) {
        s.tempoStep = 0;
    }
}

/** 0x0B6E */
function playTrack(d: Core, c: Channel): void {
    c.ticksToNext = u8(c.ticksToNext - 1);
    if (c.ticksToNext === 0) {
        c.next = readCommands(d, c);
        c.fresh = false;
    } else if (c.ticksToRelease !== 0) {
        c.ticksToRelease--;
        if (c.ticksToRelease === 0) {
            keyOff(d, c);
        }
    }
}

/** Carries out the track's commands up to the next note. Returns where it goes on, 0 = the track has ended. 0x0B92 */
function readCommands(d: Core, c: Channel): u16 {
    const s = d.state;
    let at: u16 = c.next;
    const byte = (): u8 => {
        const b = ram.rd8(s.bankSeg, at);
        at = u16(at + 1);
        return b;
    };
    do {
        const command = byte();
        if (command < 0x60) {
            c.length = byte();
            c.hold = byte();
            playNote(d, c, command, c.hold);
            return at;
        }
        if (command < 0xC0) { // with the length of the last one
            playNote(d, c, u8(command - 0x60), c.hold);
            return at;
        }
        if (command >= 0xD0 && command < 0xE0) {
            at = round(c, command & 15, at);
            continue;
        }
        switch (command) {
            case 0xEE: // tremolo depth
                setDepth(d, 0x80, byte());
                break;
            case 0xEF: // vibrato depth
                setDepth(d, 0x40, byte());
                break;
            case 0xF0:
                c.volume = byte() & 0x7F;
                d.event({ type: "volume", channel: musicChannel(c)!, volume: c.volume });
                applyVolume(d, c);
                break;
            case 0xF1: // tempo as another sound chip wants it
                setTempo(d, u8(udiv16(78125, (256 - byte()) * 18)));
                break;
            case 0xF2:
                setTempo(d, byte());
                break;
            case 0xF4: { // voice: its distance from this command
                const start = at - 1;
                const distance = byte() | (byte() << 8);
                loadVoice(d, c, s.bankSeg, u16(start + distance));
                break;
            }
            case 0xF7: {
                const semitones = s8(byte());
                armSlide(d, c, semitones, byte() + 1);
                break;
            }
            case 0xF8:
                if (!c.wobbleOn) {
                    c.wobbleWanted = true;
                    if (c.voiceCanWobble) {
                        c.wobbleOn = true;
                        c.wobble = Wobble.restarting;
                    }
                }
                break;
            case 0xF9:
                if (c.wobbleOn) {
                    c.wobbleWanted = false;
                    c.wobbleOn = false;
                    if (c.sounding) {
                        setPitch(d, c, c.pitch);
                        applyVolumeWithoutWobble(d, c);
                    }
                }
                break;
            case 0xFD: // leave the loop if this is its last round
                if (c.rounds === 1) {
                    c.rounds = 0;
                    c.roundStart = 0;
                    at = c.roundEnd;
                }
                break;
            case 0xFE:
                c.loopPoint = at;
                break;
            case 0xFF:
                at = endTrack(d, c);
                break;
            case 0xF5:
            case 0xF6: // nothing, but with two bytes
                at = u16(at + 2);
                break;
            default: // C0..CF and FA..FC: nothing. E0..ED and F3: nothing, but with one byte
                if (command >= 0xE0 && command <= 0xF3) {
                    at = u16(at + 1);
                }
        }
    } while (at !== 0);
    return 0;
}

/** D0: a loop starts here. D1..DF: it ends here and is played n + 1 times. Returns where the track goes on. 0x0932 */
function round(c: Channel, n: number, at: u16): u16 {
    if (n === 0) {
        if (c.roundStart === 0) {
            c.roundStart = at;
        }
        return at;
    }
    if (c.roundStart === 0) {
        return at;
    }
    if (c.rounds === 0) {
        c.rounds = u8(n + 1);
        c.roundEnd = at;
    }
    c.rounds--;
    if (c.rounds !== 0) {
        return c.roundStart;
    }
    c.roundStart = 0;
    return at;
}

/** 0x0AC9 and 0x0AE1 */
function setDepth(d: Core, bit: 0x80 | 0x40, on: u8): void {
    d.state.depth = u8((d.state.depth & ~bit) | ((on & 1) !== 0 ? bit : 0));
    d.write(DRUMS, d.state.depth);
}

/** The next note will slide by this much, up to an octave. 0x0A4D */
function armSlide(d: Core, c: Channel, semitones: s8, ticks: u16): void {
    const distance = Math.abs(semitones) > 12 ? 0 : semitones;
    c.slidingDown = semitones < 0;
    c.range = SLIDE_RANGE[Math.abs(distance)]!;
    c.speed = udiv16(0x8000, ticks);
    c.count = 0;
    c.value = 0;
    c.direction = 1;
    c.slideArmed = true;
    d.event({ type: "slide", channel: musicChannel(c)!, semitones: distance, ticks });
    setPitch(d, c, c.pitch);
    applyVolumeWithoutWobble(d, c);
}

/** Returns where the track goes on when the song repeats, else 0. 0x0B12 */
function endTrack(d: Core, c: Channel): u16 {
    keyOff(d, c);
    if (d.state.repeat === 0 || c.fresh) {
        return 0;
    }
    c.length = 0x30;
    c.hold = 0x2D;
    c.ticksToNext = 1;
    c.ticksToRelease = 0;
    c.rounds = 0;
    c.roundStart = 0;
    if (c.index === LEADING_CHANNEL) {
        d.state.timesPlayed++;
        d.event({ type: "loop", song: d.song, times: d.state.timesPlayed });
    }
    return c.loopPoint;
}

/**
 * Note 0 is C in the lowest octave. `hold`: 0 = a rest. Below note 0 it plays the same semitone in the lowest octave, above the
 * highest octave in that one. 0x0BD2
 */
export function playNote(d: Core, c: Channel, note: u8, hold: u8): void {
    if (hold === 0) {
        c.lastNote = REST;
        if (c.keyOn) {
            keyOff(d, c);
        }
    } else {
        const n = note + c.voiceTranspose + c.transpose;
        let octave = idiv16(n, 12);
        let semitone = irem16(n, 12);
        let sounds = u8(n);
        if (n < 0 || n > 0xFF) {
            octave = 0;
            semitone += semitone !== 0 ? 12 : 0;
            sounds = u8(semitone);
        } else if (octave > 7) {
            octave = 7;
            sounds = u8(7 * 12 + semitone);
        }
        if (!(c.tied && sounds === c.lastNote)) {
            changeNote(d, c, sounds, u16(FNUM[semitone]! | (octave << 10)));
        }
        if (c.slideArmed) {
            c.sliding = true;
        }
    }
    c.ticksToNext = c.length;
    c.ticksToRelease = c.hold;
    c.slideArmed = false;
    c.tied = c.hold > c.length;
}

function changeNote(d: Core, c: Channel, note: u8, pitch: u16): void {
    const tied = c.tied;
    if (!tied && c.keyOn) {
        keyOff(d, c);
    }
    c.lastNote = note;
    setPitch(d, c, pitch);
    c.pitch = pitch;
    if (!tied) {
        keyOn(d, c);
    }
    c.sliding = false;
    const channel = musicChannel(c);
    if (channel !== undefined && c.keyOn) {
        d.event({ type: "noteOn", channel, note, octave: u8(pitch >> 10), fnum: u16(pitch & 0x3FF), volume: wholeVolume(d, c), tied });
    }
}

/** A step of the fade, every fourth wobble tick. Returns true if it was the last one and the song has ended. 0x11A6 */
export function fade(d: Core): boolean {
    const s = d.state;
    if (s.fadeSteps === 0) {
        return false;
    }
    if (s.fadeTicks + 1 < 4) {
        s.fadeTicks++;
        return false;
    }
    if (s.fadeStep >= s.fadeSteps) {
        stopSong(d);
        songEnds(d);
        return true;
    }
    s.fadeStep++;
    const level = u8(Math.min(udiv16(s.fadeStep * s.fadeStep * 255, s.fadeSteps * s.fadeSteps), 255));
    if (level !== s.fadeLevel) {
        s.fadeLevel = level;
        for (const c of d.musicChannels) {
            applyVolume(d, c);
        }
        applyDrumVolume(d);
    }
    s.fadeTicks = 0;
    return false;
}
