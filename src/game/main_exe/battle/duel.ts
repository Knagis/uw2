// Duels: two men on a plank, in a battle or in a story (battle.md section 10). They share 200 points; each strike that hits takes some of the other one's, and who has none is beaten.
import { G, g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import type { BattleUnit, Person } from "../../gen/types.ts";
import { file_close, file_hook_nop } from "../../kl/fileio/file.ts";
import { gfx_clear_screen } from "../../kl/gfx/fill.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { pal_fade_to_black } from "../../kl/pal/fade.ts";
import { text_puts } from "../../kl/text/console.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { host } from "../../machine/host.ts";
import { irem16, s16, u16, u8 } from "../../x86/int.ts";
import { level_add_exp } from "../core/levels.ts";
import { text_print_message } from "../core/messages.ts";
import { id_of_person } from "../core/tables.ts";
import { opt } from "../options.ts";
import { town_load_map } from "../port/town.ts";
import { sea_load_fleet_sprites } from "../sea/side_panels.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ARROW_POINTER, set_pointer } from "../ui/menu.ts";
import { battle_clear_message_box, battle_fade_in_hook_shimmer, battle_load_hdat, battle_unhook_shimmer_fade_out } from "./box.ts";
import { duel_anim_exchange, duel_resolve_hit, they_part } from "./duel_moving.ts";
import { duel_draw_balance, whole_width } from "./duel_numbers.ts";
import { duel_alloc_buffers, duel_free_buffers } from "./duel_pictures.ts";
import { ALL_POINTS, duel_ai_choose_move, duel_compute_damage, duel_histories, duel_opponent, duel_points, hero_attacks, moves_of } from "./duel_rules.ts";
import { in_duel } from "./duel_scene.ts";
import { duel_clear_turn_box, duel_draw_screen, duel_player_choose_move } from "./duel_screen.ts";
import { battle_redraw_full, battle_redraw_map } from "./map_view.ts";
import { BATTLE_EXP, BATTLE_LEVEL } from "./officers.ts";
import { Outcome, Role } from "./units.ts";

const EXCHANGES = 20;
const EQUAL = 100; // each has half of the points
const FIRST_HISTORY = 1; // as if both had done the second move before, Slash or Block

/** One attack. Returns 1 if it decides the duel. */
function exchange(number: s16): s16 {
    g.duel_attacker = u16(irem16(number, 2));
    duel_ai_choose_move();
    duel_player_choose_move(number);
    const damage = duel_compute_damage();
    duel_anim_exchange(damage);
    const is_decided = duel_resolve_hit(damage);
    if (gameEvent) {
        const { hero, foe } = duel_histories();
        const [own, others] = [moves_of(hero).move, moves_of(foe).move];
        gameEvent({
            kind: "duelStrike", opponent: id_of_person(duel_opponent()), by_hero: hero_attacks(), attack: hero_attacks() ? own : others, defence: hero_attacks() ? others : own, damage,
            points: duel_points().hero,
        });
    }
    return is_decided;
}

/**
 * A duel, from the first picture to the last: at most 20 attacks, in turn, the challenger first. Before: g.duel_challenger, g.duel_other, g.duel_player_side and the points, g.duel_balance, which are
 * the result too. There is no message if nobody wins.
 * @addr 0FC4:2B94
 */
export function duel_run(): void {
    host.sailing(false); // for the page's Speed at sea, until the next step of the time at sea
    duel_alloc_buffers();
    const { text_left, text_right } = g;
    whole_width();
    g.duel_history_challenger = FIRST_HISTORY;
    g.duel_history_other = FIRST_HISTORY;
    set_pointer(ARROW_POINTER);
    in_duel(() => {
        duel_draw_screen();
        duel_draw_balance();
        let i: s16 = 0;
        while (i < EXCHANGES && exchange(i) === 0) {
            duel_draw_balance();
            i = s16(i + 1);
        }
        if (i === EXCHANGES) {
            they_part();
        }
    });
    [g.text_left, g.text_right] = [text_left, text_right];
    file_close(g.duel_anim_file);
    file_close(g.duel_anim_file2);
    file_hook_nop();
    duel_free_buffers();
    const { hero } = duel_points();
    gameEvent?.({ kind: "duelEnded", opponent: id_of_person(duel_opponent()), result: hero === ALL_POINTS ? "won" : hero === 0 ? "lost" : "undecided", points: hero });
}

const DEFEATED = 83; // message: "We defeated the opponent."

/**
 * What a duel in a battle brings the hero: battle experience, 10 times the opponent's level for a victory, else 3 times. If that gives him a level, or if the opponent is at least as good with the sword,
 * Swordplay and Courage may grow by 0 to 2.
 * @addr 0FC4:2C8F
 */
export function duel_after(player_challenged: s16): void {
    const opponent = player_challenged === 0 ? g.duel_challenger : g.duel_other;
    const has_won = g.duel_balance === (player_challenged === 0 ? 0 : ALL_POINTS);
    if (has_won) {
        duel_clear_turn_box();
        text_print_message(DEFEATED);
        ui_wait_key_caret();
    }
    const { hero } = g;
    const levels = level_add_exp(u16(hero.p + BATTLE_LEVEL), u16(hero.p + BATTLE_EXP), hero, s16(opponent.battle_level * (has_won ? 10 : 3)));
    if (levels !== 0 || opponent.swordplay >= hero.swordplay) {
        hero.swordplay = u8(uint_min(100, u16(rand_n(3) + hero.swordplay)));
        hero.courage = u8(uint_min(100, u16(rand_n(3) + hero.courage)));
    }
}

/** A duel that a story wants, with `hero` as the challenger if `challenger` isn't 0. Who has won is in g.duel_balance; a loser loses nothing. @addr 0FC4:2D4A */
export function duel_scripted(challenger: s16, opponent: Person, hero: Person): void {
    duel_outside_battle(challenger, opponent, hero, duel_run);
}

/** Somebody challenges the hero, outside of a battle. Returns whether the hero has won; he gets experience as in a battle, and a loser loses nothing. */
export function duel_challenged_by(person: Person): boolean {
    duel_outside_battle(0, g.hero, person, () => {
        duel_run();
        duel_after(0);
    });
    return g.duel_balance === 0;
}

function duel_outside_battle(player_challenges: s16, other: Person, challenger: Person, run: () => void): void {
    pal_fade_to_black();
    g.duel_player_side = player_challenges === 0 ? 1 : 0;
    g.duel_balance = EQUAL;
    g.duel_challenger = challenger;
    g.duel_other = other;
    run();
    text_puts(G.str_duel_end_colors);
    pal_fade_to_black();
    if (g.cur_port === ID_NONE) {
        sea_load_fleet_sprites();
    } else {
        town_load_map();
    }
}

const PROPOSED = 99; // message: "The enemy's commodore proposed a duel."

/**
 * A duel in a battle, between the captain of g.battle_cur_unit and that of `opponent`; `player_challenges` = 0: the enemy has challenged the hero. With the same man as last time it goes on with the
 * same points. g.duel_balance holds those of the challenger. Who loses it has lost the battle, but not against a commodore who only helps the enemy, if the hero has challenged him: then his ship has
 * no crew any more, whoever has won (option `duel_helper_free`).
 * @addr 0FC4:2DBB
 */
export function battle_duel(player_challenges: s16, opponent: BattleUnit): void {
    let enemy = opponent.captain;
    if (player_challenges === 0) {
        battle_clear_message_box();
        text_print_message(PROPOSED);
        ui_wait_key_caret();
        enemy = g.battle_cur_unit.captain;
    }
    if (g.duel_last_opponent.p !== enemy.p) {
        g.duel_balance = EQUAL;
    }
    g.duel_last_opponent = enemy;
    battle_unhook_shimmer_fade_out();
    g.duel_challenger = g.battle_cur_unit.captain;
    g.duel_other = opponent.captain;
    g.duel_player_side = player_challenges === 0 ? 1 : 0;
    duel_run();
    duel_after(player_challenges);

    if (g.duel_balance === 0 || g.duel_balance === ALL_POINTS) {
        const has_won = (g.duel_balance === 0) === (player_challenges === 0);
        const is_helper = player_challenges !== 0 && (opponent.role & Role.whose) !== Role.enemy;
        if (!is_helper || (opt.duel_helper_free && !has_won)) {
            g.battle_outcome = has_won ? Outcome.duel_won : Outcome.duel_lost;
        } else {
            opponent.slot.sailors = 0;
        }
    }
    pal_fade_to_black();
    battle_load_hdat();
    gfx_clear_screen();
    battle_redraw_full();
    battle_redraw_map();
    battle_fade_in_hook_shimmer();
}
