// What the tiles in the view at sea look like: the game's own pictures, or others for the land by its place and the date, with an option.
import { g } from "../../gen/globals.ts";
import { type CellPicture, gfx_tilemap_draw_cached, MAP_WIDTH } from "../../kl/gfx/tile.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, irem16, mul16, s16, u16, type u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { view_is_clear } from "../ui/window.ts";
import { FIRST_LAND, WINDOW, window_left } from "../world/local_route.ts";
import { is_grass } from "./grass.ts";
import { type Ground, ground_at, Side } from "./land_kinds.ts";
import { kind_of, land_picture, type Winter } from "./land_pictures.ts";
import { GrassSnow, Snow, snow_at, snow_on_grass_at } from "./snow.ts";

/** Is there land at this place of the window? Beyond its edge: yes. */
const is_land = (row: number, column: number): boolean => row < 0 || column < 0 || row >= WINDOW || column >= WINDOW ||
    ram.rd8(u16(g.tile_map >>> 16), u16(u16(g.tile_map) + mul16(row, MAP_WIDTH) + column)) >= FIRST_LAND;
/** Can no fleet cover this place of the window? It takes 2 x 2 tiles, so its upper left one would be here, above, on the left, or both. */
const is_closed = (row: number, column: number): boolean => [0, 1, 2, 3].every((i) => {
    const [top, left] = [row - (i >> 1), column - (i & 1)];
    return is_land(top, left) || is_land(top, left + 1) || is_land(top + 1, left) || is_land(top + 1, left + 1);
});

/** How it looks there in winter. */
function winter_at(row: number, column: number, tile: u8, { kind: land, greener }: Ground): Winter {
    const kind = kind_of(tile);
    if (kind === "village") { // four tiles, all as the first of them
        [row, column] = [Math.max(row - ((tile >> 1) & 1), 0), Math.max(column - (tile & 1), 0)];
    }
    const snow = snow_at(row, column), grass = is_grass(land) || greener ? snow_on_grass_at(row, column) : GrassSnow.none;
    if (kind === "mountain") {
        return { snow, grass, peak: snow_at(row, column, true) };
    }
    if (snow < Snow.full || (kind !== "coast" && kind !== "river") || !is_closed(row, column)) {
        return { snow, grass };
    }
    const open = (is_closed(row, column - 1) ? 0 : Side.left) + (is_closed(row, column + 1) ? 0 : Side.right) +
        (is_closed(row - 1, column) ? 0 : Side.up) + (is_closed(row + 1, column) ? 0 : Side.down);
    return { snow, grass, narrow: true, open };
}

/** Another picture for the tile at this place of the window, with the option `detailed_land`; undefined: its own. */
export function picture_in_window(row: number, column: number, tile: u8): CellPicture | undefined {
    if (kind_of(tile) === undefined) {
        return undefined;
    }
    const ground = ground_at(s16(window_left() + column), s16(g.window_y + row));
    return land_picture(tile, ground, winter_at(row, column, tile, ground));
}
/** The same for a cell of the view. */
function picture_at(row: number, column: number, tile: u8): CellPicture | undefined {
    const at = s16(g.map_view_index);
    return picture_in_window(idiv16(at, MAP_WIDTH) + row, irem16(at, MAP_WIDTH) + column, tile);
}

/** Draws the tiles of the view at sea that have changed: another tile, or another picture of it. */
export function sea_draw_tiles(): void {
    gfx_tilemap_draw_cached(u16(g.tile_map >>> 16), g.map_view_index, u16(g.map_tiles >>> 16), g.map_view_phase, opt.detailed_land ? picture_at : undefined);
    view_is_clear();
}
