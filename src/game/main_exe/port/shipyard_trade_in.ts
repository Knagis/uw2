// Ships that the Shipyard takes: Sell, and a ship in part payment for another one ("trade-in"), which is needed if no mate is free to sail one more ship
// or the fleet has ten already (port.md section 4). Which ship it is, who sails it and where the other one goes is in four globals: g.traded_in_ship,
// g.shipyard_swap_slot, g.shipyard_target_slot and g.shipyard_captain.
import { g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { CARGO_PLACES, FLEET_SHIPS, ID_NONE, MATES_MOST, PORT_DOCK_FLAG, SLOT_DOCK_FIRST, SUPPLIES } from "../../gen/limits.ts";
import type { ShipType, Supply } from "../../gen/types.ts";
import { uint_min } from "../../kl/math.ts";
import { mem_fill } from "../../kl/str.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, s16, type s32, u16, u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { crew_say_first_mate_first, Post } from "../core/crew.ts";
import { text_print_message } from "../core/messages.ts";
import { person_ptr, port_economy_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { dialog_vendor_say, ui_clear_window_text, vendor_says } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { CARGO_ROWS, CargoRows, Kind } from "./cargo_dialog.ts";
import { receive_gold } from "./gold.ts";
import { first_mate_asks, vendor_asks } from "./questions.ts";
import { ship_card_of_slot } from "./ship_card.ts";
import { fleet_count_active_ships, GUN_KIND, is_being_built, is_free, ship_being_built_here, ship_cargo_used, ship_list_not_hero_captained, ship_name, ship_remove } from "./ships.ts";
import { port_rate_average, ui_refresh_panels } from "./side_panels.ts";

/** Messages. */
const Say = {
    no_mate: 166, trade_one_in: 167, which_one: 200, is_this_ok: 201, last_ship: 208, sell_flagship: 209, new_flagship: 210, cargo_left: 211, crew_left: 212,
    offer: 213, as_you_wish: 214,
} as const;

/** ship_t.flags: the wood of the hull, 0 Teak to 5 Steel. */
export const HULL = 7;

/** What the port's prices make of a price in tens of gold: the gold to pay. */
export const in_gold = (tens: number): s32 => lmul(ldiv(lmul(tens, u8(port_rate_average()) + 50), 100), 10);

/** Price of a new ship with this hull, in tens of gold and before the port's prices. */
export const tens_with_hull = (type: ShipType, hull: u8): s32 => {
    const price = s16(type.price);
    return ldiv(lmul(price, 4), 5) + ldiv(lmul(price, hull), 10) as s32;
};

/** What this ship would cost new, here and with its hull. The Shipyard pays half of it. @addr 1E5F:CF96 */
export function shipyard_ship_quote(slot: ShipSlotId): s32 {
    const ship = ship_ptr(ship_slot_ptr(slot).ship);
    return in_gold(tens_with_hull(ship_type_ptr(ship.type), ship.flags & HULL));
}

/** What the Shipyard gives for the ship. */
export const resale_value = (slot: ShipSlotId): s32 => ldiv(shipyard_ship_quote(slot), 2);

/**
 * Finds someone for one more ship: the first mate who isn't a captain. Returns 1, or 0 if there is none. Option `captains_without_jobs`: the first one without a job of his own
 * (Post.navigator), if there is one.
 * @addr 1E5F:D676
 */
export function shipyard_find_officer(): s16 {
    for (const only_without_job of opt.captains_without_jobs ? [true, false] : [false]) {
        for (let place = 0; place < MATES_MOST; place++) {
            const mate = g.mate_roster(place);
            if (mate !== ID_NONE && person_ptr(mate).post > Post.captain && (!only_without_job || person_ptr(mate).post === Post.navigator)) {
                g.shipyard_captain = mate;
                return 1;
            }
        }
    }
    return 0;
}

/** Guns and sailors of the traded-in ship go to the ship in `slot`, as many as it has room for. */
function take_over_crew(slot: ShipSlotId): void {
    const [place, old] = [ship_slot_ptr(slot), ship_slot_ptr(g.traded_in_ship)];
    const ship = ship_ptr(place.ship);
    const kind = old.status & GUN_KIND;
    place.guns = u8(uint_min(old.guns, ship.max_guns));
    place.status &= ~GUN_KIND;
    if (place.guns !== 0) {
        place.status |= opt.trade_in_guns ? kind : old.status & GUN_KIND; // if it's the same ship, its kind is gone by now
    }
    place.sailors = uint_min(old.sailors, ship.max_sailors);
}

/** Everything in the hold of the traded-in ship, water and food in whole barrels. Rows for nothing are left out. */
function list_cargo(rows: CargoRows): void {
    const supply = supply_ptr(g.traded_in_ship);
    let row: u8 = 0;
    const add = (kind: u8, amount: u16): void => rows.set(row++, kind, amount);
    const barrels = (tenths: u16): u16 => u16(idiv16(s16(tenths), 10));
    for (const [kind, amount] of [
        [Kind.water, barrels(supply.water)], [Kind.food, barrels(supply.food)], [Kind.lumber, supply.lumber], [Kind.shot, supply.shot],
    ] as const) {
        if (amount !== 0) {
            add(kind, amount);
        }
    }
    for (let i = 0; i < CARGO_PLACES; i++) {
        if (supply.cargo_goods(i) !== ID_NONE) {
            add(supply.cargo_goods(i), supply.cargo_qty(i));
        }
    }
}

/**
 * The traded-in ship is emptied: its guns and sailors go to the ship in `slot`. So does its cargo, if `keep_cargo` isn't 0 and it fits; else it
 * comes into the two arrays (see CargoRows), for ship_redistribute_leftover_2. Both callers give the same ship for both, so nothing moves, and its
 * guns lose their kind: they are "None" from now on.
 * @addr 1E5F:D6AA
 */
export function shipyard_unload_tradein(slot: ShipSlotId, amounts: u16, kinds: u16, keep_cargo: s16): void {
    mem_fill(CARGO_ROWS, ID_NONE, kinds);
    take_over_crew(slot);
    if (keep_cargo === 0 || ship_cargo_used(g.traded_in_ship) > s16(ship_ptr(ship_slot_ptr(slot).ship).max_cargo)) {
        list_cargo(new CargoRows(kinds, amounts));
        return;
    }
    const [supply, old] = [supply_ptr(slot), supply_ptr(g.traded_in_ship)];
    supply.water = old.water;
    supply.food = old.food;
    supply.lumber = old.lumber;
    supply.shot = old.shot;
    for (let i = 0; i < CARGO_PLACES; i++) {
        supply.set_cargo_goods(i, old.cargo_goods(i));
        supply.set_cargo_qty(i, old.cargo_qty(i));
    }
}

/** The captain of a ship that is given away is an ordinary mate again. If it's the hero, he takes over the ship in g.shipyard_swap_slot first. */
export function release_captain(supply: Supply): void {
    if (g.shipyard_swap_slot !== ID_NONE) {
        const flagship = supply_ptr(g.shipyard_swap_slot);
        supply.captain = flagship.captain;
        flagship.captain = g.hero_id;
    }
    person_ptr(supply.captain).post = Post.navigator;
}

/**
 * Sells g.traded_in_ship with everything on board. If it was the flagship, the hero takes over the ship in g.shipyard_swap_slot. The captain without a
 * ship is an ordinary mate again.
 * @addr 1E5F:D870
 */
export function shipyard_sell_tradein(): void {
    const slot = g.traded_in_ship;
    release_captain(supply_ptr(slot));
    const gold = resale_value(slot);
    receive_gold(gold);
    report_sale(slot, gold);
    ship_remove(slot);
    ui_refresh_panels();
}

/** Tells the listeners that a ship is gone, while its record is still there. */
export function report_sale(slot: ShipSlotId, gold: s32): void {
    gameEvent?.({ kind: "shipSold", port: g.cur_port, type: ship_ptr(ship_slot_ptr(slot).ship).type, name: ship_name(slot), gold });
}

/**
 * The player chooses a ship of the fleet to sell; the answer, also in g.traded_in_ship, is ID_NONE after Esc. `ask_new_flagship`: if it is the flagship,
 * which one should be it instead (g.shipyard_swap_slot)? Else the hero becomes the captain of the ship that he gets for it.
 * @addr 1E5F:D8EF
 */
export function shipyard_select_ship_sell(ask_new_flagship: s16): ShipSlotId {
    for (;;) {
        g.shipyard_swap_slot = g.traded_in_ship = ID_NONE;
        dialog_vendor_say(Say.which_one);
        const chosen = choose_from_list(List.ship, fleet_count_active_ships());
        if (chosen === undefined) {
            return g.traded_in_ship;
        }
        const slot = u8(chosen);
        g.traded_in_ship = slot;
        ship_card_of_slot(slot);
        if (!vendor_asks(Say.is_this_ok)) {
            continue;
        }
        const { captain } = supply_ptr(slot);
        if (captain === g.hero_id && !gives_up_flagship(ask_new_flagship !== 0)) {
            continue;
        }
        g.shipyard_captain = captain;
        return slot;
    }
}

/** The first mate asks whether the hero really wants to sell his own ship, and perhaps which one he takes instead. False: NO, or Esc. */
function gives_up_flagship(ask_new_one: boolean): boolean {
    crew_say_first_mate_first();
    text_print_message(Say.sell_flagship);
    let sells = ui_yes_no() !== 0;
    if (sells && ask_new_one) {
        ui_clear_window_text();
        text_print_message(Say.new_flagship);
        const other = choose_from_list(List.ship, ship_list_not_hero_captained());
        if (other === undefined) {
            sells = false;
        } else {
            g.shipyard_swap_slot = u8(other);
        }
    }
    ui_window_close();
    return sells;
}

/**
 * The ship that is ready in this port. Moor > Commission in another port can have taken its place in the fleet; then it is in a dock and marked as waiting there, where nothing was ordered, and with option
 * `gift_ship_place` it is found again.
 */
export function ship_ready_here(): ShipSlotId | undefined {
    const here = ship_being_built_here();
    if (here !== undefined || !opt.gift_ship_place) {
        return here;
    }
    for (let slot: ShipSlotId = 0; slot < SUPPLIES.count; slot++) {
        if (is_being_built(ship_slot_ptr(slot)) && port_economy_ptr(u8(supply_ptr(slot).captain & ~PORT_DOCK_FLAG)).build_days === ID_NONE) {
            return slot;
        }
    }
    return undefined;
}

/**
 * Who sails one more ship, and where in the fleet is room for it? Sets g.shipyard_captain and g.shipyard_target_slot. If nobody is free or there are
 * ten ships, the player must give one of them in part payment. Returns 0 if he doesn't want to. If a ship that is being built has
 * the last place (see options `new_ship_full_slots` and `gift_ship_place`), g.shipyard_target_slot stays ID_NONE: right for that ship, which can stay there, but a used ship
 * is written somewhere into memory then, and a new one that was built in a dock stays in it, where nobody finds it again.
 * @addr 1E5F:D9E9
 */
export function shipyard_assign_captain(): s16 {
    g.shipyard_swap_slot = g.traded_in_ship = ID_NONE;
    let needs_trade_in = false;
    if (shipyard_find_officer() === 0) {
        vendor_says(Say.no_mate);
        needs_trade_in = true;
    }
    const place = free_place(), is_used = g.shipyard_is_new_order === 0;
    const is_missing = is_used ? opt.new_ship_full_slots || opt.gift_ship_place : opt.gift_ship_place && !is_in_fleet(ship_ready_here());
    const no_place = place === undefined && is_missing;
    if (fleet_count_active_ships() === FLEET_SHIPS || no_place) {
        needs_trade_in = true;
    }
    if (needs_trade_in) {
        vendor_says(Say.trade_one_in);
        g.shipyard_target_slot = shipyard_select_ship_sell(0);
        return g.shipyard_target_slot === ID_NONE ? 0 : 1;
    }
    g.shipyard_target_slot = place ?? g.shipyard_target_slot;
    return 1;
}

const is_in_fleet = (slot: ShipSlotId | undefined): boolean => (slot ?? SLOT_DOCK_FIRST) < SLOT_DOCK_FIRST;

/** The first place in the fleet without a ship, also without one that is being built. */
function free_place(): ShipSlotId | undefined {
    let slot: ShipSlotId = 0;
    while (slot < SLOT_DOCK_FIRST && !is_free(ship_slot_ptr(slot))) {
        slot++;
    }
    return slot === SLOT_DOCK_FIRST ? undefined : slot;
}

/** Shipyard > Sell: one ship after another, until the player presses Esc or only one is left. @addr 1E5F:E401 */
export function shipyard_cmd_sell(): void {
    for (;;) {
        const ships = fleet_count_active_ships();
        if (ships === 0) {
            return;
        }
        if (ships === 1) {
            vendor_says(Say.last_ship);
            return;
        }
        if (shipyard_select_ship_sell(1) === ID_NONE) {
            return;
        }
        const slot = g.traded_in_ship;
        if (ship_cargo_used(slot) !== 0 && !first_mate_asks(Say.cargo_left)) {
            continue;
        }
        if (ship_slot_ptr(slot).sailors !== 0 && !first_mate_asks(Say.crew_left)) {
            continue;
        }
        if (vendor_asks(Say.offer, resale_value(slot))) {
            shipyard_sell_tradein();
        } else {
            vendor_says(Say.as_you_wish);
        }
    }
}
