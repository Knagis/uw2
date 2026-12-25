// Maps that fill the place of the view: the chart of the known world, treasure maps, and the map of a town. All three show 48 x 48 tiles at half
// their size, as four blocks of 24 x 24.
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId, ItemId, PortId } from "../../gen/ids.ts";
import { ID_NONE, PORTS } from "../../gen/limits.ts";
import { gfx_set_clip_rect } from "../../kl/gfx/clip.ts";
import { gfx_clear_screen, gfx_fill_rect, gfx_fill_rect_planes } from "../../kl/gfx/fill.ts";
import { gfx_draw_rect, gfx_xor_line } from "../../kl/gfx/line.ts";
import { gfx_put_planar } from "../../kl/gfx/planar.ts";
import { MAP_WIDTH, put_pixels } from "../../kl/gfx/tile.ts";
import { kbd_flush } from "../../kl/input/kbd.ts";
import { pal_fade_to, pal_fade_to_black, pal_fade_to_target } from "../../kl/pal/fade.ts";
import { text_columns, text_puts, text_set_pos } from "../../kl/text/console.ts";
import { assets } from "../../machine/assets.ts";
import { gfxContext, type MapCell } from "../../machine/gfx_trace.ts";
import { host } from "../../machine/host.ts";
import { ds, ram } from "../../machine/mem.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { columnX, GAME_H, gameRow, SCREEN_W } from "../../machine/vga.ts";
import { idiv16, irem16, s16, shl16, shr16, u16, u8 } from "../../x86/int.ts";
import { DAY, pal_select_time_of_day, palette } from "../core/daylight.ts";
import { can_measure_position } from "../core/instrument.ts";
import { menu_load } from "../core/messages.ts";
import { discovery_ptr, item_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { redraw_whole_view } from "../port/panel_menus.ts";
import { ui_refresh_panels } from "../port/side_panels.ts";
import { town_load_map } from "../port/town.ts";
import { town_place } from "../port/town_draw.ts";
import { NO_ARROW, ui_helm_set_dir } from "../ui/helm.ts";
import { ui_wait_key_no_caret } from "../ui/input.ts";
import { ui_map_cursor } from "../ui/map_cursor.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { map_key } from "../ui/shortcuts.ts";
import { covers_view } from "../ui/window.ts";
import { chart_cursor } from "./chart.ts";
import { sea_draw_day, sea_draw_year, sea_panel_draw_month } from "./date_panel.ts";
import { ground_at } from "./land_kinds.ts";
import { kind_of, land_picture } from "./land_pictures.ts";
import { type MapPlace, wait_or_scroll } from "./map_scroll.ts";
import { sea_draw_dials, sea_draw_side_panel, sea_load_fleet_sprites } from "./side_panels.ts";
import { NO_SPOKE, sea_set_helm_pointer } from "./wheel.ts";
import { BLOCK, PART_COLUMNS, PART_ROWS, worldmap_build_treasure_window, worldmap_build_window, worldmap_load_part } from "./world_map.ts";

/** The world in blocks, and in tiles from west to east. It goes around. */
const WORLD_COLUMNS = 90, WORLD_ROWS = 45, WORLD_W = 2160;
/** An arrow moves this map by a block, which is half a screen. */
const WORLD = { columns: WORLD_COLUMNS, rows: WORLD_ROWS, shown: 2, around: true } as const;
const HALF_BLOCK = 12;

/** Which map: how chart_draw_blocks gets the tiles of a block. */
const Show = {
    /** The world as far as the hero knows it. */
    chart: 0,
    /** The world without ports, with a cross at every village. */
    treasure: 1,
    /** The town's map, which is in memory already. */
    town: 2,
} as const;
const VIEWS = ["chart", "treasure_map", "port_map"] as const;

/** One of the maps, for those who draw it in another way: 48 x 48 tiles, from this one on. */
export interface MapScene {
    readonly scene: typeof VIEWS[number];
    /** When this is true; the same clock for all scenes. */
    readonly tick: number;
    /** A tile of the world (2160 x 1080), or of the town (96 x 96). On the right of the last column of the world the first one follows. */
    readonly left: s16;
    readonly top: s16;
    /** Only for the town. */
    readonly port?: PortId;
    /** Which of the four blocks of 24 x 24 tiles the hero knows: upper left, upper right, lower left, lower right. */
    readonly known: readonly boolean[];
}

/** How many tiles there are. Those of the world map have only the colours 0 to 7. */
const WORLD_TILES = 0x80, TOWN_TILES = 0x100;
const TILE_BYTES = 0x80, PLANE_BYTES = 32;
const SMALL_TILE = 32; // bytes: 8 rows with one byte per plane
const ROWS = 8;

/** Columns and rows of the four blocks on the screen. */
const PLACES = [[12, 8], [36, 8], [12, 200], [36, 200]] as const;
const UNKNOWN_COLOR = 9;

const TOWN_SCREEN = 3, SEA_SCREEN = 2, CHART_SCREEN = 25; // pictures in GRAPH.DAT

/** Is this block of the world on the hero's chart? `column` can be 90: that's none, and never known. */
const is_known = (column: s16, row: s16): boolean => (g.explored_grid(u16(row), u16(column >> 3)) & (0x80 >> (column & 7))) !== 0;

/**
 * Makes small tiles of 8 x 8 pixels from the first `count` of g_map_tiles: of every four pixels the first and the last stay, of two rows the first.
 * If `count` is WORLD_TILES, bit 3 of all colours is set, so the palette of the chart has its own colours for them.
 * @addr 0FC4:D9DA
 */
export function gfx_shrink_tiles_8x8(count: s16, dst: u16): void {
    const seg = u16(g.map_tiles >>> 16);
    const planes = count === WORLD_TILES ? 3 : 4;
    const shrink = (bits: u8): u8 => u8(g.shrink_pixels(bits >> 4) << 2 | g.shrink_pixels(bits & 15));
    for (let tile = 0; tile < count; tile++) {
        const from = u16(u16(g.map_tiles) + u16(tile * TILE_BYTES));
        const to = u16(dst + u16(tile * SMALL_TILE));
        for (let row = 0; row < ROWS; row++) {
            for (let plane = 0; plane < 4; plane++) {
                const at = u16(from + plane * PLANE_BYTES + 4 * row);
                const pixels = plane < planes ? shrink(ram.rd8(seg, at)) << 4 | shrink(ram.rd8(seg, at + 1)) : 0xFF;
                ds.wr8(u16(to + 4 * row + plane), u8(pixels));
            }
        }
        const whole = assets.find(seg, from, TILE_BYTES);
        if (whole) {
            assets.loaded(ds.number, to, SMALL_TILE, { kind: "shrunk", tile: whole });
        }
    }
}

/** Loads the part of the world where this block is and builds a window around the block. Returns where in the window it begins: column, row. */
function build_around(column: s16, row: s16, build: (block: u16) => void): readonly [s16, s16] {
    const part = s16(s16(idiv16(row, PART_ROWS) * 3) + idiv16(column, PART_COLUMNS));
    if (part !== g.map_part) {
        g.map_part = u8(part);
        worldmap_load_part();
    }
    /** The window begins one block before it, unless that or the window's end would be outside of the part. */
    const begin = (block: s16, blocks: number): readonly [first: s16, start: s16] => {
        const first = s16(block - 1);
        const last = blocks - 3;
        return first < 0 ? [0, 0] : first > last ? [last, 2 * BLOCK] : [first, BLOCK];
    };
    const [first_column, left] = begin(irem16(column, PART_COLUMNS), PART_COLUMNS);
    const [first_row, top] = begin(irem16(row, PART_ROWS), PART_ROWS);
    build(u16(u16(first_row * PART_COLUMNS) + first_column));
    return [left, top];
}

/**
 * Draws a block of 24 x 24 tiles of a map at this column and row of the screen. `column` and `row` count blocks; after the last column of the world the
 * first one follows. `tiles`: the small tiles. `show`: one of Show. `treasure`: the village of a treasure map, for option `treasure_map_crosses`.
 * @addr 0FC4:D83E
 */
export function chart_draw_blocks(x_col: s16, y: s16, column: s16, row: s16, tiles: u16, show: s16, treasure?: DiscoveryId): void {
    column = irem16(column, WORLD_COLUMNS);
    if (show === Show.chart && !is_known(column, row)) {
        gfx_fill_rect(u16(x_col), u16(y), BLOCK, BLOCK * ROWS, UNKNOWN_COLOR);
        return;
    }
    const [left, top] = show === Show.town ? [s16(column * BLOCK), s16(row * BLOCK)]
        : build_around(column, row, show === Show.chart ? worldmap_build_window : (block) => worldmap_build_treasure_window(block, treasure));
    draw_tiles(x_col, y, left, top, s16(column * BLOCK), s16(row * BLOCK), tiles, opt.detailed_land && show !== Show.town);
}

/** A small tile in memory, 8 x 8 colours row by row. */
const small_tile = (tiles: u16, tile: u8): Uint8Array => Uint8Array.from({ length: ROWS * ROWS }, (_, i) =>
    [0, 1, 2, 3].reduce((colour, plane) => colour | (((ds.rd8(u16(tiles + tile * SMALL_TILE + 4 * (i >> 3) + plane)) >> (7 - (i & 7))) & 1) << plane), 0));
/** 16 x 16 colours at half their size, as gfx_shrink_tiles_8x8 does it, for the palette of the chart. */
const shrunk = (pixels: Uint8Array): Uint8Array => Uint8Array.from({ length: ROWS * ROWS }, (_, i) => pixels[32 * (i >> 3) + 4 * ((i & 7) >> 1) + 3 * (i & 1)]! | 8);

/** Option `detailed_land`: how a tile of the world looks on the ground that is there, 8 x 8 colours. Undefined: as in the game. There is no snow on maps, and nothing disturbs around the signs of ports. */
function on_its_ground(tile: u8, column: s16, row: s16, tiles: u16): Uint8Array | undefined {
    if (kind_of(tile) === "port") {
        return undefined;
    }
    const own = tile >= VILLAGE_TILES ? small_tile(tiles, tile) : undefined, has_cross = own?.includes(CROSS_COLOR) === true;
    const picture = land_picture(has_cross ? LAND_TILE : tile, ground_at(column, row), undefined, true);
    const land = picture && ("pixels" in picture ? shrunk(picture.pixels) : small_tile(tiles, picture.tile));
    return has_cross ? land?.map((colour, i) => (own![i] === CROSS_COLOR ? CROSS_COLOR : colour)) : land;
}

/** Draws 24 x 24 tiles of the map in memory, from the tile left, top on. `column`, `row`: which tile of the whole map that is. `is_detailed`: option `detailed_land`. */
function draw_tiles(x_col: s16, y: s16, left: s16, top: s16, column: s16, row: s16, tiles: u16, is_detailed = false): void {
    for (let down = 0; down < BLOCK; down++) {
        for (let right = 0; right < BLOCK; right++) {
            const at = u16(u16((top + down) * MAP_WIDTH) + u16(g.tile_map) + left + right);
            const tile = ram.rd8(u16(g.tile_map >>> 16), at);
            const [x, y_of_map] = [s16(column + right), s16(row + down)], cell: MapCell = { column: x, row: y_of_map, tile };
            const picture = is_detailed ? on_its_ground(tile, x, y_of_map, tiles) : undefined, source = u16(tiles + tile * SMALL_TILE);
            gfxContext.during({ cell }, () => {
                if (picture) {
                    put_pixels(columnX(u16(x_col + right)), gameRow(u16(y + down * ROWS)), ROWS, picture, { seg: ds.number, off: source });
                } else {
                    gfx_put_planar(u16(x_col + right), u16(y + down * ROWS), 1, ROWS, 0, source);
                }
            });
        }
    }
}

// ------------------------------------------------------------ option `chart_port_names`
const PORT_KNOWN = 0x10; // port_t.flags
/** The map of a place on the screen, in pixels. The right and the lower edge are outside. */
const CHART = { left: 8 * PLACES[0][0], top: PLACES[0][1], right: 8 * PLACES[3][0] + 8 * BLOCK, bottom: PLACES[3][1] + ROWS * BLOCK } as const;
const PORT_SIZE = 2 * ROWS; // pixels: a port has 2 x 2 tiles
const NAME_H = 16;
const FRAME = 2; // pixels around the text of a name

/** A rectangle on the screen. The right and the lower edge are outside. */
interface Box {
    readonly left: s16;
    readonly top: s16;
    readonly right: s16;
    readonly bottom: s16;
}
const overlap = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
const inside_chart = (box: Box): boolean => box.left >= CHART.left && box.right <= CHART.right && box.top >= CHART.top && box.bottom <= CHART.bottom;
/** The text of a name at this column and pixel row, with its frame. */
const name_box = (x_col: s16, y: s16, columns: u16): Box => ({
    left: s16(shl16(x_col, 3) - FRAME), top: s16(y - FRAME), right: s16(shl16(x_col + columns, 3) + FRAME), bottom: s16(y + NAME_H + FRAME),
});

/**
 * Where the name of the port whose picture has its upper left corner at x, y can be written, as the column and the pixel row of its text: below the port, above it, right of it, left
 * of it; then below and above again, but beginning at the port's left edge or ending at its right one, and right and left of it, but a row higher or lower.
 */
function places_for_name(x: s16, y: s16, columns: u16): (readonly [s16, s16])[] {
    const [port_col, width] = [s16(x >> 3), s16(columns)];
    const centred = s16(port_col + 1 - ((width + 1) >> 1));
    const [below, above] = [s16(y + PORT_SIZE + FRAME), s16(y - NAME_H - FRAME)];
    const [right, left] = [s16(port_col + 3), s16(port_col - 1 - width)];
    return [
        [centred, below], [centred, above], [right, y], [left, y],
        [port_col, below], [s16(port_col + 2 - width), below], [port_col, above], [s16(port_col + 2 - width), above],
        [right, s16(y - ROWS)], [right, s16(y + ROWS)], [left, s16(y - ROWS)], [left, s16(y + ROWS)],
    ];
}

/**
 * Writes the names of the ports that the hero knows on the map of the world that begins at this block, in frames like those of the buildings on the Port Map. A name goes to the first
 * place of places_for_name where it is inside the map and covers neither another name nor a port. The ports come by their numbers, so the supply ports come last. One without room has no name.
 */
function write_port_names(column: s16, row: s16): void {
    const [left, top] = [s16(irem16(column, WORLD_COLUMNS) * BLOCK), s16(row * BLOCK)];
    const ports: { readonly id: PortId; readonly x: s16; readonly y: s16 }[] = [];
    for (let id: PortId = 0; id < PORTS.count; id++) {
        const port = port_ptr(id);
        const [dx, dy] = [irem16(s16(port.x - left + WORLD_W), WORLD_W), s16(port.y - top)];
        const shown = is_known(irem16(s16(column + (dx >= BLOCK ? 1 : 0)), WORLD_COLUMNS), s16(row + (dy >= BLOCK ? 1 : 0)));
        if ((port.flags & PORT_KNOWN) !== 0 && dx < 2 * BLOCK && dy >= 0 && dy < 2 * BLOCK && shown) {
            ports.push({ id, x: s16(CHART.left + shl16(dx, 3)), y: s16(CHART.top + shl16(dy, 3)) });
        }
    }
    const taken: Box[] = ports.map(({ x, y }) => ({ left: x, top: y, right: s16(x + PORT_SIZE), bottom: s16(y + PORT_SIZE) }));
    text_puts(G.str_port_map_colors);
    for (const { id, x, y } of ports) {
        const name = u16(port_ptr(id).name);
        const columns = text_columns(name);
        const place = places_for_name(x, y, columns).find(([x_col, text_y]) => {
            const box = name_box(x_col, text_y, columns);
            return inside_chart(box) && !taken.some((other) => overlap(box, other));
        });
        if (!place) {
            continue;
        }
        const [x_col, text_y] = place;
        const box = name_box(x_col, text_y, columns);
        taken.push(box);
        text_set_pos(x_col, text_y);
        text_puts(name);
        gfx_draw_rect(box.left, box.top, s16(box.right - 1), s16(box.bottom - 1), FRAME_COLOR);
        gfx_draw_rect(s16(box.left + 1), s16(box.top + 1), s16(box.right - 2), s16(box.bottom - 2), FRAME_COLOR);
    }
    text_puts(G.str_port_map_end);
}

/** Draws the four blocks of the world from this one on. Option `chart_port_names`: with the names of the ports on the chart. `treasure`: see chart_draw_blocks. */
function draw_map(column: s16, row: s16, tiles: u16, show: 0 | 1, treasure?: DiscoveryId): void {
    const scene = VIEWS[show];
    const blocks = PLACES.map(([x_col, y], i) => ({ x_col, y, column: s16(column + (i & 1)), row: s16(row + (i >> 1)) }));
    gfxContext.during({ scene }, () => {
        for (const block of blocks) {
            chart_draw_blocks(block.x_col, block.y, block.column, block.row, tiles, show, treasure);
        }
        if (show === Show.chart && opt.chart_port_names) {
            write_port_names(column, row);
        }
    });
    sceneShown?.({
        scene, tick: host.irq0, left: s16(column * BLOCK), top: s16(row * BLOCK),
        known: blocks.map((block) => show !== Show.chart || is_known(irem16(block.column, WORLD_COLUMNS), block.row)),
    });
}

/** Draws the town from this tile on. */
function draw_town(left: s16, top: s16, tiles: u16): void {
    gfxContext.during({ scene: "port_map", ...town_place() }, () => {
        PLACES.forEach(([x_col, y], i) => {
            const [column, row] = [s16(left + (i & 1) * BLOCK), s16(top + (i >> 1) * BLOCK)];
            draw_tiles(x_col, y, column, row, column, row, tiles);
        });
    });
    sceneShown?.({ scene: "port_map", tick: host.irq0, left, top, port: g.cur_port, known: PLACES.map(() => true) });
}

/** In a port the tiles of the world map take the place of the town's while `show` runs. They are in `tiles` at half their size. */
function with_world_tiles(show: (tiles: u16) => void): void {
    withBuffer(WORLD_TILES * SMALL_TILE, (tiles) => {
        if (g.cur_port !== ID_NONE) {
            sea_load_fleet_sprites();
            g.map_part = 0xFF; // none is loaded
        }
        show(tiles);
    });
}

/** Brings back what the game needs after a map of the world: the town, or the piece of the world map around the fleet. */
function restore_map(part: u8): void {
    if (g.cur_port !== ID_NONE) {
        town_load_map();
        return;
    }
    if (g.map_part !== part) {
        g.map_part = part;
        worldmap_load_part();
    }
    worldmap_build_window(g.window_block);
}

/** The light of the day comes back, and the view appears again. */
function show_view(): void {
    pal_select_time_of_day();
    redraw_whole_view();
    pal_fade_to_target();
}

// ------------------------------------------------------------ the chart
/** The overview of the world: 6 x 6 pixels for each block. It begins g.chart_column_shift blocks west of the map's edge, so that Europe is in the middle. */
const CELL = 6, LEFT = 50, TOP = 50;
const TILES_PER_PIXEL = 4;
const HIDDEN_COLOR = 13, FLEET_COLOR = 11;

/** A tile of the world from the left edge of the overview. */
const overview_x = (x: u16): s16 => irem16(s16(g.chart_column_shift * BLOCK + x), WORLD_W);

/** The cell of the overview where this block of the world is, counted row by row; and the block that a cell shows. */
const cell_at = ({ column, row }: MapPlace): s16 => s16(s16(row * WORLD_COLUMNS) + irem16(s16(column + g.chart_column_shift), WORLD_COLUMNS));
const place_at = (cell: s16): MapPlace => ({
    column: irem16(s16(irem16(cell, WORLD_COLUMNS) - g.chart_column_shift + WORLD_COLUMNS), WORLD_COLUMNS),
    row: idiv16(cell, WORLD_COLUMNS),
});

/** Does the overview show where the fleet is? With option `charting_needs_cartography` at sea only if somebody can measure it. */
const is_fleet_shown = (): boolean => !opt.charting_needs_cartography || g.cur_port !== ID_NONE || can_measure_position();

/** Shows the overview: the picture of the whole world, with what the hero doesn't know covered, and a mark for his fleet if is_fleet_shown. @addr 0FC4:DAC9 */
export function chart_draw_overview(): void {
    pal_fade_to_black();
    covers_view();
    pic_draw_graph_record(0, 0, CHART_SCREEN);
    for (let row = 0; row < WORLD_ROWS; row++) {
        let column = s16(WORLD_COLUMNS - g.chart_column_shift);
        for (let i = 0; i < WORLD_COLUMNS; i++) {
            if (!is_known(column, row)) {
                const [x, y] = [s16(i * CELL + LEFT), s16(row * CELL + TOP)];
                gfx_fill_rect_planes(x, y, s16(x + CELL - 1), s16(y + CELL - 1), HIDDEN_COLOR);
            }
            column = irem16(s16(column + 1), WORLD_COLUMNS);
        }
    }
    if (is_fleet_shown()) {
        const x = s16(idiv16(s16(overview_x(g.hero_fleet.x) - 12), TILES_PER_PIXEL) + LEFT);
        const y = s16(idiv16(s16(g.hero_fleet.y - 12), TILES_PER_PIXEL) + TOP);
        for (let i = 0; i < CELL; i++) {
            gfx_xor_line(x, s16(y + i), s16(x + CELL - 1), s16(y + i), FLEET_COLOR);
        }
    }
    pal_fade_to(G.pal_chart);
}

/** What is around the map: the panels with the name of the port or the state of the fleet. */
function draw_screen_around(): void {
    if (g.cur_port !== ID_NONE) {
        pic_draw_graph_record(0, 0, TOWN_SCREEN);
        ui_refresh_panels();
        return;
    }
    pic_draw_graph_record(0, 0, SEA_SCREEN);
    sea_draw_year();
    sea_panel_draw_month();
    sea_draw_day();
    sea_draw_side_panel();
    sea_draw_dials();
}

/** The row of the overview where the frame begins: that of the fleet. The frame is two rows high, so in the last one half of it is outside of the world. Option `chart_far_south`. */
const first_row = (row: s16): s16 => (opt.chart_far_south ? Math.min(row, WORLD_ROWS - 2) as s16 : row);

/** The cell where the frame begins if the overview doesn't show the fleet and hasn't been open yet: with it the frame is in the middle. */
const MIDDLE: s16 = 22 * WORLD_COLUMNS + 44;
/** The first cell of the last row, where half of the frame is outside of the world. */
const LAST_ROW: s16 = 44 * WORLD_COLUMNS;

/** The cell of the overview where the frame begins: on the fleet; if is_fleet_shown says no, where it was last. */
function first_cell(): s16 {
    if (!is_fleet_shown()) {
        const last = chart_cursor.cell ?? MIDDLE;
        return last >= LAST_ROW ? s16(last - WORLD_COLUMNS) : last; // as with chart_far_south
    }
    return s16(s16(first_row(idiv16(s16(g.hero_fleet.y), BLOCK)) * WORLD_COLUMNS) + idiv16(overview_x(g.hero_fleet.x), BLOCK));
}

/**
 * Info > Chart: the player points at a place of the overview, and the map of that place is shown until he presses a key; until Esc. Nothing happens
 * where none of the four blocks is known. Option `map_scroll`: the arrows move the map, and then the frame is where it was last. Option `more_shortcuts`: M
 * closes all of it. Option `charting_needs_cartography`: the frame may begin where it was last (first_cell). With the fleet in the last row the map begins half outside of the world, and the original can hang; see option `chart_far_south`.
 * @addr 0FC4:DBD0
 */
export function chart_command(): void {
    const [part, arrow] = [g.map_part, g.helm_drawn];
    with_world_tiles((tiles) => {
        gfx_shrink_tiles_8x8(WORLD_TILES, tiles);
        chart_draw_overview();
        let start = first_cell();
        for (;;) {
            const cell = ui_map_cursor(LEFT, TOP, WORLD_COLUMNS, start, CELL, -CELL, WORLD_ROWS);
            chart_cursor.cell = g.menu_cursor; // also after Esc
            if (cell === -1) {
                break;
            }
            const place = place_at(cell);
            const { column, row } = place;
            const right = s16(column + 1); // on the right of column 89 the original looks at column 90, not at 0
            if (![row, s16(row + 1)].some((r) => is_known(column, r) || is_known(right, r))) {
                continue;
            }
            pal_fade_to_black();
            gfx_clear_screen();
            draw_screen_around();
            draw_map(column, row, tiles, Show.chart);
            pal_fade_to(G.pal_chart);
            start = cell_at(wait_or_scroll(place, WORLD, (next) => draw_map(next.column, next.row, tiles, Show.chart)));
            chart_cursor.cell = start;
            if (map_key.take()) {
                break;
            }
            pal_fade_to_black();
            chart_draw_overview();
            pal_fade_to(G.pal_chart);
        }
        map_key.take();
        pal_fade_to_black();
        restore_map(part);
        if (g.cur_port === ID_NONE) {
            pic_draw_graph_record(0, 0, SEA_SCREEN);
            sea_set_helm_pointer(NO_SPOKE);
            sea_set_helm_pointer(arrow);
        } else {
            pic_draw_graph_record(0, 0, TOWN_SCREEN);
            ui_refresh_panels();
            ui_helm_set_dir(NO_ARROW);
            ui_helm_set_dir(arrow);
        }
        show_view();
        kbd_flush();
    });
}

// ------------------------------------------------------------ treasure maps
/** The small tiles that a village consists of: upper left, upper right, lower left, lower right. */
const VILLAGE_TILES = 124;
/** The tile of the land below the cross. */
const LAND_TILE = 65;
const RED = 1; // the plane that the cross sets; it clears the others
const CROSS_COLOR = 2; // land has 8 to 15

/** Draws a cross into the tiles of a village. Its picture has only the upper half; the lower one is the same upside down. */
function draw_cross(tiles: u16): void {
    for (let right = 0; right < 2; right++) {
        for (let row = 0; row < ROWS; row++) {
            for (let plane = 0; plane < 4; plane++) {
                const land = ds.rd8(tiles + LAND_TILE * SMALL_TILE + 4 * row + plane);
                const put = (tile: number, cross: u8): void => {
                    ds.wr8(u16(tiles + (VILLAGE_TILES + tile) * SMALL_TILE + 4 * row + plane), u8(plane === RED ? land | cross : land & ~cross));
                };
                put(right, g.cross_tiles(8 * right + row));
                put(2 + right, g.cross_tiles(8 * right + 7 - row));
            }
        }
    }
    assets.markModified(ds.number, u16(tiles + VILLAGE_TILES * SMALL_TILE), 4 * SMALL_TILE);
}

/**
 * Using a treasure map shows the country around the treasure, with a cross at its place, until a key is pressed. All other villages there have a cross
 * as well (option `treasure_map_crosses`: not).
 * @addr 0FC4:DE4C
 */
export function item_use_treasure_map(item: ItemId): void {
    const part = g.map_part;
    with_world_tiles((tiles) => {
        pal_fade_to_black();
        covers_view();
        gfx_shrink_tiles_8x8(WORLD_TILES, tiles);
        draw_cross(tiles);
        const treasure = item_ptr(item).stat;
        const place = discovery_ptr(treasure);
        const [x, y] = [s16(place.x), s16(place.y)];
        let [column, row] = [idiv16(x, BLOCK), idiv16(y, BLOCK)];
        if (irem16(x, BLOCK) < HALF_BLOCK) {
            column = s16(column + WORLD_COLUMNS - 1);
        }
        if (irem16(y, BLOCK) < HALF_BLOCK && row !== 0) {
            row = s16(row - 1);
        }
        draw_map(column, row, tiles, Show.treasure, treasure);
        pal_fade_to(G.pal_chart);
        ui_wait_key_no_caret();
        restore_map(part);
        pal_fade_to_black();
        show_view();
        kbd_flush();
    });
}

// ------------------------------------------------------------ the map of the town
const NAMES = 58; // entry in MENU.DAT
const BUILDINGS = 12, MARKET = 0, RESIDENCE = 7;
const LAST_BLOCK = 3; // a town has 4 x 4 blocks
/** An arrow moves this map by half a block, which is a quarter of a screen. */
const TOWN = { columns: 8, rows: 8, shown: 4, around: false } as const;
const FRAME_COLOR = 4;
/** The map on the screen, in columns and pixels. */
const MAP = { left: 12, right: 60, top: 8, bottom: 392 } as const;

/** The first of the two blocks in this direction that have the hero, at tile `place`, in their middle. */
function first_block(place: s16): s16 {
    const block = idiv16(place, BLOCK);
    const near_first = irem16(place, BLOCK) < HALF_BLOCK && block !== 0;
    return near_first || block === LAST_BLOCK ? s16(block - 1) : block;
}

/** Writes the names of the buildings on the map that begins at this tile. The residence has none. */
function write_names(left_tile: s16, top_tile: s16): void {
    withBuffer(2 * BUILDINGS + 0x100, (names) => {
        menu_load(NAMES, names, u16(names + 2 * BUILDINGS));
        for (let building = 0; building < BUILDINGS; building++) {
            if (building === RESIDENCE) {
                continue;
            }
            const name = ds.rd16(names + 2 * building);
            const width = text_columns(name);
            const door = g.building_entrances.e(building);
            const x_col = s16(door.x - shr16(width, 1) - left_tile + (building === MARKET ? 10 : 13));
            const y = s16(shl16(door.y - top_tile - 1, 3));
            if (x_col < MAP.left || s16(x_col + width) >= MAP.right || y < MAP.top || y >= MAP.bottom - 16) {
                continue;
            }
            text_set_pos(x_col, y);
            text_puts(name);
            const [left, right] = [s16(shl16(x_col, 3)), s16(shl16(x_col + width, 3))];
            gfx_draw_rect(s16(left - 2), s16(y - 2), s16(right + 1), s16(y + 17), FRAME_COLOR);
            gfx_draw_rect(s16(left - 1), s16(y - 1), right, s16(y + 16), FRAME_COLOR);
        }
    });
}

/**
 * Info > Port Map: the town around the hero with the names of the buildings, in daylight, until a key is pressed. Option `map_scroll`: the arrows move it.
 * Option `more_shortcuts`: after M the chart comes next.
 * @addr 0FC4:E08F
 */
export function port_map_view(): void {
    pal_fade_to_black();
    withBuffer(TOWN_TILES * SMALL_TILE, (tiles) => {
        gfx_shrink_tiles_8x8(TOWN_TILES, tiles);
        const draw = ({ column, row }: MapPlace): void => {
            const [left, top] = [s16(column * HALF_BLOCK), s16(row * HALF_BLOCK)];
            draw_town(left, top, tiles);
            gfx_set_clip_rect(8 * MAP.left, MAP.top, 8 * MAP.right - 1, MAP.bottom - 1);
            text_puts(G.str_port_map_colors);
            write_names(left, top);
            text_puts(G.str_port_map_end);
        };
        const around_hero = { column: s16(2 * first_block(s16(g.town_player_x + g.town_view_x))), row: s16(2 * first_block(s16(g.town_view_y + g.town_player_y))) };
        draw(around_hero);
        pal_fade_to(palette(DAY));
        wait_or_scroll(around_hero, TOWN, draw);
    });
    gfx_set_clip_rect(0, 0, SCREEN_W - 1, GAME_H - 1);
    pal_fade_to_black();
    if (map_key.take() && g.chart_cells_known !== 0) {
        chart_command();
        return;
    }
    show_view();
}
