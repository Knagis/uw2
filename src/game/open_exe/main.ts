// OPEN.EXE, the intro: its start, the loop of its scenes and its end (decomp repo, docs/re/open_end.md section 3, "Control flow").
import { g } from "../gen/globals.ts";
import { OG, og } from "../gen/open_globals.ts";
import { file_close, file_open } from "../kl/fileio/file.ts";
import { gfx_clear_screen } from "../kl/gfx/fill.ts";
import { vga_set_border_color } from "../kl/gfx/registers.ts";
import { ls11_read_dict_at } from "../kl/ls11/ls11.ts";
import { mem_alloc, mem_free, mem_init, mem_set_prefer_ems } from "../kl/mem/mem.ts";
import { pal_init_attr } from "../kl/pal/fade.ts";
import { snd_fmdrv_set_data } from "../kl/snd/music.ts";
import { text_putc, text_set_pos } from "../kl/text/console.ts";
import { not_ported, ProgramExit } from "../machine/exit.ts";
import { call_far } from "../machine/far_call.ts";
import { host } from "../machine/host.ts";
import { ds, ram } from "../machine/mem.ts";
import { LOAD_SEG } from "../machine/mz.ts";
import { dos_get_drive } from "../main_exe/core/files.ts";
import { input_wait_release } from "../main_exe/ui/input.ts";
import { s16, u16, u8 } from "../x86/int.ts";
import { IntroSkipped, op_forget_input, op_poll_skip, op_timer_reset, timer_add } from "./input.ts";
import { cd_audio_init, snd_music_fade_out_open, snd_music_stop_open } from "./music.ts";
import { op_fade_to_main, pal_fade_to_black_open } from "./palette.ts";
import { load_part } from "./parts.ts";

/** OPEN.EXE's song bank: its far data segment, as the relocated code has it. */
const SONGS = { seg: u16(LOAD_SEG + 0x094D), off: 2 } as const;
/** Paragraphs of each of the six buffers: 64 KB. */
const BUFFER_PARAS = 0x1000;
const ESC = 0x1B;

/** Ends the program with this exit code: C's exit. */
function exit(code: u8): never {
    throw new ProgramExit(code);
}

/**
 * OPEN.EXE's text_puts: each character through its own text_putc (OPEN:0000:3F00). That isn't ported: it does with escape sequences what MAIN's text_putc
 * does, which runs here; OPEN writes nothing else, apart from its two messages about missing memory or a missing file, which can't come in the port.
 * @addr OPEN:0000:40F4
 */
export function text_puts_open(s: u16): void {
    for (let at = s; ds.rd8(at) !== 0; at = u16(at + 1)) {
        const c = ds.rd8(at);
        if (g.text_esc_state === 0 && c !== ESC) {
            not_ported("0000:3F00", "the intro's text_putc");
        }
        text_putc(c);
    }
}

/**
 * OPEN's own handlers for Ctrl+Break (an IRET at 37CAh: nothing happens) and a disk error (3829h: asks to press Enter and try again). Only the table of
 * interrupts changes: in the port neither can happen.
 * @addr OPEN:0000:1804
 */
export function sys_install_break_handlers_open(): void {
    for (const [int, handler] of [[0x23, 0x37CA], [0x24, 0x3829]] as const) {
        ram.wr16(0, int * 4, handler);
        ram.wr16(0, int * 4 + 2, LOAD_SEG);
    }
}

/** Does nothing; DOS puts the handlers back when the program ends. @addr OPEN:0000:181E */
export function sys_restore_break_handlers_stub(): void {}

/** Puts the letter of the current drive into OPGRAPH.LZW's path. @addr OPEN:0000:7EAF */
export function sys_patch_drive_letters_open(): void {
    og.drive_patched = 1;
    const letter = u8(dos_get_drive() + 0x41);
    for (let i: u16 = 0; g.path_drive_ptrs(i) !== 0; i++) {
        ds.wr8(g.path_drive_ptrs(i), letter);
    }
    g.drive_letter = letter;
}

/**
 * Opens a file; if it isn't there, says "File Not" and its name, waits for a key and ends with exit code 1. The page checks the files before, so that
 * can't happen; the message would need OPEN's own text functions, which aren't ported.
 * @addr OPEN:0000:7E6A
 */
export function file_open_or_exit_open(path: u16): u16 {
    const fd = file_open(path, 0);
    if (fd === 0xFFFF) {
        gfx_clear_screen();
        not_ported("0000:4105", "the intro's message that a file is missing");
    }
    return fd;
}

/** @addr OPEN:0000:7EE3 */
export function file_open_opgraph(): void {
    og.opgraph_fd = file_open_or_exit_open(OG.s_opgraph_path);
}

/** @addr OPEN:0000:807E */
export function file_close_opgraph(): void {
    file_close(og.opgraph_fd);
}

/** Does nothing. @addr OPEN:0000:80C8 */
export function op_hook_parts(): void {}
/** Does nothing. @addr OPEN:0000:80C9 */
export function op_hook_alloc(): void {}
/** Does nothing. @addr OPEN:0000:80CA */
export function op_hook_free(): void {}

/**
 * Says (in Japanese) that buffer `which` didn't fit into memory, and hangs. Can't come in the port, which has enough; the message would need OPEN's own text
 * functions, which aren't ported.
 * @addr OPEN:0000:7F56
 */
export function op_out_of_memory(_which: u16): never {
    text_set_pos(0, 0);
    op_fade_to_main();
    not_ported("0000:4105", "the intro's message that memory is missing");
}

/** The six buffers of 64 KB: for three parts of OPGRAPH.LZW in EMS if there is some, and for three unpacked pictures in DOS memory. @addr OPEN:0000:7F7C */
export function op_alloc_buffers(): void {
    mem_set_prefer_ems(1);
    const buffers = [OG.part_buf0, OG.part_buf1, OG.part_buf2, OG.pic_buf0, OG.pic_buf1, OG.pic_buf2];
    buffers.forEach((at, i) => {
        const handle = mem_alloc(BUFFER_PARAS, i < 3 ? 0 : 1);
        ds.wr16(at, handle);
        if (handle === -1) {
            op_out_of_memory(u16(i));
        }
    });
    op_hook_alloc();
}

/** @addr OPEN:0000:801F */
export function op_free_buffers(): void {
    for (const handle of [og.part_buf0, og.part_buf1, og.part_buf2, og.pic_buf0, og.pic_buf1, og.pic_buf2]) {
        mem_free(s16(handle));
    }
    op_hook_free();
}

/** Looks for a mouse driver and resets it; unlike MAIN's mouse_init, nothing more. Returns FFFFh. @addr OPEN:0000:4348 */
export function mouse_init_open(): u16 {
    if (!host.hasMouse) {
        g.mouse_present = 0;
        return 0xFFFF;
    }
    g.mouse_present = 1;
    host.mouse(0x00);
    return 0xFFFF;
}

/** Puts the pointer at x, y - 40, which nobody sees: the intro never shows it. Called with 639, 399. @addr OPEN:0000:444E */
export function mouse_set_pos_open(x: u16, y: u16): void {
    if (g.mouse_present !== 0) {
        host.mouse(0x04, x, u16(y - 40));
    }
}

/** The buffers, the mouse, and from now on bold text. @addr OPEN:0000:8055 */
export function mouse_setup(): void {
    op_alloc_buffers();
    mouse_init_open();
    mouse_set_pos_open(639, 399);
    g.text_style = 1;
}

/** @addr OPEN:0000:806F */
export function open_init_mouse(): void {
    op_fade_to_main();
    mouse_setup();
    op_fade_to_main();
}

/**
 * Options all on, the screen cleared, memory, the palette, OPGRAPH.LZW opened, its songs given to the sound driver, and no CD.
 * @addr OPEN:0000:7EEF
 */
export function open_init(): void {
    g.options = 0xFF;
    sys_install_break_handlers_open();
    op_timer_reset();
    gfx_clear_screen();
    mem_init();
    pal_init_attr();
    op_fade_to_main();
    sys_patch_drive_letters_open();
    file_open_opgraph();
    g.fmdrv_present = snd_fmdrv_set_data(SONGS.off, SONGS.seg);
    cd_audio_init();
    pal_fade_to_black_open();
}

/** The part of OPGRAPH.LZW with the captions and panels, which stays in g_part_buf2. */
const CAPTIONS = 15;
/** The first and the last scene of the table that a skip can leave out. */
const FIRST_SKIPPED = 1, TITLE = 12;

/**
 * Unpacks part 15 (the captions), and plays the scenes again and again: the logos; then the others until a key skips the rest; then the title. A key on
 * the title ends it, a second later.
 * @addr OPEN:0000:7DC9
 */
export function open_play_loop(): void {
    op_forget_input();
    op_hook_parts();
    ls11_read_dict_at(og.opgraph_fd, OG.opgraph_dict);
    load_part(og.part_buf2, CAPTIONS);
    og.skip = 0;
    for (;;) {
        call_far(og.scenes(0));
        for (let i: u16 = FIRST_SKIPPED; i < TITLE; i++) {
            call_far(og.scenes(i));
            if (og.skip !== 0) {
                break;
            }
        }
        call_far(og.scenes(TITLE));
        if (og.skip !== 0) {
            break;
        }
    }
    timer_add(60);
    op_poll_skip();
    vga_set_border_color(0);
    op_hook_parts();
}

/** The palette fades to black, the music out, and the program ends with exit code 0. @addr OPEN:0000:8089 */
export function open_exit(): never {
    pal_fade_to_black_open();
    gfx_clear_screen();
    text_set_pos(0, 0);
    text_puts_open(OG.s_text_colors_reset);
    file_close_opgraph();
    op_free_buffers();
    snd_music_fade_out_open(0x14);
    snd_music_stop_open();
    sys_restore_break_handlers_stub();
    exit(0);
}

/**
 * OPEN.EXE: the intro, until the player skips it on its title. Option `intro_one_key`: or as soon as he presses something; that key or click doesn't reach
 * the title menu, and what is left of the scene's countdown (up to the 9 s that a hero stays with his text) doesn't hold the fade to black.
 * @addr OPEN:0000:7F39
 */
export function open_main(): never {
    open_init();
    open_init_mouse();
    try {
        open_play_loop();
    } catch (e) {
        if (!(e instanceof IntroSkipped)) {
            throw e;
        }
        input_wait_release();
        op_timer_reset();
    }
    open_exit();
}

