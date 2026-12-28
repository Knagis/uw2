// The intro's music: OPEN.EXE's own song bank through the sound driver, or CD track 2 if the player had KOEI's CD in the drive. The port has
// no CD drive, as the test emulator has none, so its music is always the driver's (decomp repo, docs/re/open_end.md section 2).
import { g } from "../gen/globals.ts";
import { og } from "../gen/open_globals.ts";
import { not_ported } from "../machine/exit.ts";
import { host } from "../machine/host.ts";
import { type s16, type u16, u8 } from "../x86/int.ts";

const MUSIC_ON = 4; // g.options
const LAST_SONG = 0x17;
/** How fast snd_music_stop_open fades. */
const FADE = 0x14;

/** The port has no CD drive, so g_cd_audio is never set. Its own CD soundtrack is played by the page (audio/cd_music.ts), and the game doesn't know about it. */
function cd_music(): never {
    not_ported("0000:471A", "music from a CD");
}

/** Is a song playing? @addr OPEN:0000:48F2 */
export function snd_music_is_playing_open(): u16 {
    if (og.cd_audio !== 0) {
        cd_music();
    }
    if (g.fmdrv_present === 0) {
        return 0;
    }
    return (host.sound(0x0300) & 0xFF) !== 0 ? 1 : 0;
}

/** Fades the music out at this speed, without waiting. @addr OPEN:0000:48AF */
export function snd_music_fade_out_open(speed: u8): void {
    if (og.cd_audio !== 0) {
        cd_music();
    }
    if (g.fmdrv_present !== 0) {
        host.sound(0x0200 | speed);
    }
}

/** @addr OPEN:0000:47C7 */
export function snd_music_stop_open(): void {
    snd_music_fade_out_open(FADE);
}

/** 1: the song begins again at its end; 0: it ends. @addr OPEN:0000:4875 */
export function snd_music_set_loop_open(on: u8): void {
    if (og.cd_audio !== 0) {
        cd_music();
    }
    if (g.fmdrv_present !== 0) {
        host.sound(0x0400 | on);
    }
}

/**
 * Plays song `song` of OPEN's bank, over and over. If another one plays, the game stands still while that fades out; if the same one plays, nothing
 * happens. Not with the music switched off (g.options).
 * @addr OPEN:0000:47CE
 */
export function snd_play_music_open(song: u8): void {
    if (og.cd_audio !== 0) {
        cd_music();
    }
    if (g.fmdrv_present === 0 || (g.options & MUSIC_ON) === 0 || song > LAST_SONG) {
        return;
    }
    if (snd_music_is_playing_open() !== 0) {
        if (song === og.music_current) {
            return;
        }
        snd_music_fade_out_open(FADE);
        while (snd_music_is_playing_open() !== 0) {
            // the device lets time pass inside the read
        }
    }
    host.sound(0x0100 | u8(song + 1));
    snd_music_set_loop_open(1);
    og.music_current = song;
}

/**
 * Looks for a CD-ROM drive. The port has none: the CD driver MSCDEX isn't there (INT 2Fh AX=1500h finds no drive), as in the test emulator. Returns -1.
 * @addr OPEN:0000:913E
 */
export function cd_init(): s16 {
    og.cd_drive = 0xFFFF;
    return -1;
}

/**
 * Plays the music from a CD if KOEI's is in the drive (3 to 12 tracks, tracks 2 and 3 as long as on it). There is none: g_cd_audio = 0, returns 0.
 * @addr OPEN:0000:4742
 */
export function cd_audio_init(): u16 {
    og.cd_audio = 0;
    if (cd_init() >= 0) {
        cd_music();
    }
    return 0;
}
