// What the keys of option `more_shortcuts` open in a town (ui/shortcuts.ts).
import { g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { kbd_flush } from "../../kl/input/kbd.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { inventory_count_items } from "../core/lists.ts";
import { options_menu } from "../core/options_menu.ts";
import { chart_command, port_map_view } from "../sea/map_views.ts";
import type { Shortcut } from "../ui/shortcuts.ts";
import { with_button } from "./command_panel.ts";
import { is_journal_empty, show_items, show_journal } from "./info_menu.ts";
import { cmd_redraw_map_fadein } from "./panel_menus.ts";

/** The command buttons whose menus have these things. */
const INFO = 2, NAVIGATION = 3;
const LAST_COLUMN = 79;

/** Opens it and returns when the player has closed it. Nothing happens if there is nothing to show. */
export function open_shortcut(shortcut: Shortcut): void {
    switch (shortcut) {
        case "map":
            open_map();
            break;
        case "journal":
            if (!is_journal_empty()) {
                with_button(INFO, () => and_back(show_journal));
            }
            break;
        case "items":
            if (inventory_count_items() !== 0) {
                with_button(INFO, () => and_back(show_items));
            }
            break;
        case "options":
            with_button(NAVIGATION, () => and_back(options_menu));
    }
}

function and_back(show: () => unknown): void {
    show();
    cmd_redraw_map_fadein();
}

/**
 * The map of the town, from which M leads to that of the world. At sea that one at once, if the hero knows any of it. Text may go as far as the right edge, as after the menu Info has opened; else the last
 * conversation in the street would decide where the names of the buildings wrap.
 */
function open_map(): void {
    const { text_left, text_right } = g;
    [g.text_left, g.text_right] = [0, LAST_COLUMN];
    mouse_hide();
    if (g.cur_port !== ID_NONE) {
        port_map_view();
    } else if (g.chart_cells_known !== 0) {
        chart_command();
    }
    kbd_flush();
    mouse_show();
    [g.text_left, g.text_right] = [text_left, text_right];
}
