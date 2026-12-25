// KOEI's assembler library keeps its variables in its own code segment, not in DGROUP. They stay at their original addresses: MAIN.EXE's, or
// those of the program that runs (useCodeOf).
import type { Program } from "../../gen/globals.ts";
import { LOAD_SEG } from "../../machine/mz.ts";
import type { u16 } from "../../x86/int.ts";

/** Segment of the library's code and variables. */
export const CODE: u16 = LOAD_SEG;

/** Offsets in MAIN.EXE's CODE. */
const MAIN_C = {
    /** 3 bytes: colour, then the two operations of vga_write_byte_op; see vga_set_draw_op. */
    draw_op: 0x0183,
    /** 8 words: the fill table of the GRAPH picture drawn last. */
    graph_fills: 0x0B8C,
    /** 1 while the game's INT 1Ch handler is installed. */
    pal_cycle_on: 0x16BD,
    /**
     * 24 x 24 bytes: the tile number drawn last in each cell of the map view. A second table of that size follows, never
     * read.
     */
    tile_cache: 0x1AFC,
    vbuf_pitch: 0x228E,
    vbuf_height: 0x2290,
    /** 4 segments, one per plane. */
    vbuf_planes: 0x2292,
    /** 80 rows of 4 x 3 bytes. */
    cmd_button_save: 0x2539,
    // ---- the mouse pointer (kl/input/pointer.ts)
    /** Its picture: 24 rows of 3 bytes where it is transparent, then 24 rows of 3 bytes where it is white. Where it's neither, it is black. */
    pointer_picture: 0x2C02,
    /** What was on the screen behind it: 24 rows of 4 bytes for each plane. */
    pointer_behind: 0x2C92,
    /** The picture once more, shifted to the right by pointer_shift: rows of 4 bytes. */
    pointer_shifted: 0x2E12,
    /** Where pointer_behind belongs, and where the pointer is drawn (FFFFh: nowhere): offsets in video memory, 80 bytes to a row. */
    pointer_behind_at: 0x2ED2,
    pointer_at: 0x2ED4,
    /** 1: there is something in pointer_behind. */
    pointer_behind_kept: 0x2ED6,
    /** 1: it is on the screen now. */
    pointer_drawn: 0x2ED7,
    /** 1: the game wants to have it on the screen, so it follows the mouse. */
    pointer_on: 0x2ED8,
    /** How many columns of 8 pixels of it are on the screen: 3 or 4, fewer at the right edge. */
    pointer_columns: 0x2ED9,
    /** Where the mouse is, in the whole picture of 640 x 480. */
    pointer_x: 0x2EDA,
    pointer_y: 0x2EDC,
    /** Which bits of the colour number become 1 where the pointer is white: 7. */
    pointer_planes: 0x2EE4,
    /** 1 while the mouse driver calls mouse_event_handler. */
    mouse_handler_on: 0x2EE5,
    /** 1 while the game draws or removes the pointer: mouse_event_handler does nothing then. */
    pointer_busy: 0x2EE6,
    /** pointer_x modulo 8. */
    pointer_shift: 0x2EE8,
    /** Far pointers, see break_handlers.ts. */
    old_disk_error_handler: 0x3E6B,
    old_break_handler: 0x3E6F,
    pal_cycle_old_vector: 0x3F70,
    pal_cycle_frame: 0x3F78,
    pal_cycle_frames: 0x3F7A,
    pal_cycle_seg: 0x3F7C,
    pal_cycle_table: 0x3F7E,
    pal_cycle_period: 0x3F80,
    pal_cycle_countdown: 0x3F82,
} as const;

/** Where another program has those that it uses at other addresses than MAIN.EXE. OPEN.EXE has them where MAIN has them, as far as it uses them. */
const OTHERS: Partial<Record<Program, Partial<Record<keyof typeof MAIN_C, u16>>>> = {
    END: { draw_op: 0x3C45, graph_fills: 0x4B4E },
};

/** Offsets in CODE, of the program that runs. */
export const C: { -readonly [K in keyof typeof MAIN_C]: u16 } = { ...MAIN_C };

/** From now on C has this program's offsets. Loading a program calls it. */
export function useCodeOf(program: Program): void {
    Object.assign(C, MAIN_C, OTHERS[program]);
}
