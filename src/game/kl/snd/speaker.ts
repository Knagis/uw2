// The PC's built-in speaker. Only a 07 character in a text uses it, and the only such text is the one about a disk error.
import { g } from "../../gen/globals.ts";
import { host, Io } from "../../machine/host.ts";
import type { s16, u16 } from "../../x86/int.ts";
import { timer_wait } from "../timer/timer.ts";

const EFFECTS_ON = 8; // g.options

/** 1 = on, else off. The port has no such speaker, so it stays silent. @addr 0000:16A0 */
export function snd_pc_speaker_enable(_on: s16): void {
    host.io(Io.port61); // the original changes two bits of what it reads here
}

/** Beeps for this many ticks (1/60 s) and waits that long. With the sound effects switched off it only waits. @addr 0000:9504 */
export function snd_beep(ticks: u16): void {
    if ((g.options & EFFECTS_ON) !== 0) {
        snd_pc_speaker_enable(1);
    }
    timer_wait(ticks);
    snd_pc_speaker_enable(0);
}
