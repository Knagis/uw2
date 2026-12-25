// What all parts of the driver share: its state, and the way out to the listener.
import type { AudioEvent, AudioListener, MusicChannel } from "../audio.ts";
import { ram } from "../mem.ts";
import { type u16, u8 } from "../../x86/int.ts";
import { type EffectId, effectId, type SongId, songId, type VoiceId, voiceId } from "./sounds.ts";
import { type Channel, type DriverState, newState } from "./state.ts";

/** Channels 0..3 play the songs; the two after them belong to the effects. */
export const MUSIC_CHANNELS = 4;

export class Core {
    public state: DriverState = newState();
    readonly #listener: AudioListener | undefined;

    public constructor(listener?: AudioListener) {
        this.#listener = listener;
    }

    /** Write one of the chip's registers. 0x0658 */
    public write(register: number, value: number): void {
        const r = u8(register);
        const v = u8(value);
        this.state.registers[r] = v;
        this.#listener?.write(this.state.interrupts, r, v);
    }

    public event(event: AudioEvent): void {
        this.#listener?.event(this.state.interrupts, event);
    }

    /** The state was replaced by a saved one. */
    public restored(): void {
        this.#listener?.restore(this.state.interrupts, this.state.registers.slice());
    }

    public get musicChannels(): Channel[] {
        return this.state.channels.slice(0, MUSIC_CHANNELS);
    }

    /** The ID of the song that plays now, for events. */
    public get song(): SongId | undefined {
        return songId(this.state.bankSeg, this.state.bankOff, this.state.song);
    }

    public voiceOf(c: Channel): VoiceId | undefined {
        return voiceId(this.state.bankSeg, this.state.bankOff, c.voiceOff);
    }
}

/** The channel's number for events, or undefined if it belongs to the effects. */
export const musicChannel = (c: Channel): MusicChannel | undefined => (c.index < MUSIC_CHANNELS ? c.index as MusicChannel : undefined);

export const effectOf = (c: Channel): EffectId | undefined => effectId(c.voiceOff);

/** Byte `i` of the channel's voice (decomp repo, symbols/types/sound.h, fm_voice_t). */
export const voiceByte = (c: Channel, i: number): u8 => ram.rd8(c.voiceSeg, c.voiceOff + i);
export const voiceWord = (c: Channel, i: number): u16 => ram.rd16(c.voiceSeg, c.voiceOff + i);
export const hasVoice = (c: Channel): boolean => (c.voiceSeg | c.voiceOff) !== 0;
