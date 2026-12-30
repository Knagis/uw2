// Harbor > Moor: the dock of a capital keeps up to five of the hero's ships. He can store one, fetch one, or exchange one for another (port.md
// section 6). A moored ship has a place from SLOT_DOCK_FIRST on, with the port in place of the captain.
import { G, g } from "../../gen/globals.ts";
import type { PersonId, PortId, ShipSlotId, ShipTypeId } from "../../gen/ids.ts";
import { CARGO_PLACES, DOCK_SLOTS, FLEET_SHIPS, ID_NONE, PORT_DOCK_FLAG, SHIP_TEMPLATE_FIRST, SLOT_DOCK_FIRST } from "../../gen/limits.ts";
import type { Ship } from "../../gen/types.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { uint_min } from "../../kl/math.ts";
import { pal_fade_to_target, pal_set_target } from "../../kl/pal/fade.ts";
import { mem_fill } from "../../kl/str.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { call_handler } from "../../machine/far_call.ts";
import { s16, shl16, u16, u8 } from "../../x86/int.ts";
import { first_mate_says, fleet_list_free_mates, new_captain, person_list_hero_and_crew, Post } from "../core/crew.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { text_print_message } from "../core/messages.ts";
import { person_ptr, port_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { set_hit_rect, ui_menu } from "../ui/menu.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { dialog_vendor_say, vendor_says, vendor_says_ours } from "../ui/talk.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { building_draw_screen, building_draw_wall_backdrop, building_restore_screen, ui_draw_parchment, with_menu } from "./building.ts";
import { vendor_asks } from "./questions.ts";
import { durability_with_hull, ship_card_of_slot } from "./ship_card.ts";
import { fleet_count_active_ships, free_fleet_places, is_being_built, is_free, is_ship, SHIP, ship_compact_slots, ship_list_free_slots, ship_list_not_hero_captained, ship_swap_slots } from "./ships.ts";
import { free_ship_record } from "./shipyard_buy.ts";
import { HULL } from "./shipyard_trade_in.ts";
import { Building } from "./town.ts";

/** Ships that fit into the dock of a port. */
const MOORED_MOST = 5;

/** Messages. */
const Say = {
    is_this_ok: 201, some_stored: 276, none_stored: 277, only_flagship: 279, store_which: 280, dismiss: 281, stored: 282, no_ship_here: 283,
    commission_which: 284, no_mate: 285, commissioned: 286, exchanged: 287, full: 288, moored_ships: 1395, greeting: 56,
} as const;
const MENU = 8;

const LIST_TOP = 200;
const ROW_H = 16;

/** supply_t.captain of a ship in the dock of this port. */
const in_dock_here = (): PersonId => u8(g.cur_port | PORT_DOCK_FLAG);

/** Writes the names of the ships in the dock into their window. They are the items for `ui_grid_picker(u8(g.moor_stored_count), 1, ...)`. @addr 1E5F:A17B */
export function harbor_draw_dock_list(): void {
    g.text_left = 62;
    g.text_right = 77;
    text_puts(G.str_moored_colors);
    for (let i: u8 = 0; i < g.moor_stored_count; i++) {
        const y = s16(LIST_TOP + i * ROW_H);
        const slot = g.moor_slots(i);
        text_set_pos(s16(g.text_left), y);
        text_printf(G.fmt_moored_ship, ship_ptr(ship_slot_ptr(slot).ship).name);
        g.set_list_result(i, slot);
        set_hit_rect(i, s16(shl16(g.text_left, 3)), y, 128, ROW_H);
    }
    set_hit_rect(g.moor_stored_count, 480, 160, 160, 136);
}

/** The places of the docks, in all ports together. */
function* dock_slots(): Generator<ShipSlotId> {
    for (let i = 0; i < DOCK_SLOTS.count; i++) {
        yield SLOT_DOCK_FIRST + i;
    }
}

const is_moored_here = (slot: ShipSlotId): boolean => supply_ptr(slot).captain === in_dock_here() && is_ship(ship_slot_ptr(slot));

/** Looks what there is: ships, captains, ships in the dock of this port and places for more. Then draws the list. @addr 1E5F:A220 */
export function harbor_dock_menu(): void {
    g.moor_fleet_count = s16(fleet_count_active_ships());
    g.moor_captain_count = s16(uint_min(person_list_hero_and_crew(), FLEET_SHIPS));
    mem_fill(MOORED_MOST, ID_NONE, G.moor_slots);
    g.moor_room = s16(ship_list_free_slots()); // replaced below; the list stays
    g.moor_stored_count = 0;
    for (const slot of dock_slots()) {
        if (is_moored_here(slot)) {
            g.set_moor_slots(u16(g.moor_stored_count), slot);
            g.moor_stored_count++;
        }
    }
    g.moor_room = g.moor_stored_count;
    for (const slot of dock_slots()) {
        if (g.moor_room >= MOORED_MOST) {
            break;
        }
        if (is_free(ship_slot_ptr(slot))) {
            g.set_moor_slots(u16(g.moor_room), slot);
            g.moor_room++;
        }
    }
    gfx_fill_rect(62, LIST_TOP, 16, MOORED_MOST * ROW_H, 7);
    harbor_draw_dock_list();
}

/** A place for one more ship in the dock of this port, by the same rules. Undefined: five are here, or all docks together are full. */
function free_dock_place(): ShipSlotId | undefined {
    const slots = [...dock_slots()];
    return slots.filter(is_moored_here).length < MOORED_MOST ? slots.find((slot) => is_free(ship_slot_ptr(slot))) : undefined;
}

/**
 * Option `ruler_ships`: a new ship of this type with this hull is in the dock of this port now, fitted out like a used one, without guns, sailors and supplies. Returns it, because it needs a name.
 * Undefined: there is no room for it, or all of the hero's ship records are taken.
 */
export function new_ship_in_dock(type: ShipTypeId, hull: u8): Ship | undefined {
    const slot = free_dock_place(), record = free_ship_record(), ship = ship_ptr(record);
    if (slot === undefined || ship.type !== ID_NONE) {
        return undefined;
    }
    const model = ship_type_ptr(type), { flags, max_guns, max_sailors } = ship_ptr(u8(type + SHIP_TEMPLATE_FIRST)), durability = durability_with_hull(model, hull);
    Object.assign(ship, { type, flags: u8((flags & ~HULL) | hull), max_guns, max_sailors, max_cargo: u16(model.capacity - max_guns - max_sailors) });
    Object.assign(ship_slot_ptr(slot), { sailors: 0, durability, max_durability: durability, turn: model.turn, power: model.power, guns: 0, ship: record, status: SHIP });
    const supply = supply_ptr(slot);
    Object.assign(supply, { water: 0, food: 0, lumber: 0, shot: 0, lookout: 25, helm: 50, load: 0, captain: in_dock_here(), morale: 0, figurehead: 0 });
    for (let i = 0; i < CARGO_PLACES; i++) {
        supply.set_cargo_goods(i, ID_NONE);
        supply.set_cargo_qty(i, 0);
    }
    return ship;
}

/** The player chooses one of the ships in the dock. Undefined: Esc. */
function choose_moored_ship(): ShipSlotId | undefined {
    dialog_vendor_say(Say.commission_which);
    const row = ui_grid_picker(u8(g.moor_stored_count), 1, Grid.cancellable);
    return row === CANCELLED ? undefined : u8(g.list_result(row));
}

/** Moor > Store: a ship of the fleet goes into the dock. Not the flagship. Its sailors leave, its captain is an ordinary mate again. @addr 1E5F:A319 */
export function harbor_moor_store(): void {
    if (g.moor_fleet_count === 0) {
        return;
    }
    const ships = ship_list_not_hero_captained();
    if (ships === 0) {
        first_mate_says(Say.only_flagship);
        return;
    }
    if (g.moor_room === g.moor_stored_count) {
        vendor_says(Say.full);
        return;
    }
    let from: ShipSlotId;
    for (;;) {
        ui_draw_parchment();
        dialog_vendor_say(Say.store_which);
        const chosen = choose_from_list(List.ship, ships);
        if (chosen === undefined) {
            return;
        }
        from = u8(chosen);
        const { sailors } = ship_card_of_slot(from);
        if (sailors === 0 ? vendor_asks(Say.is_this_ok) : vendor_asks(Say.dismiss, sailors)) {
            break;
        }
    }
    const to = g.moor_slots(u16(g.moor_stored_count));
    ship_swap_slots(from, to);
    const moored = supply_ptr(to);
    supply_ptr(from).morale = moored.morale = 0;
    ship_slot_ptr(from).sailors = ship_slot_ptr(to).sailors = 0;
    supply_ptr(from).captain = ID_NONE;
    person_ptr(moored.captain).post = Post.navigator;
    moored.captain = in_dock_here();
    vendor_says(Say.stored);
}

/**
 * The first place in the fleet for a ship from the dock. There is one, or the caller would have said that there is none. A ship that waits for the hero in a Shipyard doesn't count, so the other one takes
 * its place: option `gift_ship_place`.
 */
function free_place(): ShipSlotId {
    let slot: ShipSlotId = 0;
    while (slot < SLOT_DOCK_FIRST && (opt.gift_ship_place ? !is_free(ship_slot_ptr(slot)) : is_ship(ship_slot_ptr(slot)))) {
        slot++;
    }
    return slot;
}

/** The port in whose Shipyard a ship with a place in the fleet waits for the hero. */
function waits_in(): PortId {
    let slot: ShipSlotId = 0;
    while (slot < SLOT_DOCK_FIRST - 1 && !is_being_built(ship_slot_ptr(slot))) {
        slot++;
    }
    return u8(supply_ptr(slot).captain & ~PORT_DOCK_FLAG);
}

/** Moor > Commission: a ship in the dock sails with the fleet again, without sailors. The first free mate becomes its captain. @addr 1E5F:A458 */
export function harbor_moor_commission(): void {
    harbor_draw_dock_list();
    if (g.moor_stored_count === 0) {
        vendor_says(Say.no_ship_here);
        return;
    }
    if (g.moor_captain_count === g.moor_fleet_count) {
        first_mate_says(Say.no_mate);
        return;
    }
    if (opt.gift_ship_place && free_fleet_places() === 0) {
        vendor_says_ours("moor_no_place", port_ptr(waits_in()).name);
        return;
    }
    let from: ShipSlotId;
    do {
        building_draw_wall_backdrop();
        harbor_draw_dock_list();
        const chosen = choose_moored_ship();
        if (chosen === undefined) {
            return;
        }
        from = chosen;
        ship_card_of_slot(from);
    } while (!vendor_asks(Say.is_this_ok));

    const to = free_place();
    ship_swap_slots(to, from);
    const [supply, old_supply] = [supply_ptr(to), supply_ptr(from)];
    supply.morale = old_supply.morale = 0;
    ship_slot_ptr(to).sailors = ship_slot_ptr(from).sailors = 0;
    const captain = new_captain(fleet_list_free_mates());
    supply.captain = captain;
    person_ptr(captain).post = Post.captain;
    old_supply.captain = in_dock_here();
    vendor_says(Say.commissioned);
}

/**
 * Moor > Exchange: a ship of the fleet, the flagship too, for one in the dock. Its captain and its sailors go to the other ship; those that don't
 * find room there leave.
 * @addr 1E5F:A59A
 */
export function harbor_moor_exchange(): void {
    if (g.moor_fleet_count === 0) {
        return;
    }
    if (g.moor_stored_count === 0) {
        vendor_says(Say.no_ship_here);
        return;
    }
    for (;;) {
        building_draw_wall_backdrop();
        const ships = fleet_count_active_ships();
        dialog_vendor_say(Say.store_which);
        const chosen = choose_from_list(List.ship, ships);
        if (chosen === undefined) {
            return;
        }
        const ours = u8(chosen);
        const place = ship_card_of_slot(ours);
        harbor_draw_dock_list();
        const moored = choose_moored_ship();
        if (moored === undefined) {
            return;
        }
        const other = ship_card_of_slot(moored);
        const bunks = ship_ptr(other.ship).max_sailors;
        const too_many = s16(place.sailors) > s16(bunks);
        if (too_many ? vendor_asks(Say.dismiss, u16(place.sailors - bunks)) : vendor_asks(Say.is_this_ok)) {
            exchange(ours, moored, bunks);
            return;
        }
    }
}

function exchange(ours: ShipSlotId, moored: ShipSlotId, bunks: u16): void {
    ship_swap_slots(ours, moored); // from here on the places hold each other's ship
    const [supply, stored] = [supply_ptr(ours), supply_ptr(moored)];
    supply.morale = stored.morale;
    stored.morale = 0;
    ship_slot_ptr(ours).sailors = uint_min(ship_slot_ptr(moored).sailors, bunks);
    ship_slot_ptr(moored).sailors = 0;
    supply.captain = stored.captain;
    stored.captain = in_dock_here();
    vendor_says(Say.exchanged);
}

/** Harbor > Moor: its menu. Always returns 0: the hero is still here. @addr 1E5F:A6F6 */
export function harbor_cmd_moor(): s16 {
    pal_set_target(G.info_palette);
    pal_fade_to_target();
    with_menu(MENU, (items) => {
        ui_window_open(60, 160, 19, 136, 0);
        text_print_message(Say.moored_ships);
        let item: u8;
        do {
            harbor_dock_menu();
            if (g.moor_stored_count === 0) {
                dialog_vendor_say(Say.none_stored, g.moor_room);
            } else {
                dialog_vendor_say(Say.some_stored, g.moor_stored_count, g.moor_room);
            }
            item = ui_menu(60, 64, 3, items, 1);
            if (item !== CANCELLED) {
                call_handler(g.moor_cmds(item));
            }
            building_restore_screen();
            ship_compact_slots();
        } while (item !== CANCELLED);
    });
    ui_window_close();
    pal_select_time_of_day();
    building_draw_screen(Building.harbor);
    dialog_vendor_say(Say.greeting);
    return 0;
}
