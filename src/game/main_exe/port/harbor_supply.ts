// Harbor > Supply: a table with the supplies of every ship. The player chooses a number and says how much more of it should be loaded, or with the
// switch on "Unload" how much is thrown away (port.md section 6).
import { G, g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { idiv16, imul16, s16, s32, u16, u32, u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { text_print_message } from "../core/messages.ts";
import { ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { set_hit_rect } from "../ui/menu.ts";
import { ask_number } from "../ui/number_pad.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { dialog_vendor_say } from "../ui/talk.ts";
import { ui_draw_frame, ui_save_background, ui_window_close, ui_window_no_save } from "../ui/window.ts";
import { building_draw_screen } from "./building.ts";
import { fleet_count_active_ships, ship_cargo_used, ship_name } from "./ships.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import { Building } from "./town.ts";

/** The columns of the table. */
const What = { water: 0, food: 1, lumber: 2, shot: 3 } as const;
const COLUMNS = 4;
const COLUMN_NAMES = ["Water", "Food", "Lumber", "Shot"];
/** The switch Load / Unload is a row of the picker: the same place four times, so that the cursor gets there from every column. */
const SWITCH = COLUMNS;

const NO_GOLD = 28; // messages
const HOW_MUCH = 62; // of water; then the other three
const GREETING = 56;

const ROW_H = 24;
const row_y = (row: s16): s16 => s16((row + 3) * ROW_H);

/** What a barrel or a plank costs here. Water is free. Shot follows the price of food, not that of weapons. */
function unit_price(what: u8): s32 {
    const price = (base: u8, goods: u8): s32 => s32(idiv16(s16((g.cur_port_economy.price_index(goods) + 50) * base), 100));
    switch (what) {
        case What.food:
            return price(20, 2);
        case What.lumber:
            return price(90, 9);
        case What.shot:
            return price(120, 2);
        default:
            return 0;
    }
}

/** Puts some more on board, or less with a negative number. Water and food are counted in tenths of a barrel. */
function add_supplies(slot: ShipSlotId, what: u8, amount: s16): void {
    const supply = supply_ptr(slot);
    switch (what) {
        case What.water:
            supply.water = u16(supply.water + s16(amount * 10));
            break;
        case What.food:
            supply.food = u16(supply.food + s16(amount * 10));
            break;
        case What.lumber:
            supply.lumber = u16(supply.lumber + amount);
            break;
        case What.shot:
            supply.shot = u16(supply.shot + amount);
            break;
    }
}

/** The harbor sells water, food, lumber or shot (0 to 3) for a ship: as much as there is room and gold for. @addr 1E5F:9C2D */
export function harbor_supply_load(slot: ShipSlotId, what: u8): void {
    const room = s32(s16(ship_ptr(ship_slot_ptr(slot).ship).max_cargo - ship_cargo_used(slot)));
    ui_save_background(17, 292, 39, 100);
    ui_window_no_save(17, 292, 39, 92);
    const price = unit_price(what);
    let most = room;
    if (what === What.water) {
        text_print_message(HOW_MUCH, room);
    } else {
        const affordable = ldiv(g.gold, price);
        if (affordable === 0) {
            text_print_message(NO_GOLD);
            ui_wait_key_caret();
            ui_window_close();
            return;
        }
        most = Math.min(affordable, room) as s32;
        text_print_message(u16(HOW_MUCH + what), price, most);
    }
    const amount = ask_number(0, most);
    if (amount !== undefined) {
        add_supplies(slot, what, s16(amount));
        g.gold = u32(g.gold - lmul(price, amount));
    }
    ui_window_close();
}

/** What is on board, in barrels or planks. */
function supplies(slot: ShipSlotId, what: u8): s16 {
    const supply = supply_ptr(slot);
    switch (what) {
        case What.water:
            return idiv16(s16(supply.water), 10);
        case What.food:
            return idiv16(s16(supply.food), 10);
        case What.lumber:
            return s16(supply.lumber);
        case What.shot:
            return s16(supply.shot);
        default:
            return 0;
    }
}

/** Throws some of a ship's water, food, lumber or shot (0 to 3) away. @addr 1E5F:9E16 */
export function harbor_supply_unload(slot: ShipSlotId, what: u8): void {
    ui_save_background(21, 328, 30, 64);
    ui_window_no_save(21, 328, 30, 56);
    const most = s32(supplies(slot, what));
    text_print_message(1392, what === What.lumber ? G.str_planks : G.str_barrels, most);
    const amount = ask_number(0, most);
    if (amount !== undefined) {
        add_supplies(slot, what, s16(-amount));
    }
    ui_window_close();
}

/** Writes the supplies of every ship into the table, and says where the numbers and the switch are, for a picker with four columns. @addr 1E5F:9F18 */
export function harbor_supply_draw_row(): void {
    const ships = s16(fleet_count_active_ships());
    text_puts(G.str_supply_table_colors);
    for (let row: s16 = 0; row < ships; row++) {
        const slot = u8(g.list_result(u16(row)));
        const supply = supply_ptr(slot);
        text_set_pos(16, row_y(row));
        text_print_message(1393, ship_ptr(ship_slot_ptr(slot).ship).name, supplies(slot, What.water), supplies(slot, What.food), supply.lumber, supply.shot);
        for (let column: u8 = 0; column < COLUMNS; column++) {
            set_hit_rect(u16(u16(row * COLUMNS) + column), s16(264 + 40 * column), row_y(row), 32, 16);
        }
    }
    const numbers = s16(ships * COLUMNS);
    for (let i: u8 = 0; i < SWITCH; i++) {
        set_hit_rect(u16(numbers + i), 128, 48, 64, 16);
    }
    g.menu_count = s16(numbers + SWITCH);
    set_hit_rect(g.menu_count, 104, 32, 368, u16(ships * ROW_H));
}

/** Names for the numbers in the table, and the switch. */
function item_names(): string[] {
    const names: string[] = [];
    const ships = s16(idiv16(g.menu_count, COLUMNS) - 1);
    for (let row: s16 = 0; row < ships; row++) {
        const ship = ship_name(u8(g.list_result(u16(row))));
        names.push(...COLUMN_NAMES.map((name) => `${ship}: ${name}`));
    }
    return [...names, ...Array.from({ length: SWITCH }, () => "Load / Unload")];
}

/** Harbor > Supply. Always returns 0: the hero is still here. @addr 1E5F:A04F */
export function harbor_cmd_supply(): s16 {
    const ships = fleet_count_active_ships();
    if (ships === 0) {
        return 0;
    }
    ui_draw_frame(13, 32, 46, u16((ships + 2) * ROW_H), 0);
    text_set_pos(16, 48);
    text_puts(G.str_supply_switch_color);
    text_puts(G.str_supply_load);
    text_puts(G.str_supply_text_color);
    text_set_pos(32, 48);
    text_print_message(1394);
    g.menu_cursor = 0;
    let unloading = false;
    for (;;) {
        harbor_supply_draw_row();
        const item = itemLabels.during({ names: item_names() }, () => ui_grid_picker(u8(g.menu_count), COLUMNS, Grid.cancellable));
        if (item === CANCELLED) {
            break;
        }
        if (item < u8(g.menu_count - SWITCH)) {
            const slot = u8(g.list_result(item >> 2));
            (unloading ? harbor_supply_unload : harbor_supply_load)(slot, item & 3);
            ui_refresh_panels();
        } else {
            text_set_pos(16, 48);
            text_puts(G.str_supply_switch_color_2);
            unloading = !unloading;
            text_puts(unloading ? G.str_supply_unload : G.str_supply_load);
            text_puts(G.str_supply_text_color_2);
        }
    }
    building_draw_screen(Building.harbor);
    dialog_vendor_say(GREETING);
    return 0;
}
