// Keyboard and mouse together, as the menus use them (core.md section 4).
import { g } from "../../gen/globals.ts";
import { dos_disk_reset } from "../../kl/fileio/file.ts";
import { kbd_flush, kbd_get_key_flush, kbd_hit_c, Key } from "../../kl/input/kbd.ts";
import { mouse_any_button, mouse_buttons, mouse_get_pos } from "../../kl/input/mouse.ts";
import { host } from "../../machine/host.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { gameRow } from "../../machine/vga.ts";
import { s16, u16, type u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { closing_key } from "./shortcuts.ts";

/** What mouse_buttons returns if only one button is pressed. */
const [LEFT_BUTTON, RIGHT_BUTTON] = [0x81, 0x82];

/** x and y of the mouse pointer in pixels. The original passes two local variables to mouse_get_pos each time. */
export function pointer_position(): readonly [s16, s16] {
    return withBuffer(4, (p: u16): [s16, s16] => {
        mouse_get_pos(p, u16(p + 2));
        return [ds.rds16(p), ds.rds16(p + 2)];
    });
}

/**
 * Option `held_opens_nothing`: has the button that is pressed now gone down somewhere else than on this area? Then the player holds it to walk or to steer, and hasn't meant what is there. The
 * original can't tell.
 */
export function is_old_click(is_on: (x: s16, y: s16) => boolean): boolean {
    const began = opt.held_opens_nothing ? host.pressed : undefined;
    return began !== undefined && !is_on(s16(began.x), s16(began.y - gameRow(0)));
}

/** 1: a mouse button is pressed, 2: a key is waiting, 0: neither. @addr 0FC4:33FE */
export function input_poll(): u8 {
    if (mouse_any_button()) {
        return 1;
    }
    return kbd_hit_c() ? 2 : 0;
}

/** @unsaved true only while the mouse holds a button of a window, and no snapshot is taken then */
let button_stays = false;

/** Option `hold_less_more`: while the mouse holds a button that goes on choosing (held_button in picker.ts), input_wait_release doesn't wait for it. */
export function let_button_stay(stays: boolean): void {
    button_stays = stays;
}

/** Waits until no mouse button is pressed, and throws away all keys. Option `hold_less_more`: see let_button_stay. @addr 0FC4:342F */
export function input_wait_release(): void {
    while (input_poll()) {
        kbd_flush();
        if (button_stays) {
            return;
        }
    }
}

/**
 * Waits for a key or a mouse button. A key stays where it is. The original asks for keys twice in turn and throws away what it sees the
 * second time, so about every other key press is lost. Option `any_key_lost` fixes it.
 * @addr 0FC4:3419
 */
export function input_wait_press(): void {
    while (!input_poll()) {
        if (!opt.any_key_lost && !closing_key.waits) { // a letter that should close something mustn't get lost
            kbd_flush();
        }
    }
}

/** What was pressed before doesn't count from now on. */
export function forget_input(): void {
    dos_disk_reset();
    kbd_flush();
    input_wait_release();
}

/** Waits for a new key or click; what was pressed before doesn't count. @addr 0FC4:3445 */
export function ui_wait_key_no_caret(): void {
    forget_input();
    input_wait_press();
}

/**
 * The next key, without waiting: 0 = none. A left click counts as Enter, a right click as Esc, and g.mouse_pressed says
 * which it was. @addr 0FC4:3458
 */
export function input_get_key_or_click(): u8 {
    switch (input_poll()) {
        case 1:
            g.mouse_pressed = 1;
            switch (mouse_buttons()) {
                case LEFT_BUTTON:
                    return Key.enter;
                case RIGHT_BUTTON:
                    return Key.esc;
                default: // both buttons, or released since
                    return 0;
            }
        case 2:
            g.mouse_pressed = 0;
            return kbd_get_key_flush();
        default:
            return 0;
    }
}

/** What the command buttons are called in the code, and the keys F1 to F4 that press them. */
const BUTTON_KEYS: Readonly<Record<number, u8>> = { [Key.f1]: 0x2F, [Key.f2]: 0x2A, [Key.f3]: 0x2B, [Key.f4]: 0x3D }; // / * + =
const BUTTON_CODES: readonly u8[] = Object.values(BUTTON_KEYS);

/** What input_read_cmd_key returns for a left click. */
export const LEFT_CLICK: u8 = 0xFF;

/**
 * The next key or click for the map of the town and the sea, without waiting: 0 = none. F1 to F4 give `/`, `*`, `+` and `=`; those
 * characters themselves do nothing. A right click does nothing either.
 * @addr 1E5F:2C8A
 */
export function input_read_cmd_key(): u8 {
    switch (input_poll()) {
        case 1:
            return mouse_buttons() === LEFT_BUTTON ? LEFT_CLICK : 0;
        case 2: {
            const key = kbd_get_key_flush();
            return BUTTON_CODES.includes(key) ? 0 : BUTTON_KEYS[key] ?? key;
        }
        default:
            return 0;
    }
}
