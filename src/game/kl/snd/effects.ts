// Sound effects: calls of the sound driver (sound.md section 8). It has two effect channels; the game uses only the first one.
// An effect is a voice and one note. The game's effects are the g.fmvoice_... records.
import { g } from "../../gen/globals.ts";
import type { FmVoice } from "../../gen/types.ts";
import { host } from "../../machine/host.ts";
import { ds } from "../../machine/mem.ts";
import { u16, type u8 } from "../../x86/int.ts";

const EFFECTS_ON = 8; // g.options

const set_voice = (channel: u8, voice: FmVoice): void => {
    host.sound(0x0500 | channel, 0, u16(voice.p), ds.number);
};

/** Silences the effect that plays, and prepares the next one. Also when the effects are switched off. @addr 0000:9626 */
export function snd_sfx_set_voice(voice: FmVoice): void {
    if (g.fmdrv_present !== 0) {
        set_voice(0, voice);
    }
}

/** The same for both effect channels. Never called. @addr 0000:9662 */
export function snd_sfx_set_voices2(voice0: FmVoice, voice1: FmVoice): void {
    if (g.fmdrv_present !== 0) {
        set_voice(0, voice0);
        set_voice(1, voice1);
    }
}

/**
 * Plays the prepared effect. 48 is middle C; above 95 nothing happens. Many effects fade by themselves, the others sound until
 * snd_sfx_silence. @addr 0000:96C2
 */
export function snd_sfx_note(note: u8): void {
    if (g.fmdrv_present !== 0 && (g.options & EFFECTS_ON) !== 0) {
        host.sound(0x0600, 0, note);
    }
}

/** A note on each of the effect channels. Never called. @addr 0000:96F4 */
export function snd_play_note_2ch(note0: u8, note1: u8): void {
    if (g.fmdrv_present !== 0 && (g.options & EFFECTS_ON) !== 0) {
        host.sound(0x0600, 0, note0);
        host.sound(0x0601, 0, note1);
    }
}

/** @addr 0000:9746 */
export function snd_sfx_silence(): void {
    if (g.fmdrv_present !== 0) {
        host.sound(0x0500, 0, 0, 0); // no voice
        host.sound(0x0700);
        host.sound(0x0701);
    }
}
