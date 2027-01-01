// What keys and clicks mean while the player walks through a town (port.md section 2).
import { g } from "../../gen/globals.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { call_handler } from "../../machine/far_call.ts";
import { s16, u16, type u8 } from "../../x86/int.ts";
import { cmd_button_press, cmd_button_release } from "../ui/cmd_buttons.ts";
import { command_keys } from "../ui/command_keys.ts";
import { compass_at } from "../ui/compass.ts";
import { opt } from "../options.ts";
import { is_old_click, LEFT_CLICK, pointer_position } from "../ui/input.ts";
import { shortcut_of } from "../ui/shortcuts.ts";
import { draw_sprites_again } from "./panel_menus.ts";
import { open_shortcut } from "./shortcuts.ts";
import { shown_sprites } from "./town_draw.ts";

const AREAS = 12;
const FIRST_BUTTON = 8;

/** cmd_panel_port: no direction was chosen. */
export const NO_DIRECTION: u8 = 0xFF;

/**
 * Shows a command button pressed while `show` shows what is behind it. With option `menu_keys` the player may go on to another button from there, with its key or with Left
 * and Right, so that one comes next.
 */
export function with_button(button: s16, show: () => void): void {
    mouse_hide();
    cmd_button_press(button);
    behind_button(button, show);
}

/**
 * The same when the button already looks pressed: in a snapshot (core/resume.ts). Before another menu opens at once, the fleets or the people that the menu has wiped from the view when it closed
 * are drawn again, or they would stay away while that one is open.
 */
export function behind_button(button: s16, show: () => void): void {
    const people = shown_sprites.save();
    command_keys.behind(button, show);
    const next = command_keys.after(button);
    if (next !== undefined) {
        draw_sprites_again(people);
    }
    cmd_button_release(button);
    mouse_show();
    if (next !== undefined) {
        open_menu(next);
    }
}

const open_menu = (button: s16): void => with_button(button, () => call_handler(g.town_panel_handlers(u16(button))));

/** What a key means to the hero in the streets. */
export interface PortCommand {
    /** What cmd_panel_port returns. */
    readonly direction: u8;
    /** A menu or a map has been open, and is closed again. */
    readonly was_open: boolean;
    /** Option `town_diagonals`: the key is 7, 9, 1 or 3, and these are the two directions of its corner, up or down first. `direction` is the first one. */
    readonly diagonal?: readonly [u8, u8];
}

/** 7, 9, 1 and 3, as the game gets them: the directions of their corners. */
const CORNERS: Readonly<Record<number, readonly [u8, u8]>> = { 0x37: [1, 4], 0x39: [1, 2], 0x31: [3, 4], 0x33: [3, 2] };

/**
 * Finds out what a key means, or a click (LEFT_CLICK) at the mouse pointer. 1 to 4: walk up, right, down, left, with 8 6 2 4 or the arrow
 * keys. NO_DIRECTION: nothing, or one of the command buttons, whose menu has been shown before this returns. 0: no key was
 * pressed, but the pointer is on one of the areas; with option `compass_reach`, on the compass it is the direction there, for the pointer's picture. Option `menu_keys`: F1 to F4 in such a menu close it and open that of another button.
 * Option `more_shortcuts`: some keys open other things (shortcuts.ts). Option `keys_ignore_pointer`: the pointer counts only for a click. Option `town_diagonals`: 7, 9, 1 and 3 walk
 * towards their corner, wherever the pointer is. Option `compass_reach`: the compass reaches farther. Option `held_opens_nothing`:
 * a command button must have been pressed itself.
 * @addr 0FC4:B8FE
 */
export function cmd_panel_port(key: u8): u8 {
    return port_command(key).direction;
}

/** cmd_panel_port, and whether something was open. */
export function port_command(key: u8): PortCommand {
    const shortcut = shortcut_of(key);
    if (shortcut) {
        open_shortcut(shortcut);
        return { direction: NO_DIRECTION, was_open: true };
    }
    const corner = opt.town_diagonals ? CORNERS[key] : undefined;
    if (corner) {
        return { direction: corner[0], was_open: false, diagonal: corner };
    }
    const [x, y] = pointer_position();
    const compass = compass_at(x, y);
    for (let i = 0; i < AREAS; i++) {
        const area = g.town_click_areas(i);
        const is_on = (at_x: s16, at_y: s16): boolean => area.left <= at_x && at_x <= area.right && area.top <= at_y && at_y <= area.bottom;
        const under_pointer = opt.compass_reach && i < FIRST_BUTTON ? (i & 3) === compass : is_on(x, y);
        const pointer_counts = key === LEFT_CLICK ? i < FIRST_BUTTON || !is_old_click(is_on) : key === 0 || !opt.keys_ignore_pointer;
        if (area.key !== key && !(under_pointer && pointer_counts)) {
            continue;
        }
        if (key === 0 && compass === undefined) {
            return { direction: 0, was_open: false };
        }
        if (i < FIRST_BUTTON) {
            return { direction: (i & 3) + 1, was_open: false };
        }
        open_menu(s16(i - FIRST_BUTTON));
        return { direction: NO_DIRECTION, was_open: true };
    }
    return { direction: NO_DIRECTION, was_open: false };
}
