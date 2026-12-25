// Shipyard > Remodel: figurehead, guns, how the room on a ship is divided, and its name (port.md section 4.5).
import { G, g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { str_copy } from "../../kl/str.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { lmul } from "../../x86/longmath.ts";
import { bookkeeper_says } from "../core/crew.ts";
import { fill_list } from "../core/lists.ts";
import { ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { name_entry, Named, SHIP_NAME_LENGTH, ui_name_entry_prompt } from "../ui/name_entry.ts";
import { ask_number, starting_with, ui_number_pad } from "../ui/number_pad.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, dialog_vendor_say_ours, vendor_says } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { building_command, building_restore_screen, with_menu } from "./building.ts";
import { has_gold, take_gold } from "./gold.ts";
import { vendor_asks } from "./questions.ts";
import { ship_card_of_slot, shipyard_draw_capacity } from "./ship_card.ts";
import { fleet_count_active_ships, GUN_KIND, ship_cargo_used } from "./ships.ts";
import { ui_refresh_panels } from "./side_panels.ts";

/** Messages. */
const Say = {
    cargo_too_large: 20, no_gold: 207, how_many_bunks: 258, room_for_guns: 259, is_this_ok: 260, great_selection: 266, figurehead_for: 267, which_type: 268,
    figurehead_price: 269, guns_for: 270, how_many_guns: 271, guns_price: 272, which_ship: 273, capacity_price: 274, new_name: 275, room_for_more_guns: 334,
    guns_full: 1020, carries_no_guns: 1021,
} as const;
const MENU = 23;


/** The numbers 1 to `count` for a list window. */
const first_numbers = (count: u16): u16 => fill_list(Array.from({ length: count }, (_, i) => s16(i + 1)));

/** Asks for a ship of the fleet and shows its card. Undefined: Esc. */
function choose_ship(question: u16): ShipSlotId | undefined {
    dialog_vendor_say(question);
    const chosen = choose_from_list(List.ship, fleet_count_active_ships());
    if (chosen !== undefined) {
        ship_card_of_slot(u8(chosen));
    }
    return chosen === undefined ? undefined : u8(chosen);
}

/** Can the hero pay this? If not, the bookkeeper says so. */
function can_afford(price: s32): boolean {
    if (has_gold(price)) {
        return true;
    }
    bookkeeper_says(Say.no_gold);
    return false;
}

// ------------------------------------------------------------ room
const within = (n: s32, least: s32, most: s32): s32 => Math.min(Math.max(n, least), most) as s32;

/**
 * The player divides the room of a ship: bunks, then places for guns; the rest is for cargo. If g.numpad_cancellable is set, he can leave with Esc while
 * he chooses the bunks. Sailors and guns that don't fit any more are gone. Returns 0 if nothing has changed: Esc, or the cargo on board needs more room. Option
 * `pad_present_amount`: the number pads begin with what the ship has.
 * @addr 1E5F:D50F
 */
export function shipyard_capacity_control(slot: ShipSlotId): s16 {
    const can_leave = g.numpad_cancellable;
    const place = ship_slot_ptr(slot);
    const ship = ship_ptr(place.ship);
    const type = ship_type_ptr(ship.type);
    for (;;) {
        shipyard_draw_capacity(s16(type.capacity), 0, 0);
        dialog_vendor_say(Say.how_many_bunks);
        text_printf(G.fmt_bunks_range, type.min_sailors, type.crew_div10);
        g.numpad_cancellable = can_leave;
        const [least, most] = [s32(type.min_sailors), s32(type.crew_div10 * 10)];
        const bunks = s16(starting_with(opt.pad_present_amount ? within(s32(ship.max_sailors), least, most) : undefined, () => ui_number_pad(least, most)));
        if (g.numpad_cancelled !== 0) {
            return 0;
        }
        let cargo = s16(type.capacity - bunks);
        shipyard_draw_capacity(cargo, bunks, 0);
        dialog_vendor_say(Say.room_for_guns);
        text_printf(G.fmt_gun_space_range, type.max_guns);
        const guns = starting_with(opt.pad_present_amount ? within(s32(ship.max_guns), 0, s32(type.max_guns)) : undefined, () => ask_number(0, s32(type.max_guns)));
        if (guns === undefined) {
            continue;
        }
        cargo = s16(cargo - u8(guns));
        shipyard_draw_capacity(cargo, bunks, u8(guns));
        if (!vendor_asks(Say.is_this_ok)) {
            continue;
        }
        if (ship_cargo_used(slot) > cargo) {
            vendor_says(Say.cargo_too_large);
            return 0;
        }
        ship.max_cargo = u16(cargo);
        ship.max_sailors = u16(bunks);
        ship.max_guns = u8(guns);
        place.sailors = u16(Math.min(bunks, s16(place.sailors)));
        place.guns = Math.min(place.guns, ship.max_guns) as u8;
        return 1;
    }
}

/** Remodel > Load Capacity. It costs a tenth of the ship's basic price. @addr 1E5F:E8D9 */
export function shipyard_cmd_load_capacity(): void {
    for (let slot; (slot = choose_ship(Say.which_ship)) !== undefined; ) {
        const price = s32(s16(ship_type_ptr(ship_ptr(ship_slot_ptr(slot).ship).type).price));
        if (!vendor_asks(Say.capacity_price, price) || !can_afford(price)) {
            continue;
        }
        g.numpad_cancellable = 1;
        if (shipyard_capacity_control(slot) !== 0) {
            take_gold(price);
            ui_refresh_panels();
        }
    }
}

// ------------------------------------------------------------ figureheads
/** Sells a figurehead for this ship; the old one is gone. `choices`: how many kinds there are today, from the Sea Horse on. @addr 1E5F:E4DB */
export function shipyard_buy_figurehead(slot: ShipSlotId, choices: u16): void {
    const supply = supply_ptr(slot);
    const count = first_numbers(choices);
    for (;;) {
        dialog_vendor_say(Say.which_type);
        const chosen = choose_from_list(List.figurehead, count);
        if (chosen === undefined) {
            return;
        }
        const figurehead = u8(chosen);
        const price = s32(u16(figurehead * figurehead * 500));
        if (opt.figurehead_question && supply.figurehead >= figurehead && !asks_again(supply.figurehead, figurehead)) {
            continue;
        }
        if (vendor_asks(Say.figurehead_price, g.figurehead_names(figurehead), price) && can_afford(price)) {
            take_gold(price);
            supply.figurehead = figurehead;
            ui_refresh_panels();
            return;
        }
    }
}

/** Option `figurehead_question`: the ship has this figurehead already, or a better one. Does the player want the chosen one all the same? */
function asks_again(has: u8, chosen: u8): boolean {
    dialog_vendor_say_ours("figurehead_again", g.figurehead_names(has), g.figurehead_names(chosen));
    return ui_yes_no() !== 0;
}

/** Is there something special for a lucky hero in a rich port today? Economy and Industry must be above `wealth`, his Luck above `luck`. */
function rare_goods(wealth: u16, luck: u8): boolean {
    const { industry, commerce } = g.cur_port_economy;
    return industry > wealth && commerce > wealth && g.hero.luck > luck && rand_n(20) === 0;
}

/** Remodel > Figurehead: 1 to 8 kinds, the richer the port the more; with luck up to 10. @addr 1E5F:E754 */
export function shipyard_cmd_figurehead(): void {
    let choices = uint_min(8, u16(udiv16(g.cur_port_economy.commerce, 100) + 1));
    if (rare_goods(800, 80)) {
        choices = u16(choices + (rand_n(g.hero.luck) >= 90 ? 2 : 1)); // not a table size
        vendor_says(Say.great_selection);
    }
    for (let slot; (slot = choose_ship(Say.figurehead_for)) !== undefined; ) {
        shipyard_buy_figurehead(slot, choices);
        ui_refresh_panels();
    }
}

// ------------------------------------------------------------ guns
/**
 * Sells guns for this ship. More of the kind that it has are added, as far as there is room; another kind takes the place of all the old ones.
 * `choices`: how many kinds there are today, from the Cannon on.
 * @addr 1E5F:E5A6
 */
export function shipyard_buy_guns(slot: ShipSlotId, choices: u16): void {
    const place = ship_slot_ptr(slot);
    const ship = ship_ptr(place.ship);
    const count = first_numbers(choices);
    for (;;) {
        dialog_vendor_say(Say.which_type);
        const chosen = choose_from_list(List.gun, count);
        if (chosen === undefined) {
            return;
        }
        const kind = u8(chosen);
        if (ship.max_guns === 0) {
            vendor_says(Say.carries_no_guns);
            continue;
        }
        const same_kind = (place.status & GUN_KIND) === kind;
        const room = s16(same_kind ? ship.max_guns - place.guns : ship.max_guns);
        if (room === 0) {
            vendor_says(Say.guns_full);
            continue;
        }
        if (same_kind) {
            dialog_vendor_say(Say.room_for_more_guns, room, room === 1 ? G.str_gun : G.str_guns);
        } else {
            dialog_vendor_say(Say.how_many_guns);
        }
        const guns = u8(ask_number(0, s32(room)) ?? 0);
        if (guns === 0) {
            continue;
        }
        const price = lmul(s16(g.gun_prices(kind)), guns);
        if (vendor_asks(Say.guns_price, guns, g.gun_names(kind), guns === 1 ? G.str_gun_singular : G.str_gun_plural, price) && can_afford(price)) {
            take_gold(price);
            place.guns = u8(same_kind ? guns + place.guns : guns);
            place.status = u8((place.status & ~GUN_KIND) | kind);
            ui_refresh_panels();
            return;
        }
    }
}

/** Remodel > Guns: up to 6 kinds, the richer the port the more; with luck the Carronade too. @addr 1E5F:E820 */
export function shipyard_cmd_guns(): void {
    const { industry, commerce } = g.cur_port_economy;
    let choices = uint_min(6, u16(udiv16(u16(industry + commerce), 200) + 1));
    if (rare_goods(900, 90)) {
        choices = u16(choices + 1);
        vendor_says(Say.great_selection);
    }
    for (let slot; (slot = choose_ship(Say.guns_for)) !== undefined; ) {
        shipyard_buy_guns(slot, choices);
        ui_refresh_panels();
    }
}

// ------------------------------------------------------------ names, and the menu
/** Remodel > Rename: another name for a ship. It costs nothing. @addr 1E5F:E9AB */
export function shipyard_cmd_rename(): void {
    for (let slot; (slot = choose_ship(Say.which_ship)) !== undefined; ) {
        const name = u16(ship_ptr(ship_slot_ptr(slot).ship).name);
        dialog_vendor_say(Say.new_name);
        withBuffer(18, (old_name) => {
            str_copy(old_name, name);
            ui_name_entry_prompt(2, SHIP_NAME_LENGTH);
            if (name_entry(SHIP_NAME_LENGTH, name) !== Named.done) {
                str_copy(name, old_name);
            }
        });
        ui_window_close();
        ui_refresh_panels();
    }
}

/** Shipyard > Remodel: its menu. @addr 1E5F:EA4D */
export function shipyard_cmd_remodel(): void {
    if (fleet_count_active_ships() === 0) {
        return;
    }
    while (with_menu(MENU, (items) => building_command(4, items, (i) => g.remodel_cmds(i))) !== CANCELLED) { // read each time
        building_restore_screen();
    }
}
