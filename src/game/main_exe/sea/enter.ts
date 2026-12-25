// The hero goes to sea, or comes back to the view of it (sea.md section 1).
import { G, g } from "../../gen/globals.ts";
import { ID_NONE, INVENTORY_SIZE } from "../../gen/limits.ts";
import { gfx_tilemap_invalidate } from "../../kl/gfx/tile.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { ls11_decode_far } from "../../kl/ls11/ls11.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { pal_fade_to_black, pal_fade_to_target } from "../../kl/pal/fade.ts";
import { snd_play_music } from "../../kl/snd/music.ts";
import { idiv16, s16, u8 } from "../../x86/int.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { with_archive } from "../port/town.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { PART_WIDTH } from "../world/local_route.ts";
import { nav_show_charted_nodes } from "./chart.ts";
import { sea_close_window_if_open, sea_draw_day, sea_draw_year, sea_panel_draw_month } from "./date_panel.ts";
import { storm_howls, Weather, weather_now } from "./sea_state.ts";
import { sea_view_build } from "./sea_view.ts";
import { sea_draw_side_panel, sea_load_fleet_sprites } from "./side_panels.ts";
import { NO_SPOKE, WHEEL } from "./wheel.ts";
import { worldmap_load_part } from "./world_map.ts";

const SEA_SCREEN = 2; // picture in GRAPH.DAT
const WHEEL_ENTRY = 7; // of DATA1.LZW
const FIRST_HERO_MUSIC = 4; // each hero has his own at sea
const TELESCOPE = 0x18, CAT = 0x19; // items

/** g.fleet_item_flags: things in the hero's bag that count at sea. With a telescope the lookout sees twice as far, with a cat there are no rats. */
function useful_items(): u8 {
    let flags: u8 = 0;
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const item = g.inventory(i);
        flags |= item === TELESCOPE ? 0x80 : item === CAT ? 0x40 : 0;
    }
    return flags;
}

/**
 * Shows the sea around the hero's fleet, with his music; the fleets come with the next sea_view_redraw. From the Harbor, after loading a game that was saved at
 * sea, after a battle, and after Fleet Info, which covers the whole screen. If the game is about to end (g.exit_code), nothing happens: the original
 * wants to fade the screen to black, but then pal_fade_to does nothing, either.
 * @addr 0000:8276
 */
export function sea_enter(): void {
    if (g.exit_code !== 0) {
        pal_fade_to_black();
        return;
    }
    nav_show_charted_nodes();
    g.fleet_item_flags = useful_items();
    g.cur_port = ID_NONE;
    g.map_part = u8(idiv16(s16(g.view_x), PART_WIDTH));
    worldmap_load_part();
    sea_load_fleet_sprites();
    with_archive(G.str_data1_lzw, (fd, dict) => ls11_decode_far(fd, mem_get_seg(g.frame_gfx), WHEEL, 0, WHEEL_ENTRY, dict));

    pal_fade_to_black();
    snd_play_music(u8(g.hero_id + FIRST_HERO_MUSIC));
    mouse_hide();
    sea_close_window_if_open();
    g.text_right = 80;
    pic_draw_graph_record(0, 0, SEA_SCREEN); // twice in the original
    sea_draw_year();
    sea_panel_draw_month();
    sea_draw_day();
    gfx_tilemap_invalidate();
    g.window_block = 0xFFFF; // none
    sea_view_build();
    pal_select_time_of_day();
    sea_draw_side_panel();
    g.helm_drawn = NO_SPOKE;
    if (weather_now() === Weather.storm) {
        storm_howls();
    }
    mouse_show();
    pal_fade_to_target();
}
