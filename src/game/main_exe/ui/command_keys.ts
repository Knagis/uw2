// Option `menu_keys`: F1 to F4 also work while one of the menus behind the command buttons is open. The same key closes the menu, another one goes to its own
// menu, and Left and Right go to the menu of the next button or of the one before. Not in the original, where these keys do nothing in there. With option
// `click_beside_closes` a click on one of the buttons is the same as its key.
import { g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { Key } from "../../kl/input/kbd.ts";
import { s16, u16, type u8, urem16 } from "../../x86/int.ts";
import { opt } from "../options.ts";

/** In the order of the buttons. */
const KEYS: readonly u8[] = [Key.f1, Key.f2, Key.f3, Key.f4];
/** How far these keys go from one button to another: the arrows, and 4 and 6 of the number pad (Digit in picker.ts, which imports this). The gamepad's cross gives the arrow keys. */
const SIDEWAYS: Readonly<Record<number, number>> = { [Key.left]: -1, 0x34: -1, [Key.right]: 1, 0x36: 1 };

/** Where the buttons are in g.town_click_areas and in g.sea_buttons. */
const IN_TOWN = 8, AT_SEA = 9;

/** Is this place of the screen on the command button? */
function is_on_button(button: number, x: s16, y: s16): boolean {
    if (g.cur_port === ID_NONE) {
        const area = g.sea_buttons(u16(AT_SEA + button));
        return area.x <= x && x <= s16(area.x + area.w) && area.y <= y && y <= s16(area.y + area.h);
    }
    const area = g.town_click_areas(u16(IN_TOWN + button));
    return area.left <= x && x <= area.right && area.top <= y && y <= area.bottom;
}

class CommandKeys {
    #inMenu = false;
    /** The button whose menu is open, if any. */
    #button: s16 | undefined;
    /** The button whose key has been pressed in the menu: all menus close until the town or the sea is there again. */
    #pressed: s16 | undefined;

    /** `show` shows what is behind this button. */
    public behind(button: s16, show: () => void): void {
        const before = this.#button;
        this.#button = button;
        try {
            show();
        } finally {
            this.#button = before;
        }
    }

    /** `run` shows a menu that may be left with these keys. */
    public during<T>(run: () => T): T {
        this.#inMenu = true;
        try {
            return run();
        } finally {
            this.#inMenu = false;
        }
    }

    /** The player has clicked there, beside a menu: the key of the command button that is there, or Esc if that key does nothing here. Undefined: no button is there. */
    public key_at(x: s16, y: s16): u8 | undefined {
        const key = KEYS.find((_, button) => is_on_button(button, x, y));
        return key !== undefined && !(opt.menu_keys && this.#inMenu) ? Key.esc : key;
    }

    /** The player has pressed this key in a menu. True: the menu closes. */
    public leaves(key: u8): boolean {
        if (opt.menu_keys && this.#inMenu && KEYS.includes(key)) {
            this.#pressed = s16(KEYS.indexOf(key));
        }
        const sideways = SIDEWAYS[key];
        if (opt.menu_keys && this.#inMenu && sideways !== undefined && this.#button !== undefined) {
            this.#pressed = s16(urem16(u16(this.#button + sideways + KEYS.length), KEYS.length));
        }
        return this.leaving;
    }

    /** Such a key was pressed, so a menu that would come back stays closed. */
    public get leaving(): boolean {
        return this.#pressed !== undefined;
    }

    /** The menu of this button is closed. The button whose menu opens now, if any. */
    public after(button: s16): s16 | undefined {
        const pressed = this.#pressed;
        this.#pressed = undefined;
        return pressed === button ? undefined : pressed;
    }
}

/** @unsaved no snapshot is taken while a menu is open */
export const command_keys = new CommandKeys();
