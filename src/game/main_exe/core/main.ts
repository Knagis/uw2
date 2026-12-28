// The start of MAIN.EXE (core.md section 1).
import { G, g } from "../../gen/globals.ts";
import { ID_NONE, STATE_BASE } from "../../gen/limits.ts";
import { sys_install_break_handlers } from "../../kl/break_handlers.ts";
import { file_close, file_hook_nop } from "../../kl/fileio/file.ts";
import { gfx_clear_screen } from "../../kl/gfx/fill.ts";
import { vga_set_border_color } from "../../kl/gfx/registers.ts";
import { mouse_hide, mouse_init, mouse_set_pos, mouse_show } from "../../kl/input/mouse.ts";
import { ls11_decode_near, ls11_read_dict } from "../../kl/ls11/ls11.ts";
import { mem_init } from "../../kl/mem/mem.ts";
import { pal_fade_to_black, pal_fade_to_target, pal_init_attr } from "../../kl/pal/fade.ts";
import { snd_music_fade_out, snd_play_music } from "../../kl/snd/music.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { onStateImage } from "../../machine/state_image.ts";
import { withBuffer } from "../../machine/stack.ts";
import { type u16, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { town_enter } from "../port/walk.ts";
import { sea_enter } from "../sea/enter.ts";
import { sea_draw_day, sea_draw_year, sea_panel_draw_month } from "../sea/date_panel.ts";
import { ui_set_default_bar_colors } from "../ui/bars.ts";
import { game_alloc_blocks } from "./blocks.ts";
import { calendar_days_in_month, calendar_restore_saved_date, time_abort_check } from "./calendar.ts";
import { calendar_day_loop } from "./day.ts";
import { game_ending } from "./ending.ts";
import { file_open_graph_dat, file_open_or_exit, sys_patch_drive_letters, text_open_message_files } from "./files.ts";
import { calendar_month_end, calendar_year_end } from "./month.ts";
import { locals, type ResumePoint } from "./resume.ts";
import { save_ensure_file } from "./save.ts";

const TITLE_MUSIC = 3;
const NEW_GAME = 15; // entry of DATA1.LZW
const MUSIC_ON = 4; // g.options
const MONTHS = 12;

/** What can be done without memory blocks: screen, palette, the files that stay open. @addr 0FC4:5F9F */
export function game_init(): void {
    g.options = 0xFF;
    sys_install_break_handlers();
    gfx_clear_screen();
    vga_set_border_color(0);
    pal_init_attr();
    pal_fade_to_target();
    sys_patch_drive_letters();
    pal_fade_to_black();
    text_open_message_files();
    mem_init();
}

/** Takes the memory blocks and puts the mouse pointer into the lower right corner; from now on text is bold. @addr 0FC4:73D6 */
export function input_init_mouse(): void {
    game_alloc_blocks();
    mouse_init();
    mouse_set_pos(639, 399);
    g.numpad_cancelled = 0;
    g.numpad_cancellable = 0;
    g.text_style = 1;
}

/**
 * Title music and title menu, until a game has begun. `boot`: 1 when the program starts; then the state tables are still those in the
 * program itself. 0 after the end of a game: they are loaded again. @addr 0FC4:7068
 */
export function game_load_initial_state(boot: u16): void {
    gameEvent?.({ kind: "titleMenu" });
    pal_fade_to_target();
    const plays_later = boot === 0 && opt.title_music_again;
    if (!plays_later) {
        snd_play_music(TITLE_MUSIC);
    }
    if (boot === 0) {
        withBuffer(0x100, (dict) => {
            const fd = file_open_or_exit(G.str_data1_lzw);
            ls11_read_dict(fd, dict);
            ls11_decode_near(fd, STATE_BASE, 0, NEW_GAME, dict);
            file_close(fd);
        });
        onStateImage("newgame");
        if (plays_later) {
            snd_play_music(TITLE_MUSIC); // as a new game has it switched on
        }
    } else {
        ui_set_default_bar_colors();
    }
    g.graph_dat_handle = file_open_or_exit(G.str_graph2_dat);
    if (g.title_enabled !== 0) {
        save_ensure_file(boot);
    }
    file_close(g.graph_dat_handle);
}

/** The game goes on where the hero is: in a port or at sea. @addr 0FC4:70E5 */
export function game_reenter_location(): void {
    if (g.cur_port === ID_NONE) {
        sea_enter();
    } else {
        town_enter();
    }
}

/** The first start: title menu, then into the game. @addr 0FC4:73F8 */
export function game_start(): void {
    pal_fade_to_target();
    input_init_mouse();
    game_load_initial_state(1);
    file_hook_nop();
    file_open_graph_dat();
    enter_game();
}

/** Back to the title menu after a game has ended. @addr 0FC4:742F */
export function game_restart(): void {
    file_close(g.graph_dat_handle);
    file_hook_nop();
    pal_init_attr();
    g.mouse_show_count = 0;
    game_load_initial_state(0);
    file_hook_nop();
    file_open_graph_dat();
    enter_game();
}

function enter_game(): void {
    game_reenter_location();
    if ((g.options & MUSIC_ON) === 0) {
        snd_music_fade_out(20);
    }
    mouse_show();
    pal_fade_to_target();
}

/**
 * MAIN.EXE: start, then day after day. The loops end when the game does (g.exit_code) or when a saved game was loaded; then they begin
 * again, with the new date. Never returns: the program ends with ProgramExit. `from`: go on from a snapshot instead (snapshot.ts).
 * @addr 0FC4:6052
 */
export function main(from?: ResumePoint): never {
    if (!from) {
        game_init();
        game_start();
    }
    for (;;) {
        while (g.exit_code !== 0 || calendar_restore_saved_date() === 0) {
            mouse_hide();
            pal_fade_to_black();
            game_ending(g.exit_code);
            game_restart();
        }
        if (!from) {
            sea_draw_year();
        }
        const first = from ? g.date : g.resume_date;
        for (g.date.month = first.month; g.exit_code === 0 && g.date.month < MONTHS; g.date.month = u8(g.date.month + 1)) {
            if (!from) {
                locals.days_in_month = calendar_days_in_month();
                sea_panel_draw_month();
            }
            g.date.day = from ? g.date.day : g.resume_date.day;
            for (; g.exit_code === 0 && g.date.day < locals.days_in_month; g.date.day = u8(g.date.day + 1)) {
                if (!from) {
                    sea_draw_day();
                }
                calendar_day_loop(from);
                from = undefined;
            }
            if (g.exit_code === 0 && !time_abort_check()) {
                calendar_month_end();
            }
        }
        if (g.exit_code === 0 && !time_abort_check()) {
            calendar_year_end();
        }
    }
}
