// END.EXE, the endings: its start, the words that MAIN.EXE left with KOEI.COM, its memory and files, and its end (decomp repo, docs/re/open_end.md
// sections 1 and 4).
import { G, g } from "../gen/globals.ts";
import { EG, eg } from "../gen/end_globals.ts";
import { file_close, file_open, file_read_far, NO_FILE } from "../kl/fileio/file.ts";
import { gfx_clear_screen } from "../kl/gfx/fill.ts";
import { kbd_flush, kbd_read } from "../kl/input/kbd.ts";
import { mem_alloc, mem_free, mem_get_seg, mem_init, mem_set_prefer_ems } from "../kl/mem/mem.ts";
import { pal_init_attr } from "../kl/pal/fade.ts";
import { snd_fmdrv_set_data } from "../kl/snd/music.ts";
import { text_set_pos } from "../kl/text/console.ts";
import { DosFatal, ProgramExit } from "../machine/exit.ts";
import { host } from "../machine/host.ts";
import { launcher } from "../machine/launcher.ts";
import { ds, ram } from "../machine/mem.ts";
import { LOAD_SEG } from "../machine/mz.ts";
import { dos_get_drive } from "../main_exe/core/files.ts";
import { input_wait_press, input_wait_release } from "../main_exe/ui/input.ts";
import { mouse_init_open, mouse_set_pos_open } from "../open_exe/main.ts";
import { s16, u16, u8 } from "../x86/int.ts";
import { text_printf_end } from "./text.ts";
import { kbd_get_key_flush_open } from "../open_exe/input.ts";
import { pal_fade_to_black_end, pal_fade_to_default } from "./palette.ts";
import { STORY_CLOCKS } from "./pauses.ts";
import { endgrp_load } from "./pictures.ts";
import { end_sequence } from "./sequence.ts";
import { end_close_windows } from "./dialogue.ts";

/** END.EXE's song bank: its far data segment, as the relocated code has it. */
const SONGS = { seg: u16(LOAD_SEG + 0x07FC), off: 2 } as const;
/** The check word of the hand-off: MAIN.EXE computes the same. */
const CHECK = 0x1565;
/** Characters of each part of the name that END keeps. */
const NAME_PART = 8;
const SPACE = 0x20;
/** Bytes of END_PUT.DAT: 21 portraits, the caret and the window's frame. */
const PUT_SIZE = 0x9FA0;

/** Ends the program with this exit code: C's exit. */
function exit(code: u8): never {
    throw new ProgramExit(code);
}

/** Writes a character through DOS (INT 21h AH=06h). On a PC the BIOS draws it at the cursor; the test emulator, and so the port, shows nothing. @addr END:0000:654C */
export function dos_putch_end(_c: u16): void {}

/**
 * END's own handlers for Ctrl+Break (7064h) and a disk error (70C3h). Only the table of interrupts changes: in the port neither can happen.
 * @addr END:0000:497C
 */
export function sys_install_break_handlers_end(): void {
    for (const [int, handler] of [[0x23, 0x7064], [0x24, 0x70C3]] as const) {
        ram.wr16(0, int * 4, handler);
        ram.wr16(0, int * 4 + 2, LOAD_SEG);
    }
}

/** Puts the letter of the current drive into the paths of ENDGRP.DAT, END_PUT.DAT and EVENT*.DAT. @addr END:0000:017A */
export function end_patch_drive_letters(): void {
    eg.drives_patched = 1;
    const letter = u8(dos_get_drive() + 0x41);
    for (let i: u16 = 0; g.path_drive_ptrs(i) !== 0; i++) {
        ds.wr8(g.path_drive_ptrs(i), letter);
    }
}

/** The same once more, from end_init. @addr END:0000:0CF3 */
export function sys_patch_drive_letters_end(): void {
    end_patch_drive_letters();
}

/**
 * Opens a file; if it isn't there, says "File Not" and its name, waits for a key and ends with exit code 0. The page checks the files before, so that
 * can't happen.
 * @addr END:0000:0CAA
 */
export function file_open_or_exit_end(path: u16): u16 {
    const fd = file_open(path, 0);
    if (fd === NO_FILE) {
        gfx_clear_screen();
        text_printf_end(EG.s_file_not, path);
        pal_fade_to_default();
        kbd_flush();
        kbd_read();
        exit(0);
    }
    return fd;
}

/**
 * Says that memory for buffer `which` is missing ("There is not enough memory to play the game. (Err=%d)"), closes the open windows and hangs. Can't
 * come in the port, which has enough.
 * @addr END:0000:0B5A
 */
export function end_out_of_memory(which: u16): never {
    text_set_pos(0, 0);
    pal_fade_to_default();
    text_printf_end(EG.s_out_of_memory, which);
    end_close_windows();
    throw new DosFatal("not enough memory");
}

/**
 * The 16 buffers for pictures in DOS memory (sizes g_buf_sizes), five blocks that may be in EMS (the window stack, END_PUT.DAT, 32 KB of a picture file,
 * the closing narration, the hero's second picture), and END_PUT.DAT read whole.
 * @addr END:0000:0B80
 */
export function end_alloc_and_load_put(): void {
    mem_set_prefer_ems(1);
    for (let i: u16 = 0; u8(i) < eg.buf_count; i++) {
        const handle = u16(mem_alloc(u16(eg.buf_sizes(i) + 0xF) >> 4, 1));
        eg.set_buf_handles(i, handle);
        if (handle === 0xFFFF) {
            end_out_of_memory(i);
        }
    }
    const blocks: readonly [u16, u16, (handle: u16) => void][] = [
        [0x0EF0, 0x10, (h) => { g.window_stack = s16(h); }],
        [0x09FA, 0x11, (h) => { eg.put_handle = h; }],
        [0x0800, 0x12, (h) => { eg.grp_buf = h; }],
        [0x06AE, 0x13, (h) => { eg.narration_buf = h; }],
        [0x0E40, 0x14, (h) => { eg.hero_pic2_buf = h; }],
    ];
    for (const [paras, which, keep] of blocks) {
        const handle = u16(mem_alloc(paras, 0));
        keep(handle);
        if (handle === 0xFFFF) {
            end_out_of_memory(which);
        }
    }
    const fd = file_open_or_exit_end(EG.s_endput_path);
    file_read_far(fd, mem_get_seg(s16(eg.put_handle)), 0, PUT_SIZE);
    file_close(fd);
}

/** @addr END:0000:0C65 */
export function end_free_memory(): void {
    for (let i: u16 = 0; u8(i) < eg.buf_count; i++) {
        mem_free(s16(eg.buf_handles(i)));
    }
    for (const handle of [g.window_stack, eg.put_handle, eg.grp_buf, eg.narration_buf, eg.hero_pic2_buf]) {
        mem_free(s16(handle));
    }
}

/** Each hero's five pictures for the book's pages: the record in an EVENTn.DAT, and n. Otto's and Ali's first page is EVENT0's first picture. */
const STORY_RECORDS = [[0, 3, 1, 4, 2], [4, 0, 1, 5, 3], [0, 1, 0, 3, 2], [0, 1, 4, 3, 2], [2, 1, 4, 3, 0], [0, 1, 3, 2, 0]] as const;
const STORY_FILES = [[1, 1, 1, 1, 1], [2, 2, 2, 2, 2], [0, 3, 3, 3, 3], [4, 4, 4, 4, 4], [5, 5, 5, 5, 5], [0, 6, 6, 6, 6]] as const;
/** Where the digit goes in "B:EVENT*.DAT". */
const EVENT_DIGIT = 7;

/**
 * Unpacks the five pictures of the hero's book into buffers 0 to 4; also for a Duke, who never sees them. A picture from another file than the first
 * one's opens its file again, also when the one before was from the same.
 * @addr END:0000:0000
 */
export function end_load_story_pictures(): void {
    const records = STORY_RECORDS[eg.end_code]!, files = STORY_FILES[eg.end_code]!;
    const first = files[0];
    const open = (file: number): void => {
        ds.wr8(EG.s_event_path + EVENT_DIGIT, u8(file + 0x30));
        eg.grp_fd = file_open_or_exit_end(EG.s_event_path);
    };
    open(first);
    for (let i: u16 = 0; i < 5; i++) {
        if (files[i] !== first) {
            file_close(eg.grp_fd);
            open(files[i]!);
        }
        endgrp_load(mem_get_seg(s16(eg.buf_handles(i))), records[i]!);
    }
    file_close(eg.grp_fd);
    host.busy(STORY_CLOCKS[eg.end_code] ?? 0); // the original computes a while (pauses.ts), and so does a live game
}

/** @addr END:0000:0DA9 */
export function input_wait_click(): void {
    input_wait_release();
    input_wait_press();
}

/**
 * The break handlers, black, the screen cleared, the drive letters (again), the mouse, END's songs for the sound driver.
 * @addr END:0000:0D21
 */
export function end_init(): void {
    sys_install_break_handlers_end();
    pal_init_attr();
    pal_fade_to_black_end();
    gfx_clear_screen();
    sys_patch_drive_letters_end();
    mouse_init_open();
    mouse_set_pos_open(0x27F, 0x18F);
    eg.fmdrv_present_end = u8(snd_fmdrv_set_data(SONGS.off, SONGS.seg));
}

/** Does nothing; DOS puts the break handlers back when the program ends. @addr END:0000:0D5C */
export function end_shutdown(): void {}

/** Copies up to 8 characters of the name from `at` until `stop`, ends them with 0 at `to`, and returns where it stopped. */
function name_part(seg: u16, at: u16, to: u16, stop: u8): u16 {
    let i: u16 = 0;
    for (; ram.rd8(seg, at) !== stop && i < NAME_PART; i++, at = u16(at + 1)) {
        ds.wr8(to + i, ram.rd8(seg, at));
    }
    ds.wr8(to + i, 0);
    return at;
}

/**
 * END.EXE: the ending that MAIN.EXE asked for through KOEI.COM (code, nation, check word, the hero's name), if the check word fits; else a "*" and a
 * key. A code above 0FFh is a Duke's ending: hero = code & 0FFh. Each part of the name is cut to 8 characters; after a given name of 8 or more the family
 * name begins one character later, whatever it is. Returns when the ending is over, after a click at its logo.
 * @addr END:0000:01A8
 */
export function end_main(): void {
    mem_init();
    end_patch_drive_letters();
    eg.end_code = launcher.int65(0x0301, 0, 0)[0];
    eg.end_nation = launcher.int65(0x0401, 0, 0)[0];
    const check = launcher.int65(0x0501, 0, 0)[0];
    const [, name, seg] = launcher.int65(0x0200, 0, 0);
    if (((u16(eg.end_code << 7) | eg.end_nation) ^ CHECK) !== check) {
        pal_fade_to_default();
        dos_putch_end(0x2A);
        kbd_flush();
        kbd_get_key_flush_open();
        return;
    }
    const after_given = name_part(seg, name, EG.hero_given, SPACE);
    name_part(seg, u16(after_given + 1), EG.hero_family, 0);
    if (eg.end_code >> 8 !== 0) {
        eg.story_ending = 0;
        eg.end_code = u16(eg.end_code & 0xFF);
    }
    end_init();
    end_alloc_and_load_put();
    if (eg.end_code === 5) {
        eg.hero_anim_period = 0x78;
    }
    end_load_story_pictures();
    eg.grp_fd = file_open_or_exit_end(EG.s_endgrp_path);
    end_sequence();
    file_close(eg.grp_fd);
    if (eg.drives_patched !== 0) {
        input_wait_click();
        pal_fade_to_black_end();
        gfx_clear_screen();
    }
    end_free_memory();
    end_shutdown();
}

/** FMDRV's function 02h with speed 0: the music stops at once. */
const STOP_MUSIC = 0x0200;

/**
 * Option `ending_skip`: after "Skip the ending?" Yes (EndingSkipped), wherever END.EXE was, what the ending's last click at KOEI's logo leads to: no music (the
 * closing has faded it out by then), no keys that wait, the screen fades to black and is cleared. Its memory and files go with the program. Not in the original.
 */
export function end_skipped(): void {
    host.sound(STOP_MUSIC);
    kbd_flush();
    pal_fade_to_black_end();
    gfx_clear_screen();
}
