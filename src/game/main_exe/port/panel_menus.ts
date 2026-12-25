// What the menus behind the four command buttons at the right edge have in common, in port and at sea.
import { g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { gfx_tilemap_invalidate } from "../../kl/gfx/tile.ts";
import { kbd_flush } from "../../kl/input/kbd.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { pal_fade_to_target } from "../../kl/pal/fade.ts";
import { s16, s8, u16, u8 } from "../../x86/int.ts";
import { time_abort_check } from "../core/calendar.ts";
import { opt } from "../options.ts";
import { draw_sea, sea_draw_fleets_again } from "../sea/sea_view.ts";
import { command_keys } from "../ui/command_keys.ts";
import { ui_max_item_width, ui_menu } from "../ui/menu.ts";
import { fleet_draw_crew_list } from "./crew_table.ts";
import { draw_view, shown_sprites, town_draw_people_again } from "./town_draw.ts";

/** The column where these menus end, beside the buttons. */
const MENU_END = 78;

/** The same as ui_menu_place_at_tabs, for a menu that belongs to a list or a window: option `menu_keys` doesn't concern it. */
export function menu_at_tabs(y: s16, count: s16, items: u16): s16 {
    g.menu_count = count;
    const border = 4;
    return s8(ui_menu(u16(MENU_END - border - ui_max_item_width(items)), u16(y), u8(count), items, 1));
}

/**
 * A menu beside the command buttons, at row y; see ui_menu. Returns the number of the item, or -1 for Esc. Items of g.menu_disabled_mask are grey.
 * Option `menu_keys`: F1 to F4 give -1 as well, and then every other of these menus until the last one is closed (see command_keys).
 * @addr 1E5F:26BE
 */
export function ui_menu_place_at_tabs(y: s16, count: s16, items: u16): s16 {
    if (command_keys.leaving) {
        g.menu_disabled_mask = 0;
        return -1;
    }
    return command_keys.during(() => menu_at_tabs(y, count, items));
}

/**
 * Draws the whole map view again, without people or fleets: they come back with the next step of the town or the next tick at sea. Option `sprites_after_menu`: they are drawn again at once, as they
 * were.
 */
export function redraw_whole_view(): void {
    const people = shown_sprites.save();
    gfx_tilemap_invalidate();
    if (g.cur_port === ID_NONE) {
        draw_sea();
    } else {
        shown_sprites.clear();
        draw_view();
    }
    if (opt.sprites_after_menu) {
        draw_sprites_again(people);
    }
}

/** The people of a town as they were shown (shown_sprites.save); at sea nothing is needed. */
export type ShownPeople = ReturnType<typeof shown_sprites.save>;

/**
 * After redraw_whole_view: draws the fleets of the last tick, or the people that were shown before, again where they are. Nothing in the game changes. Not when another game has been loaded
 * meanwhile.
 */
export function draw_sprites_again(people: ShownPeople): void {
    if (time_abort_check()) {
        return;
    }
    if (g.cur_port === ID_NONE) {
        sea_draw_fleets_again();
    } else {
        mouse_hide();
        town_draw_people_again(people);
        mouse_show();
    }
}

/**
 * Draws the table of the ships for `what`, an item of the menus Fleet and Crew. In the original it stays on the screen afterwards, behind the menu, until that is over or something draws the view again.
 * Option `ship_table_left`: it goes away.
 */
export function with_crew_list(what: () => void): void {
    fleet_draw_crew_list();
    what();
    if (opt.ship_table_left) {
        redraw_whole_view();
    }
}

/** Such a menu is over: the map view appears again where windows were, and keys that came meanwhile don't count. @addr 1E5F:26F2 */
export function cmd_redraw_map_fadein(): void {
    redraw_whole_view();
    pal_fade_to_target();
    kbd_flush();
}
