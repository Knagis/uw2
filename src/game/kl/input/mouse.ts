// The mouse: buttons and place from its driver (INT 33h), and when the pointer is to be seen (pointer.ts draws it). Without a driver there is no pointer, no button is ever pressed, and the mouse is at 0, 0.
import { g } from "../../gen/globals.ts";
import { stand_in_for } from "../../machine/exit.ts";
import { host } from "../../machine/host.ts";
import { ds } from "../../machine/mem.ts";
import { gameRow } from "../../machine/vga.ts";
import { type s16, u16, u8 } from "../../x86/int.ts";
import { mouse_cursor_draw_at_pos, mouse_cursor_remove, mouse_install_handler, mouse_set_cursor_mode, mouse_set_cursor_shape } from "./pointer.ts";

/** Bits of the pressed buttons. */
const LEFT = 1, RIGHT = 2;
/** The wheel for sea_set_destination: its offset among the pictures in g_frame_gfx. The place it points at is its middle. */
const WHEEL = 0x2840;

/** The area the pointer may move in. @addr 0000:4BC4 */
export function mouse_set_limits(x_min: u16, y_min: u16, x_max: u16, y_max: u16): void {
    if (g.mouse_present) {
        host.mouse(0x07, x_min, x_max);
        host.mouse(0x08, u16(gameRow(y_min)), u16(gameRow(y_max)));
    }
}

/** Looks for a mouse driver, resets it and asks it to say when the mouse moves. Returns FFFFh both when there is none and when the driver is fine. @addr 0000:4C1B */
export function mouse_init(): u16 {
    if (!host.hasMouse) {
        g.mouse_present = 0;
        return 0xFFFF;
    }
    g.mouse_present = 1;
    host.mouse(0x00);
    mouse_set_limits(0, 0, 639, 399);
    mouse_install_handler();
    mouse_set_cursor_mode(7);
    return 0xFFFF;
}

/**
 * Shows the pointer. Calls nest: it takes as many mouse_hide to hide it again. Without a mouse nobody sees whether a function forgets this, so a comparison
 * test can give both of them a stand-in: then their calls are compared. @addr 0000:4CA3
 */
export function mouse_show(): void {
    if (stand_in_for("0000:4CA3", []) !== undefined || !g.mouse_present) {
        return;
    }
    const before = g.mouse_show_count;
    g.mouse_show_count = u8(before + 1);
    if (before === 0) {
        mouse_cursor_draw_at_pos();
    }
}

/** Takes the pointer off the screen, so that the game can draw there. @addr 0000:4CBB */
export function mouse_hide(): void {
    if (stand_in_for("0000:4CBB", []) !== undefined || !g.mouse_present) {
        return;
    }
    g.mouse_show_count = u8(g.mouse_show_count - 1);
    if (g.mouse_show_count === 0) {
        mouse_cursor_remove();
    }
}

/** Writes the place that the pointer points at to the words at x and y: 0, 0 without a mouse. @addr 0000:4CCE */
export function mouse_get_pos(x: u16, y: u16): void {
    if (!g.mouse_present) {
        ds.wr16(x, 0);
        ds.wr16(y, 0);
        return;
    }
    const at = host.mouse(0x03);
    ds.wr16(x, u16(at.x + g.mouse_offset));
    ds.wr16(y, u16(at.y + g.mouse_offset - gameRow(0)));
}

/** @addr 0000:4D18 */
export function mouse_set_pos(x: u16, y: u16): void {
    if (g.mouse_present) {
        host.mouse(0x04, x, u16(gameRow(y)));
    }
}

/** @addr 0000:4D49 */
export function mouse_left_down(): s16 {
    return g.mouse_present && host.mouse(0x03).buttons & LEFT ? 1 : 0;
}

/** @addr 0000:4D80 */
export function mouse_right_down(): s16 {
    return g.mouse_present && host.mouse(0x03).buttons & RIGHT ? 1 : 0;
}

/** Writes how far the mouse moved since the last call to the words at dx and dy, in its own steps. @addr 0000:4DB7 */
export function mouse_get_motion(dx: u16, dy: u16): void {
    const moved = g.mouse_present ? host.mouse(0x0B) : { x: 0, y: 0 };
    ds.wr16(dx, u16(moved.x));
    ds.wr16(dy, u16(moved.y));
}

/** Mouse steps per 8 pixels, so higher is slower. @addr 0000:4DF6 */
export function mouse_set_speed(x_steps: u16, y_steps: u16): void {
    if (g.mouse_present) {
        host.mouse(0x0F, x_steps, y_steps);
    }
}

/** Changes the pointer's picture to the one at this far address, as soon as it is drawn again. @addr 0000:4E24 */
export function mouse_set_cursor(picture_seg: u16, picture: u16): void {
    if (g.mouse_present) {
        mouse_set_cursor_shape(picture_seg, picture);
        g.mouse_offset = picture === WHEEL ? 16 : 0;
    }
}

/** Is a button pressed? @addr 0000:4E52 */
export function mouse_any_button(): s16 {
    return mouse_left_down() || mouse_right_down() ? 1 : 0;
}

/** The pressed buttons: 80h, plus 1 for the left and 2 for the right one. @addr 0000:4E66 */
export function mouse_buttons(): u8 {
    return (0x80 | (mouse_left_down() ? 1 : 0) | (mouse_right_down() ? 2 : 0)) as u8;
}
