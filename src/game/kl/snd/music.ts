// Music: calls of the sound driver (sound.md sections 3 and 9). The driver plays it by itself, from its timer interrupt.
import { g } from "../../gen/globals.ts";
import { host } from "../../machine/host.ts";
import type { u16, u8 } from "../../x86/int.ts";

const MUSIC_ON = 4; // g.options
const LAST_TRACK = 0x17;

/** Gives the driver the songs (D2.MML in memory). Returns 1 if there is a sound chip, else 0. @addr 0000:1540 */
export function snd_fmdrv_set_data(off: u16, seg: u16): u16 {
    return host.sound(0x0000, 0, off, seg) === 0 ? 1 : 0;
}

/**
 * Plays a track from now on, over and over. `track` is the game's own number; g.music_song_map has the driver's. If other music
 * plays, the game stands still for 1.4 seconds while that fades out. With the music switched off it only remembers the track, for
 * the options screen. @addr 0000:952E
 */
export function snd_play_music(track: u8): void {
    if (g.fmdrv_present === 0) {
        return;
    }
    if ((g.options & MUSIC_ON) !== 0) {
        if (track > LAST_TRACK) {
            return;
        }
        if (snd_music_is_playing()) {
            if (track === g.music_track && g.music_suspended === 0) {
                return;
            }
            snd_music_fade_out(20);
            while (snd_music_is_playing()) {
                // the device lets time pass inside the call
            }
        }
        host.sound(0x0100 | g.music_song_map(track));
        snd_set_music_repeat(1);
        g.music_suspended = 0;
    } else {
        g.music_suspended = 0xFF;
    }
    g.music_track = track;
}

/** 0: the song stops when it has been played once. @addr 0000:95A9 */
export function snd_set_music_repeat(on: u8): void {
    if (g.fmdrv_present !== 0) {
        host.sound(0x0400 | on);
    }
}

/** Fades the music out in `speed` steps of 65 ms, then stops it. 0: stops at once. @addr 0000:95D0 */
export function snd_music_fade_out(speed: u8): void {
    if (g.fmdrv_present !== 0) {
        host.sound(0x0200 | speed);
    }
}

/** @addr 0000:95F7 */
export function snd_music_is_playing(): boolean {
    return g.fmdrv_present !== 0 && (host.sound(0x0300) & 0xFF) !== 0;
}
