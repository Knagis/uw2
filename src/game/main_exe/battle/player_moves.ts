// The commands Move and Attack of the hero's flagship (battle.md section 4 and 6): plotting a course and sailing it, turning where it is, and choosing whom to attack.
import { G, g } from "../../gen/globals.ts";
import type { HexDirectionId } from "../../gen/ids.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { mem_fill } from "../../kl/str.ts";
import { host } from "../../machine/host.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { type s16, u16, u8 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { own_keys } from "../ui/shortcuts.ts";
import { battle_scene } from "./battle_scene.ts";
import { battle_board } from "./boarding.ts";
import { battle_clear_message_box, battle_yes_no } from "./box.ts";
import { battle_sail_path, PATH_END, PATH_STEPS } from "./courses.ts";
import { battle_duel } from "./duel.ts";
import { battle_fire } from "./fire.ts";
import { ATTACK_TARGETS, begin_course, battle_pick_marked_hex, battle_pick_target, course_end, panel_follows_cursor, Picked } from "./hex_picker.ts";
import { battle_hex_on_map, col_of, hex_at, Mark, marks, neighbour_of, row_of, turned } from "./hexes.ts";
import { battle_draw_course_marks, battle_redraw_map, battle_ship_step, battle_view_scroll_to_flagship } from "./map_view.ts";
import { battle_mark_reachable, battle_movement_points, battle_step_cost, battle_turn_rate, FULL_CHARGE } from "./sailing_points.ts";
import { battle_mark_attack_targets } from "./ship_marks.ts";
import { battle_enemy_main_side, HELPER } from "./units.ts";

const Say = { where: 767, follow: 768, which_way: 769, duel: 770, blocked: 771, whom: 772 } as const; // messages

/** Writes a message into the empty message box. */
export function say_in_box(message: u16): void {
    battle_clear_message_box();
    text_print_message(message);
}

/** Empties the message box and takes the marks off the map. */
export function marks_away(): void {
    battle_clear_message_box();
    battle_redraw_map();
}

// ------------------------------------------------------------ sailing
/** What the ship has left at each hex of the course that the player plots: points for more steps, and unit.turn_charge. [0] is where it is. */
interface Left {
    readonly points: u8;
    readonly charge: u16;
}

/** The course goes on to the next hex in this direction. Returns what is left there. */
function plot_step(direction: HexDirectionId, { points, charge }: Left): Left {
    const unit = g.battle_cur_unit;
    const step = g.battle_course_steps;
    const end = course_end(), facing = g.battle_course_facings(step);
    g.set_battle_course(u16(step + 1), hex_at(...neighbour_of(col_of(end), row_of(end), direction)));
    g.set_battle_course_facings(u16(step + 1), direction);
    g.set_battle_path(step, direction);
    g.battle_course_steps = u8(step + 1);
    return {
        points: u8(points - battle_step_cost(direction, facing, unit)),
        charge: direction === facing ? uint_min(FULL_CHARGE, u16(battle_turn_rate(unit) + charge)) : 0,
    };
}

/**
 * Takes the last step back, if there is one. In the original it stays in g.battle_path, so the ship sails it nevertheless, unless another one takes its place. Option `course_step_back`: it's gone
 * there, too. With Down (option `battle_course_keys`) it always is, because that key is ours.
 */
function take_step_back(): void {
    const step = g.battle_course_steps;
    g.set_battle_path(step, PATH_END);
    g.battle_course_steps = u8(step - uint_min(1, step));
    if (opt.course_step_back || own_keys.was_used) {
        g.set_battle_path(g.battle_course_steps, PATH_END);
    }
}

/** Lets the player plot a course step by step, until he presses Esc, or the ship can't go on, or the course has ten steps (more than five are never possible). */
function plot_course(): void {
    const unit = g.battle_cur_unit;
    mem_fill(PATH_STEPS, PATH_END, G.battle_path);
    begin_course();
    const left: Left[] = [{ points: u8(battle_movement_points(unit)), charge: unit.turn_charge }];
    while (g.battle_course_steps < PATH_STEPS) {
        const step = g.battle_course_steps;
        battle_mark_reachable(course_end(), g.battle_course_facings(step), left[step]!.points, left[step]!.charge);
        if (battle_draw_course_marks() === 0) {
            return;
        }
        say_in_box(Say.where);
        const picked = battle_pick_marked_hex();
        marks_away();
        if (picked === Picked.none) {
            return;
        }
        if (picked === Picked.end) {
            take_step_back();
        } else {
            left[step + 1] = plot_step(picked, left[step]!);
        }
    }
}

/** "Is it OK to follow this course?" If it isn't, the player plots another one. */
function follows_course(): boolean {
    battle_draw_course_marks();
    say_in_box(Say.follow);
    const answer = battle_yes_no();
    marks_away();
    return answer !== 0;
}

/**
 * The player plots a course for the flagship, hex by hex, and it sails there. Returns how many steps; 0: he didn't want to, or can't. Option `battle_course_keys`: the arrow keys sail, see
 * hex_picker.ts. @addr 0000:A711
 */
export function battle_move_plot_course(): u8 {
    do {
        plot_course();
        if (g.battle_course_steps === 0) {
            return 0;
        }
    } while (!follows_course());
    g.battle_ai_destination = course_end();
    battle_sail_path();
    battle_view_scroll_to_flagship();
    return g.battle_course_steps;
}

/**
 * For a ship that doesn't sail: the player chooses one of the two hexes beside the one ahead, and the ship turns there by 60° where it is, however little it has turned before. It has to wait
 * longer for its next turn then: unit.turn_charge is 0. Returns 1, or 0 if he doesn't want to. @addr 0000:A926
 */
export function battle_turn_in_place(): s16 {
    begin_course();
    marks.fill(Mark.no_ship);
    const unit = g.battle_cur_unit;
    for (const way of [5, 1] as const) {
        const [col, row] = neighbour_of(col_of(unit.pos), row_of(unit.pos), turned(unit.facing, way));
        if (battle_hex_on_map(col, row) !== 0) {
            const hex = hex_at(col, row);
            marks.set(hex, u8(marks.get(hex) | Mark.possible | Mark.choice));
        }
    }
    battle_draw_course_marks();
    say_in_box(Say.which_way);
    const picked = battle_pick_marked_hex();
    if (picked === Picked.none || picked === Picked.end) {
        marks_away();
        return 0;
    }
    unit.facing = picked;
    unit.turn_charge = 0;
    marks_away();
    battle_ship_step(0);
    battle_view_scroll_to_flagship();
    return 1;
}

// ------------------------------------------------------------ attacking
/**
 * If this is the ship of one of the enemy's commanders: does the player want to challenge him? There is a duel if not too many sailors are in the way: the target's crew can't be larger than that of the
 * flagship and a random part of the hero's Luck. Returns 1 if there was one. @addr 0000:AA5B
 */
export function battle_offer_duel(target: BattleUnit): s16 {
    const unit = g.battle_cur_unit;
    const enemy = battle_enemy_main_side(unit);
    if (target.p !== enemy.flagship.p && target.p !== enemy.at(HELPER).flagship.p) {
        return 0;
    }
    say_in_box(Say.duel);
    if (battle_yes_no() !== 0) {
        battle_clear_message_box();
        const luck = rand_n(g.hero.luck);
        if (target.slot.sailors <= u16(luck + unit.slot.sailors)) {
            battle_duel(1, target);
            return 1;
        }
        text_print_message(Say.blocked);
        ui_wait_key_caret();
    }
    battle_clear_message_box();
    return 0;
}

const GUNS_REACH = 2; // the bit that Mark.in_range has and Mark.beside hasn't

/**
 * The player chooses one of the enemies that the flagship can attack from where it is. One that isn't beside it is fired at; for the others there is the question about a duel, and then the crew boards.
 * Returns 1, or 0 if nobody is there or he doesn't want to. Option `panel_shows_ship`: while he chooses, the panel shows the enemy under the cursor.
 * @addr 0000:AAE9
 */
export function battle_cmd_attack(): s16 {
    marks.fill(Mark.no_ship);
    begin_course();
    if (battle_mark_attack_targets() === 0) {
        return 0;
    }
    sceneShown?.(battle_scene(host.irq0));
    say_in_box(Say.whom);
    const target = panel_follows_cursor(battle_pick_target, false, ATTACK_TARGETS);
    marks_away();
    if (target.p === 0) {
        return 0;
    }
    if ((marks.get(target.pos) & GUNS_REACH) !== 0) {
        battle_fire(target);
    } else if (battle_offer_duel(target) === 0) {
        battle_board(target);
    }
    return 1;
}

// ------------------------------------------------------------ the two commands. They return 1 when the turn is over
/** Move: the flagship sails, or turns where it is, and then it can attack. @addr 0000:AB8C */
export function battle_menu_move(): s16 {
    if (battle_move_plot_course() === 0 && battle_turn_in_place() === 0) {
        return 0;
    }
    battle_cmd_attack();
    return 1;
}

/** Attack. @addr 0000:ABA4 */
export function battle_menu_attack(): s16 {
    return battle_cmd_attack();
}
