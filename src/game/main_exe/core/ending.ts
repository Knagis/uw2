// How the game ends (core.md section 1).
import { G, g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { sys_restore_break_handlers } from "../../kl/break_handlers.ts";
import { file_close, file_hook_nop } from "../../kl/fileio/file.ts";
import { gfx_clear_screen } from "../../kl/gfx/fill.ts";
import { mouse_remove_handler } from "../../kl/input/pointer.ts";
import { gfx_palette_cycle_unhook } from "../../kl/pal/cycle.ts";
import { pal_fade_to_black, pal_fade_to_target } from "../../kl/pal/fade.ts";
import { snd_sfx_silence } from "../../kl/snd/effects.ts";
import { snd_music_fade_out, snd_play_music } from "../../kl/snd/music.ts";
import { str_append, str_copy } from "../../kl/str.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { ProgramExit } from "../../machine/exit.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { host } from "../../machine/host.ts";
import { launcher } from "../../machine/launcher.ts";
import { ds } from "../../machine/mem.ts";
import { u16, u32, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { CATALINA } from "../port/collector.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_wait_key_no_caret } from "../ui/input.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { ui_open_window, ui_window_close } from "../ui/window.ts";
import { game_free_blocks } from "./blocks.ts";
import { file_open_graph_dat } from "./files.ts";
import { text_print_message } from "./messages.ts";
import { save_load_menu } from "./save.ts";

/** Why the game ends: g.exit_code. */
export const Ending = {
    /** The hero is a Duke. 0 to 14 are the ends of the stories. */
    duke: 0x0F,
    /** Game over: the year 1554 begins, a storm sinks the hero's ship, he has no ships or sailors any more, or he is defeated. */
    retirement: 0x10,
    storm: 0x18,
    crew_lost: 0x19,
    defeated: 0x1A,
    /** Quit Game in the title menu. */
    quit: 0x80,
    /** End Game in the options: back to the title menu. */
    end_game: 0x88,
} as const;

const KOEI_LOGO = 60; // pictures in GRAPH.DAT
const KOEI_TEXT = 62;

const FROM_A_PORT = 0x82; // g.prev_port
/** Bits of g.options: what is still to come. */
const Option = { duke_story: 2, hero_story: 0x40 } as const;
const SAVE_AT_THE_END = 3; // for save_load_menu: like SaveMenu.save

/** Before the program ends. After Quit Game it shows KOEI's logo and waits for a key. @addr 0FC4:747C */
export function game_show_koei_logo(code: u16): void {
    snd_music_fade_out(20);
    gfx_clear_screen();
    g.exit_code = 0; // or the fades below would do nothing
    if (code === Ending.quit) {
        file_close(g.graph_dat_handle);
        file_open_graph_dat();
        file_hook_nop();
        pic_draw_graph_record(216, 80, KOEI_LOGO);
        pic_draw_graph_record(160, 230, KOEI_TEXT);
        pal_fade_to_target();
        ui_wait_key_no_caret();
        pal_fade_to_black();
        gfx_clear_screen();
    }
    game_free_blocks();
    gfx_palette_cycle_unhook();
    sys_restore_break_handlers();
}

/**
 * The end of a hero's story, or that of a Duke, who can save the game before and go on playing. END.EXE shows it: this program tells the launcher
 * about it (INT 65h) and ends with exit code 1. `code`: up to Ending.duke.
 */
function end_story(code: u16): never {
    while (g.window_stack_top !== 0) {
        ui_window_close();
    }
    gfx_clear_screen();
    pal_fade_to_target();
    const is_duke = code === Ending.duke;
    if (is_duke) {
        ui_open_window(23, 120, 34, 120, 1);
        text_print_message(746);
        ui_wait_key_caret();
        ui_window_close();
    }
    if (g.cur_port !== ID_NONE) {
        g.prev_port = FROM_A_PORT;
    }
    g.options = u8(g.options & ~(is_duke ? Option.duke_story : Option.duke_story | Option.hero_story));
    if (is_duke) {
        save_load_menu(SAVE_AT_THE_END);
        pal_fade_to_black();
    }
    game_show_koei_logo(code);
    str_copy(G.ending_name, u16(g.hero.given_name));
    str_append(G.ending_name, G.str_ending_space);
    str_append(G.ending_name, u16(g.hero.family_name));
    g.ending_name_ptr = u32((ds.number << 16) | G.ending_name);
    // KOEI.COM learns the name, which end (for a Duke 100h + the hero), the nation (only for a Duke) and a check of both; then it starts END.EXE
    let end = code, nation: u16 = 0;
    if (is_duke) {
        end = u16(0x100 | g.hero_id);
        nation = g.hero.nation_flags & 0x0F;
    }
    launcher.int65(0x0100, u16(g.ending_name_ptr), u16(g.ending_name_ptr >>> 16));
    launcher.int65(0x0300, end, 0);
    launcher.int65(0x0400, nation, 0);
    launcher.int65(0x0500, u16(((end << 7) | nation) ^ 0x1565), 0);
    mouse_remove_handler();
    throw new ProgramExit(1);
}

const GAME_OVER_MUSIC = 20;
const SINKING_SHIP = 61; // picture in GRAPH.DAT
/** Why the game is over, and the message. */
const GAME_OVER_TEXTS: readonly (readonly [u16, u16])[] = [[Ending.retirement, 1016], [Ending.storm, 1014], [Ending.crew_lost, 1015], [Ending.defeated, 1013]];

/**
 * Game over: what became of the hero, with the date. Month and day are already those of the next day, which is why they come out right; but after the
 * last year the text says that it's the end of 1554 (option `retirement_date_text`).
 */
function game_over(code: u16): void {
    const text = GAME_OVER_TEXTS.find(([why]) => why === code)?.[1];
    if (text === undefined) { // there is no other code
        return;
    }
    snd_play_music(GAME_OVER_MUSIC);
    g.exit_code = 0;
    const is_retired = code === Ending.retirement;
    gameEvent?.({ kind: "gameOver", reason: code });
    if (is_retired) {
        ui_open_window(18, 80, 44, 216, 1);
    } else {
        pic_draw_graph_record(184, 32, SINKING_SHIP);
        ui_open_window(18, 216, 44, 168, 1);
    }
    const is_woman = g.hero_id === CATALINA;
    const date = [g.month_abbrev_ptrs(u16(g.month - 1)), g.day, g.date.year + (is_retired && opt.retirement_date_text ? 0 : 1)] as const;
    const name = [g.hero.given_name, g.hero.family_name] as const;
    const words = code === Ending.defeated ? [is_woman ? G.str_defeated_her : G.str_defeated_him]
        : [is_woman ? G.str_game_over_her : G.str_game_over_his, is_woman ? G.str_game_over_her_2 : G.str_game_over_his_2];
    text_print_message(text, ...date, ...name, ...words);
    pal_fade_to_target();
    ui_wait_key_caret();
    pal_fade_to_black();
    ui_window_close();
    gfx_clear_screen();
}

/**
 * Ends the game in the way that `code` says (Ending). After Game Over it comes back.
 * @addr 0FC4:7501
 */
export function game_ending(code: u16): void {
    host.sailing(false); // for the page's Speed at sea
    snd_sfx_silence();
    pal_fade_to_black();
    gfx_clear_screen();
    text_set_pos(0, 0);
    text_puts(G.str_ending_colors);
    if (code === Ending.end_game) {
        g.exit_code = 0;
        gfx_clear_screen();
        return;
    }
    if (code <= Ending.duke) {
        end_story(code);
    }
    if (code !== Ending.quit) {
        game_over(code);
        return;
    }
    game_show_koei_logo(code);
    mouse_remove_handler();
    throw new ProgramExit(0);
}
