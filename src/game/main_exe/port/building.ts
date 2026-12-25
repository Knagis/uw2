// The inside of a building: the wall, the picture at the top left, the menu, and the parchment at the bottom (port.md section 2.3).
//
// How a building's own code uses it, e.g. the Item Shop:
//     if (is_greeted()) { dialog_vendor_say(235); }
//     with_menu(5, (items) => {
//         while (building_command(2, items, (i) => g.item_shop_cmds(i)) !== CANCELLED) {
//             building_restore_screen(); // away with what the command has drawn in the lower part
//         }
//     });
import { G, g } from "../../gen/globals.ts";
import { PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import type { FarHandler } from "../../gen/types.ts";
import { gfx_put_mono_far } from "../../kl/gfx/mono.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { pal_fade_to_black, pal_fade_to_target } from "../../kl/pal/fade.ts";
import { text_puts } from "../../kl/text/console.ts";
import { call_handler } from "../../machine/far_call.ts";
import type { DrawContext } from "../../machine/gfx_trace.ts";
import { host } from "../../machine/host.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s16, u16, type u8 } from "../../x86/int.ts";
import { menu_load } from "../core/messages.ts";
import { STORY_HERE } from "../story/script.ts";
import { ui_menu } from "../ui/menu.ts";
import { CANCELLED } from "../ui/picker.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { covers_view, restore_background, ui_save_background } from "../ui/window.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import { Building, read_tile_set } from "./town.ts";
import { type TownPlace, town_place } from "./town_draw.ts";

const FIRST_INSIDE = 6; // pictures in GRAPH.DAT, in the order of the buildings
const INSIDE_MOSQUE = 20;
const PARCHMENT = 22;
const WALL = 0x3CA0; // in g_frame_gfx: 64 x 64 pixels, one bit each
const WALL_LOWER_HALF = WALL + 0x100;

const MOSQUE_TILES = 2; // set of tiles

const MENU_ITEMS = 8, MENU_TEXTS = 256; // room for a menu

/** 1 if the current port has a mosque instead of a church. Only for ports that have buildings. @addr 1E5F:F009 */
export function port_is_mosque(): s16 {
    const tiles = read_tile_set();
    return g.cur_port < PORT_SUPPLY_FIRST && tiles === MOSQUE_TILES ? 1 : 0;
}

/** A wall of bricks over the whole width of the map view, from row `top` on: `rows` times 64 rows. */
function draw_wall(top: number, rows: number, op_color: u16): void {
    const put = (x_col: number, y: number, h: u16, pattern: u16): void => {
        gfx_put_mono_far(u16(x_col), u16(y), 8, h, op_color, mem_get_seg(g.frame_gfx), pattern);
    };
    for (let row = 0; row < rows; row++) {
        for (let pair = 0; pair < 3; pair++) {
            const [x_col, y] = [12 + 16 * pair, top + 64 * row];
            put(x_col, y, 64, WALL);
            // every other column is half a pattern lower
            put(x_col + 8, y + 32, 32, WALL);
            put(x_col + 8, y, 32, WALL_LOWER_HALF);
        }
    }
}

/** Covers the whole map view with a pattern of bricks. `op_color`: as for gfx_put_mono_far. @addr 0000:8C8F */
export function building_draw_background(op_color: u16): void {
    covers_view();
    draw_wall(8, 6, op_color);
}

/** Covers the lower part of the view, where parchment, lists and talk windows were, with the wall. @addr 0FC4:B4CC */
export function building_draw_wall_backdrop(): void {
    draw_wall(136, 4, 1);
}

/** @addr 0FC4:B4CA */
export function util_nop_building_1(): void {
    // empty in the original
}
/** @addr 0FC4:B4CB */
export function util_nop_building_2(): void {
    // empty in the original
}

/** Takes away what a command has drawn in the lower part of the view. @addr 0FC4:B5B6 */
export function building_restore_screen(): void {
    util_nop_building_1();
    util_nop_building_2();
    building_draw_wall_backdrop();
}

/** Draws the parchment for tables and cards in the lower part of the view. Texts on it are black, from column 14 to 58. @addr 0FC4:B592 */
export function ui_draw_parchment(): void {
    pic_draw_graph_record(104, 136, PARCHMENT);
    text_puts(G.str_parchment_colors);
    g.text_left = 14;
    g.text_right = 58;
}

const PARCHMENT_COLUMN = 13, PARCHMENT_COLUMNS = 46;
/** Here both edges of the parchment are straight and the same in every other row, and nothing is written yet. */
const SEAM = 60, PARCHMENT_ROWS = 152;

/**
 * ui_draw_parchment, but longer by so many rows, an even number up to SEAM: its lower part is drawn further down, and the straight part of the edges is there twice. The wall around it is
 * drawn again, too, so that nothing is left of a longer one that was there before.
 */
export function draw_long_parchment(more: u16): void {
    mouse_hide();
    building_draw_wall_backdrop();
    if (more > 0) {
        pic_draw_graph_record(104, u16(136 + more), PARCHMENT);
        ui_save_background(PARCHMENT_COLUMN, u16(136 + more + SEAM), PARCHMENT_COLUMNS, PARCHMENT_ROWS - SEAM);
    }
    ui_draw_parchment();
    if (more > 0) {
        restore_background();
    }
    mouse_show();
}

/**
 * The menu of a building, after the side panels have been brought up to date. Returns the number of the item, or CANCELLED. x, y: the corner of
 * its window, in columns and rows; `items`: address of the list of text addresses, as menu_load makes it. Items of g.menu_disabled_mask are
 * grey.
 * @addr 0FC4:B4A4
 */
export function port_building_menu(x_col: s16, y: s16, count: u8, items: u16): u8 {
    ui_refresh_panels();
    return ui_menu(u16(x_col), u16(y), count, items, 1);
}

/** Reads a menu for `run`, which gets the address of the list of its texts, e.g. for port_building_menu. */
export function with_menu<T>(id: u16, run: (items: u16) => T): T {
    return withBuffer(2 * MENU_ITEMS + MENU_TEXTS, (items) => {
        menu_load(id, items, u16(items + 2 * MENU_ITEMS));
        return run(items);
    });
}

/** The menu of a building in its usual place: does what the player chooses, and returns the number of the item, or CANCELLED. */
export function building_command(count: u8, items: u16, commands: (item: u8) => FarHandler): u8 {
    const item = port_building_menu(60, 104, count, items);
    if (item !== CANCELLED) {
        call_handler(commands(item));
    }
    return item;
}

/** Nobody greets the hero in a building where a story has just begun: one of the two variables 63 says so. */
export const is_greeted = (): boolean => g.snr_shared_vars(STORY_HERE) === 0 && g.snr_hero_vars(STORY_HERE) === 0;

/** What is known about everything that is drawn while the hero is in a building. Who speaks is in `speaker`. */
export interface BuildingContext extends DrawContext, TownPlace {
    readonly scene: "building";
    /** See Building. */
    readonly building: s16;
}
export const building_context = (building: s16): BuildingContext => ({ scene: "building", building, ...town_place() });

/**
 * The inside of a building as a scene (docs/port/architecture.md 12.1 G10), when the hero comes in. Everything else, windows, menus, the
 * parchment, is drawn on top of it and reported as drawing operations.
 */
export interface BuildingScene extends BuildingContext {
    /** When this is true; the same clock for all scenes. */
    readonly tick: number;
    /** The church of this port is a mosque, and this is it. */
    readonly mosque: boolean;
}

/** Fades over from the street to the inside of a building. @addr 0000:8D4E */
export function building_draw_screen(building: s16): void {
    pal_fade_to_black();
    mouse_hide();
    building_draw_background(1);
    const mosque = port_is_mosque() !== 0 && building === Building.church;
    pic_draw_graph_record(104, 16, mosque ? INSIDE_MOSQUE : s16(building + FIRST_INSIDE));
    mouse_show();
    sceneShown?.({ ...building_context(building), tick: host.irq0, mosque });
    pal_fade_to_target();
}
