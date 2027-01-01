// Keys and clicks while the hero is at sea (sea.md section 14): the wheel, the command buttons, and 0, which stops the time.
import { G, g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { Key } from "../../kl/input/kbd.ts";
import { mouse_buttons, mouse_get_pos } from "../../kl/input/mouse.ts";
import { call_handler } from "../../machine/far_call.ts";
import { host } from "../../machine/host.ts";
import { Arrow } from "../../shared/arrows.ts";
import { s16, u16, u8 } from "../../x86/int.ts";
import { time_abort_check } from "../core/calendar.ts";
import type { ResumePoint } from "../core/resume.ts";
import { opt } from "../options.ts";
import { behind_button, with_button } from "../port/command_panel.ts";
import { open_shortcut } from "../port/shortcuts.ts";
import { heading_at, HUB } from "../ui/compass.ts";
import { input_read_cmd_key, input_wait_release, is_old_click, LEFT_CLICK } from "../ui/input.ts";
import { ARROW_POINTER, set_pointer } from "../ui/menu.ts";
import { map_arrow, shortcut_of } from "../ui/shortcuts.ts";
import { sea_set_destination } from "./destination.ts";
import { sea_menu_navigation } from "./navigation_menu.ts";
import { SeaState } from "./sea_state.ts";
import { pointer_in_view, SQUARE_SHIFT, VIEW_SIZE } from "./sea_view.ts";
import { sea_draw_side_panel } from "./side_panels.ts";
import { sea_set_heading } from "./wheel.ts";

/** g.sea_buttons: 8 headings, the hub, the command buttons. */
const BUTTONS = 13, FIRST_COMMAND = 9;
const NAVIGATION = 3; // of the command buttons
/** g.sea_input_flags. */
const PAUSED = 0x01, CLICKED = 0x02;
const LEFT_BUTTON = 0x81; // mouse_buttons

/**
 * The area of g.sea_buttons with this key, or with the mouse pointer if that counts: after a click outside of the view, and while the time stands still. Option `keys_ignore_pointer`: then only for a
 * click. Option `compass_reach`: the headings reach farther. Option `held_opens_nothing`: the hub and the command buttons must have been pressed themselves. undefined: none.
 */
function button_of(key: u8): number | undefined {
    const paused = (g.sea_input_flags & PAUSED) !== 0 && (key === LEFT_CLICK || !opt.keys_ignore_pointer);
    const pointer_counts = paused || (g.sea_input_flags & CLICKED) !== 0;
    const [pointer_x, pointer_y] = [g.sea_pointer_x, g.sea_pointer_y];
    const heading = heading_at(pointer_x, pointer_y);
    const is_click = key === LEFT_CLICK || (g.sea_input_flags & CLICKED) !== 0;
    for (let i = 0; i < BUTTONS; i++) {
        const area = g.sea_buttons(i);
        const is_on = (x: s16, y: s16): boolean => area.x <= x && x <= s16(area.x + area.w) && area.y <= y && y <= s16(area.y + area.h);
        const under_pointer = i < HUB ? (opt.compass_reach ? i === heading : is_on(pointer_x, pointer_y)) : is_on(pointer_x, pointer_y) && !(is_click && is_old_click(is_on));
        if (area.key === key || (pointer_counts && under_pointer)) {
            return i;
        }
    }
    return undefined;
}

/**
 * Does what a key means: 8 9 6 3 2 1 4 7 sail in this direction, 5 asks for a destination, F1 to F4 open the menus. If the time stood still, it goes on. While
 * some of the crew are ashore, only the menus work. Option `more_shortcuts`: some keys open other things.
 * @addr 1E5F:2BA1
 */
export function cmd_panel_sea(key: u8): void {
    mouse_get_pos(G.sea_pointer_x, G.sea_pointer_y);
    const shortcut = shortcut_of(key);
    const button = button_of(key);
    const opens_menu = shortcut !== undefined || (button !== undefined && button >= FIRST_COMMAND);
    if (opens_menu || button === HUB) {
        host.sailing("covered"); // for the page's Speed at sea and its clouds, until the next step of the time; steering doesn't change it
    }
    if (opens_menu || (button !== undefined && (g.sea_state & SeaState.ashore) === 0)) {
        if (shortcut) {
            open_shortcut(shortcut);
        } else if (button! < HUB) {
            sea_set_heading(u16(button!));
        } else if (button === HUB) {
            sea_set_destination();
        } else {
            const command = u16(button! - FIRST_COMMAND);
            with_button(s16(command), () => call_handler(g.sea_panel_handlers(command)));
        }
        after_command(opens_menu);
    } else {
        time_goes_on();
    }
}

/** A command is done, and the menu that it has opened is closed again. If another game was loaded meanwhile, the rest is up to the caller. */
function after_command(opened_menu: boolean): void {
    if (opened_menu) {
        if (time_abort_check()) {
            return;
        }
        g.text_left = 0;
        g.text_right = 80;
    }
    if (g.exit_code === 0) {
        sea_draw_side_panel();
    }
    time_goes_on();
}

function time_goes_on(): void {
    if (g.sea_input_flags & PAUSED) {
        input_wait_release();
    }
    g.sea_input_flags &= ~(PAUSED | CLICKED);
}

/** The player has stopped the time with 0 or Esc, so nobody sails. */
export const sea_time_stands = (): boolean => g.cur_port === ID_NONE && (g.sea_input_flags & PAUSED) !== 0;

/** A click in the view is like the number pad: the square of the view stands for its key. In the top row of pixels it stands for none. */
function key_under_pointer(): u8 | undefined {
    const at = pointer_in_view();
    return at && u8(Key.zero + 1 + (at.x >> SQUARE_SHIFT) + 3 * ((VIEW_SIZE - at.y) >> SQUARE_SHIFT));
}

/** The keys of the number pad that steer, for arrows that are held (shared/arrows.ts). */
const HEADINGS: ReadonlyMap<u8, string> = new Map([
    [Arrow.up, "8"], [Arrow.up | Arrow.right, "9"], [Arrow.right, "6"], [Arrow.down | Arrow.right, "3"],
    [Arrow.down, "2"], [Arrow.down | Arrow.left, "1"], [Arrow.left, "4"], [Arrow.up | Arrow.left, "7"],
]);
const ARROWS: Readonly<Record<number, u8>> = { [Key.up]: Arrow.up, [Key.right]: Arrow.right, [Key.down]: Arrow.down, [Key.left]: Arrow.left };

/**
 * The next key or click; 0: none. Option `arrow_keys_steer`: an arrow is the number key with its direction, or with the one between it and another arrow that is held. Option `more_shortcuts`: W, A,
 * S and D are arrows.
 */
function next_key(): u8 {
    const key = map_arrow(input_read_cmd_key());
    const arrow = ARROWS[key];
    if (!opt.arrow_keys_steer || arrow === undefined) {
        return key;
    }
    return u8(HEADINGS.get(host.arrows || arrow)!.charCodeAt(0));
}

/** Does this key stop the time? Option `more_shortcuts`: Esc opens the Options menu instead. */
const stops_time = (key: u8): boolean => key === Key.zero || (key === Key.esc && shortcut_of(key) === undefined);

/**
 * The player's turn in each tick at sea: one key, or a click, also if the button is still held. After 0 or Esc the time stands still until the next key or click,
 * which then does what it always does. `from`: go on with the battle of a snapshot that has begun in the menu Navigation.
 * @addr 1E5F:2CF4
 */
export function sea_input_tick(from?: ResumePoint): void {
    if (from) {
        behind_button(NAVIGATION, () => sea_menu_navigation(from));
        after_command(true);
        return;
    }
    let key = next_key();
    if (mouse_buttons() === LEFT_BUTTON) {
        const key_there = key_under_pointer();
        if (key_there === undefined) {
            g.sea_input_flags |= CLICKED;
        } else {
            key = key_there;
            g.sea_input_flags &= ~CLICKED;
        }
    }
    if (stops_time(key)) {
        g.sea_input_flags |= PAUSED;
    }
    const is_paused = (): boolean => (g.sea_input_flags & PAUSED) !== 0;
    if (is_paused()) {
        host.sailing("stands"); // for the page's Speed at sea and its clouds, until the next step of the time
        key = 0;
        set_pointer(ARROW_POINTER);
        input_wait_release();
    }
    do {
        if (is_paused()) {
            key = next_key();
        }
        if (key !== 0 || g.sea_input_flags & CLICKED) {
            cmd_panel_sea(key);
            if (time_abort_check()) {
                return;
            }
        }
    } while (is_paused());
}
