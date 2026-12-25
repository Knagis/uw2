// The moving pictures of a battle: a ball flies and hits, and the fight when a ship is boarded. The attacker is always the ship whose turn it is, g.battle_cur_unit. What they save and put
// back lies on the window stack, like what is under a window.
import { g } from "../../gen/globals.ts";
import type { HexId } from "../../gen/ids.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { int_abs, rand_n } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { snd_sfx_note, snd_sfx_set_voice, snd_sfx_silence } from "../../kl/snd/effects.ts";
import { timer_wait } from "../../kl/timer/timer.ts";
import { host } from "../../machine/host.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { imul16, irem16, mul16, s16, shl16, shr16, u16, u32, u8 } from "../../x86/int.ts";
import { ldiv, uldiv } from "../../x86/longmath.ts";
import { opt } from "../options.ts";
import { restore_background, ui_save_background } from "../ui/window.ts";
import { type BattleAction, battle_scene, type FlyingBall, in_battle } from "./battle_scene.ts";
import { battle_hex_in_view, col_of, row_of } from "./hexes.ts";
import { battle_draw_ship, draw_battle_picture, draw_cutout, HALF_HEX, HEX_COLS, HEX_ROWS, place_of } from "./map_pieces.ts";
import { battle_unit_distance } from "./units.ts";

const is_in_view = ({ pos }: BattleUnit): boolean => battle_hex_in_view(col_of(pos), row_of(pos)) !== 0;
const hex = ({ pos }: BattleUnit): { readonly column: s16; readonly row: s16 } => ({ column: col_of(pos), row: row_of(pos) });

/**
 * Puts back what was under the ball, the hits or the fight. The mouse pointer isn't hidden. With animated windows the original does it in bands, but without a pause, so nobody can see that.
 * @addr 0000:C529
 */
export function battle_cannonball_erase(): void {
    restore_background();
}

// ------------------------------------------------------------ the ball
/** A place on the map in pixels, 32 for each hex. */
interface Point {
    readonly x: u16;
    readonly y: u16;
}
/** Where the ship of this hex is drawn. */
const corner_of = (pos: HexId): Point => ({ x: shl16(col_of(pos), 5), y: u16(shl16(row_of(pos), 5) + (irem16(col_of(pos), 2) === 0 ? 0 : HALF_HEX)) });

const FINE = 600; // the coordinate across is counted in 600ths of a pixel

/**
 * The points through which a ball flies. It goes one pixel after another along the axis on which the way is longer, x or y. Across it keeps to the straight line, but rises at first and
 * then falls, about 12 pixels in the middle. "Up" is to the left if it flies along y. The end isn't always exactly the target, because the fall is rounded.
 */
function flight_path(from: Point, to: Point): Point[] {
    const is_along_x = int_abs(s16(to.y - from.y)) <= int_abs(s16(to.x - from.x));
    const [start, end, across, end_across]: readonly u16[] = is_along_x ? [from.x, to.x, from.y, to.y] : [from.y, to.y, from.x, to.x];
    const length = u16(int_abs(s16(end! - start!)));
    const slope = ldiv(imul16(s16(end_across! - across!), FINE), length);
    const fall = uldiv(57600, u16(length * length));
    let rise: number = uldiv(28800, length);
    let fine: number = mul16(across!, FINE);
    const points = [from];
    for (let i = 1; i <= length; i++) {
        rise -= fall;
        fine += slope - rise;
        const along = u16(end! < start! ? start! - i : start! + i), beside = u16(uldiv(u32(fine), FINE));
        points.push(is_along_x ? { x: along, y: beside } : { x: beside, y: along });
    }
    return points;
}

const BALL = 0x7B60; // in HDAT.PUT: 8 x 8 pixels
const CANNON_NOTE = 0x24;

function sound_of_cannon(): void {
    snd_sfx_set_voice(g.fmvoice_cannon);
    snd_sfx_note(CANNON_NOTE);
}

/** Is the ball above the ship at this corner of the map? Then it can't be seen. It is drawn 8 pixels further right and lower than it is. */
function is_above(ball: Point, ship: Point): boolean {
    const [right, down] = [u16(ball.x + 8), u16(ball.y + 8)];
    return right >= ship.x && right < u16(ship.x + 32) && down >= ship.y && down < u16(ship.y + 32);
}

/** Draws the ball along this path. It can only be in columns of 8 pixels, so it's drawn again only when it comes into another square of 8 x 8. `target`: for the scene. */
function fly(path: readonly Point[], target: BattleUnit): void {
    const from = path[0]!;
    const action = { kind: "ball", from: hex(g.battle_cur_unit), to: hex(target), steps: path.length - 1 } as const;
    let square = { col: shr16(from.x, 3), row: shr16(from.y, 3) }; // where it was drawn last
    let is_there = false; // what is under the ball is saved
    let at: FlyingBall["at"];
    for (const [step, ball] of path.entries()) {
        if (step > 0) {
            timer_wait(1);
        }
        const [col, row] = [shr16(ball.x, 3), shr16(ball.y, 3)];
        if (col !== square.col || row !== square.row) {
            if (is_there) {
                battle_cannonball_erase();
            }
            at = undefined;
            is_there = battle_hex_in_view(s16(col >> 2), s16(row >> 2)) !== 0;
            if (is_there) {
                square = { col, row };
                const x_col = u16(col - shl16(g.battle_view_col, 2) + 1), y = u16(ball.y - shl16(g.battle_view_row, 5) + 8);
                ui_save_background(x_col, y, 1, 8);
                if (!is_above(ball, from)) {
                    draw_battle_picture(x_col, y, 1, 8, BALL);
                    at = { x: shl16(col + 1, 3), y: u16(ball.y + 8) };
                }
            }
        }
        sceneShown?.(battle_scene(host.irq0, { ...action, step, at }));
    }
    if (is_there) {
        timer_wait(1);
        battle_cannonball_erase();
    }
}

/** A ball flies from g.battle_cur_unit to the target, with the sound of the shot, as far as it's in view. One step of one pixel takes a timer unit, also where nobody sees it. @addr 0000:C638 */
export function battle_cannonball_flight(target: BattleUnit): void {
    const path = flight_path(corner_of(g.battle_cur_unit.pos), corner_of(target.pos));
    sound_of_cannon();
    in_battle(() => fly(path, target));
}

/** Draws a picture over the ship at this place of the screen. After the pause everything is as it was. */
function flash(x_col: u16, y: u16, pause: u16, draw: () => void, action: () => BattleAction): void {
    in_battle(() => {
        ui_save_background(x_col, y, HEX_COLS, HEX_ROWS);
        draw();
        sceneShown?.(battle_scene(host.irq0, action()));
        timer_wait(pause);
        battle_cannonball_erase();
    });
}

// ------------------------------------------------------------ the hits
const EXPLOSION = 0x6E40, EXPLOSION_BYTES = 0x280; // in HDAT.PUT: 4 pictures each, of 32 x 32
const SPLASH = 0x7840, SPLASH_BYTES = 0xC8; // and of 16 x 20 pixels
const PICTURES = 4;
const HIT_PAUSE = 8;
const FAR = 4; // hexes

/** The random numbers are only for the picture: on which side of the ship the water splashes. */
const splashes_right = (): boolean => rand_n(2) === 0;

/** Four pictures on the target. `is_right`: the side of the splash; undefined: there is none. `first`: the number of the first picture in the whole volley. */
function show_hits(target: BattleUnit, first: number, explodes: boolean, is_right: boolean | undefined): void {
    const { x_col, y } = place_of(col_of(target.pos), row_of(target.pos));
    for (let picture = 0; picture < PICTURES; picture++) {
        flash(x_col, y, HIT_PAUSE, () => {
            if (explodes) {
                draw_battle_picture(x_col, y, HEX_COLS, HEX_ROWS, u16(EXPLOSION + picture * EXPLOSION_BYTES));
            }
            if (is_right !== undefined) {
                draw_battle_picture(is_right ? u16(x_col + 2) : x_col, u16(y + 12), 2, 20, u16(SPLASH + picture * SPLASH_BYTES));
            }
        }, () => ({
            kind: "hits", at: hex(target), step: first + picture, explosion: explodes ? picture : undefined, splash: is_right === undefined ? undefined : { picture, is_right },
        }));
    }
}

/**
 * Shows a volley of g.battle_cur_unit: the ball, if it or the target is in view, and then the hits, if the target is. Only then it draws random numbers: two, or three if guns that reach 4 hexes or
 * more fire as far as they can; they are the same random numbers that decide the next volley (option `cannon_rng_view`). The target may have lost its crew already, or be about to sink.
 * @addr 0000:CBB0
 */
export function battle_anim_cannon_fire(target: BattleUnit): void {
    const attacker = g.battle_cur_unit;
    if (is_in_view(attacker) || is_in_view(target)) {
        battle_cannonball_flight(target);
    }
    const is_farthest = attacker.gun_range >= FAR && u8(battle_unit_distance(attacker, target)) === attacker.gun_range;
    if (!is_in_view(target)) {
        if (opt.cannon_rng_view) {
            for (let i = 0; i < (is_farthest ? 3 : 2); i++) {
                splashes_right();
            }
        }
        return;
    }
    sound_of_cannon();
    show_hits(target, 0, true, splashes_right());
    if (is_farthest) {
        show_hits(target, PICTURES, false, splashes_right());
    } else {
        show_hits(target, PICTURES, true, undefined);
    }
    show_hits(target, 2 * PICTURES, true, splashes_right());
}

// ------------------------------------------------------------ boarding
const MELEE = 0x2E20, MELEE_BYTES = 0x280, MELEE_MASK = 0x200; // in g_frame_gfx: 4 pictures, each with its mask behind it
const MELEE_PICTURES = [0, 1, 2, 3, 1, 3, 0, 2] as const;
const MELEE_PAUSE = 2;
const BOARDING_NOTE = 0x30;

/** Shows how g.battle_cur_unit boards the target: the fight is on the target, on the attacker, and on the target again. Nothing happens if neither is in view. @addr 0000:CFAB */
export function battle_anim_boarding(target: BattleUnit): void {
    const attacker = g.battle_cur_unit;
    if (!is_in_view(attacker) && !is_in_view(target)) {
        return;
    }
    snd_sfx_set_voice(g.fmvoice_boarding);
    snd_sfx_note(BOARDING_NOTE);
    for (const [round, unit] of [target, attacker, target].entries()) {
        if (!is_in_view(unit)) {
            continue;
        }
        const { x_col, y } = place_of(col_of(unit.pos), row_of(unit.pos));
        for (const [i, picture] of MELEE_PICTURES.entries()) {
            const at = u16(MELEE + picture * MELEE_BYTES);
            flash(x_col, y, MELEE_PAUSE, () => draw_cutout(x_col, y, HEX_COLS, HEX_ROWS, mem_get_seg(g.frame_gfx), u16(at + MELEE_MASK), at), () => ({
                kind: "boarding", attacker: hex(attacker), target: hex(target), at: hex(unit), step: round * MELEE_PICTURES.length + i, picture,
            }));
        }
    }
    snd_sfx_silence();
    battle_draw_ship(target);
    battle_draw_ship(attacker);
    sceneShown?.(battle_scene(host.irq0));
}
