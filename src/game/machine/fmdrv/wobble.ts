// What changes while a note sounds: the wobble of pitch and loudness that a voice can have (an LFO), and the slide between two
// notes (decomp repo, docs/re/sound.md section 6). Both move 61.4 times a second.
import { idiv16, imul16, irem16, mul16, s16, s8, shl16, u16, u8, udiv16 } from "../../x86/int.ts";
import { sendLevel, setPitch } from "./chip.ts";
import { type Core, hasVoice, voiceByte, voiceWord } from "./core.ts";
import { type Channel, Wobble } from "./state.ts";

/** One whole octave, or the full height of a waveform. */
const FULL = 0x7FFF;

/** Widest pitch change of the wobble, by the voice's number 0..15. The last two are what follows the original's table. 0x0600 */
const WOBBLE_RANGE = [
    0x004C, 0x0072, 0x00BE, 0x010A, 0x017D, 0x02FE, 0x079C, 0x0FAD, 0x2145, 0x2ADC, 0x3FC8, 0x4B2F, 0x5744, FULL, 0x9F58, 0xEA08,
];
/** Pitch change of a slide over 0..12 semitones: (2^(n / 12) - 1) * 7FFFh. 0x05E6 */
export const SLIDE_RANGE = [0, 0x079C, 0x0FAD, 0x1838, 0x2145, 0x2ADC, 0x3505, 0x3FC8, 0x4B2F, 0x5744, 0x6411, 0x71A1, FULL];

const Wave = { saw: 0, square: 1, triangle: 2, random: 3, rise: 4 } as const;

/** value += speed * direction. If that would change its sign, the value stays and the result is true. 0x0F66 */
function step(c: Channel): boolean {
    const next = s16(c.value + imul16(c.speed, c.direction));
    if ((next ^ c.value) < 0) {
        return true;
    }
    c.value = next;
    return false;
}

/** Rises to the top and stays there. 0x0FAC */
function rise(c: Channel): s16 {
    if (c.value !== FULL && step(c)) {
        c.value = FULL;
    }
    return c.value;
}

/** The next point of the voice's waveform. 0x1016 */
function nextWaveValue(d: Core, c: Channel): s16 {
    let v: s16;
    switch (voiceByte(c, 0x0E)) {
        case Wave.square:
            c.value = (udiv16(c.count, udiv16(FULL, c.speed)) & 1) === 0 ? FULL : -0x8000;
            v = c.value;
            break;
        case Wave.triangle: {
            const before = c.value;
            c.value = s16(before + imul16(c.speed << 1, c.direction));
            if ((before ^ c.value) < 0 && (c.direction ^ c.value) < 0) {
                c.value = before;
                c.direction = s16(-c.direction);
            }
            v = c.value;
            break;
        }
        case Wave.random:
            if (irem16(s16(c.count), udiv16(FULL, c.speed) | 1) === 0) {
                d.state.random = u16(irem16(imul16(d.state.random, 0x383), FULL));
            }
            v = s16(d.state.random);
            break;
        case Wave.rise:
            v = rise(c);
            break;
        default: // saw
            v = c.value;
            if (step(c)) {
                c.value = s16(-c.value); // heard from the next tick on
            } else {
                v = c.value;
            }
    }
    return v === -0x8000 ? -FULL : v;
}

/**
 * The note's pitch moved by `offset`: FULL = up by the whole range, negative = down. Returns the pitch and sends it.
 * Up: `f * (1 + offset * range)`, down: `f / (1 + offset * range)`, with both as parts of FULL. 0x103D
 */
function bend(d: Core, c: Channel, offset: s16): u16 {
    const fnum = c.pitch & 0x3FF;
    let octave = c.pitch & 0x1C00;
    let f: number;
    if (offset >= 0) {
        f = fnum + udiv16(mul16(udiv16(mul16(fnum, offset), FULL), c.range), FULL);
        while (f > 0x3FF) {
            if (octave === 0x1C00) {
                f = 0x3FF; // as high as the chip can go
            } else {
                octave += 0x400;
                f >>= 1;
            }
        }
    } else {
        let dividend = mul16(fnum, FULL);
        let divisor = FULL + udiv16(mul16(-offset, c.range), FULL);
        if (divisor > 0xFFFF) {
            dividend = dividend >>> 1;
            divisor >>= 1;
        }
        f = udiv16(dividend, divisor);
    }
    const pitch = u16(f | octave);
    setPitch(d, c, pitch);
    return pitch;
}

/** Makes both operators quieter by the waveform's value, each by its share. 0x10A5 */
function wobbleLevels(d: Core, c: Channel, value: s16): void {
    let v = u16(value);
    switch (voiceByte(c, 0x0E)) {
        case Wave.rise:
            v = shl16(v, 1);
            break;
        case Wave.square:
            v = value < 0 ? 0xFFFF : 0;
            break;
        case Wave.triangle:
            v = shl16(Math.abs(value), 1);
            break;
    }
    const depth = s8(voiceByte(c, 0x11));
    if (depth < 0) {
        v = u16(~v);
    }
    const quieter = udiv16(mul16(v, Math.abs(depth) & 0x7F), 0xFFFE);
    for (const i of [0, 1] as const) {
        c.wobbleLevel[i] = u8(udiv16(quieter * (voiceByte(c, 0x12 + i) & 15), 15));
        sendLevel(d, c, i);
    }
}

function restartWave(c: Channel): void {
    c.count = 0;
    c.value = 0;
    c.direction = 1;
}

function run(d: Core, c: Channel): void {
    c.wobble = Wobble.running;
    const value = nextWaveValue(d, c);
    bend(d, c, idiv16(imul16(s8(voiceByte(c, 0x0F)), value), 127));
    wobbleLevels(d, c, value);
}

/** The first tick after a new note. The voice says when the wobble begins. */
function start(d: Core, c: Channel): void {
    const when = voiceByte(c, 0x14);
    if (when > 1) {
        c.wobble = Wobble.waiting;
        c.count = u16(4 * (when - 1));
        return;
    }
    if (when === 1 || voiceByte(c, 0x0E) === Wave.rise) {
        restartWave(c);
    } else {
        c.count = d.state.wobbleTicks; // in step with a counter that never stops, so it sounds a little different each time
    }
    run(d, c);
}

/** One tick of the channel's wobble. 0x1110 */
function wobble(d: Core, c: Channel): void {
    if (c.wobbleOn) {
        if (c.sounding) {
            c.range = WOBBLE_RANGE[voiceByte(c, 0x10) & 15]!;
            c.speed = voiceWord(c, 0x0C);
        }
        if (!c.sounding || c.speed === 0) {
            c.wobble = Wobble.restarting;
        } else if (c.wobble === Wobble.restarting) {
            start(d, c);
        } else if (c.wobble === Wobble.running) {
            run(d, c);
        } else if (c.wobble === Wobble.waiting) {
            c.count = u16(c.count - 1);
            if (c.count !== 0) {
                return;
            }
            restartWave(c);
            run(d, c);
        }
    }
    c.count = u16(c.count + 1);
}

/** One tick of a slide. At its end the channel has the new pitch. */
function slide(d: Core, c: Channel): void {
    const value = rise(c);
    const pitch = bend(d, c, c.slidingDown ? s16(-value) : value);
    if (value === FULL) {
        c.pitch = pitch;
        c.sliding = false;
    }
}

/** One tick for all channels. A channel that slides doesn't wobble meanwhile. 0x120C */
export function moveNotes(d: Core): void {
    for (const c of d.state.channels) {
        if (c.sliding) {
            slide(d, c);
        } else if (hasVoice(c)) {
            wobble(d, c);
        }
    }
}
