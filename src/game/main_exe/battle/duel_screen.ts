// The screen of a duel around the fight: faces, names and arms, and the box in the middle with the menu for the next move. The opponent is on the left, the hero on the right.
import { G, g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { ID_NONE } from "../../gen/limits.ts";
import type { DuelCombatant } from "../../gen/types.ts";
import { gfx_clear_screen, gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { ls11_read_dict_at } from "../../kl/ls11/ls11.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { idiv16, type s16, u16, u8 } from "../../x86/int.ts";
import { file_open_or_exit } from "../core/files.ts";
import { text_print_message } from "../core/messages.ts";
import { id_of_person, item_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { menu_list_keep } from "../ui/menu.ts";
import { CANCELLED } from "../ui/picker.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { gfx_draw_sailor_portrait } from "../ui/portraits.ts";
import { with_number_keys } from "../ui/shortcuts.ts";
import { duel_anim_walk_in } from "./duel_moving.ts";
import { whole_width } from "./duel_numbers.ts";
import { is_at_sea, load_place_of_duel } from "./duel_pictures.ts";
import { duel_arms, duel_opponent, duel_points, duel_setup_equipment, hero_attacks, remember_move } from "./duel_rules.ts";
import { foe_pictures } from "./duel_scene.ts";

// ------------------------------------------------------------ the next move
const BOX = { x_col: 26, y: 112, w_cols: 28, h: 48 } as const;
const WHITE = 7;

/** Empties the box in the middle; the next text begins there, black on white, and stays inside. @addr 0FC4:148C */
export function duel_clear_turn_box(): void {
    gfx_fill_rect(BOX.x_col, BOX.y, BOX.w_cols, BOX.h, WHITE);
    text_set_pos(BOX.x_col + 2, BOX.y + 16);
    g.text_left = BOX.x_col + 2;
    g.text_right = BOX.x_col + BOX.w_cols - 1;
    text_puts(G.str_duel_box_colors);
}

const DEFENSE = 1376; // message: "Turn 1 : Defense"
/** A turn has two exchanges: in one the hero attacks, in the other his opponent. They are numbered from 0 on. */
const turn_of = (exchange: s16): u16 => u16(idiv16(exchange, 2) + 1);

/** The menu with the three moves on the right. It can't be left with Esc. Option `more_shortcuts`: 1, 2 and 3 take one at once. `names`: addresses of their texts. */
function pick_move(names: u16): u8 {
    whole_width();
    return with_number_keys(() => {
        let move: u8;
        do {
            move = menu_list_keep(70, 240, 3, names, 0);
        } while (move === CANCELLED);
        return move;
    });
}

/** Asks for the hero's attack: 0 Thrust, 1 Slash, 2 Strike. @addr 0FC4:15AB */
export function duel_pick_attack(exchange: s16): u8 {
    duel_clear_turn_box();
    text_printf(G.fmt_duel_attack, turn_of(exchange));
    return pick_move(G.duel_attack_names);
}

/** Asks for the hero's defence: 0 Parry, 1 Block, 2 Dodge. @addr 0FC4:15F3 */
export function duel_pick_defense(exchange: s16): u8 {
    duel_clear_turn_box();
    text_print_message(DEFENSE, turn_of(exchange));
    return pick_move(G.duel_defense_names);
}

/** The player chooses his attack or defence. @addr 0FC4:163B */
export function duel_player_choose_move(exchange: s16): void {
    const move = hero_attacks() ? duel_pick_attack(exchange) : duel_pick_defense(exchange);
    remember_move(g.duel_player_side === 0, move);
}

// ------------------------------------------------------------ the whole screen
const SCREEN = 23, PLACE_IN_PORT = 24; // pictures in GRAPH.DAT
const FACE_Y = 56, NAME_Y = 24, ARMOUR_Y = 80;

/** Writes what somebody fights with, from this column on, each with its own template. */
function write_arms({ weapon, armour }: DuelCombatant, column: s16, weapon_format: u16, armour_format: u16): void {
    for (const [item, y, format] of [[weapon, FACE_Y, weapon_format], [armour, ARMOUR_Y, armour_format]] as const) {
        if (item !== ID_NONE) {
            const { name } = item_ptr(item);
            text_set_pos(column, y);
            text_printf(format, name);
        }
    }
}

const HERO_DIGIT = 5; // in G.str_iap_lzw
const HEROES = 6; // persons 0 to 5, each with an archive of his own

/**
 * Opens the archive with the opponent's pictures: the common captain's. Option duel_hero_pictures: one of the other heroes has his own; the name of the hero's archive is written back.
 */
function open_foe_pictures(foe: PersonId): u16 {
    foe_pictures.of_hero = opt.duel_hero_pictures && foe < HEROES && foe !== g.hero_id;
    if (!foe_pictures.of_hero) {
        return file_open_or_exit(G.str_iae1_lzw);
    }
    ds.wr8(G.str_iap_lzw + HERO_DIGIT, u8(foe + 0x31));
    const fd = file_open_or_exit(G.str_iap_lzw);
    ds.wr8(G.str_iap_lzw + HERO_DIGIT, u8(g.hero_id + 0x31));
    return fd;
}

/**
 * Draws the screen of a duel: who fights, and with what. Then both walk in. The files with their pictures stay open until the end. Option duel_hero_pictures: a hero as the opponent
 * has his own.
 * @addr 0FC4:280E
 */
export function duel_draw_screen(): void {
    const foe = duel_opponent(), hero = g.duel_player_side === 0 ? g.duel_challenger : g.duel_other;
    gfx_clear_screen();
    pic_draw_graph_record(0, 0, SCREEN);
    if (!is_at_sea()) {
        pic_draw_graph_record(80, 168, PLACE_IN_PORT);
    }
    gfx_draw_sailor_portrait(12, FACE_Y, foe);
    gfx_draw_sailor_portrait(60, FACE_Y, hero);
    text_puts(G.str_duel_names_colors);
    text_set_pos(12, NAME_Y);
    text_printf(G.fmt_duel_name_foe, foe.given_name, foe.family_name);
    text_set_pos(42, NAME_Y);
    text_printf(G.fmt_duel_name_hero, hero.given_name, hero.family_name);

    duel_setup_equipment();
    const arms = duel_arms();
    write_arms(arms.foe, 25, G.fmt_duel_weapon_foe, G.fmt_duel_armour_foe);
    write_arms(arms.hero, 41, G.fmt_duel_weapon_hero, G.fmt_duel_armour_hero);
    gameEvent?.({
        kind: "duelBegan", opponent: id_of_person(foe), challenged_by_hero: g.duel_player_side === 0, points: duel_points().hero,
        weapon: arms.hero.weapon, armour: arms.hero.armour, opponent_weapon: arms.foe.weapon, opponent_armour: arms.foe.armour,
    });
    duel_clear_turn_box();
    load_place_of_duel();

    ds.wr8(G.str_iap_lzw + HERO_DIGIT, u8(g.hero_id + 0x31));
    g.duel_anim_file = file_open_or_exit(G.str_iap_lzw);
    ls11_read_dict_at(g.duel_anim_file, G.duel_anim_dict);
    g.duel_anim_file2 = open_foe_pictures(id_of_person(foe));
    ls11_read_dict_at(g.duel_anim_file2, G.duel_anim_dict2);
    g.duel_unused = 0;
    duel_anim_walk_in();
}
