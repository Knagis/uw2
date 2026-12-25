// The moving pictures of a duel: both walk in, do their moves, and who was hit is driven back or falls. A frame is one of the pictures of a fencer, see duel_draw_frame.
import { g } from "../../gen/globals.ts";
import { uint_min } from "../../kl/math.ts";
import { gfx_palette_cycle_unhook } from "../../kl/pal/cycle.ts";
import { snd_sfx_note, snd_sfx_set_voice } from "../../kl/snd/effects.ts";
import { timer_wait } from "../../kl/timer/timer.ts";
import { idiv16, irem16, s16, u16, u8 } from "../../x86/int.ts";
import { battle_fade_in_hook_shimmer } from "./box.ts";
import { duel_draw_balance, duel_draw_damage } from "./duel_numbers.ts";
import { duel_draw_frame, duel_draw_frame_apart, duel_load_anim, duel_load_walk_frames, Fencer } from "./duel_pictures.ts";
import { ALL_POINTS, duel_histories, hero_attacks, moves_of } from "./duel_rules.ts";
import { show_duel } from "./duel_scene.ts";

/** The picture is complete; it stays for so many units of the timer. */
function pause(units: u16): void {
    show_duel();
    timer_wait(units);
}
const STEP = 4; // of somebody who walks, in units of the timer
const [UP, DOWNWARDS] = [-8, 8] as const; // rows

const POINTS_PER_COLUMN = 20;

/** Where they fight follows from the points: the fewer the opponent has, the further on his side. @addr 0FC4:1708 */
export function duel_update_window_pos(): void {
    const of_challenger = g.duel_player_side !== 0; // the opponent's points are those of the challenger
    g.duel_window_pos = of_challenger ? s16(idiv16(g.duel_balance, POINTS_PER_COLUMN)) : idiv16(ALL_POINTS - g.duel_balance, POINTS_PER_COLUMN);
}

/** How far both are shifted in the window. */
function shift(hero_dx: s16, foe_dx: s16): void {
    g.duel_hero_dx = hero_dx;
    g.duel_foe_dx = foe_dx;
}
function on_the_ground(): void {
    g.duel_foe_dy = 0;
    g.duel_hero_dy = 0;
}
/** They stand a little apart from each other. */
const apart = (): void => shift(-1, 1);

/** The colours come, then both walk from the edges to the place where the points say. The water doesn't shimmer during a duel. @addr 0FC4:1ECB */
export function duel_anim_walk_in(): void {
    g.duel_attacker = 0;
    duel_update_window_pos();
    duel_load_anim(Fencer.hero, 0);
    duel_load_anim(Fencer.foe, 0);
    duel_load_walk_frames();
    shift(1, -1);
    on_the_ground();
    let [hero_pos, foe_pos]: [s16, s16] = [17, -7];
    battle_fade_in_hook_shimmer();
    if (g.pal_invert === 0) {
        gfx_palette_cycle_unhook();
    }

    let [hero_steps, foe_steps]: [s16, s16] = [0, 0];
    while (g.duel_window_pos !== foe_pos) {
        duel_draw_frame_apart(irem16(hero_steps, 2), irem16(foe_steps, 2), hero_pos, foe_pos);
        const [hero_way, foe_way] = [s16(hero_pos - g.duel_window_pos), s16(g.duel_window_pos - foe_pos)];
        if (hero_way >= foe_way) {
            hero_pos = s16(hero_pos - 1);
            hero_steps = s16(hero_steps + 1);
        }
        if (foe_way >= hero_way) {
            foe_pos = s16(foe_pos + 1);
            foe_steps = s16(foe_steps + 1);
        }
        pause(STEP);
    }
    shift(0, 0);
    duel_draw_frame(irem16(hero_steps, 2), irem16(foe_steps, 2));
    pause(STEP);
    apart();
    for (const frame of [0, 1, 0] as const) {
        duel_draw_frame(frame, frame);
        pause(STEP);
    }
}

/** The end of a duel that nobody has won in 20 exchanges. */
export function they_part(): void {
    apart();
    on_the_ground();
    for (const [frame, units] of [[0, STEP], [1, STEP], [0, 20]] as const) {
        duel_draw_frame(frame, frame);
        pause(units);
    }
}

// ------------------------------------------------------------ a hit
/** Frames of pose 0. */
const HIT = 2, DOWN = 3, CHEERS = 4;

/** Draws both: `winner` is who attacks in this exchange. */
function draw_winner(winner: s16, loser: s16): void {
    if (hero_attacks()) {
        duel_draw_frame(winner, loser);
    } else {
        duel_draw_frame(loser, winner);
    }
}

const KNOCKED_BACK = 7, CHEERING = 16; // columns, pictures

/** The end of a duel: the loser is driven back over the edge and falls, and the winner cheers. @addr 0FC4:2079 */
export function duel_anim_knockout(damage: u16): void {
    const by_hero = hero_attacks();
    let rise: s16 = 0;
    for (let i = 0; i < KNOCKED_BACK; i++) {
        if (by_hero) {
            g.duel_foe_dy = s16(g.duel_foe_dy + rise);
        } else {
            g.duel_hero_dy = s16(g.duel_hero_dy + rise);
        }
        draw_winner(irem16(i, 2), HIT);
        duel_draw_damage(i, damage);
        rise = i < 3 ? UP : DOWNWARDS;
        pause(STEP);
        g.duel_window_pos = s16(g.duel_window_pos + (by_hero ? -1 : 1));
    }
    on_the_ground();
    duel_draw_damage(KNOCKED_BACK, damage);
    draw_winner(0, DOWN);
    pause(STEP);
    duel_draw_damage(KNOCKED_BACK + 1, damage);
    duel_draw_balance();
    for (let i = 0; i < CHEERING; i++) {
        draw_winner(s16(irem16(i, 2) + CHEERS), DOWN);
        pause(STEP);
    }
}

/**
 * The points change, and who was hit is driven back, one column for 20 points. While the number blinks he lies on the ground. Returns 1 if the duel is decided: somebody has no points left.
 * @addr 0FC4:21B9
 */
export function duel_anim_hit(damage: u16): s16 {
    const before = g.duel_window_pos;
    if (g.duel_attacker === 0) {
        g.duel_balance = u8(uint_min(u16(g.duel_balance + damage), ALL_POINTS));
    } else {
        g.duel_balance = u8(g.duel_balance - uint_min(damage, g.duel_balance));
    }
    duel_update_window_pos();
    if (g.duel_balance === 0 || g.duel_balance === ALL_POINTS) {
        duel_anim_knockout(damage);
        return 1;
    }

    const after = g.duel_window_pos;
    const direction = after < before ? -1 : 1;
    let step: s16 = 0;
    for (g.duel_window_pos = before; after !== g.duel_window_pos; g.duel_window_pos = s16(g.duel_window_pos + direction)) {
        const odd = irem16(step, 2);
        on_the_ground();
        if (hero_attacks()) {
            g.duel_foe_dy = odd === 0 ? 0 : UP;
        } else {
            g.duel_hero_dy = odd === 0 ? 0 : UP;
        }
        draw_winner(odd, HIT);
        duel_draw_damage(step, damage);
        pause(STEP);
        step = s16(step + 1);
    }
    on_the_ground();
    draw_winner(0, DOWN);
    for (let i = 0; i < 4; i++) {
        duel_draw_damage(s16(step + i), damage);
        pause(STEP);
    }
    return 0;
}

/** Shows what a strike does; then both stand again. Returns 1 if the duel is decided. @addr 0FC4:2353 */
export function duel_resolve_hit(damage: u16): s16 {
    if (damage !== 0 && duel_anim_hit(damage) !== 0) {
        return 1;
    }
    apart();
    on_the_ground();
    duel_draw_frame(0, 0);
    show_duel();
    return 0;
}

// ------------------------------------------------------------ the moves
/**
 * The six pictures of each move: the frame, and how far the fencer goes: 0 a step back, 1 he stays, 2 a step towards the other one. (In the original both are in one byte.)
 * First the attacks, then the defences.
 */
const MOVES: readonly (readonly (readonly [forward: 0 | 1 | 2, frame: s16])[])[] = [
    [[0, 6], [0, 1], [0, 7], [0, 8], [0, 0], [0, 1]],
    [[0, 6], [0, 7], [0, 8], [0, 9], [0, 0], [0, 1]],
    [[0, 6], [0, 7], [0, 8], [0, 8], [0, 0], [0, 1]],
    [[0, 1], [1, 6], [1, 7], [1, 7], [1, 8], [1, 1]],
    [[0, 1], [1, 6], [1, 7], [1, 7], [1, 8], [1, 1]],
    [[0, 6], [1, 7], [2, 7], [2, 8], [2, 8], [2, 1]],
];
const DEFENCES = 3; // where they begin
const STRIKES = 3; // the picture with the sound, and from which on he is hit
const TO_THE_HIT = 4, ALL_PICTURES = 6;
const STRIKE_NOTE = 0x30;

/**
 * Both do the moves that they have chosen. If the strike hits, only the first four pictures are shown, and in the last one who defends is thrown into the air; `damage` = 0: it's warded off.
 * @addr 0FC4:2380
 */
export function duel_anim_exchange(damage: u16): void {
    const by_hero = hero_attacks();
    const { hero, foe } = duel_histories();
    const hero_move = moves_of(hero).move + (by_hero ? 0 : DEFENCES);
    const foe_move = moves_of(foe).move + (by_hero ? DEFENCES : 0);
    duel_load_anim(Fencer.hero, s16(hero_move + 1));
    duel_load_anim(Fencer.foe, s16(foe_move + 1));
    for (let i = 0; i < (damage === 0 ? ALL_PICTURES : TO_THE_HIT); i++) {
        const [hero_forward, hero_frame] = MOVES[hero_move]![i]!;
        const [foe_forward, foe_frame] = MOVES[foe_move]![i]!;
        shift(s16(hero_forward - 1), s16(1 - foe_forward));
        on_the_ground();
        if (damage === 0 || i < STRIKES) {
            duel_draw_frame(hero_frame, foe_frame);
        } else if (by_hero) {
            g.duel_foe_dy = UP;
            duel_draw_frame(hero_frame, HIT);
        } else {
            g.duel_hero_dy = UP;
            duel_draw_frame(HIT, foe_frame);
        }
        if (i === STRIKES) {
            snd_sfx_set_voice(damage === 0 ? g.fmvoice_duel_negated : g.fmvoice_duel_hit);
            snd_sfx_note(STRIKE_NOTE);
        }
        pause(2);
    }
}
