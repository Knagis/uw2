// The Worker of the jukebox (src/sound.html): a game that does nothing but play what it is asked for. Memory, clock, sound driver,
// sound functions and the line to the audio thread are the real ones.
import { g } from "../gen/globals.ts";
import { FmVoice } from "../gen/types.ts";
import { snd_sfx_note, snd_sfx_set_voice, snd_sfx_silence } from "../kl/snd/effects.ts";
import { snd_fmdrv_set_data, snd_music_fade_out, snd_play_music, snd_set_music_repeat } from "../kl/snd/music.ts";
import type { AudioEvent } from "../machine/audio.ts";
import { Fmdrv } from "../machine/fmdrv/driver.ts";
import { type EffectId, EFFECTS } from "../machine/fmdrv/sounds.ts";
import { host } from "../machine/host.ts";
import { LiveHost } from "../machine/live_host.ts";
import { ram, RAM_SIZE } from "../machine/mem.ts";
import { loadMainResources } from "../main_exe/load.ts";
import { AudioLink } from "../shared/audio_link.ts";
import { InputRing } from "../shared/input_ring.ts";
import { type u16, u8 } from "../x86/int.ts";
import { Command } from "./commands.ts";

export interface JukeboxSetup {
    readonly port: MessagePort;
    readonly clock: SharedArrayBuffer;
    /** Memory of the InputRing. */
    readonly input: SharedArrayBuffer;
    /** MAIN.EXE and D2.MML. */
    readonly exe: Uint8Array;
    readonly songs: Uint8Array;
}

const SONGS_AT: u16 = 0x7000; // a free segment
const MUSIC_AND_EFFECTS_ON = 4 | 8; // g.options

const TRACKS = 0x16;
/** The game plays this track only once. */
const VICTORY = 0x15;

/** How the game fades out before the next song. */
const FADE_STEPS = 20;

onmessage = ({ data }: MessageEvent<JukeboxSetup>): void => run(data);

/** Never returns. */
function run({ port, clock, input, exe, songs }: JukeboxSetup): void {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    loadMainResources(exe);
    ram.write(SONGS_AT << 4, songs);

    const link = new AudioLink(port, clock);
    const ring = new InputRing(input);
    const driver = new Fmdrv({
        write: (interrupts, register, value) => link.write(interrupts, register, value),
        event: (_interrupts, event) => tellPage(event),
        restore: (interrupts, registers) => link.restore(interrupts, registers),
    });
    const live: LiveHost = new LiveHost({
        sound: driver, input: ring, realTime: link.realTime, publish: () => link.flush(live.irq0, ring.speed),
    });
    host.attach(live);

    g.fmdrv_present = snd_fmdrv_set_data(0, SONGS_AT);
    g.options = MUSIC_AND_EFFECTS_ON;
    for (;;) {
        const key = host.key(0);
        obey((key >> 8) as Command, u8(key));
    }
}

function obey(command: Command, which: u8): void {
    switch (command) {
        case Command.play: {
            const track = trackOf(which);
            snd_play_music(track);
            if (track === VICTORY) {
                snd_set_music_repeat(0);
            }
            break;
        }
        case Command.stop:
            snd_music_fade_out(0);
            break;
        case Command.fade:
            snd_music_fade_out(FADE_STEPS);
            break;
        case Command.effect: {
            const id = (Object.keys(EFFECTS) as EffectId[])[which]!;
            snd_sfx_set_voice(new FmVoice(EFFECTS[id].voice));
            snd_sfx_note(EFFECTS[id].note);
            break;
        }
        case Command.silence:
            snd_sfx_silence();
    }
}

/** The game's own number of a song. */
function trackOf(song: number): u8 {
    for (let track: u8 = 0; track < TRACKS; track++) {
        if (g.music_song_map(track) === song) {
            return track;
        }
    }
    throw new Error(`the game has no track with song ${song}`);
}

/** What the page shows. Notes and the like are too many. */
function tellPage(event: AudioEvent): void {
    switch (event.type) {
        case "songStart":
        case "songStop":
        case "loop":
        case "fade":
        case "effectStart":
        case "effectStop":
            postMessage(event);
    }
}
