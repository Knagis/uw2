// The dialog that moves cargo between ships: a window with what is on a ship, and one with what is left over ("Remaining Cargo"). The player
// chooses a row and says how much of it should be on board. Transfer Cargo uses it, the Shipyard when a ship is sold, and a battle after it.
import { G, g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { CARGO_PLACES, GOODS_COUNT, ID_NONE } from "../../gen/limits.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { uint_min } from "../../kl/math.ts";
import { text_columns, text_puts, text_set_pos, text_set_x } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, s16, s32, u16, u8 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";
import { ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { set_hit_rect, ui_yes_no } from "../ui/menu.ts";
import { ask_number, starting_with } from "../ui/number_pad.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { choose_from_table, cmd_open_bottom_window, cmd_set_fleet_table_hotspots, fleet_draw_crew_list } from "./crew_table.ts";
import { ship_slot_total_load } from "./ships.ts";

/** Rows in either window: four kinds of supplies and five places for goods. */
export const CARGO_ROWS = 9;
/** What is in a row: goods by their ID, or one of these. ID_NONE: the row is empty. */
export const Kind = { water: 0x80, food: 0x81, lumber: 0x82, shot: 0x83 } as const;
const SUPPLIES = 0x80; // bit of Kind

const REMAINING_CARGO = 748; // message

const WHITE = 7;
const ROW_H = 16;
const FIRST_ROW = 112;
/** The amount stands this many columns behind the beginning of the name. */
const AMOUNT = 14;
/** Where the rows begin, in columns, in the window of the ship and in that of the remaining cargo. */
const SHIP_ROWS = 24, REMAINING_ROWS = 57;

/** The rows of one of the windows: two arrays in the caller's memory, `kinds` with a byte and `amounts` with a word for each. */
export class CargoRows {
    readonly #kinds: u16;
    readonly #amounts: u16;

    public constructor(kinds: u16, amounts: u16) {
        this.#kinds = kinds;
        this.#amounts = amounts;
    }
    public kind(row: number): u8 {
        return ds.rd8(this.#kinds + row);
    }
    public amount(row: number): u16 {
        return ds.rd16(this.#amounts + 2 * row);
    }
    public set_kind(row: number, kind: u8): void {
        ds.wr8(this.#kinds + row, kind);
    }
    public set_amount(row: number, amount: u16): void {
        ds.wr16(this.#amounts + 2 * row, amount);
    }
    public set(row: number, kind: u8, amount: u16): void {
        this.set_kind(row, kind);
        this.set_amount(row, amount);
    }
    public clear(): void {
        for (let row = 0; row < CARGO_ROWS; row++) {
            this.set(row, ID_NONE, 0);
        }
    }
}

const row_y = (row: number): s16 => s16(FIRST_ROW + row * ROW_H);

/** Empties the rows of a window; the next texts go there. */
function clear_window(x_col: u16): void {
    gfx_fill_rect(x_col, FIRST_ROW, 18, CARGO_ROWS * ROW_H, WHITE);
    g.text_left = x_col;
    g.text_right = u16(x_col + 18);
}

function write_row(row: number, kind: u8, fmt: u16, amount: u16): void {
    text_set_pos(s16(g.text_left), row_y(row));
    text_puts(kind & SUPPLIES ? g.supply_names(u16(kind & 0x7F)) : g.goods_names(kind));
    text_set_x(s16(g.text_left + AMOUNT));
    text_printf(fmt, amount);
}

/** Opens a window for cargo: that of a ship at 22, 64, that of the remaining cargo at 55, 64. x counts columns. @addr 1E5F:0FAE */
export function fleet_cargo_area_open(x_col: u16, y: u16): void {
    ui_window_open(x_col, y, 22, 208, 1);
}

/** Closes the gaps between the rows of the remaining cargo and writes them into their window. For the arrays see CargoRows. @addr 1E5F:0FC9 */
export function shipyard_list_unloaded_cargo(amounts: u16, kinds: u16): void {
    clear_window(REMAINING_ROWS);
    text_set_pos(REMAINING_ROWS + 1, 80);
    text_print_message(REMAINING_CARGO);
    const rows = new CargoRows(kinds, amounts);
    const before = Array.from({ length: CARGO_ROWS }, (_, row) => [rows.kind(row), rows.amount(row)] as const);
    rows.clear();
    let row: u8 = 0;
    for (const [kind, amount] of before) {
        if (kind !== ID_NONE) {
            write_row(row, kind, G.fmt_left_amount, amount);
            rows.set(row, kind, amount);
            row++;
        }
    }
}

/**
 * Fills the rows with the cargo of a ship and writes them into its window. Returns how many there are: water, food, lumber and shot are always
 * there. Water and food are in whole barrels; the tenths are lost if shipyard_put_ship_cargo puts them back.
 * @addr 1E5F:10C9
 */
export function shipyard_get_ship_cargo(slot: ShipSlotId, amounts: u16, kinds: u16): s16 {
    clear_window(SHIP_ROWS);
    const rows = new CargoRows(kinds, amounts);
    rows.clear();
    const supply = supply_ptr(slot);
    const name = u16(ship_ptr(ship_slot_ptr(slot).ship).name);
    text_set_pos(s16(SHIP_ROWS + 8 - idiv16(s16(text_columns(name)), 2)), 80);
    text_printf(G.fmt_cargo_ship, name);

    const supplies: readonly (readonly [u8, u16, u16])[] = [
        [Kind.water, G.fmt_cargo_water, u16(idiv16(s16(supply.water), 10))],
        [Kind.food, G.fmt_cargo_food, u16(idiv16(s16(supply.food), 10))],
        [Kind.lumber, G.fmt_cargo_lumber, supply.lumber],
        [Kind.shot, G.fmt_cargo_shot, supply.shot],
    ];
    let row: u8 = 0;
    for (const [kind, fmt, amount] of supplies) {
        write_row(row, kind, fmt, amount);
        rows.set(row++, kind, amount);
    }
    for (let i = 0; i < CARGO_PLACES; i++) {
        const goods = supply.cargo_goods(i);
        if (goods !== ID_NONE) {
            write_row(row, goods, G.fmt_cargo_goods, supply.cargo_qty(i));
            rows.set(row++, goods, supply.cargo_qty(i));
        }
    }
    return row;
}

/** Puts the rows back into the ship, and works out its load. @addr 1E5F:1304 */
export function shipyard_put_ship_cargo(slot: ShipSlotId, amounts: u16, kinds: u16): void {
    const supply = supply_ptr(slot);
    const rows = new CargoRows(kinds, amounts);
    const put_goods = (place: u16, goods: u8, amount: u16): void => {
        supply.set_cargo_goods(place, goods);
        supply.set_cargo_qty(place, amount);
    };
    for (let i = 0; i < CARGO_PLACES; i++) {
        put_goods(i, ID_NONE, 0);
    }
    let place: u8 = 0;
    for (let row = 0; row < CARGO_ROWS; row++) {
        const [kind, amount] = [rows.kind(row), rows.amount(row)];
        switch (kind) {
            case Kind.water:
                supply.water = u16(amount * 10);
                break;
            case Kind.food:
                supply.food = u16(amount * 10);
                break;
            case Kind.lumber:
                supply.lumber = amount;
                break;
            case Kind.shot:
                supply.shot = amount;
                break;
            default:
                if (kind < GOODS_COUNT) {
                    put_goods(place++, kind, amount);
                } else {
                    put_goods(place++, ID_NONE, 0);
                }
        }
    }
    supply.load = u16(ship_slot_total_load(slot));
}

/** The player chooses one of `rows` rows of a window. `x`: where they begin, in pixels; x, y, w, h of `window` as well. */
function choose_row(rows: u8, x: s16, window: readonly [x: s16, y: s16, w: number, h: number]): u8 {
    for (let row = 0; row < rows; row++) {
        set_hit_rect(row, x, row_y(row), 144, ROW_H);
    }
    set_hit_rect(rows, ...window);
    return ui_grid_picker(rows, 1, Grid.cancellable);
}

const NO_ROW: u8 = 0xFF;

/** Number of the first row of this kind, or NO_ROW. */
function find_row(rows: CargoRows, kind: u8): u8 {
    for (let row = 0; row < CARGO_ROWS; row++) {
        if (rows.kind(row) === kind) {
            return row;
        }
    }
    return NO_ROW;
}

/**
 * An empty row of a ship gets something of the remaining cargo, with an amount of 0 for now. Returns the row: another one if the ship has some of
 * that already. NO_ROW: there is nothing left over, or the player doesn't want it.
 */
function fill_empty_row(row: u8, ship: CargoRows, remaining: CargoRows): u8 {
    const count = Math.min(find_row(remaining, ID_NONE), CARGO_ROWS) as u8;
    if (count === 0) {
        return NO_ROW;
    }
    const chosen = choose_row(count, 456, [440, 106, 176, 208]);
    if (chosen === CANCELLED) {
        return NO_ROW;
    }
    const kind = remaining.kind(chosen);
    ship.set_amount(row, 0);
    const same = find_row(ship, kind);
    if (same !== NO_ROW) {
        return same;
    }
    ship.set_kind(row, kind);
    return row;
}

/**
 * The player has chosen a row of a ship's cargo. How much of it should be on board? No more than there is, here and in the remaining cargo, and
 * than there is room for. What isn't needed goes to the remaining cargo. Option `pad_present_amount`: the number pad begins with what is on board.
 * @addr 1E5F:13F0
 */
export function shipyard_load_cargo_row(slot: ShipSlotId, row: u8, kinds: u16, left_amounts: u16, left_kinds: u16, amounts: u16): void {
    const [ship, remaining] = [new CargoRows(kinds, amounts), new CargoRows(left_kinds, left_amounts)];
    let used: u16 = 0;
    for (let i = 0; i < CARGO_ROWS; i++) {
        used = ship.kind(i) === ID_NONE ? used : u16(used + ship.amount(i));
    }
    const chosen = ship.kind(row) === ID_NONE ? fill_empty_row(row, ship, remaining) : row;
    if (chosen === NO_ROW) {
        return;
    }
    const kind = ship.kind(chosen);
    const on_board = ship.amount(chosen);
    const there = find_row(remaining, kind);
    const place = there === NO_ROW ? find_row(remaining, ID_NONE) : there;
    if (place === NO_ROW) {
        return;
    }
    const all = there === NO_ROW ? on_board : u16(on_board + remaining.amount(there));
    const room = u16(on_board + ship_ptr(ship_slot_ptr(slot).ship).max_cargo - used);
    const most = s32(s16(uint_min(room, all)));
    const amount = u16(starting_with(opt.pad_present_amount ? s32(s16(on_board)) : undefined, () => ask_number(0, most)) ?? on_board);
    ship.set_amount(chosen, amount);
    remaining.set(place, kind, u16(all - amount));
    if (amount === 0 && (kind & SUPPLIES) === 0) {
        ship.set_kind(chosen, ID_NONE);
    }
    if (remaining.amount(place) === 0) {
        remaining.set_kind(place, ID_NONE);
    }
}

/**
 * The window with the cargo of a ship, until the player presses Esc. The last two arrays are the remaining cargo; the first two are only used in
 * here. For the arrays see CargoRows.
 * @addr 1E5F:1639
 */
export function fleet_ship_cargo_window(slot: ShipSlotId, amounts: u16, kinds: u16, left_amounts: u16, left_kinds: u16): void {
    fleet_cargo_area_open(22, 64);
    for (;;) {
        const rows = u8(shipyard_get_ship_cargo(slot, amounts, kinds));
        const row = choose_row(rows < CARGO_ROWS ? u8(rows + 1) : rows, 192, [176, 64, 176, 208]); // and an empty one
        if (row === CANCELLED) {
            break;
        }
        shipyard_load_cargo_row(slot, row, kinds, left_amounts, left_kinds, amounts);
        shipyard_put_ship_cargo(slot, amounts, kinds);
        shipyard_list_unloaded_cargo(left_amounts, left_kinds);
    }
    ui_window_close();
}

/** Runs `body` with memory for the two arrays of CargoRows. What is in them isn't cleared. */
export function with_cargo_rows<T>(body: (amounts: u16, kinds: u16) => T): T {
    return withBuffer(2 * CARGO_ROWS, (amounts: u16) => withBuffer(CARGO_ROWS, (kinds: u16) => body(amounts, kinds)));
}

/** Questions when the player has finished: is it all right that something is left over, and that nothing is. */
const CARGO_LEFT_ON_SHIP = 211, CARGO_LEFT = 1373, ALL_SHARED_OUT = 219;

/**
 * The player shares out the remaining cargo among the ships of the fleet, whose table (fleet_draw_crew_list) is on the screen already: he chooses a
 * ship and gets the window with its cargo. Esc ends it; if he says NO to the question then, he can go on. `other_question`: 0 after
 * a trade-in, 1 after a battle and for Transfer Cargo: only the question is another one. For the arrays see CargoRows.
 * @addr 1E5F:17C2
 */
export function ship_redistribute_leftover_2(left_amounts: u16, other_question: s16, left_kinds: u16): void {
    fleet_cargo_area_open(55, 64);
    shipyard_list_unloaded_cargo(left_amounts, left_kinds);
    const left = new CargoRows(left_kinds, left_amounts);
    for (;;) {
        cmd_set_fleet_table_hotspots();
        const slot = choose_from_table();
        if (slot !== undefined) {
            with_cargo_rows((amounts, kinds) => fleet_ship_cargo_window(slot, amounts, kinds, left_amounts, left_kinds));
            fleet_draw_crew_list();
            continue;
        }
        let amount: u16 = 0;
        for (let i = 0; i < CARGO_ROWS; i++) {
            amount = u16(amount + left.amount(i));
        }
        cmd_open_bottom_window();
        text_print_message(amount === 0 ? ALL_SHARED_OUT : other_question === 0 ? CARGO_LEFT_ON_SHIP : CARGO_LEFT);
        const done = ui_yes_no() !== 0;
        ui_window_close();
        if (done) {
            break;
        }
    }
    ui_window_close();
}
