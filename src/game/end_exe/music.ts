// The endings' music: END.EXE's own song bank through the sound driver, or CD track 12 if the player had KOEI's CD in the drive. The port has no CD drive,
// as the test emulator has none, so its music is always the driver's (decomp repo, docs/re/open_end.md section 2).
import { eg } from "../gen/end_globals.ts";
import { not_ported } from "../machine/exit.ts";
import { host } from "../machine/host.ts";
import { type s16, type u16, u8 } from "../x86/int.ts";

const LAST_SONG = 0x17;
/** How fast snd_play_music_end fades out what plays before. */
const FADE = 0x14;

/** The port has no CD drive, so g_cd_audio_end is never set. Its own CD soundtrack is played by the page (audio/cd_music.ts), and the game doesn't know about it. */
function cd_music(): never {
    not_ported("0000:3319", "music from a CD");
}

/** Is a song playing? 1 or 0. @addr END:0000:34EB */
export function snd_music_is_playing_end(): u16 {
    if (eg.cd_audio_end !== 0) {
        cd_music();
    }
    if (eg.fmdrv_present_end === 0) {
        return 0;
    }
    return (host.sound(0x0300) & 0xFF) !== 0 ? 1 : 0;
}

/** Fades the music out at this speed, without waiting for its end. @addr END:0000:34A8 */
export function snd_music_fade_out_end(speed: u8): void {
    if (eg.cd_audio_end !== 0) {
        cd_music();
    }
    if (eg.fmdrv_present_end !== 0) {
        host.sound(0x0200 | speed);
    }
}

/** 1: the song begins again at its end; 0: it ends. @addr END:0000:346E */
export function snd_music_set_loop_end(on: u8): void {
    if (eg.cd_audio_end !== 0) {
        cd_music();
    }
    if (eg.fmdrv_present_end !== 0) {
        host.sound(0x0400 | on);
    }
}

/**
 * Plays song `song` of END's bank: 0 (the dialogue's) over and over, the others once. If another one plays, the program stands still while that fades out;
 * if the same one plays, nothing happens. Unlike OPEN's and MAIN's, also with the music switched off.
 * @addr END:0000:33CA
 */
export function snd_play_music_end(song: u8): void {
    if (eg.cd_audio_end !== 0) {
        cd_music();
    }
    if (eg.fmdrv_present_end === 0 || song > LAST_SONG) {
        return;
    }
    if (snd_music_is_playing_end() !== 0) {
        if (song === eg.music_current_end) {
            return;
        }
        snd_music_fade_out_end(FADE);
        while (snd_music_is_playing_end() !== 0) {
            // the device lets time pass inside the read
        }
    }
    host.sound(0x0100 | u8(song + 1));
    snd_music_set_loop_end(song === 0 ? 1 : 0);
    eg.music_current_end = song;
}

/**
 * Looks for a CD-ROM drive. The port has none: the CD driver MSCDEX isn't there (INT 2Fh AX=1500h finds no drive), as in the test emulator. Returns -1.
 * @addr END:0000:7C32
 */
export function cd_init_end(): s16 {
    eg.cd_drive_end = 0xFFFF;
    return -1;
}

/**
 * Plays the music from a CD if KOEI's is in the drive (3 to 12 tracks, tracks 2 and 3 as long as on it). There is none: g_cd_audio_end = 0, returns 0.
 * @addr END:0000:3340
 */
export function cd_audio_init_end(): u16 {
    eg.cd_audio_end = 0;
    if (cd_init_end() >= 0) {
        cd_music();
    }
    return 0;
}
