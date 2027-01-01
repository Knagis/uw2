// The boundary between the game and the world outside (decomp repo, docs/port/architecture.md 1.2 and docs/port/goldens.md).
// Whatever the game can't compute from its own memory, it asks here, in the same four channels as the recorded sessions. So
// the same game code runs live, from a recording, or in a comparison test; only the device behind `host` differs.
import type { LooksHere, Sailing, Sky } from "../shared/input_ring.ts";
import type { u16, u32, u8 } from "../x86/int.ts";

/** What the game reads from the hardware's clocks. The values are those of the recordings' io stream. */
export const Io = {
    /** Port 3DAh: bit 3 = vertical retrace. */
    retrace: 0x3DA,
    /** Port 40h: timer chip counter. */
    pit: 0x40,
    /** Port 61h: speaker and timer gate. */
    port61: 0x61,
    /** INT 1Ah AH=00: BIOS ticks since midnight. */
    biosTicks: 0x1A00,
    /** INT 21h AH=2Ch: time of day in 1/100 s. */
    dosTime: 0x212C,
} as const;
export type Io = (typeof Io)[keyof typeof Io];

/** What the mouse driver leaves in BX, CX and DX. Functions without an answer leave them as they are: then it's 0 and the arguments. */
export interface MouseAnswer {
    /** 1 the left, 2 the right one. From function 00: how many the mouse has. */
    readonly buttons: u16;
    /** 03: the place in the picture of 640 x 480. 0B: how far the mouse has moved, in its own steps, signed. */
    readonly x: number;
    readonly y: number;
}

/** One implementation of the outside world: live, replay or test. */
export interface Device {
    /** INT 16h. AH 0: wait for a key. 1: the waiting key, 0 = none (it stays there). 2: shift state. A key is scan code << 8 | ASCII. */
    key(ah: u8): u16;
    /**
     * INT 66h, the sound driver. Returns its answer: the countdown for AH F0h/F1h with AL 0, else AX. `ds` is the segment of what
     * DX points to (AH 00h: song bank, 05h: voice), else 0.
     */
    sound(ax: u16, bx: u16, dx: u16, ds: u16): u16;
    io(what: Io): u32;
    /**
     * The original computes this long here without asking anything, in clocks of the timer chip: the time goes on, with its interrupts. Not a read: only a
     * live game needs it, for pauses that the player sees (the intro's unpacking). Measured in the test emulator.
     */
    busy?(clocks: number): void;
    /** Is there a mouse driver? The game asks once, at its start. Undefined: no. */
    readonly hasMouse?: boolean;
    /**
     * INT 33h, the mouse driver (mouse.ts has one). AX: 00 reset, 03 buttons and place, 04 put the pointer to CX, DX, 07 and 08 limits for x and y, 0B movement since the last such
     * question, 0C: call `host.mouseMoved` when the mouse has moved (CX = 1) or no more (0), 0F so many steps are 8 pixels.
     */
    mouse?(ax: u16, cx: u16, dx: u16): MouseAnswer;
    /**
     * A list has moved on because a mouse button is held on its scroll bar. Not a question of the original: it goes on as fast as the PC can draw, about 30 rows a second, but here drawing takes no
     * time. So a live game waits in here, or a click would lead to the end of the list. Recordings don't need it.
     */
    scrolled?(): void;
    /** Where the pointer was in the picture of 640 x 480 when a mouse button went down the last time. Undefined: unknown. Only for option `held_opens_nothing`, the original can't ask that. */
    readonly pressed?: { readonly x: u16; readonly y: u16 } | undefined;
    /**
     * Something else is on the screen now, and the clicks that were meant for what was there before don't count: those that still wait, and those with which the player goes on clicking as quickly.
     * A PC has no such clicks: it only says which button is pressed now, and quick ones get lost, while a live game keeps each until the game has seen it. No read.
     */
    forgetClicks?(): void;
    /** The arrow keys that were held when the player pressed one the last time (shared/arrows.ts). 0: unknown. Only for option `arrow_keys_steer`, the original can't ask that. */
    readonly arrows?: u8;
    /** The last arrow key came again because the player holds it. Only for option `number_pad_steps`, the original can't ask that. */
    readonly arrowIsHeld?: boolean;
    /**
     * The last key is a step of a diagonal walk by the gamepad's stick, and this is the other one of its two directions, as an arrow (shared/arrows.ts). 0: it isn't. Only for option
     * `town_diagonals`, the original can't ask that.
     */
    readonly diagonal?: u8;
    /** Timer interrupts so far, 291.3 a second. Not for what the original does: descriptions of its scenes are stamped with this time, and option `number_pad_steps` measures how long a key is held. */
    readonly irq0?: number;
    /** Only for option `auto_save`: the game has run for 5 minutes of the player's time since `setSaveDue(false)`, or setSaveDue has said that a save is due. True at the start. */
    readonly saveDue?: boolean;
    setSaveDue?(due: boolean): void;
    /**
     * Notches of the mouse wheel since the last call, + towards the player (down). `wanted`: whether the game looks for them from now on; those that come while it doesn't are thrown away at
     * once, for they must never wait until later. Not a question of the original: only for options (main_exe/ui/wheel.ts), and no read, so the clock doesn't go on.
     */
    wheel?(wanted: boolean): number;
    /**
     * Option `look_around`: the next step of the view, as arrows (shared/arrows.ts), LET_GO when the player has let go after looking, or 0. Not a question of the original: a read of its own, but the
     * clock doesn't go on. The game asks only where it waits for the player anyway, again and again while he looks. `rate`: in percent, how often a step may come here, as against
     * a battle (100).
     */
    look?(rate?: u8): u8;
    /**
     * Option `look_around`: which keys look around with Shift where the game waits now (shared/input_ring.ts, LooksHere). Only for the page, which decides at each key whether it is a look;
     * no read, and nothing that the game gets back.
     */
    looksHere?(keys: LooksHere): void;
    /**
     * Where the game is, for the page's Speed at sea and its clouds: true when the fleet sails, at each step of the time at sea while nobody is ashore (calendar_day_loop). "stands": the player has
     * stopped the time with 0 or Esc, with nothing over the view. "covered": a menu, a window, a map, the choice of a destination (cmd_panel_sea, ui_save_background) or a story (snr_run) over the view;
     * where, windows_now says, and beside that the view stays as it was. It only counts after one of the first two. False when the fleet doesn't sail any more: a party ashore, a port, a battle, a
     * duel or an ending. No read, and nothing that the game gets back.
     */
    sailing?(on: Sailing): void;
    /** The wind, the weather and the place of the view at each step of the time at sea (calendar_day_loop). Only for the page's clouds; no read, and nothing that the game gets back. */
    sky?(now: Sky): void;
    /**
     * Option `name_keys_move`: true while the name keyboard waits for a key (name_entry), false afterwards. Only for the page, whose gamepad's X sends Backspace there in place of F1; no read,
     * and nothing that the game gets back.
     */
    typesName?(on: boolean): void;
}

class Host implements Device {
    #device: Device | undefined;
    /**
     * The game's INT 1Ch handler, called 18.2 times a second while it is set (only the palette cycle uses it). The device runs it
     * between two reads, never in the middle of game code.
     */
    public int1c: (() => void) | null = null;
    /**
     * The game's function for the mouse driver, with the pointer's new place in the picture of 640 x 480. On a PC the driver calls it at any moment; a device does it at the beginning of a
     * question (key, sound or mouse), before the answer, if the game has asked for that with function 0C (decomp repo, docs/port/slice4/mouse.md section 2).
     */
    public mouseMoved: ((x: u16, y: u16) => void) | null = null;

    get #now(): Device {
        if (!this.#device) {
            throw new Error("the game asked for input or time before a device was attached (see host.attach)");
        }
        return this.#device;
    }

    public attach(device: Device): void {
        this.#device = device;
        this.int1c = null;
        this.mouseMoved = null;
    }

    public key(ah: u8): u16 {
        return this.#now.key(ah);
    }
    public sound(ax: u16, bx: u16 = 0, dx: u16 = 0, ds: u16 = 0): u16 {
        return this.#now.sound(ax, bx, dx, ds);
    }
    public io(what: Io): u32 {
        return this.#now.io(what);
    }
    public busy(clocks: number): void {
        this.#now.busy?.(clocks);
    }
    public get hasMouse(): boolean {
        return this.#now.hasMouse ?? false;
    }
    public mouse(ax: u16, cx: u16 = 0, dx: u16 = 0): MouseAnswer {
        const device = this.#now;
        if (!device.mouse) {
            throw new Error("the game asks a mouse driver that isn't there");
        }
        return device.mouse(ax, cx, dx);
    }
    public scrolled(): void {
        this.#now.scrolled?.();
    }
    public get irq0(): number {
        return this.#now.irq0 ?? 0;
    }
    public get pressed(): { readonly x: u16; readonly y: u16 } | undefined {
        return this.#now.pressed;
    }
    public forgetClicks(): void {
        this.#now.forgetClicks?.();
    }
    public get arrows(): u8 {
        return this.#now.arrows ?? 0;
    }
    public get arrowIsHeld(): boolean {
        return this.#now.arrowIsHeld ?? false;
    }
    public get diagonal(): u8 {
        return this.#now.diagonal ?? 0;
    }
    public get saveDue(): boolean {
        return this.#now.saveDue ?? false;
    }
    public setSaveDue(due: boolean): void {
        this.#now.setSaveDue?.(due);
    }
    public wheel(wanted: boolean): number {
        return this.#now.wheel?.(wanted) ?? 0;
    }
    public look(rate?: u8): u8 {
        return this.#now.look?.(rate) ?? 0;
    }
    public looksHere(keys: LooksHere): void {
        this.#now.looksHere?.(keys);
    }
    public sailing(on: Sailing): void {
        this.#now.sailing?.(on);
    }
    public sky(now: Sky): void {
        this.#now.sky?.(now);
    }
    public typesName(on: boolean): void {
        this.#now.typesName?.(on);
    }
}

/** @unsaved the device has a state of its own; pal_cycle_attach sets int1c, and mouse_attach mouseMoved */
export const host = new Host();
