// The driver's chip routines: keys, pitch, levels and voices of one channel (decomp repo, docs/re/sound.md sections 5, 6, 10).
// A number like 0x0670 in a comment is the routine's address in FMDRV.COM.
import { s8, u16, u8, udiv16 } from "../../x86/int.ts";
import { type Core, effectOf, hasVoice, musicChannel, MUSIC_CHANNELS, voiceByte } from "./core.ts";
import { type Channel, resetChannel, Wobble } from "./state.ts";

// The chip's registers, in groups: add the channel's number...
const PITCH_LOW = 0xA0;
const PITCH_HIGH = 0xB0;
const KEY = 0x20; // in PITCH_HIGH
const CONNECTION = 0xC0;
/** For the drums; also the depth of vibrato and tremolo. */
export const DRUMS = 0xBD;
// ... or the register offset of the operator. A channel has two: the modulator, and the carrier 3 further.
const CHARACTER = 0x20;
const LEVEL = 0x40;
const ATTACK_DECAY = 0x60;
const SUSTAIN_RELEASE = 0x80;
const WAVEFORM = 0xE0;
const MODULATOR: readonly u8[] = [0x00, 0x01, 0x02, 0x08, 0x09, 0x0A, 0x10, 0x11, 0x12];
const CARRIER = 3;

/** The chip's registers of one of its nine channels (the driver uses the first six), the one with the key last. */
export function registersOf(channel: number): readonly u8[] {
    const operator = MODULATOR[channel]!;
    return [
        ...[CHARACTER, LEVEL, ATTACK_DECAY, SUSTAIN_RELEASE, WAVEFORM].flatMap((group) => [group + operator, group + operator + CARRIER]),
        CONNECTION + channel, PITCH_LOW + channel, PITCH_HIGH + channel,
    ];
}

/** A level (register 40h) from 0 = loudest to this. The upper two bits are something else. */
const SILENT = 0x3F;

const FASTEST_RELEASE = 0x0F;
/** All of a volume: 0 = full, this = silent. */
const VOLUME_OFF = 0x7F;

/** Tells the listener that the channel's note ends, if it plays one. */
function noteEnds(d: Core, c: Channel): void {
    if (c.keyOn) {
        const channel = musicChannel(c);
        d.event(channel === undefined ? { type: "effectStop", effect: effectOf(c) } : { type: "noteOff", channel });
    }
}

/** Not if the channel is muted from outside. 0x0670 */
export function keyOn(d: Core, c: Channel): void {
    if ((c.volumeOffset & 0x80) !== 0) {
        return;
    }
    c.sentPitch = u16(c.sentPitch | (KEY << 8));
    d.write(PITCH_HIGH + c.index, c.sentPitch >> 8);
    c.keyOn = true;
    c.sounding = true;
    c.wobble = Wobble.restarting;
}

/** The note fades as its voice says. 0x0692 */
export function keyOff(d: Core, c: Channel): void {
    noteEnds(d, c);
    c.sentPitch = u16(c.sentPitch & ~(KEY << 8));
    d.write(PITCH_HIGH + c.index, c.sentPitch >> 8);
    c.keyOn = false;
    c.tied = false;
    c.sliding = false;
}

/** Stops the channel's sound at once. 0x06AE */
export function silence(d: Core, c: Channel): void {
    const op = MODULATOR[c.index]!;
    noteEnds(d, c);
    c.sentPitch = 0;
    d.write(PITCH_LOW + c.index, 0);
    d.write(PITCH_HIGH + c.index, 0);
    d.write(SUSTAIN_RELEASE + op, FASTEST_RELEASE);
    d.write(SUSTAIN_RELEASE + op + CARRIER, FASTEST_RELEASE);
    sendSilentLevels(d, c);
    c.tied = false;
    c.sounding = false;
    c.keyOn = false;
    c.sliding = false;
}

/** Level 3Fh for both operators, without looking at what they have. */
export function sendSilentLevels(d: Core, c: Channel): void {
    const op = MODULATOR[c.index]!;
    d.write(LEVEL + op, SILENT);
    d.write(LEVEL + op + CARRIER, SILENT);
    c.sentLevel = [SILENT, SILENT];
}

/** The drum mode without drums, and the chip's channels 6-8 silent. 0x06F0 */
export function silenceDrums(d: Core): void {
    d.write(DRUMS, (d.state.depth & 0xE0) | 0x20);
    for (const channel of [6, 7, 8]) {
        d.write(PITCH_LOW + channel, 0);
        d.write(PITCH_HIGH + channel, 0);
    }
    for (const op of [0x10, 0x13, 0x11, 0x14, 0x12, 0x15]) {
        d.write(SUSTAIN_RELEASE + op, FASTEST_RELEASE);
    }
    for (const op of [0x10, 0x13, 0x11, 0x14, 0x12, 0x15]) {
        d.write(LEVEL + op, SILENT);
    }
}

/** The chip as the driver sets it up when it is loaded. 0x132B and 0x1267 */
export function setUpChip(d: Core): void {
    // looks for the chip by starting its timer
    for (const [register, value] of [[4, 0x60], [4, 0x80], [2, 0xFF], [4, 0x21], [4, 0x60], [4, 0x80]] as const) {
        d.write(register, value);
    }
    d.write(0x01, 0x20); // allow all waveforms
    d.write(0x08, 0x40); // how the pitch changes the envelope's speed
    d.write(DRUMS, 0);
    for (const c of d.state.channels) {
        resetChannel(c);
        silence(d, c);
    }
    silenceDrums(d);
}

/**
 * Sends the pitch if it changed. `pitch`: frequency number (0..3FFh) + 400h * octave. The key stays as it is. 0x07CA
 */
export function setPitch(d: Core, c: Channel, pitch: u16): void {
    const key = c.sentPitch & (KEY << 8);
    const wanted = pitch & ~(KEY << 8);
    if (wanted === (c.sentPitch & ~(KEY << 8))) {
        return;
    }
    c.sentPitch = u16(wanted | key);
    d.write(PITCH_LOW + c.index, c.sentPitch & 0xFF);
    d.write(PITCH_HIGH + c.index, c.sentPitch >> 8);
}

/** Adds the fade: half of its level below 80h, its level - 40h from there on. 0x0818 */
function withFade(d: Core, volume: u8): u8 {
    const fade = d.state.fadeLevel;
    return u8(Math.min(volume + (fade < 0x80 ? fade >> 1 : fade - 0x40), VOLUME_OFF));
}

/** How much quieter the channel is with everything from outside its voice: 0..127. */
export function wholeVolume(d: Core, c: Channel): u8 {
    const volume = u8(Math.min(c.volume + (c.volumeOffset & 0x7F), VOLUME_OFF));
    return c.index < MUSIC_CHANNELS ? withFade(d, volume) : volume;
}

/** Works out the levels from volume and voice, and sends them if they changed. 0x096A */
export function applyVolume(d: Core, c: Channel): void {
    if (!hasVoice(c)) {
        return;
    }
    const quieter = wholeVolume(d, c) >> 1;
    const modulatorIsHeard = (voiceByte(c, 2) & 1) !== 0; // otherwise it only shapes the carrier's sound
    for (const i of [0, 1] as const) {
        const own = voiceByte(c, 5 + i) & SILENT;
        c.level[i] = u8(i === 1 || modulatorIsHeard ? Math.min(own + quieter, SILENT) : own);
        sendLevel(d, c, i);
    }
}

/** Sends an operator's level, made quieter by the wobble, if it changed. 0x079A */
export function sendLevel(d: Core, c: Channel, i: 0 | 1): void {
    const loud = SILENT - c.level[i];
    const wobbled = loud - udiv16(loud * c.wobbleLevel[i], 127);
    const value = u8((SILENT - Math.max(wobbled, 0)) | (c.sentLevel[i] & 0xC0));
    if (value !== c.sentLevel[i]) {
        c.sentLevel[i] = value;
        d.write(LEVEL + MODULATOR[c.index]! + i * CARRIER, value);
    }
}

/** 0x09C7 */
export function applyVolumeWithoutWobble(d: Core, c: Channel): void {
    c.wobbleLevel = [0, 0];
    applyVolume(d, c);
}

/** The drums' volume. They are never heard, but the driver writes it with every step of a fade. 0x0DCC */
export function applyDrumVolume(d: Core): void {
    const quieter = withFade(d, u8(d.state.drumVolumeOffset & 0x7F)) >> 1;
    for (const op of [0x13, 0x14, 0x12, 0x15, 0x11]) {
        d.write(LEVEL + op, quieter);
    }
}

/** Gives the channel the voice at this address. The sound stops. 0x09FF */
export function loadVoice(d: Core, c: Channel, seg: u16, off: u16): void {
    const op = MODULATOR[c.index]!;
    silence(d, c);
    c.voiceSeg = seg;
    c.voiceOff = off;
    d.write(CHARACTER + op, voiceByte(c, 0));
    d.write(CHARACTER + op + CARRIER, voiceByte(c, 1));
    d.write(CONNECTION + c.index, voiceByte(c, 2));
    d.write(WAVEFORM + op, voiceByte(c, 3));
    d.write(WAVEFORM + op + CARRIER, voiceByte(c, 4));
    d.write(LEVEL + op, voiceByte(c, 5));
    d.write(LEVEL + op + CARRIER, voiceByte(c, 6));
    d.write(ATTACK_DECAY + op, voiceByte(c, 7));
    d.write(ATTACK_DECAY + op + CARRIER, voiceByte(c, 8));
    d.write(SUSTAIN_RELEASE + op, voiceByte(c, 9));
    d.write(SUSTAIN_RELEASE + op + CARRIER, voiceByte(c, 10));
    c.sentLevel = [voiceByte(c, 5), voiceByte(c, 6)];
    c.voiceTranspose = s8(voiceByte(c, 11));
    c.voiceCanWobble = voiceByte(c, 0x15) !== 0;
    c.wobbleOn = c.voiceCanWobble && c.wobbleWanted;
    const channel = musicChannel(c);
    if (channel !== undefined) {
        d.event({ type: "voice", channel, voice: d.voiceOf(c) });
    }
    applyVolumeWithoutWobble(d, c);
}
