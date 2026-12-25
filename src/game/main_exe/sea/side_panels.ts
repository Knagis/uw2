// The panels left and right of the view at sea (sea.md): how the fleet is doing, its supplies, wind, current and heading. Only the numbers, the
// bars and the arrows are drawn; everything else is part of the background picture.
import { G, g } from "../../gen/globals.ts";
import { FLEET_SHIPS, ID_NONE } from "../../gen/limits.ts";
import type { ShipSlot } from "../../gen/types.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { ls11_decode_far } from "../../kl/ls11/ls11.ts";
import { int_abs, uint_min } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { idiv16, imul16, mul16, s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { person_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { fair_split } from "../port/crew_split.ts";
import { FARTHEST_LOOKOUT, is_ship, ship_speed_now, ship_total_load } from "../port/ships.ts";
import { with_archive } from "../port/town.ts";
import { gfx_fill_short_bar } from "../ui/bars.ts";
import { sea_wheel_position } from "./wheel_position.ts";
import { direction_of, strength_of } from "./steps.ts";

const FLEET_SPRITES = 11; // entry of DATA1.LZW

/** Loads the tiles of the world map and the pictures of the ships in place of the town's tiles. @addr 0000:8235 */
export function sea_load_fleet_sprites(): void {
    with_archive(G.str_data1_lzw, (fd, dict) => ls11_decode_far(fd, u16(g.map_tiles >>> 16), 0, 0, FLEET_SPRITES, dict));
}

const DIALS = 0x490, NO_ARROW = 0x1D90; // in g_frame_gfx
const DIRECTIONS = 8;
const [DIAL_W_COLS, DIAL_H] = [5, 40] as const;
const DIAL_SIZE = 4 * DIAL_W_COLS * DIAL_H;
const NO_NUMBER: s16 = -1;

const put_dial = (x_col: u16, y: u16, picture: u16): void => void gfx_put_planar_far(x_col, y, DIAL_W_COLS, DIAL_H, 0, picture, mem_get_seg(g.frame_gfx));

/** Draws a dial with an arrow in this direction: 0 north, then clockwise, 0 to 7. */
export const draw_dial = (x_col: u16, y: u16, dir: s16): void => put_dial(x_col, y, u16(u16(dir * DIAL_SIZE) + DIALS));

/**
 * Draws one of the three dials on the right: an arrow in this direction (0 north, then clockwise, 0 to 7), or none if there is no strength, and the
 * strength beside it. NO_NUMBER: only the arrow. @addr 0000:8E18
 */
export function sea_draw_compass_dial(y: s16, dir: s16, strength: s16): void {
    if (strength !== 0 && dir < DIRECTIONS) {
        draw_dial(71, u16(y), dir);
    } else {
        put_dial(71, u16(y), NO_ARROW);
    }
    if (strength >= 0) {
        text_set_pos(67, s16(y + 24));
        text_printf(G.fmt_sea_dial, strength);
    }
}

/** The dials for the wind, the current and where the fleet is heading. @addr 0000:8E88 */
export function sea_draw_dials(): void {
    if (g.cur_port === ID_NONE) {
        sea_draw_compass_dial(64, direction_of(g.wind), strength_of(g.wind));
        sea_draw_compass_dial(112, direction_of(g.current), strength_of(g.current));
        sea_draw_compass_dial(160, g.hero_fleet.heading, NO_NUMBER);
    }
}

const TELESCOPE = 0x80; // g.fleet_item_flags

/**
 * Writes the left panel at sea. The bars for Power and Tacking are those of the slowest ship, the wrong way round (option `panel_power_tacking`), and so is the one for its load. On the way it works
 * out the load of each ship (supply_t.load) and how far the lookout sees (g.lookout_range), which other functions use. Does nothing in a port.
 * @addr 0000:7DFC
 */
export function sea_draw_side_panel(): void {
    if (g.cur_port !== ID_NONE) {
        return;
    }
    g.text_right = 79;
    text_puts(G.str_sea_panel_colors);
    const angle = u8(int_abs(s16(direction_of(g.wind) - g.hero_fleet.heading)));

    let [slowest, slowest_speed]: [u8, s16] = [0, 10000];
    let durability: s16 = 100;
    let [sailors, bunks, health]: [s16, s16, s32] = [0, 0, 0];
    let best_lookout: u16 = 0;
    const stores: [u16, u16, u16, u16] = [0, 0, 0, 0];
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const slot = ship_slot_ptr(i);
        if (!is_ship(slot)) {
            continue;
        }
        const supply = supply_ptr(i);
        sailors = s16(sailors + slot.sailors);
        bunks = s16(bunks + ship_ptr(slot.ship).max_sailors);
        supply.load = u16(ship_total_load(i));
        health = s32(health + lmul(s16(slot.sailors), supply.morale));
        const speed = s16(ship_speed_now(slot, supply, angle));
        if (speed < slowest_speed) {
            [slowest, slowest_speed] = [i, speed];
        }
        durability = Math.min(durability, slot.durability) as s16;
        const on_lookout = fair_split(slot.sailors, supply)?.lookout;
        best_lookout = Math.max(best_lookout, u16(on_lookout === undefined ? mul16(supply.lookout, slot.sailors) : mul16(100, on_lookout))) as u16;
        [supply.water, supply.food, supply.lumber, supply.shot].forEach((amount, k) => (stores[k] = u16(stores[k]! + amount)));
    }

    const slot = ship_slot_ptr(slowest);
    const load = s16(ldiv(imul16(100, supply_ptr(slowest).load), s16(ship_type_ptr(ship_ptr(slot.ship).type).capacity)));
    g.lookout_range = u16((g.fleet_item_flags & TELESCOPE ? 2 : 1) * uint_min(FARTHEST_LOOKOUT, udiv16(best_lookout, 100)));

    mouse_hide();
    for (let n = 0; n < 2; n++) { // twice in the original
        const bar = (y: s16, percent: s16): void => gfx_fill_short_bar(2, y, percent);
        bar(72, opt.panel_power_tacking ? slot.power : slot.turn);
        bar(96, opt.panel_power_tacking ? slot.turn : slot.power);
        bar(120, durability);
        bar(144, load);
        bar(168, idiv16(s16(imul16(100, g.lookout_range)), 2 * FARTHEST_LOOKOUT));
        bunks = bunks === 0 ? 1 : bunks;
        sailors = sailors === 0 ? 1 : sailors;
        bar(192, s16(ldiv(lmul(sailors, 100), bunks)));
        bar(216, s16(ldiv(health, sailors)));
        for (let k = 0; k < stores.length; k++) {
            const is_ration = k < 2; // water and food, in tenths of a barrel
            text_set_pos(6, s16(32 * k + 264));
            text_printf(is_ration ? G.fmt_sea_rations : G.fmt_sea_stores, is_ration ? udiv16(stores[k]!, 10) : stores[k]!);
        }
        text_set_pos(69, 240);
        text_printf(G.fmt_days_at_sea, g.days_at_sea);
    }
    mouse_show();
    sea_wheel_position(true);
}
