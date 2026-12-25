// The game's data files (core.md section 1).
import { G, g } from "../../gen/globals.ts";
import { file_close, file_open, NO_FILE } from "../../kl/fileio/file.ts";
import { gfx_clear_screen } from "../../kl/gfx/fill.ts";
import { kbd_read } from "../../kl/input/kbd.ts";
import { pal_fade_to_target } from "../../kl/pal/fade.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { dos } from "../../machine/dos.ts";
import { ProgramExit } from "../../machine/exit.ts";
import { ds } from "../../machine/mem.ts";
import { type u16, u8 } from "../../x86/int.ts";

/** The current drive: 0 = A, 2 = C. @addr 0000:2A56 */
export function dos_get_drive(): u16 {
    return dos.drive;
}

/** Opens a file for reading. If it's missing, the program shows "File Not <name>", waits for a key and ends. @addr 0FC4:5E4E */
export function file_open_or_exit(path: u16): u16 {
    const fd = file_open(path, 0);
    if (fd === NO_FILE) {
        gfx_clear_screen();
        text_printf(G.str_file_not, path);
        pal_fade_to_target();
        kbd_read();
        throw new ProgramExit(1);
    }
    return fd;
}

/** Puts the letter of the current drive into all file names. Also sets g_title_enabled. @addr 0FC4:5EFC */
export function sys_patch_drive_letters(): void {
    g.title_enabled = 1;
    const letter = u8(dos_get_drive() + 0x41);
    for (let i: u16 = 0; g.path_drive_ptrs(i) !== 0; i++) {
        ds.wr8(g.path_drive_ptrs(i), letter);
    }
    g.drive_letter = letter;
    ds.wr8(G.str_koukai2_dat, letter);
}

/** Opens the files that stay open all the time; GRAPH.DAT comes later (file_open_graph_dat). @addr 0FC4:5F33 */
export function text_open_message_files(): void {
    g.fh_kao = file_open_or_exit(G.str_kao_lzw);
    g.message_dat_handle = file_open_or_exit(G.str_message_dat);
    g.message2_dat_handle = file_open_or_exit(G.str_message2_dat);
    g.menu_dat_handle = file_open_or_exit(G.str_menu_dat);
}

/** @addr 0FC4:5F60 */
export function file_open_graph_dat(): void {
    g.graph_dat_handle = file_open_or_exit(G.str_graph_dat);
}

/** Position of the digit in G.str_snr_dat and G.str_snr_mes. */
const SNR_DIGIT = 5;

/** Opens the files of the hero's own story and of the one shared by all heroes, after closing those of the game before. @addr 2DFF:4F1B */
export function snr_open_files(): void {
    for (const fd of [g.snr_hero_dat_fd, g.snr_hero_mes_fd, g.snr_shared_dat_fd, g.snr_shared_mes_fd]) {
        if (fd !== NO_FILE) {
            file_close(fd);
        }
    }
    [g.snr_hero_dat_fd, g.snr_hero_mes_fd] = open_story(u8(g.hero_id + 1));
    [g.snr_shared_dat_fd, g.snr_shared_mes_fd] = open_story(0);
}

/** The script and the texts of a story, 0..6. */
function open_story(story: u8): [u16, u16] {
    ds.wr8(G.str_snr_dat + SNR_DIGIT, u8(0x30 + story));
    ds.wr8(G.str_snr_mes + SNR_DIGIT, u8(0x30 + story));
    return [file_open_or_exit(G.str_snr_dat), file_open_or_exit(G.str_snr_mes)];
}

/** @addr 0FC4:5F6C */
export function sys_close_data_files(): void {
    file_close(g.fh_kao);
    file_close(g.graph_dat_handle);
    file_close(g.message_dat_handle);
    file_close(g.message2_dat_handle);
    file_close(g.menu_dat_handle);
}

/** Ends the program: a memory block can't be had in the middle of the game. @addr 0FC4:13D6 */
export function sys_close_files_exit(): never {
    sys_close_data_files();
    throw new ProgramExit(0);
}

/** Ends the program without a message: not enough memory at the start. @addr 0FC4:70F8 */
export function sys_exit0(): never {
    throw new ProgramExit(0);
}
