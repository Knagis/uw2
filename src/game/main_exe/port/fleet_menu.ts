// The menu of the first command button, F1: Fleet. Information about the ships, their order in the fleet, scrapping, and what they carry (JohanLi's
// fleet-info.md).
import { G, g } from "../../gen/globals.ts";
import type { GoodsId, PersonId, PortId, ShipSlotId } from "../../gen/ids.ts";
import { CARGO_PLACES, FLEET_SHIPS, ID_NONE, LIST_GOODS_NUMBERS, MATES_MOST, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { mem_fill } from "../../kl/str.ts";
import { pal_fade_to_black, pal_fade_to_target, pal_set_target } from "../../kl/pal/fade.ts";
import { text_puts, text_set_pos, text_set_y } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s16, s32, u16, u8 } from "../../x86/int.ts";
import { Post } from "../core/crew.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { menu_load, text_print_message } from "../core/messages.ts";
import { type OurText, text_print_ours } from "../core/our_texts.ts";
import { person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { sea_enter } from "../sea/enter.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List, ListFlag, NOTHING_CHOSEN, ui_list_window } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ui_person_say } from "../ui/talk.ts";
import { ui_open_window, ui_window_close, ui_window_open } from "../ui/window.ts";
import { building_draw_background } from "./building.ts";
import { CARGO_ROWS, ship_redistribute_leftover_2, with_cargo_rows } from "./cargo_dialog.ts";
import { choose_from_table, cmd_list_unscrapped_ships, fleet_draw_crew_list } from "./crew_table.ts";
import { fleet_show_formation } from "./fleet_view.ts";
import { CARD_COLUMN, fleet_pick_ship, fleet_ship_info_card } from "./info_cards.ts";
import { price_paid_in } from "./market_prices.ts";
import { cmd_redraw_map_fadein, redraw_whole_view, ui_menu_place_at_tabs, with_crew_list } from "./panel_menus.ts";
import { best_ports_for, VISITED } from "./port_advice.ts";
import { fleet_count_active_ships, is_ship, SHIP, ship_compact_slots, ship_name, ship_remove, ship_swap_slots } from "./ships.ts";
import { town_enter } from "./walk.ts";

const ONE_SHIP = 217, IS_THIS_OK = 219; // messages

// ------------------------------------------------------------ Fleet Info, Ship Info
/** Fleet Info. Returns 1 if it was shown: then the caller has to draw everything again. 0: there are no ships. @addr 0FC4:D78C */
export function fleet_info_cmd(): s16 {
    const { fleet } = person_ptr(g.hero_id);
    if (fleet_count_active_ships() === 0) {
        return 0;
    }
    mouse_hide();
    fleet_show_formation(fleet);
    mouse_show();
    return 1;
}

/** Ship Info: the card of each ship that the player chooses, until Esc. The caller draws the view again. @addr 0FC4:D7B6 */
export function fleet_ship_info_cmd(): void {
    pal_set_target(G.info_palette);
    building_draw_background(1);
    pal_fade_to_target();
    for (let slot; (slot = fleet_pick_ship()) !== ID_NONE; ) {
        fleet_ship_info_card(slot, CARD_COLUMN);
    }
}

// ------------------------------------------------------------ Cargo Info, Log of Goods
const SHIP_NAME = 884, GOODS = 917; // messages

/** The goods on a ship. */
function goods_on(slot: ShipSlotId): { readonly goods: GoodsId; readonly amount: u16 }[] {
    const supply = supply_ptr(slot);
    const cargo: { goods: GoodsId; amount: u16 }[] = [];
    for (let i = 0; i < CARGO_PLACES; i++) {
        if (supply.cargo_goods(i) !== ID_NONE) {
            cargo.push({ goods: supply.cargo_goods(i), amount: supply.cargo_qty(i) });
        }
    }
    return cargo;
}

/** Shows the goods on a ship until a key is pressed; nothing if there are none. @addr 0FC4:CE74 */
export function cmd_info_cargo(slot: ShipSlotId): void {
    const cargo = goods_on(slot);
    if (cargo.length === 0) {
        return;
    }
    ui_open_window(15, 32, 25, 144, 0);
    text_set_pos(24, 40);
    text_print_message(SHIP_NAME, ship_ptr(ship_slot_ptr(slot).ship).name);
    cargo.forEach(({ goods, amount }, row) => {
        text_set_pos(17, s16(16 * row + 80));
        text_print_message(GOODS, g.goods_names(goods), amount);
    });
    ui_wait_key_caret();
    ui_window_close();
}

/** Cargo Info: the goods of each ship that the player chooses, until Esc. @addr 0FC4:D816 */
export function fleet_cargo_info_cmd(): void {
    for (let slot; (slot = fleet_pick_ship()) !== ID_NONE; ) {
        cmd_info_cargo(slot);
    }
}

/** The port where the market pays the most for these goods, of all that the hero has visited. Port 0 if he has seen none. @addr 0FC4:CF51 */
export function cmd_info_best_price_port(goods: s16): PortId {
    let [best, highest]: [PortId, s16] = [0, 0];
    for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
        const economy = port_economy_ptr(port);
        const price = s16(price_paid_in(economy, region_prices_ptr(economy.price_zone), u8(goods)));
        if (price > highest && port_ptr(port).flags & VISITED) {
            [best, highest] = [port, price];
        }
    }
    return best;
}

const ACCOUNTING = 0x02; // person_t.skills
const Advice = { hero: 848, bookkeeper: 849, bookkeeper_bad_at_numbers: 850, nobody: 1412 } as const; // messages

/** A person says something about the goods, until a key is pressed. */
function says(person: PersonId, id: u16, ...args: number[]): void {
    ui_person_say(person);
    text_print_message(id, ...args);
    ui_wait_key_caret();
    ui_window_close();
}

/** Below a line of ui_person_say at this height there is room for a paragraph of two lines and the arrow: the third line. */
const ROOM_FOR_TWO_LINES = 244, PARAGRAPH = 24;

/**
 * Somebody with Accounting says where to sell these goods: with option `bookkeeper_two_ports` or `market_purse` in the two ports that are best for so many of them, with the text `two`; else in the one with
 * the highest price, with the message `one`.
 */
function advises(person: PersonId, goods: GoodsId, amount: s16, one: u16, two: OurText): void {
    const goods_name = g.goods_names(goods);
    if (!opt.bookkeeper_two_ports && !opt.market_purse) {
        says(person, one, port_ptr(cmd_info_best_price_port(goods)).name, goods_name);
        return;
    }
    const [best, second] = best_ports_for(goods, s32(amount));
    ui_person_say(person);
    if (!best) {
        text_print_ours("advice_none", goods_name);
    } else {
        const port_name = port_ptr(best.port).name;
        if (second) {
            text_print_ours(two, port_name, goods_name, port_ptr(second.port).name);
        } else {
            text_print_message(one, port_name, goods_name);
        }
        if (best.amount < amount) {
            if (g.text_y > ROOM_FOR_TWO_LINES) {
                ui_wait_key_caret();
                ui_window_close();
                ui_person_say(person);
            } else {
                text_set_pos(s16(g.text_left), s16(g.text_y + PARAGRAPH));
            }
            text_print_ours("advice_purse", port_name, best.amount);
        }
    }
    ui_wait_key_caret();
    ui_window_close();
}

/** Puts the goods on all ships into g.list_result, with their amounts where List.goods wants them. Returns how many kinds there are. */
function list_all_goods(): u16 {
    for (let i = 0; i < LIST_GOODS_NUMBERS; i++) {
        g.set_list_result(LIST_GOODS_NUMBERS + i, 0);
    }
    let kinds: u16 = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        for (const { goods, amount } of is_ship(ship_slot_ptr(slot)) ? goods_on(slot) : []) {
            const so_far = g.list_result(LIST_GOODS_NUMBERS + goods);
            if (so_far === 0) {
                g.set_list_result(kinds++, goods);
            }
            g.set_list_result(LIST_GOODS_NUMBERS + goods, s16(so_far + amount));
        }
    }
    return kinds;
}

/**
 * Log of Goods: what all ships carry together. For the goods that the player chooses, somebody with Accounting says which port pays well: the hero, or else
 * the bookkeeper. Without that skill they only talk. It ends after one answer.
 * @addr 0FC4:D00E
 */
export function fleet_cmd_log_of_goods(): void {
    const kinds = list_all_goods();
    const chosen = kinds === 0 ? undefined : choose_from_list(List.goods, kinds);
    if (chosen === undefined) {
        return;
    }
    const goods = u8(chosen), amount = g.list_result(LIST_GOODS_NUMBERS + goods);
    const goods_name = g.goods_names(goods);
    if (person_ptr(g.hero_id).skills & ACCOUNTING) {
        advises(g.hero_id, goods, amount, Advice.hero, "advice_hero");
        return;
    }
    let has_bookkeeper = false;
    for (let i = 0; i < MATES_MOST; i++) {
        const mate = g.mate_roster(i);
        if (mate === ID_NONE || person_ptr(mate).post !== Post.bookkeeper) {
            continue;
        }
        has_bookkeeper = true;
        if (person_ptr(mate).skills & ACCOUNTING) {
            advises(mate, goods, amount, Advice.bookkeeper, "advice_bookkeeper");
        } else {
            says(mate, Advice.bookkeeper_bad_at_numbers, goods_name);
        }
    }
    if (!has_bookkeeper) {
        says(g.hero_id, Advice.nobody, goods_name);
    }
}

/** @addr 0FC4:D834 */
export function cmd_info_cargo_list_2(): void {
    fleet_cmd_log_of_goods();
}

// ------------------------------------------------------------ Rearrange
// Two lists of places in the fleet, in the caller's memory: `ships` as they are, `order` as the player wants them. Each has FLEET_SHIPS bytes, ID_NONE
// behind the last ship.
const WHICH_SHIP = 218, CANCEL_REARRANGING = 1414; // messages
const order_y = (n: number): s16 => s16(16 * n + 160);

/** The window with the new order of the ships: their numbers, which begin with 0. @addr 1E5F:1E22 */
export function fleet_rearrange_panel_open(ships: s16): void {
    ui_window_open(22, 144, 24, u16((ships + 2) * 16), 0);
    text_set_pos(s16(g.text_left), 144);
    for (let n = 0; n < ships; n++) {
        text_set_pos(s16(g.text_left), order_y(n));
        text_printf(G.fmt_order_number, n);
    }
}

/** Writes the names of the ships that have been chosen so far. @addr 1E5F:1E73 */
export function fleet_rearrange_panel_fill(ships: s16, order: u16): void {
    g.text_left = 24;
    g.text_right = 43;
    text_puts(G.str_order_colors);
    for (let n = 0; n < ships; n++) {
        const slot = ds.rd8(order + n);
        text_set_pos(s16(g.text_left + 4), order_y(n));
        if (slot === ID_NONE) {
            text_puts(G.str_order_nobody);
        } else {
            text_printf(G.fmt_order_ship, ship_ptr(ship_slot_ptr(slot).ship).name);
        }
    }
}

/** The places in one of the lists. */
function places_in(list: u16): ShipSlotId[] {
    const places: ShipSlotId[] = [...ds.readCopy(list, FLEET_SHIPS)];
    const end = places.indexOf(ID_NONE);
    return end < 0 ? places : places.slice(0, end);
}

/** Lists the ships that have no place in the new order yet in g.list_result. @addr 1E5F:1EDF */
export function cmd_list_unassigned_slots(ships: u16, order: u16): void {
    const placed = places_in(order);
    let n: u16 = 0;
    for (const slot of places_in(ships)) {
        g.set_list_result(n, slot);
        if (placed.includes(slot)) {
            g.set_list_result(n, ID_NONE); // the next one takes its place
        } else {
            n++;
        }
    }
}

/** Brings the ships into the new order, and closes gaps in the fleet. `order` is changed on the way. @addr 1E5F:2097 */
export function fleet_rearrange_apply(ships: u16, order: u16): void {
    for (let n = 0; n < FLEET_SHIPS; n++) {
        const [here, wanted] = [ds.rd8(ships + n), ds.rd8(order + n)];
        if (wanted === ID_NONE || wanted === here) {
            continue;
        }
        ship_swap_slots(here, wanted);
        const later = [...ds.readCopy(order, FLEET_SHIPS)].indexOf(here); // the ship that was here is now where the other one was
        if (later >= 0) {
            ds.wr8(order + later, wanted);
            ds.wr8(order + n, here);
        }
    }
    ship_compact_slots();
}

/** The player chooses a ship for every place. Esc takes the last one back, or ends it if there is none. */
function choose_order(count: s16, ships: u16, order: u16): void {
    for (let left = count; left > 0; ) {
        fleet_rearrange_panel_fill(count, order);
        ui_window_open(20, 64, 30, 72, 0);
        text_set_y(88);
        text_print_message(WHICH_SHIP, u16(count - left));
        const row = ui_list_window(List.ship | ListFlag.close, u16(left));
        ui_window_close();
        if (row !== NOTHING_CHOSEN) {
            ds.wr8(order + count - left, u8(g.list_result(u16(row))));
            left = s16(left - 1);
        } else if (left < count) {
            left = s16(left + 1);
            ds.wr8(order + count - left, ID_NONE);
        } else {
            break;
        }
        cmd_list_unassigned_slots(ships, order);
    }
}

/** One round of Rearrange. False: the player wasn't content and starts again. */
function rearrange(ships: u16, order: u16): boolean {
    const count = s16(fleet_count_active_ships());
    mem_fill(FLEET_SHIPS, ID_NONE, order);
    for (let i = 0; i < FLEET_SHIPS; i++) {
        ds.wr8(ships + i, i < count ? u8(g.list_result(i)) : ID_NONE);
    }
    if (count === 0) {
        return true;
    }
    if (count === 1) {
        ui_window_open(20, 128, 30, 96, 0);
        text_print_message(ONE_SHIP);
        ui_wait_key_caret();
        ui_window_close();
        return true;
    }
    fleet_rearrange_panel_open(count);
    choose_order(count, ships, order);
    fleet_rearrange_panel_fill(count, order);
    ui_window_open(20, 64, 30, 72, 0);
    const has_order = ds.rd8(order) !== ID_NONE;
    text_print_message(has_order ? IS_THIS_OK : CANCEL_REARRANGING);
    const yes = ui_yes_no() !== 0;
    ui_window_close();
    ui_window_close();
    if (yes && has_order) {
        fleet_rearrange_apply(ships, order);
    }
    return yes;
}

/** Rearrange: the player says which ship is number 0, 1 and so on. Number 0 is the one in the middle of Fleet Info. @addr 1E5F:2105 */
export function fleet_rearrange(): void {
    withBuffer(2 * FLEET_SHIPS, (ships) => {
        const order = u16(ships + FLEET_SHIPS);
        while (!rearrange(ships, order)) {
            // NO: again from the beginning
        }
    });
}

/** @addr 1E5F:2686 */
export function panel_fleet_cmd_rearrange(): void {
    fleet_rearrange();
}

// ------------------------------------------------------------ Scrap
const NOT_THE_FLAGSHIP = 233, REALLY_SCRAP = 234; // messages

/** @addr 1E5F:0DE6 */
export function fleet_scrap_open_window(): void {
    ui_window_open(16, 160, 36, 128, 1);
}

/** The ship is gone, with everything on board. Its place stays taken for now, so that the table can say "Scrapped". @addr 1E5F:0E94 */
export function cmd_scrap_ship_commit(slot: ShipSlotId): void {
    const place = ship_slot_ptr(slot);
    const { type } = ship_ptr(place.ship);
    const name = gameEvent ? ship_name(slot) : "";
    ship_remove(slot);
    place.status = SHIP;
    gameEvent?.({ kind: "shipScrapped", type, name });
}

/** Asks if the player really wants to get rid of a ship. Not the one that the hero commands. @addr 1E5F:0EB1 */
export function cmd_confirm_scrap_ship(slot: ShipSlotId): void {
    const is_flagship = supply_ptr(slot).captain === g.hero_id;
    fleet_scrap_open_window();
    if (is_flagship) {
        text_print_message(NOT_THE_FLAGSHIP);
        ui_wait_key_caret();
    } else {
        text_print_message(REALLY_SCRAP, ship_ptr(ship_slot_ptr(slot).ship).name);
        if (ui_yes_no()) {
            cmd_scrap_ship_commit(slot);
        }
    }
    ui_window_close();
}

/** Scrap: the player gets rid of ships in the table, which the caller has drawn, until Esc. There is nothing for them. @addr 1E5F:0F22 */
export function fleet_scrap(): void {
    if (fleet_count_active_ships() === 1) {
        fleet_scrap_open_window();
        text_print_message(ONE_SHIP);
        ui_wait_key_caret();
        ui_window_close();
        return;
    }
    for (;;) {
        cmd_list_unscrapped_ships();
        const slot = choose_from_table();
        if (slot === undefined) {
            break;
        }
        cmd_confirm_scrap_ship(slot);
        fleet_draw_crew_list();
    }
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const place = ship_slot_ptr(slot);
        if (is_ship(place) && supply_ptr(slot).captain === ID_NONE) {
            place.status = 0;
        }
    }
}

// ------------------------------------------------------------ Transfer Cargo
/**
 * Transfer Cargo: the player moves supplies and goods between the ships in the table, which the caller has drawn. What is left over in the end is gone.
 * @addr 1E5F:170E
 */
export function fleet_transfer_cargo(): void {
    with_cargo_rows((left_amounts, left_kinds) => {
        mem_fill(CARGO_ROWS, ID_NONE, left_kinds);
        ship_redistribute_leftover_2(left_amounts, 1, left_kinds);
    });
}

// ------------------------------------------------------------ the menu
const FLEET_MENU = 26; // in MENU.DAT
const Item = { fleet_info: 0, ship_info: 1, rearrange: 2, scrap: 3, cargo_info: 4, log_of_goods: 5, transfer_cargo: 6 } as const;
const ITEMS = 7;
const ALL: u16 = (1 << ITEMS) - 1;

/** 1 if there are goods on a ship of the fleet; water and food don't count. @addr 1E5F:271C */
export function fleet_tab_menu_mask(): s16 {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_ship(ship_slot_ptr(slot)) && goods_on(slot).length > 0) {
            return 1;
        }
    }
    return 0;
}

/** Ship Info has its own palette, so the view comes back out of the dark. */
function ship_info(): void {
    fleet_ship_info_cmd();
    pal_fade_to_black();
    redraw_whole_view();
    pal_select_time_of_day();
    pal_fade_to_target();
}

/** Fleet Info covers the whole screen, so the town or the sea has to be drawn again. */
function fleet_info(): void {
    if (fleet_info_cmd() !== 0) {
        if (g.cur_port === ID_NONE) {
            sea_enter();
        } else {
            town_enter();
        }
    }
}

/**
 * The button Fleet (F1). It comes back after each item, until Esc. Without ships everything is grey, without goods Cargo Info and Log of Goods. The
 * table of the ships stays on the screen after Scrap and Transfer Cargo, until the menu is over or something draws the view again; see with_crew_list.
 * @addr 1E5F:2775
 */
export function panel_fleet_tab(): void {
    withBuffer(2 * ITEMS + 0x100, (items) => {
        menu_load(FLEET_MENU, items, u16(items + 2 * ITEMS));
        for (let more = true; more; ) {
            if (fleet_count_active_ships() === 0) {
                g.menu_disabled_mask |= ALL;
            } else if (fleet_tab_menu_mask() === 0) {
                g.menu_disabled_mask |= (1 << Item.cargo_info) | (1 << Item.log_of_goods);
            }
            switch (ui_menu_place_at_tabs(48, ITEMS, items)) {
                case Item.fleet_info:
                    fleet_info();
                    break;
                case Item.ship_info:
                    ship_info();
                    break;
                case Item.rearrange:
                    panel_fleet_cmd_rearrange();
                    break;
                case Item.scrap:
                    with_crew_list(fleet_scrap);
                    if (!opt.ship_table_left) {
                        redraw_whole_view();
                        fleet_draw_crew_list();
                    }
                    break;
                case Item.cargo_info:
                    fleet_cargo_info_cmd();
                    break;
                case Item.log_of_goods:
                    cmd_info_cargo_list_2();
                    break;
                case Item.transfer_cargo:
                    with_crew_list(fleet_transfer_cargo);
                    break;
                default:
                    more = false;
            }
        }
    });
    cmd_redraw_map_fadein();
}
