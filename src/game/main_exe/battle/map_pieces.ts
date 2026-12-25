// What the map of a battle is drawn from: hexes of 32 x 32 pixels with sea or coast, ships and marks, and the dots of the small map (battle.md section 2). The map is in the
// left part of the screen and shows 13 x 12 hexes. Whole pictures: map_view.ts.
import { G, g } from "../../gen/globals.ts";
import { BATTLE_ROWS, BATTLE_VIEW_ROWS } from "../../gen/limits.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { gfx_put_mono, gfx_put_mono_far } from "../../kl/gfx/mono.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { uint_min } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { text_putc, text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { idiv16, irem16, mul16, s16, shl16, u16, u8 } from "../../x86/int.ts";
import { ship_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { HAS_SAILS } from "../sea/fleet_speed.ts";
import { in_battle, shown_on_map, unit_number } from "./battle_scene.ts";
import { battle_hex_in_view, col_of, hex_at, HexBit, Marker, row_of } from "./hexes.ts";
import { is_friend, Role, UnitOrder } from "./units.ts";

/** A hex on the screen: 4 columns of 8 pixels, 32 rows. */
export const HEX_COLS = 4, HEX_ROWS = 32;
/** The odd columns of ships and marks lie so many rows lower. */
export const HALF_HEX = 16;

const TRANSPARENT = 0x400; // operations of gfx_put_mono_far, + the colour
const CUT_OUT = 0x20F;
const ADD = 3; // of gfx_put_planar_far

// ------------------------------------------------------------ places and pictures
/** Where the ships and marks of a hex are on the screen: the column of 8 pixels and the row of their upper left corner. */
export function place_of(col: s16, row: s16): { readonly x_col: u16; readonly y: u16 } {
    const lower = irem16(col, 2) === 0 ? 0 : HALF_HEX;
    return { x_col: shl16(col - g.battle_view_col, 2), y: u16(shl16(row - g.battle_view_row, 5) + lower) };
}

/** Draws a picture with holes: where a bit of `mask` is 1, what is on the screen stays. */
export function draw_cutout(x_col: u16, y: u16, w_cols: u16, h: u16, seg: u16, mask: u16, picture: u16): void {
    gfx_put_mono_far(x_col, y, w_cols, h, CUT_OUT, seg, mask);
    gfx_put_planar_far(x_col, y, w_cols, h, ADD, picture, seg);
}

/** The same for the pictures of HDAT.PUT (battle_load_hdat), where the mask is in front of the picture. */
export function draw_battle_picture(x_col: u16, y: u16, w_cols: u16, h: u16, at: u16): void {
    draw_cutout(x_col, y, w_cols, h, u16(g.map_tiles >>> 16), at, u16(at + mul16(w_cols, h)));
}

// ------------------------------------------------------------ sea and coast
const TILE_BYTES = 0x200; // 16 for each row

/** Draws rows of a hex's tile, from row `first` of the picture on. */
function draw_tile(col: s16, row: s16, first: u16, rows: u16, x_col: u16, y: u16): void {
    const tile = g.battle_map(hex_at(col, row)) & HexBit.picture;
    gfx_put_planar_far(x_col, y, HEX_COLS, rows, 0, u16(u16(tile * TILE_BYTES) + shl16(first, 4)), u16(g.map_tiles >>> 16));
}

/**
 * Draws the sea or the coast under the ship of a hex in view. The tiles lie in straight rows, so in an odd column that is the lower half of this hex's tile and the upper half
 * of the next one. Nothing of the map stays uncovered: at the top also the upper half, at the bottom half a row more.
 * @addr 0000:C00B
 */
export function battle_draw_terrain(col: s16, row: s16): void {
    const top = g.battle_view_row;
    const x_col = shl16(col - g.battle_view_col, 2), y = shl16(row - top, 5);
    const is_lower = irem16(col, 2) !== 0;
    if (is_lower && row !== top) {
        draw_tile(col, row, HALF_HEX, HALF_HEX, x_col, u16(y + HALF_HEX));
    } else {
        draw_tile(col, row, 0, HEX_ROWS, x_col, y);
    }
    if (is_lower || row === top + BATTLE_VIEW_ROWS - 1) {
        const below = s16(uint_min(u16(row + 1), BATTLE_ROWS - 1)); // at the lower edge of the map the last row again
        draw_tile(col, below, 0, HALF_HEX, x_col, u16(y + HEX_ROWS));
    }
    shown_on_map.take_markers(hex_at(col, row));
}

/** Draws the sea or the coast of a hex if it's in view; what was there is gone. @addr 0000:C15E */
export function battle_draw_tile_if_visible(col: s16, row: s16): void {
    if (battle_hex_in_view(col, row)) {
        in_battle(() => battle_draw_terrain(col, row));
    }
}

// ------------------------------------------------------------ marks
const CROSS = 0x3820, CIRCLE = 0x38A0, SWORD = 0x3920; // in g_frame_gfx
const CHECKERBOARD = 0x68C0, ARROWS = 0x6B40, MARKER_BYTES = 0x80; // in HDAT.PUT

const MARKERS: Readonly<Record<number, readonly [color: u8, picture: u16]>> = {
    [Marker.choice]: [2, CROSS], [Marker.possible]: [4, CROSS], [Marker.in_range]: [6, CIRCLE], [Marker.beside]: [3, SWORD],
};

/** Marks a hex in view. `kind`: see Marker. With 0 it would be a checkerboard, but nobody asks for that. @addr 0000:BC03 */
export function battle_draw_marker(col: s16, row: s16, kind: u16): void {
    const { x_col, y } = place_of(col, row);
    const of_hdat: readonly [u8, u16] = [4, kind === 0 ? CHECKERBOARD : u16(ARROWS + (kind & 0x0F) * MARKER_BYTES)];
    const [color, picture] = MARKERS[kind] ?? of_hdat;
    const seg = kind in MARKERS ? mem_get_seg(g.frame_gfx) : u16(g.map_tiles >>> 16);
    in_battle(() => gfx_put_mono_far(x_col, y, HEX_COLS, HEX_ROWS, TRANSPARENT | color, seg, picture));
    shown_on_map.add_marker(hex_at(col, row), kind);
}

// ------------------------------------------------------------ ships
const SHIPS = 0x1A00, SHIP_BYTES = 0x280; // in HDAT.PUT: 6 directions of the hero's ships, 6 of others, then the same with oars
const FACINGS = 6;
const HELPS = 0x20; // unit.role: a ship of side 2 or 3

/** Option `enemy_number_colors`: text colours of the numbers on the enemy's ships and on his flagship (red, yellow). */
const ENEMY_NUMBER = 2, ENEMY_FLAGSHIP_NUMBER = 6;

/** ESC C n, as a colour string of the game would set it. */
function set_text_color(color: u8): void {
    for (const c of [0x1B, 0x43, 0x30 + color]) {
        text_putc(u8(c));
    }
}

/** Draws a ship on a hex in view, and its number, unless nobody is on it any more. Option `enemy_number_colors`: the enemy's numbers in colours of their own. @addr 0000:BDD5 */
export function battle_draw_ship_sprite(col: s16, row: s16, unit: BattleUnit): void {
    const { x_col, y } = place_of(col, row);
    const { slot, role } = unit;
    const has_sails = (ship_ptr(slot.ship).flags & HAS_SAILS) !== 0;
    const set = (is_friend(unit) ? 0 : 1) + (has_sails ? 0 : 2);
    draw_battle_picture(x_col, y, HEX_COLS, HEX_ROWS, u16(SHIPS + mul16(set * FACINGS + unit.facing, SHIP_BYTES)));
    if (slot.sailors !== 0) {
        const is_flagship = g.battle_sides((role & 0x30) >> 4).flagship.p === unit.p;
        text_puts(is_flagship ? G.str_battle_flagship_colors : G.str_battle_ship_colors);
        if (opt.enemy_number_colors && !is_friend(unit)) {
            set_text_color(is_flagship ? ENEMY_FLAGSHIP_NUMBER : ENEMY_NUMBER);
        }
        text_set_pos(s16((role & HELPS) !== 0 ? x_col + 3 : x_col), s16(y));
        text_printf(G.fmt_battle_number, role & Role.number);
    }
}

/** Has it neither sunk nor left? */
export const is_on_map = (unit: BattleUnit): boolean => unit.slot.durability !== 0 && (unit.orders & UnitOrder.left) === 0;

/** Draws a ship where it is, if that's in view and it hasn't sunk or left. @addr 0000:BF1A */
export function battle_draw_ship(unit: BattleUnit): void {
    if (!is_on_map(unit)) {
        return;
    }
    const [col, row] = [col_of(unit.pos), row_of(unit.pos)];
    if (battle_hex_in_view(col, row)) {
        in_battle(() => gfxContext.during({ ship: unit_number(unit) }, () => battle_draw_ship_sprite(col, row, unit)));
    }
    shown_on_map.set_ship(unit, unit.slot.sailors !== 0);
}

// ------------------------------------------------------------ the small map
const SMALL_MAP_COL = 53, SMALL_MAP_Y = 8; // where it is on the screen: 4 x 4 pixels for each hex
export const WATER = 5, LAND = 0; // colours
const DOTS = { [Role.hero]: 7, [Role.helps_hero]: 6, [Role.enemy]: 2, [Role.helps_enemy]: 3 } as const;

/** Draws a dot for a hex on the small map. WATER takes it away again. @addr 0000:BD08 */
export function battle_minimap_dot(col: s16, row: s16, color: u16): void {
    const stencil = u16(G.minimap_dot_stencil + shl16(irem16(col, 2), 2)); // two dots in 8 pixels
    in_battle(() => gfx_put_mono(u16(idiv16(col, 2) + SMALL_MAP_COL), u16(shl16(row, 2) + SMALL_MAP_Y), 1, 4, u16(TRANSPARENT | color), stencil));
}

/** Draws the dot of a ship, if it hasn't sunk or left. The colour says whose it is. @addr 0000:BD76 */
export function battle_minimap_draw_ship(unit: BattleUnit): void {
    if (is_on_map(unit)) {
        battle_minimap_dot(col_of(unit.pos), row_of(unit.pos), DOTS[(unit.role & Role.whose) as keyof typeof DOTS]);
    }
}
