// The hero: which of the six is played, and the choice at the start of a new game (core.md section 3).
import { G, g } from "../../gen/globals.ts";
import type { HeroId } from "../../gen/ids.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { gfx_clear_screen } from "../../kl/gfx/fill.ts";
import { gfx_palette_cycle_unhook, pal_cycle_start } from "../../kl/pal/cycle.ts";
import { pal_fade_to, pal_fade_to_black, pal_fade_to_target } from "../../kl/pal/fade.ts";
import { text_columns, text_puts, text_reset_margins, text_set_margins, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { assets } from "../../machine/assets.ts";
import { ds, ram } from "../../machine/mem.ts";
import { idiv16, s16, u16, type u8 } from "../../x86/int.ts";
import { set_forgotten_window, ui_yes_no } from "../ui/menu.ts";
import { ui_name_keyboard } from "../ui/name_entry.ts";
import { ui_grid_picker } from "../ui/picker.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { kao_draw_named } from "../ui/portraits.ts";
import { ui_open_window, ui_window_close } from "../ui/window.ts";
import { text_print_message } from "./messages.ts";
import { fleet_ptr, person_ptr } from "./tables.ts";

const HEROES = 6;

/** g.hero and g.hero_fleet follow g.hero_id. @addr 0FC4:610E */
export function game_set_hero_record_ptrs(): void {
    g.hero = person_ptr(g.hero_id);
    g.hero_fleet = fleet_ptr(g.hero.fleet);
}

const NAME_BYTES = 13; // more than either name has

/** Keeps the hero's names while the player changes them, in memory that is free at the start: one character of each in turn. @addr 0FC4:63DD */
export function game_backup_hero_name(): void {
    const [seg, off] = name_backup();
    for (let i = 0; i < NAME_BYTES; i++) {
        ram.wr8(seg, off + 2 * i, ds.rd8(g.hero.given_name + i));
        ram.wr8(seg, off + 2 * i + 1, ds.rd8(g.hero.family_name + i));
    }
    assets.markModified(seg, off, 2 * NAME_BYTES);
}

/** Puts back the names of game_backup_hero_name. @addr 0FC4:6407 */
export function game_restore_hero_name(): void {
    const [seg, off] = name_backup();
    for (let i = 0; i < NAME_BYTES; i++) {
        ds.wr8(g.hero.given_name + i, ram.rd8(seg, off + 2 * i));
        ds.wr8(g.hero.family_name + i, ram.rd8(seg, off + 2 * i + 1));
    }
}

const name_backup = (): [u16, u16] => [u16(g.worldmap_part_buf >>> 16), u16(g.worldmap_part_buf)];

// ------------------------------------------------------------ the choice
const MAP_PICTURE = 1; // in GRAPH2.DAT, which is open now
const PORTRAIT_W = 64; // pixels
const PORTRAIT_H = 80;

/** The six portraits on the map. @addr 0FC4:6433 */
export function game_draw_hero_portraits(): void {
    for (let hero = HEROES - 1; hero >= 0; hero--) {
        kao_draw_named(u16(g.hero_portrait_pos(hero, 0) >> 3), u16(g.hero_portrait_pos(hero, 1)), hero);
    }
}

/** The window that tells about the hero: portrait, name, age, abilities, skill and story. @addr 0FC4:6190 */
export function game_hero_info_window(): void {
    ui_open_window(21, 0x20, 54, 0xF0, 1);
    g.text_line_height = 16;
    text_set_margins(22, 75);
    kao_draw_named(23, 0x30, g.hero_id);

    const hero = g.hero;
    const name_columns = u16(text_columns(u16(hero.given_name)) + text_columns(u16(hero.family_name)));
    text_set_pos(s16(50 - idiv16(name_columns, 2)), 0x30);
    text_print_message(934, hero.given_name, hero.family_name);
    // what stands in front of the numbers
    text_set_pos(32, 0x40);
    text_print_message(935);
    text_set_pos(42, 0x50);
    text_print_message(936);
    text_set_pos(42, 0x60);
    text_print_message(937);
    text_set_pos(32, 0x70);
    text_print_message(938);

    const number = (x_col: s16, y: s16, format: u16, value: u8): void => {
        text_set_pos(x_col, y);
        text_printf(format, value);
    };
    number(36, 0x40, G.fmt_hero_age, hero.age);
    number(53, 0x40, G.fmt_hero_leadership, hero.leadership);
    number(69, 0x40, G.fmt_hero_seamanship, hero.seamanship);
    number(53, 0x50, G.fmt_hero_knowledge, hero.knowledge);
    number(69, 0x50, G.fmt_hero_intuition, hero.intuition);
    number(53, 0x60, G.fmt_hero_courage, hero.courage);
    number(69, 0x60, G.fmt_hero_charm, hero.charm);
    number(69, 0x70, G.fmt_hero_swordplay, hero.swordplay);

    text_set_pos(33, 0x80);
    text_puts(g.skill_names(g.hero_skills(g.hero_id)));
    text_set_pos(25, 0xA0);
    text_set_margins(25, 70);
    text_print_message(g.hero_profile_messages(g.hero_id));
    text_reset_margins();
    g.text_line_height = 18;
}

/** "Is this OK?" below the text of the open window. Returns 1 for yes. @addr 0FC4:6139 */
export function game_hero_confirm(): s16 {
    const y = g.text_x === g.text_left ? g.text_y : u16(g.text_y + 24);
    const middle = u16(idiv16(s16(g.text_right - g.text_left), 2) + g.text_left);
    ui_open_window(u16(middle - 12), y, 24, 48, 1);
    text_print_message(947);
    const yes = ui_yes_no();
    ui_window_close();
    return yes;
}

/** Asks for the hero's new names, with the keyboard on the screen. @addr 0FC4:63B4 */
export function game_rename_hero(): void {
    ui_open_window(40, 0x30, 40, 0x60, 1);
    text_print_message(940);
    ui_name_keyboard();
    ui_window_close();
}

/**
 * The player chooses one of the six heroes on a map of Europe, reads about him or her, and may change the name. Returns the hero, also
 * in g.hero_id, or -1 after Esc. `keep_cycle`: 0 = the colours stop moving at the end, and Esc is possible; the game always has 0.
 * @addr 0FC4:6465
 */
export function newgame_select_hero(keep_cycle: u16): s16 {
    pal_fade_to_black();
    pic_draw_graph_record(0, 0, MAP_PICTURE);
    game_draw_hero_portraits();
    pal_fade_to(G.pal_hero_select);
    if (g.pal_invert === 0) {
        pal_cycle_start(G.hero_select_cycle, 8, 8);
    }
    let hero: HeroId;
    let chosen = false;
    do {
        for (let i = HEROES - 1; i >= 0; i--) {
            const place = g.menu_hit_rects(i);
            place.left = g.hero_portrait_pos(i, 0);
            place.right = s16(place.left + PORTRAIT_W);
            place.top = g.hero_portrait_pos(i, 1);
            place.bottom = s16(place.top + PORTRAIT_H);
        }
        set_forgotten_window(HEROES, 0, 0, 0, 0); // it has none
        hero = ui_grid_picker(HEROES, HEROES, keep_cycle === 0 ? 0x81 : 0x80);
        if (hero === ID_NONE) {
            if (g.pal_invert === 0) {
                gfx_palette_cycle_unhook();
            }
            pal_fade_to_black();
            gfx_clear_screen();
            pal_fade_to_target();
            return -1;
        }
        g.hero_id = hero;
        game_set_hero_record_ptrs();
        game_hero_info_window();
        chosen = game_hero_confirm() !== 0;
        if (chosen) {
            ui_window_close();
            game_backup_hero_name();
            game_rename_hero();
            game_hero_info_window();
            chosen = game_hero_confirm() !== 0;
            if (!chosen) {
                game_restore_hero_name();
            }
        }
        ui_window_close();
    } while (!chosen);
    if (g.pal_invert === 0 && keep_cycle === 0) {
        gfx_palette_cycle_unhook();
    }
    return hero;
}
