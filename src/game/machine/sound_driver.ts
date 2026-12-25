// The sound driver as the rest of the port sees it. FMDRV.COM (machine/fmdrv/) is the only one.
import type { u16 } from "../x86/int.ts";

export interface SoundDriver {
    /**
     * INT 66h, the driver's functions; AH says which (decomp repo, docs/re/sound.md section 3). Returns the countdown for AH F0h/F1h
     * with AL 0, else AX. `ds` is the segment of what DX points to; only AH 00h (song bank) and 05h (voice) need it.
     */
    call(ax: u16, bx: u16, dx: u16, ds?: u16): u16;
    /** One timer interrupt. The driver sets the timer to 1193182 / 4096 = 291.3 per second. */
    irq0(): void;
}
