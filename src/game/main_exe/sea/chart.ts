// The chart of the world and the view at sea (sea.md).
import { g } from "../../gen/globals.ts";
import { NavNode } from "../../gen/types.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, s16, u16, u8, udiv16 } from "../../x86/int.ts";

/** The world map is 2160 x 1080 tiles, in three parts from west to east. The view never crosses from one part into another. */
const PART_WIDTH = 720;
const MAP_HEIGHT = 1080;
const VIEW = 24;
const CENTRE = 11; // where the fleet is in the view

const CHART_ROWS = 45;
const CHART_ROW_BYTES = 12;
const CELL = 24; // tiles

/** One bit for each number, the highest first. */
const bit = (n: u16): u8 => u8(0x80 >> (n & 7));

/** Puts the hero's fleet in the middle of the view at sea, or as near as the edges of the map part allow. @addr 0FC4:67F8 */
export function sea_view_recentre(): void {
    const [x, y] = [s16(g.hero_fleet.x), s16(g.hero_fleet.y)];
    const part = s16(idiv16(x, PART_WIDTH) * PART_WIDTH);
    g.view_x = u16(between(part, s16(x - CENTRE), s16(part + PART_WIDTH - VIEW)));
    g.view_y = u16(between(0, s16(y - CENTRE), MAP_HEIGHT - VIEW));
}

const between = (low: s16, value: s16, high: s16): s16 => (value < low ? low : value > high ? high : value);

/**
 * A new game starts with an empty chart on which only Europe and the Mediterranean are known. The number of known cells isn't set to 0
 * first, but it is 0 then anyway. @addr 0FC4:66CA
 */
export function chart_init_new_game(): void {
    for (let row = 0; row < CHART_ROWS; row++) {
        for (let byte = 0; byte < CHART_ROW_BYTES; byte++) {
            g.set_explored_grid(row, byte, 0);
        }
    }
    for (let row = 8; row <= 17; row++) {
        for (let column = 4; column <= 16; column++) {
            g.set_explored_grid(row, column >> 3, g.explored_grid(row, column >> 3) | bit(column));
            g.chart_cells_known = u16(g.chart_cells_known + 1);
        }
    }
    nav_mark_charted_nodes();
}

/** Marks the navigation points on charted cells: Auto Sail may use them. @addr 1E5F:4C4E */
export function nav_mark_charted_nodes(): void {
    nav_mark_nodes((column, row) => (g.explored_grid(row, column >> 3) & bit(column)) !== 0);
}

/** Marks the navigation points in these cells of the chart. */
export function nav_mark_nodes(is_there: (column: u16, row: u16) => boolean): void {
    const seg = mem_get_seg(g.nav_graph_handle);
    for (let node = 0; node < s16(g.nav_node_count); node++) {
        const at = u16(node * NavNode.size);
        const column = udiv16(ram.rd16(seg, at) & 0x7FFF, CELL);
        const row = u16(idiv16(s16(ram.rd16(seg, at + 2)), CELL));
        if (is_there(column, row)) {
            g.set_nav_charted_bits(node >> 3, g.nav_charted_bits(node >> 3) | bit(node));
        }
    }
}

/** Auto Sail may use a navigation point if bit 15 of its x is set: sets it for the points on charted cells. */
export function nav_show_charted_nodes(): void {
    const seg = mem_get_seg(g.nav_graph_handle);
    for (let node = 0; node < s16(g.nav_node_count); node++) {
        if (g.nav_charted_bits(node >> 3) & bit(node)) {
            const at = u16(u16(node * NavNode.size) + 1);
            ram.wr8(seg, at, ram.rd8(seg, at) | 0x80);
        }
    }
}

/**
 * Where the frame was last on the overview of the world, for option `charting_needs_cartography`: there it begins when the map doesn't show where the fleet is. Another game, new or
 * loaded, forgets it.
 */
class ChartCursor {
    #cell: s16 | undefined;

    /** The cell of the overview, counted row by row; undefined: the map wasn't open yet. */
    public get cell(): s16 | undefined {
        return this.#cell;
    }
    public set cell(cell: s16 | undefined) {
        this.#cell = cell;
    }

    public save(): { readonly cell?: s16 } {
        return this.#cell === undefined ? {} : { cell: this.#cell };
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: { readonly cell?: s16 } | undefined): void {
        this.#cell = state?.cell;
    }
}

export const chart_cursor = new ChartCursor();
