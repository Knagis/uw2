// Navigation > Options: settings, saving and loading, the end of the game (info_options.md section 4).
import { g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { pal_fade_to_black } from "../../kl/pal/fade.ts";
import { withBuffer } from "../../machine/stack.ts";
import { type s16, u16 } from "../../x86/int.ts";
import { ui_menu_place_at_tabs } from "../port/panel_menus.ts";
import { cmd_button_press, cmd_button_release } from "../ui/cmd_buttons.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { options_settings_screen } from "../ui/settings_screen.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { LOADED } from "./calendar.ts";
import { Ending } from "./ending.ts";
import { game_reenter_location } from "./main.ts";
import { menu_load, text_print_message } from "./messages.ts";
import { save_load_menu, SaveMenu } from "./save.ts";

/** "Is it okay to end this game?" Then the title menu comes back. @addr 1E5F:3128 */
export function options_cmd_end_game(): void {
    ui_window_open(17, 160, 32, 80, 1);
    text_print_message(881);
    const yes = ui_yes_no();
    ui_window_close();
    if (yes) {
        pal_fade_to_black();
        g.exit_code = Ending.end_game;
    }
}

const OPTIONS_MENU = 20; // MENU.DAT
const ITEMS = 4;
const Item = { settings: 0, save: 1, load: 2, end_game: 3 } as const;

const NAVIGATION_BUTTON = 3;
/** Bit of g.options. Nothing ever changes it. */
const SCREEN_LOOK = 0x80;

/** g.prev_port after saving in a port. */
const SAVED_HERE = 0x82;

/**
 * Settings, Save, Load, End Game, until Esc. Returns 1 if a game was loaded; then g.date isn't a real date any more, so that everything that runs day
 * by day ends and the main loop goes on with the loaded game. @addr 1E5F:3167
 */
export function options_menu(): s16 {
    return withBuffer(2 * ITEMS + 0x100, (items) => {
        menu_load(OPTIONS_MENU, items, u16(items + 2 * ITEMS));
        while (g.exit_code === 0) {
            g.menu_disabled_mask = 0;
            switch (ui_menu_place_at_tabs(248, ITEMS, items)) {
                case Item.settings: {
                    const before = g.options;
                    options_settings_screen();
                    if ((g.options ^ before) & SCREEN_LOOK) {
                        cmd_button_release(NAVIGATION_BUTTON);
                        game_reenter_location();
                        cmd_button_press(NAVIGATION_BUTTON);
                    }
                    break;
                }
                case Item.save:
                    if (g.cur_port !== ID_NONE) {
                        g.prev_port = SAVED_HERE;
                    }
                    save_load_menu(SaveMenu.save);
                    break;
                case Item.load:
                    if (save_load_menu(SaveMenu.load)) {
                        g.time_tick = LOADED;
                        g.day = LOADED;
                        g.month = LOADED;
                        return 1;
                    }
                    break;
                case Item.end_game:
                    options_cmd_end_game();
                    break;
                default:
                    return 0;
            }
        }
        return 0;
    });
}
