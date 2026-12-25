// The command Info of the hero's flagship: the cards and lists of his own fleet and of the others.
import { G, g } from "../../gen/globals.ts";
import type { PersonId, ShipSlotId } from "../../gen/ids.ts";
import { BATTLE_SIDES, FLEET_SHIPS } from "../../gen/limits.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { gfx_palette_cycle_unhook } from "../../kl/pal/cycle.ts";
import { pal_fade_to_black, pal_fade_to_target, pal_set_target } from "../../kl/pal/fade.ts";
import { text_puts, text_set_pos, text_set_x } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { call_handler } from "../../machine/far_call.ts";
import { ds } from "../../machine/mem.ts";
import { mul16, s16, u16, u8 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { person_list_hero_and_crew } from "../core/crew.ts";
import { fill_list } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { fleet_ptr, person_ptr, ship_ptr, ship_type_ptr } from "../core/tables.ts";
import { with_menu } from "../port/building.ts";
import { fleet_show_formation } from "../port/fleet_view.ts";
import { fleet_draw_mate_card, fleet_ship_info_card } from "../port/info_cards.ts";
import { GUN_KIND } from "../port/ships.ts";
import { gfx_draw_long_bar_frame, gfx_fill_long_bar, gfx_set_bar_colors } from "../ui/bars.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { List, NOTHING_CHOSEN, ui_list_window } from "../ui/list.ts";
import { ui_popup_menu } from "../ui/menu.ts";
import { CANCELLED } from "../ui/picker.ts";
import { pic_draw_ship } from "../ui/pictures.ts";
import { ui_draw_frame, ui_window_close } from "../ui/window.ts";
import { battle_clear_message_box, battle_fade_in_hook_shimmer, battle_unhook_shimmer_fade_out } from "./box.ts";
import { battle_pick_ship_hex } from "./hex_picker.ts";
import { battle_hex_in_view, col_of, Mark, marks, row_of } from "./hexes.ts";
import { battle_redraw_full, battle_redraw_map } from "./map_view.ts";
import { target_names } from "./orders.ts";
import { battle_mark_other_ships, is_active, ships_of_others, ships_to_order } from "./ship_marks.ts";
import { battle_hero_slot_index, battle_unit_side, is_heros, Role, ships_of, UnitOrder } from "./units.ts";

const CARD_COLUMN = 6; // the cards are farther left than in a port, because the lists are over the map

// ------------------------------------------------------------ ways to show something
/** Shows `show` for each entry that the player chooses from a list, until Esc. The entries are the first `count` of g.list_result. */
function for_each_chosen(kind: u16, count: u16, show: (entry: s16) => void): void {
    for (;;) {
        const row = ui_list_window(kind, count);
        ui_window_close();
        if (row === NOTHING_CHOSEN) {
            return;
        }
        show(g.list_result(u16(row)));
    }
}

/** Shows a card over the map until a key is pressed, in the colours of the cards. */
function show_card(draw: () => void): void {
    if (g.pal_invert === 0) {
        gfx_palette_cycle_unhook();
    }
    pal_set_target(G.info_palette);
    pal_fade_to_target();
    draw();
    ui_wait_key_caret();
    battle_clear_message_box();
    battle_redraw_map();
    battle_fade_in_hook_shimmer();
}

/** Shows the fleet of this commander on a screen of its own, and then the battle again. @addr 0000:ABA9 */
export function battle_show_fleet_list(commander: PersonId): void {
    const { text_left, text_right } = g;
    g.text_left = 0;
    g.text_right = 79;
    battle_unhook_shimmer_fade_out();
    g.map_view_phase = u8(g.map_view_phase ^ 1);
    fleet_show_formation(person_ptr(commander).fleet);
    pal_fade_to_black();
    g.map_view_phase = u8(g.map_view_phase ^ 1);
    battle_redraw_full();
    battle_redraw_map();
    g.text_left = text_left;
    g.text_right = text_right;
    battle_fade_in_hook_shimmer();
}

// ------------------------------------------------------------ the hero's fleet
/** Info > Own Fleet. @addr 0000:AC0B */
export function battle_info_own_fleet(): void {
    battle_show_fleet_list(g.hero_id);
}

/** Info > Own Mates: a card for each that the player chooses. It stays under the list. @addr 0000:AC13 */
export function battle_info_own_mates(): void {
    for_each_chosen(List.person, person_list_hero_and_crew(), (person) => fleet_draw_mate_card(u8(person), CARD_COLUMN, 1));
}

/** Info > Own Ships, also those that are lost, but not those that have left. @addr 0000:AC48 */
export function battle_info_own_ships(): void {
    const here = [...ships_of(g.battle_cur_side)].filter((unit) => (unit.orders & UnitOrder.left) === 0);
    for_each_chosen(List.ship, fill_list(here.map(battle_hero_slot_index)), (slot) => show_card(() => fleet_ship_info_card(u8(slot), CARD_COLUMN)));
}

// ------------------------------------------------------------ the others
/** Shows `show_one` for the only other commander, or if there are several, `show` for each that the player chooses from a list. */
function for_other_commanders(show: (commander: PersonId) => void, show_one = show): void {
    const others: PersonId[] = [];
    for (let i = 0; i < BATTLE_SIDES; i++) {
        const side = g.battle_sides(i);
        if (!is_heros(side) && side.fleet.p !== 0) {
            others.push(side.fleet.admiral);
        }
    }
    const count = fill_list(others);
    if (count === 1) {
        show_one(u8(g.list_result(0)));
    } else {
        for_each_chosen(List.person, count, (person) => show(u8(person)));
    }
}

/** Info > Other Fleet: the enemy, or who helps him or the hero. @addr 0000:ACC5 */
export function battle_info_other_fleet(): void {
    for_other_commanders(battle_show_fleet_list);
}

/** Info > Other Mates: the same with the card of the commander. Nothing is known about his mates. @addr 0000:AD2C */
export function battle_info_other_mates(): void {
    const draw = (commander: PersonId): void => fleet_draw_mate_card(commander, CARD_COLUMN, 0);
    for_other_commanders(draw, (commander) => {
        draw(commander);
        ui_wait_key_caret();
    });
}

/** Info > Other Ships: a card for each that the player chooses on the map. @addr 0000:ADA4 */
export function battle_info_other_ships(): void {
    marks.fill(Mark.no_ship);
    while (battle_mark_other_ships() !== 0) {
        const unit = battle_pick_ship_hex();
        battle_clear_message_box();
        if (unit.p === 0) {
            return;
        }
        show_card(() => {
            const { fleet } = g.battle_sides(battle_unit_side(unit) & (BATTLE_SIDES - 1));
            for (let place = 0; place < FLEET_SHIPS; place++) {
                if (fleet.ships(place).p === unit.slot.p) {
                    battle_other_ship_card(place, u8(unit.role & Role.number), fleet.admiral);
                }
            }
        });
    }
}

const Ship = { commander: 886, guns: 887, guns_of: 888, bar: 895 } as const; // messages
const BARS_MENU = 41; // in MENU.DAT: what the bars are called

/** What can be seen of a ship in another fleet: `place` in the fleet of `commander`, and the `number` that is written on it. @addr 0FC4:C6D2 */
export function battle_other_ship_card(place: ShipSlotId, number: u8, commander: PersonId): void {
    with_menu(BARS_MENU, (labels) => {
        const person = person_ptr(commander);
        const slot = fleet_ptr(person.fleet).ships(place);
        const ship = ship_ptr(slot.ship), type = ship_type_ptr(ship.type);
        const bars: readonly (readonly [value: u16, most: u16])[] = [
            [slot.durability, slot.max_durability], [slot.turn, type.turn], [slot.power, type.power], [slot.sailors, ship.max_sailors],
        ];
        ui_draw_frame(CARD_COLUMN, 32, 43, 336, 0);
        pic_draw_ship(CARD_COLUMN + 2, 48, ship.type);
        text_puts(G.str_other_ship_colors);
        gfx_fill_rect(CARD_COLUMN + 20, 128, 1, 224, 2);

        const left = CARD_COLUMN + 2;
        g.text_left = left;
        text_set_pos(left, 152);
        text_print_message(Ship.commander, person.given_name);
        text_set_pos(left, 176);
        text_printf(G.fmt_other_ship_place, g.fleet_slot_place_names(number));
        text_set_pos(left, 200);
        const gun_kind = slot.status & GUN_KIND;
        text_print_message(Ship.guns, g.gun_names(gun_kind));
        g.text_left = left + 1;
        text_set_pos(left + 11, 224);
        if (gun_kind !== 0) {
            text_print_message(Ship.guns_of, slot.guns, ship.max_guns);
        }

        gfx_set_bar_colors(2, 1);
        bars.forEach(([value, most], n) => {
            const y = s16(32 * n + 128);
            text_set_pos(28, y);
            text_print_message(Ship.bar, ds.rd16(labels + 2 * n), value, most);
            gfx_draw_long_bar_frame(30, s16(y + 20));
            gfx_fill_long_bar(30, s16(y + 20), s16(ldiv(mul16(value, 100), most)));
        });
    });
}

// ------------------------------------------------------------ the orders
const OrderList = { ship: 1378, flagship: 1379 } as const; // messages

/** Writes what this ship has to do in one line: "Attack Fire Enemy No. 2". @addr 0000:AEB0 */
export function battle_print_tactic_method_target(unit: BattleUnit): void {
    const { orders } = unit;
    text_printf(orders & UnitOrder.attack ? G.str_order_attack : G.str_order_escape);
    text_printf(orders & UnitOrder.fire ? G.str_order_fire : G.str_order_rush);
    if (orders & UnitOrder.has_target) {
        const [whose, which] = target_names(unit.target, G.str_order_enemy, G.str_order_support);
        text_printf(whose);
        text_printf(G.fmt_order_target, which);
    } else {
        text_printf(G.str_order_delegate);
    }
}

/** Info > Order List: number, name and orders of each ship of the hero that still takes part, until a key is pressed. @addr 0000:AF2E */
export function battle_info_order_list(): void {
    const { flagship } = g.battle_cur_side;
    const active = [...ships_of(g.battle_cur_side)].filter(is_active);
    ui_draw_frame(0, 32, 52, u16(active.length * 24 + 32), 0);
    text_printf(G.str_order_list_colors);
    active.forEach((unit, row) => {
        text_set_pos(1, s16(24 * row + 48));
        g.text_line_height = 16;
        text_print_message(OrderList.ship, unit.role & Role.number, ship_ptr(unit.slot.ship).name);
        text_set_x(18);
        if (unit.p === flagship.p) {
            text_print_message(OrderList.flagship);
        } else {
            text_set_x(16);
            battle_print_tactic_method_target(unit);
        }
    });
    g.text_line_height = 18;
    ui_wait_key_caret();
    battle_clear_message_box();
}

// ------------------------------------------------------------ the menu
const INFO_MENU = 51; // MENU.DAT
const INFO_ITEMS = 7;
const OTHER_SHIPS = 5, ORDER_LIST = 6; // items

/** Says in g.menu_disabled_mask what can't be chosen in Info: Other Ships if none of them is in view, and the Order List if the flagship has no other ship. @addr 0000:B01B */
export function battle_info_menu_disable(): void {
    g.menu_disabled_mask = 0;
    const others = [...ships_of_others()].some((unit) => is_active(unit) && battle_hex_in_view(col_of(unit.pos), row_of(unit.pos)) !== 0);
    if (!others) {
        g.menu_disabled_mask |= 1 << OTHER_SHIPS;
    }
    if (ships_to_order().next().done) {
        g.menu_disabled_mask |= 1 << ORDER_LIST;
    }
}

/** Info: its menu again and again, until Esc. Returns 0: the turn goes on. @addr 0000:B0CD */
export function battle_menu_info(): s16 {
    for (;;) {
        const item = with_menu(INFO_MENU, (items) => {
            battle_info_menu_disable();
            return ui_popup_menu(INFO_ITEMS, items, 1);
        });
        if (item === CANCELLED) {
            return 0;
        }
        call_handler(g.battle_info_handlers(item));
        battle_redraw_map();
        battle_fade_in_hook_shimmer();
    }
}
