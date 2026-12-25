// The table of the ships in the fleet, for choosing one: who does what on board, load and speed (sea.md section 4, JohanLi's fleet-info.md). The
// Fleet and Crew menus use it, the dialogs for cargo, and the Shipyard.
import { G, g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { PORT_DOCK_FLAG, SLOT_DOCK_FIRST } from "../../gen/limits.ts";
import { text_puts, text_set_pos, text_set_x } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { idiv16, imul16, s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { uldiv } from "../../x86/longmath.ts";
import { fill_list } from "../core/lists.ts";
import { ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { set_hit_rect } from "../ui/menu.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { text_printf_red } from "../ui/red_value.ts";
import { ui_draw_frame, ui_window_open } from "../ui/window.ts";
import { sailors_at_work } from "./crew_split.ts";
import { fleet_count_active_ships, helm_in_red, is_ship, lookouts_in_red, ship_nominal_speed, ship_total_load } from "./ships.ts";

const ROW_H = 24;
/** The table in pixels. */
const TABLE = { x: 104, y: 32, w: 344 } as const;
const row_y = (row: u8): s16 => s16(72 + u16(row * ROW_H));
/** 0, 1, 2 ... */
const rows_up_to = (count: u16): u8[] => Array.from({ length: count }, (_, n) => u8(n));
/** There is room for the first line and at the bottom. */
const table_height = (rows: u8): u16 => u16(u16(rows * ROW_H) + 2 * ROW_H);

const BACKGROUND_AFTER_MENU = 15;

function write_row(slot: ShipSlotId, y: s16): void {
    const [place, supply] = [ship_slot_ptr(slot), supply_ptr(slot)];
    const ship = ship_ptr(place.ship);
    text_set_pos(15, y);
    text_printf(G.fmt_crew_list_ship, ship.name);
    text_set_x(27);
    if (supply.captain & PORT_DOCK_FLAG) { // ID_NONE: the player has just scrapped it in this table
        text_puts(G.str_crew_list_scrapped);
        return;
    }
    const { helm, lookout, combat } = sailors_at_work(place.sailors, supply);
    const load = u16(uldiv(imul16(ship_total_load(slot), 100), s16(ship_type_ptr(ship.type).capacity)));
    const speed = idiv16(s16(ship_nominal_speed(slot) + 1), 2);
    text_printf_red([helm_in_red(slot), lookouts_in_red(lookout)], G.fmt_crew_list_row, helm, lookout, combat, load, speed);
}

/**
 * Draws the table: a row for each ship in the fleet, with the sailors at the helm, on lookout and for combat, its load and its speed. Option `helm_shown_red`: too few at the
 * helm in red; `lookouts_shown_red`: more than 12 on lookout in red.
 * @addr 1E5F:0006
 */
export function fleet_draw_crew_list(): void {
    const ships: ShipSlotId[] = [];
    for (let slot = 0; slot < SLOT_DOCK_FIRST; slot++) {
        if (is_ship(ship_slot_ptr(slot))) {
            ships.push(slot);
        }
    }
    ui_draw_frame(13, TABLE.y, 43, table_height(u8(ships.length)), 1);
    text_set_pos(26, 48);
    text_printf(G.str_crew_list_title);
    let row: u8 = 0;
    for (const slot of ships) {
        write_row(slot, row_y(row++));
    }
}

/** These rows of the table are the items of the next picker, and around them is the table. */
function set_hotspots(rows: readonly u8[]): void {
    const count = u8(rows.length);
    g.menu_count = count;
    rows.forEach((row, n) => set_hit_rect(n, 120, row_y(row), 304, 16));
    set_hit_rect(count, TABLE.x, TABLE.y, TABLE.w, table_height(count));
}

/**
 * Says where the rows of fleet_draw_crew_list are, for `ui_grid_picker(g.menu_count, 1, Grid.cancellable)`. The ship that the player chooses is
 * g.list_result(row); see choose_from_table.
 * @addr 1E5F:0299
 */
export function cmd_set_fleet_table_hotspots(): void {
    set_hotspots(rows_up_to(fleet_count_active_ships()));
    g.con_bg = BACKGROUND_AFTER_MENU;
}

/** Like cmd_set_fleet_table_hotspots, but ships that have just been scrapped can't be chosen. @addr 1E5F:0DFD */
export function cmd_list_unscrapped_ships(): void {
    const left = rows_up_to(fleet_count_active_ships()).map((row) => [row, u8(g.list_result(row))] as const)
        .filter(([, slot]) => (supply_ptr(slot).captain & PORT_DOCK_FLAG) === 0);
    fill_list(left.map(([, slot]) => slot));
    set_hotspots(left.map(([row]) => row));
}

/** The player chooses a row of the table, after one of the functions above. Undefined: Esc. */
export function choose_from_table(): ShipSlotId | undefined {
    const row = ui_grid_picker(u8(g.menu_count), 1, Grid.cancellable);
    return row === CANCELLED ? undefined : u8(g.list_result(row));
}

/** The window below the table, for a question and YES / NO. @addr 1E5F:0799 */
export function cmd_open_bottom_window(): void {
    ui_window_open(30, 288, 28, 104, 1);
}
