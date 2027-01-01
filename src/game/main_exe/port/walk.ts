// The hero in the streets of a town (port.md section 2.1; JohanLi's port-walking.md): he arrives, walks, and everybody else moves.
// Walking takes no time of the day; only what happens in buildings does.
import { G, g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { MAP_WIDTH, util_nop, util_nop_2 } from "../../kl/gfx/tile.ts";
import { kbd_flush } from "../../kl/input/kbd.ts";
import { mouse_get_motion, mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { ls11_decode_far } from "../../kl/ls11/ls11.ts";
import { int_abs } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { pal_fade_to_black, pal_fade_to_target } from "../../kl/pal/fade.ts";
import { timer_get, timer_set, timer_wait } from "../../kl/timer/timer.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { host } from "../../machine/host.ts";
import { ds } from "../../machine/mem.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { imul16, s16, u16, u8 } from "../../x86/int.ts";
import { time_abort_check } from "../core/calendar.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { locals, resumable, type ResumePoint } from "../core/resume.ts";
import { opt } from "../options.ts";
import { sea_close_window_if_open } from "../sea/date_panel.ts";
import { ARROWS, NO_ARROW, ui_helm_set_dir } from "../ui/helm.ts";
import { Arrow } from "../../shared/arrows.ts";
import { Key } from "../../kl/input/kbd.ts";
import { input_read_cmd_key, input_wait_release, LEFT_CLICK, pointer_position } from "../ui/input.ts";
import { ARROW_POINTER, set_pointer, WALKING_POINTERS } from "../ui/menu.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { map_arrow, shortcut_of } from "../ui/shortcuts.ts";
import { NO_DIRECTION, port_command, type PortCommand } from "./command_panel.ts";
import { town_enter_building } from "./doors.ts";
import { port_play_music } from "./music.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import {
    Building, building_with_door_at, town_find_townsperson_near, town_is_night, town_is_out_of_view, town_load_entrances, town_load_map, town_spawn_actors, town_update_walkers, town_walker_is_blocked,
    with_archive,
} from "./town.ts";
import { actor_sprite, ACTORS, draw_actor, draw_view, port_draw_hero, port_draw_sprite_2x2, shown_sprites, town_redraw } from "./town_draw.ts";
import { LET_GO, look_offset } from "../ui/looking.ts";
import { LooksHere } from "../../shared/input_ring.ts";
import { town_scene } from "./town_scene.ts";
import { port_townsperson_lines } from "./townspeople.ts";
import { menu_memory } from "../ui/menu_memory.ts";
import { wheel_position_hide } from "../sea/wheel_position.ts";

const TOWN_SCREEN = 3; // picture in GRAPH.DAT
const ARROWS_ENTRY = 6; // of DATA1.LZW

/** The view covers 24 of the map's 96 tiles; it can begin at 0 to 72. People stand at 0 to 22 in it, and at 0 to 94 on the map. */
const LAST_VIEW: s16 = 72;
const VIEW_PLACES = 23;
const PLACES = 95;
/** The view moves along when the hero gets closer to its edge than this. */
const NEAR_FIRST = 4, NEAR_LAST = 18;

/** g.town_talk_counter: someone speaks only to a hero who has tried to take so many steps since the last one spoke. */
const SPEAKS: u8 = 10;

/** Ticks (1/60 s) between two pictures, so between two steps as well. */
const SLOW = 8, FAST = 4;
const ANIMATED = 1; // g.options

/** Pictures of the mouse pointer: standing, then for walking up, right, down, left. */
const POINTERS: readonly u16[] = [ARROW_POINTER, ...WALKING_POINTERS];
/** The mouse gives a direction when it has moved further than this since the last look. */
const MOUSE_STEP = 8;

/** Pixels of the view's corner and of a tile. */
const VIEW_LEFT = 96, VIEW_TOP = 8, TILE = 16;
/**
 * Option `click_walks_there`: at the right of the map a click leads the hero to the right only as far as at its left, where the boxes are so wide. Farther on are the command buttons, and a click that
 * misses one of them mustn't move him. Below the box are the rows of the compass, which has directions of its own.
 */
const MAP_RIGHT = 480, WALKS_TO = MAP_RIGHT + VIEW_LEFT, COMPASS_TOP = 272;
const leads_nowhere = (x: s16, y: s16): boolean => x >= (y < COMPASS_TOP ? WALKS_TO : MAP_RIGHT);

// ------------------------------------------------------------ arriving
/** A port that the hero wasn't in before. If he comes from the sea, he stands in front of the Harbor. */
function arrive(): void {
    town_load_entrances();
    const by_sea = g.prev_port === ID_NONE;
    if (by_sea) {
        const { x, y } = g.building_entrances.e(Building.harbor);
        g.town_view_x = s16(Math.min(Math.max(x - 12, 0), LAST_VIEW));
        g.town_view_y = s16(Math.min(Math.max(y - 13, 0), LAST_VIEW));
        g.town_player_x = s16(x - g.town_view_x);
        g.town_player_y = s16(y - g.town_view_y + 1);
        town_spawn_actors();
    }
    g.prev_port = g.cur_port;
    g.town_talk_counter = SPEAKS;
    if (by_sea) {
        gameEvent?.({ kind: "portEntered", port: g.cur_port });
    }
}

/**
 * Loads and shows the town of the current port. The hero comes from the sea (g.prev_port is ID_NONE), from a saved game, or he was here
 * before. If the game is about to end (g.exit_code), nothing happens (see sea_enter). Option `wheel_position`: the reading under the wheel goes away.
 * @addr 0000:8B01
 */
export function town_enter(): void {
    if (g.exit_code !== 0) {
        pal_fade_to_black();
        return;
    }
    host.sailing(false); // for the page's Speed at sea
    if (g.cur_port !== g.prev_port) {
        arrive();
    }
    wheel_position_hide();
    with_archive(G.str_data1_lzw, (fd, dict) => ls11_decode_far(fd, mem_get_seg(g.frame_gfx), ARROWS, 0, ARROWS_ENTRY, dict));
    town_load_map();

    pal_fade_to_black();
    mouse_hide();
    sea_close_window_if_open();
    g.map_view_phase = 0;
    pic_draw_graph_record(0, 0, TOWN_SCREEN); // twice in the original
    g.map_view_index = view_index();
    town_redraw();
    ui_refresh_panels();
    pal_select_time_of_day();
    g.helm_drawn = NO_ARROW;
    port_play_music();
    mouse_show();
    pal_fade_to_target();
}

// ------------------------------------------------------------ walking
const view_index = (): u16 => u16(u16(g.town_view_y * MAP_WIDTH) + g.town_view_x);

/** Draws the streets as they are now: what has changed of the map, then the hero, then everybody else, who move now. */
function draw_streets(draw_hero: () => void, dir: s16): void {
    util_nop();
    g.map_view_phase ^= 1;
    mouse_hide();
    draw_view();
    draw_hero();
    town_update_walkers(dir);
    mouse_show();
    util_nop_2(g.map_view_phase);
    sceneShown?.(town_scene(host.irq0));
}

const on_map = (x: s16, y: s16): boolean => 0 <= x && x < PLACES && 0 <= y && y < PLACES;

/** Can the hero stand at this place of the map? */
const is_free = (x: s16, y: s16): boolean =>
    !town_walker_is_blocked(u16(u16((y + 1) * MAP_WIDTH) + x)) && town_find_townsperson_near(-1, x, y) === 0;

/** way_around: there is none. */
const NO_WAY = 20;

/**
 * The hero at x, y can't go on in the direction dx, dy. How many steps in the direction side_x, side_y must he take until he can? The way
 * there must be free.
 */
function way_around(x: s16, y: s16, dx: s16, dy: s16, side_x: s16, side_y: s16): number {
    for (let steps = 1; steps < NO_WAY; steps++) {
        x = s16(x + side_x);
        y = s16(y + side_y);
        const [next_x, next_y]: [s16, s16] = [s16(x + dx), s16(y + dy)];
        if (!on_map(x, y) || !is_free(x, y) || !on_map(next_x, next_y)) {
            return NO_WAY;
        }
        if (is_free(next_x, next_y)) {
            return steps;
        }
    }
    return NO_WAY;
}

/** Where the hero at x, y of the map really goes if he wants to go to dx, dy; undefined: he can't. */
function find_step(x: s16, y: s16, dx: s16, dy: s16): readonly [s16, s16] | undefined {
    if (is_free(s16(x + dx), s16(y + dy))) {
        return [dx, dy];
    }
    const one_side = way_around(x, y, dx, dy, dy, dx);
    const other_side = way_around(x, y, dx, dy, s16(-dy), s16(-dx));
    if (one_side === NO_WAY && other_side === NO_WAY) {
        return undefined;
    }
    return other_side <= one_side ? [s16(-dy), s16(-dx)] : [dy, dx];
}

/** Does the view move along with this step? `place`: the hero's in the view, after the step. */
const view_follows = (step: s16, place: s16, view: s16): boolean =>
    (step === -1 && place < NEAR_FIRST && view !== 0) || (step === 1 && place > NEAR_LAST && view !== LAST_VIEW);

/** Where the view begins after it has moved by `step`; it stays if it would leave the map. */
function moved_view(view: s16, step: s16): s16 {
    const moved = s16(view + step);
    return 0 <= moved && moved <= LAST_VIEW ? moved : view;
}

/**
 * The hero wants to take a step: 0 up, 1 right, 2 down, 3 left. If the way is blocked, he goes around by the shorter way, or stays. If he
 * would touch someone, that person speaks; then the time stands still and 0 is returned. Else it is everybody's turn, and it returns 1. Option `town_diagonals`: he is drawn looking
 * as `diagonal_looks` says, if it does, whichever way he goes.
 * @addr 0000:63E8
 */
export function town_move_player(dir: s16): s16 {
    let [dx, dy]: [s16, s16] = [dir === 1 ? 1 : dir === 3 ? -1 : 0, dir === 2 ? 1 : dir === 0 ? -1 : 0];
    let looks = dir;
    const in_view = (place: s16): boolean => 0 <= place && place < VIEW_PLACES;
    if (in_view(s16(g.town_player_x + dx)) && in_view(s16(g.town_player_y + dy))) {
        g.town_view_y_before = g.town_view_y;
        g.town_view_x_before = g.town_view_x;
        const [x, y]: [s16, s16] = [s16(g.town_view_x + g.town_player_x), s16(g.town_view_y + g.town_player_y)];
        const who = town_find_townsperson_near(-1, s16(x + dx), s16(y + dy));
        if (who !== 0 && g.town_talk_counter >= SPEAKS) {
            port_townsperson_lines(who);
            g.town_talk_counter = 0;
            return 0;
        }
        if (g.town_talk_counter < SPEAKS) {
            g.town_talk_counter = u8(g.town_talk_counter + 1);
        }

        const step = find_step(x, y, dx, dy);
        if (step) {
            [dx, dy] = step;
            g.town_player_x = s16(g.town_player_x + dx);
            g.town_player_y = s16(g.town_player_y + dy);
        }
        // also if he couldn't move
        if (view_follows(dx, g.town_player_x, g.town_view_x)) {
            g.town_player_x = s16(g.town_player_x - dx);
            g.town_view_x = moved_view(g.town_view_x, dx);
        }
        if (view_follows(dy, g.town_player_y, g.town_view_y)) {
            g.town_player_y = s16(g.town_player_y - dy);
            g.town_view_y = moved_view(g.town_view_y, dy);
        }
        looks = dy < 0 ? 0 : dy > 0 ? 2 : dx < 0 ? 3 : 1;
    }
    g.map_view_index = view_index();
    ui_helm_set_dir(looks);
    draw_streets(() => {
        kbd_flush(); // keys that came while the map was drawn don't count
        port_draw_hero(g.town_player_x, g.town_player_y, u16(diagonal_looks ?? looks));
    }, looks);
    return 1;
}

/** How far the mouse has moved since the last call. */
function mouse_motion(): [s16, s16] {
    return withBuffer(4, (p): [s16, s16] => {
        mouse_get_motion(p, u16(p + 2));
        return [ds.rds16(p), ds.rds16(p + 2)];
    });
}

/** The longer way decides: 1 to 4 = up, right, down, left. */
function direction_of(dx: s16, dy: s16): u8 {
    if (int_abs(dy) < int_abs(dx)) {
        return dx < 0 ? 4 : 2;
    }
    return dy < 0 ? 1 : 3;
}

/**
 * Where the hero would walk with a click: the direction in which the mouse has moved, if that was far enough, else as before. Option `click_walks_there`: if the mouse has moved at all, or
 * `clicked`, the direction from the hero to the pointer, 0 if it is on him or so far to the right that it leads nowhere.
 */
function mouse_direction(before: u8, clicked: boolean): u8 {
    const [dx, dy] = mouse_motion();
    const [x, y] = pointer_position(); // the original asks for it, too, but doesn't use it
    if (!opt.click_walks_there) {
        return int_abs(dx) <= MOUSE_STEP && int_abs(dy) <= MOUSE_STEP ? before : direction_of(dx, dy);
    }
    if (dx === 0 && dy === 0 && !clicked) {
        return before;
    }
    if (leads_nowhere(x, y)) {
        return 0;
    }
    // from his middle; he is 2 x 2 tiles large
    const [to_x, to_y] = [s16(x - VIEW_LEFT - imul16(g.town_player_x + 1, TILE)), s16(y - VIEW_TOP - imul16(g.town_player_y + 1, TILE))];
    return int_abs(to_x) <= TILE && int_abs(to_y) <= TILE ? 0 : direction_of(to_x, to_y);
}

/** Directions 1 to 4 (up, right, down, left): the arrow keys as the game gets them, and as host.diagonal says them. */
const ARROW_KEYS: Readonly<Record<number, u8>> = { [Key.up]: 1, [Key.right]: 2, [Key.down]: 3, [Key.left]: 4 };
const ARROW_BITS: Readonly<Record<number, u8>> = { [Arrow.up]: 1, [Arrow.right]: 2, [Arrow.down]: 3, [Arrow.left]: 4 };

/**
 * Option `town_diagonals`: the two directions (1 to 4) of a diagonal step, the one to try first first; undefined: it is none. 7, 9, 1 and 3 go by turns: up or down from a place where x + y of
 * the map is even, else to the side; so each step is the other one, and a game that goes on from a snapshot needs nothing more. A step of the gamepad's stick says itself where it goes
 * (host.diagonal).
 */
function diagonal_of(key: u8, { diagonal }: PortCommand): readonly [u8, u8] | undefined {
    if (diagonal) {
        const [first, second] = diagonal;
        const odd = (u8(g.town_view_x + g.town_player_x + g.town_view_y + g.town_player_y) & 1) !== 0;
        return odd ? [second, first] : [first, second];
    }
    const [along, across] = [ARROW_KEYS[key], ARROW_BITS[host.diagonal]];
    return along !== undefined && across !== undefined && (along & 1) !== (across & 1) ? [along, across] : undefined;
}

/**
 * Option `town_diagonals`: where the hero looks on a diagonal way of 7, 9, 1 and 3 (or two arrows), as `looks` (0 up, 1 right, 2 down, 3 left). He keeps looking one way, not to each side in
 * turn, which looked restless: the one of its two directions in which he looks already, else the upper or lower one. Not with the gamepad's stick, whose steps are mixed by its angle: there he
 * looks where each step goes, as with the mouse: that felt more natural.
 */
function diagonal_face(diagonal: readonly [u8, u8]): s16 {
    const looks = u8(locals.looks + 1);
    const upright = diagonal.find((direction) => direction === 1 || direction === 3) ?? diagonal[0];
    return s16((diagonal.includes(looks) ? looks : upright) - 1);
}

/** Option `town_diagonals`: where town_move_player draws the hero looking, if not where he goes. @unsaved set only during that call, in town_loop */
let diagonal_looks: s16 | undefined;

/** Can the hero go there on a diagonal way? Not into a house or out of the view, and not through a door that he doesn't walk straight at. People don't count: they speak or are walked around as always. */
function is_open_way(direction: u8): boolean {
    const [dx, dy]: [s16, s16] = [direction === 2 ? 1 : direction === 4 ? -1 : 0, direction === 3 ? 1 : direction === 1 ? -1 : 0];
    const [in_view_x, in_view_y] = [s16(g.town_player_x + dx), s16(g.town_player_y + dy)];
    if (in_view_x < 0 || in_view_x >= VIEW_PLACES || in_view_y < 0 || in_view_y >= VIEW_PLACES) {
        return false;
    }
    const [x, y] = [s16(g.town_view_x + in_view_x), s16(g.town_view_y + in_view_y)];
    return on_map(x, y) && !town_walker_is_blocked(u16(u16((y + 1) * MAP_WIDTH) + x)) && building_with_door_at(u8(x), u8(y)) === -1;
}

// ------------------------------------------------------------ option `look_around`
/** Draws the streets after the view has moved: the hero and everybody else where they stand, with the pictures they had, as far as they are in view. Nobody moves. */
function draw_looking(): void {
    g.map_view_phase ^= 1;
    mouse_hide();
    draw_view();
    const in_view = (at: s16): boolean => 0 <= at && at < VIEW_PLACES;
    const hero = shown_sprites.hero;
    if (hero !== undefined && in_view(g.town_player_x) && in_view(g.town_player_y)) {
        port_draw_sprite_2x2(g.town_player_x, g.town_player_y, hero);
    }
    for (let i: u8 = 0; i < ACTORS && !town_is_night(); i++) {
        const actor = g.town_actors(i);
        if (!town_is_out_of_view(actor.x, actor.y)) {
            draw_actor(i, actor.x, actor.y, shown_sprites.actor(i) ?? actor_sprite(i, actor.dir_or_kind, 0));
        }
    }
    mouse_show();
    sceneShown?.(town_scene(host.irq0));
}

/** Moves the view by right, down, as far as the town goes; the hero stays where he is in it. */
function move_view(right: s16, down: s16): void {
    const within = (at: number): s16 => s16(Math.min(Math.max(at, 0), LAST_VIEW));
    const [x, y] = [within(s16(g.town_view_x + right)), within(s16(g.town_view_y + down))];
    if (x === g.town_view_x && y === g.town_view_y) {
        return;
    }
    g.town_player_x = s16(g.town_player_x + g.town_view_x - x);
    g.town_player_y = s16(g.town_player_y + g.town_view_y - y);
    [g.town_view_x, g.town_view_y] = [x, y];
    g.map_view_index = view_index();
    draw_looking();
}

/** Ticks (1/60 s) between two looks at host.look while the player looks around. */
const LOOKS_EVERY = 1;
/** The view moves so fast, in percent of its speed in a battle (host.look): slightly faster. */
const LOOK_RATE: u8 = 125;

/**
 * Option `look_around`: if the player looks around (host.look), the view moves a tile for each step until he lets go, and the game stands still meanwhile. Then it stays as near as possible to where he
 * has looked: only so far back that the hero is as far from its edges as walking keeps him (NEAR_FIRST to NEAR_LAST), a tile at a time.
 */
function town_look_around(): void {
    host.looksHere(LooksHere.letters); // Shift with the arrows and with W A S D, which walk here
    let step = host.look(LOOK_RATE);
    if (step === 0 || step === LET_GO) {
        return;
    }
    for (; step !== LET_GO; step = host.look(LOOK_RATE)) {
        if (step !== 0) {
            move_view(...look_offset(step));
        }
        timer_wait(LOOKS_EVERY);
    }
    const back = (place: s16): s16 => s16(place < NEAR_FIRST ? -1 : place > NEAR_LAST ? 1 : 0);
    while (back(g.town_player_x) !== 0 || back(g.town_player_y) !== 0) {
        const [x, y] = [g.town_view_x, g.town_view_y];
        move_view(back(g.town_player_x), back(g.town_player_y));
        if (x === g.town_view_x && y === g.town_view_y) {
            break; // at the edge of the town: walking lets him come nearer to it there
        }
        timer_wait(LOOKS_EVERY);
    }
}

/**
 * Option `town_any_key_walks`: only a direction lets the hero take a step, or a click, which means the direction of the mouse; not one on a command button. A key that has opened a map or a menu of
 * its own (option `more_shortcuts`) never does.
 */
const is_for_walking = (key: u8, { direction, was_open }: PortCommand): boolean =>
    (!opt.town_any_key_walks || direction !== NO_DIRECTION || (key === LEFT_CLICK && !was_open)) && shortcut_of(key) === undefined;

/**
 * The hero walks around until something takes time; returns how much, in steps of 20 minutes. Every key lets him take one step: an arrow in
 * its direction, any other key in the direction of the last one, because the game keeps that; so also Esc, and F1 to F4 after their menu
 * (option `town_any_key_walks`). Also ends when a command of the buttons F1
 * to F4 has ended the game (0) or loaded another one (1, or 0xFF if its fleet is at sea; then nobody looks at the time).
 * @addr 0FC4:B99C
 */
export function town_loop(from?: ResumePoint): u8 {
    if (!from) {
        locals.walk = 0;
        locals.looks = 2;
        mouse_motion(); // forget what the mouse did before
    }
    while (g.exit_code === 0) {
        menu_memory.forget();
        resumable?.("town");
        if (opt.look_around) {
            town_look_around();
        }
        const key = map_arrow(input_read_cmd_key());
        locals.walk = mouse_direction(locals.walk, key === LEFT_CLICK);
        const command = port_command(key);
        if (command.direction !== NO_DIRECTION) {
            locals.walk = command.direction;
        }
        const diagonal = opt.town_diagonals ? diagonal_of(key, command) : undefined;
        const keeps_face = diagonal !== undefined && command.diagonal !== undefined; // 7 9 1 3, not the stick
        const way = diagonal?.find(is_open_way);
        if (diagonal) {
            locals.walk = way ?? diagonal[0];
        }
        if (g.cur_port === ID_NONE) {
            return command.direction;
        }
        if (time_abort_check()) {
            return 1;
        }
        const pointer = POINTERS[locals.walk]!;
        if (pointer !== g.mouse_picture) {
            set_pointer(pointer);
        }

        timer_set(g.options & ANIMATED ? SLOW : FAST);
        if (key === 0 || locals.walk === 0 || !is_for_walking(key, command) || (diagonal && way === undefined)) {
            if (diagonal) {
                locals.looks = keeps_face ? diagonal_face(diagonal) : s16(diagonal[0] - 1); // he turns there
            }
            draw_streets(() => {
                port_draw_hero(g.town_player_x, g.town_player_y, u16(locals.looks));
                port_draw_hero(g.town_player_x, g.town_player_y, u16(locals.looks)); // one step and back: he stands still
            }, -1);
        } else {
            const face = keeps_face ? diagonal_face(diagonal) : undefined;
            locals.looks = s16(locals.walk - 1);
            diagonal_looks = face;
            try {
                town_move_player(locals.looks);
            } finally {
                diagonal_looks = undefined;
            }
            locals.looks = face ?? locals.looks;
            const ticks = town_enter_building();
            if (ticks !== 0) {
                return ticks;
            }
        }
        while (timer_get() !== 0) {
            // the device lets time pass inside the read
        }
    }
    return 0;
}

/**
 * The hero's time in a port, until something has taken time: returns how much, in steps of 20 minutes. 0: the game is over, another one
 * was loaded, or he isn't in a port.
 * @addr 0FC4:BB3F
 */
export function port_action(from?: ResumePoint): u8 {
    if (!from) {
        ui_refresh_panels();
    }
    while (g.exit_code === 0 && g.cur_port !== ID_NONE && !time_abort_check()) {
        if (!from) {
            host.forgetClicks(); // those meant for a talk mustn't lead him into the building again
            input_wait_release();
        }
        const ticks = town_loop(from);
        from = undefined;
        input_wait_release();
        if (ticks !== 0) {
            return ticks;
        }
    }
    return 0;
}
