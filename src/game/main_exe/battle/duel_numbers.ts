// The numbers below the fight in a duel: the points of both, and what the last strike has cost.
import { G, g } from "../../gen/globals.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { irem16, type s16, type u16 } from "../../x86/int.ts";
import { duel_points, hero_attacks } from "./duel_rules.ts";
import { shown_in_duel } from "./duel_scene.ts";

const LAST_COLUMN = 79;

/** Texts may go over the whole width. */
export function whole_width(): void {
    g.text_left = 0;
    g.text_right = LAST_COLUMN;
}

const POINTS_Y = 360, FOE_POINTS = 23, HERO_POINTS = 51, FOE_DAMAGE = 26, HERO_DAMAGE = 54; // columns

/** Writes the points of both. That takes away what the last strike has cost. @addr 0FC4:169F */
export function duel_draw_balance(): void {
    const { hero, foe } = duel_points();
    whole_width();
    text_puts(G.str_duel_points_colors);
    text_set_pos(FOE_POINTS, POINTS_Y);
    text_printf(G.fmt_duel_points_foe, foe);
    text_set_pos(HERO_POINTS, POINTS_Y);
    text_printf(G.fmt_duel_points_hero, hero);
    shown_in_duel.set_damage(undefined);
}

const BLINKS = 8;

/** Writes in red what a strike has cost, beside the points of who was hit. It blinks: `step` counts the calls, on even ones it's there. From step 8 on nothing happens. @addr 0FC4:1FDA */
export function duel_draw_damage(step: s16, damage: u16): void {
    if (step >= BLINKS) {
        return;
    }
    const is_there = irem16(step, 2) === 0;
    const of_hero = !hero_attacks();
    const [column, colors, number, nothing]: readonly [s16, u16, u16, u16] = of_hero
        ? [HERO_DAMAGE, G.str_duel_damage_colors_hero, G.fmt_duel_damage_hero, G.str_duel_no_damage_hero]
        : [FOE_DAMAGE, G.str_duel_damage_colors_foe, G.fmt_duel_damage_foe, G.str_duel_no_damage_foe];
    whole_width();
    if (is_there) {
        text_puts(colors);
        text_set_pos(column, POINTS_Y);
        text_printf(number, damage);
    } else {
        text_set_pos(column, POINTS_Y);
        text_puts(nothing);
    }
    shown_in_duel.set_damage(is_there ? { of_hero, points: damage } : undefined);
}
