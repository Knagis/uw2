// Ships that the Shipyard sells: a used one at once, or a new one, which takes days to build and is handed over when the hero comes back (port.md
// section 4). For g.traded_in_ship, g.shipyard_target_slot and g.shipyard_captain see shipyard_trade_in.ts.
import { G, g } from "../../gen/globals.ts";
import type { ShipId, ShipSlotId, ShipTypeId } from "../../gen/ids.ts";
import { CARGO_PLACES, ID_NONE, PORT_DOCK_FLAG, SHIP_TEMPLATE_FIRST, SLOT_DOCK_FIRST, SUPPLIES } from "../../gen/limits.ts";
import type { ShipType } from "../../gen/types.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { NEGOTIATION_PERCENT } from "../../shared/rules.ts";
import { idiv16, imul16, s16, s32, u16, u32, u8, udiv16 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { crew_find_by_post, crew_say_bookkeeper_first, Post } from "../core/crew.ts";
import { fill_list } from "../core/lists.ts";
import { can_negotiate } from "../core/mate_jobs.ts";
import { text_print_message } from "../core/messages.ts";
import { person_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr, used_ships_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List, ListFlag, NOTHING_CHOSEN, ui_list_window } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { name_ship } from "../ui/name_entry.ts";
import { ask_number, starting_with } from "../ui/number_pad.ts";
import { dialog_vendor_say, vendor_says } from "../ui/talk.ts";
import { ui_open_window, ui_window_close } from "../ui/window.ts";
import { building_draw_screen } from "./building.ts";
import { CargoRows, ship_redistribute_leftover_2, with_cargo_rows } from "./cargo_dialog.ts";
import { fleet_draw_crew_list } from "./crew_table.ts";
import { vendor_asks } from "./questions.ts";
import { CardOf, ship_card_draw, shipyard_draw_durability, used_durability } from "./ship_card.ts";
import { is_being_built, SHIP, SHIP_BEING_BUILT, ship_compact_slots, ship_list_free_slots, ship_name, ship_swap_slots } from "./ships.ts";
import { shipyard_capacity_control } from "./shipyard_remodel.ts";
import {
    HULL, in_gold, release_captain, report_sale, resale_value, shipyard_assign_captain, shipyard_select_ship_sell, shipyard_sell_tradein, shipyard_unload_tradein,
    tens_with_hull,
} from "./shipyard_trade_in.ts";
import { sells_to_hero } from "./ship_steps.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import { Building } from "./town.ts";

/** Messages. */
const Say = {
    trade_one_in: 167, buy_this_one: 193, price_used: 194, how_much: 195, mate_guesses: 196, angry: 197, refused: 198, name_it: 199, no_gold: 239,
    ready: 250, builds_no_ships: 251, new_ship: 252, this_model: 253, which_hull: 254, is_this_ok: 255, price_new: 256, starts_building: 257,
    not_ready: 261, days_to_build: 262, take_it_now: 263, keeps_it: 265, dock_full: 377, accepts: 863,
} as const;

const ACCOUNTING = 2; // person_t.skills
const ANGRY = 2; // g.day_flags: the Shipyard has thrown the hero out


/** The first record that no ship uses. If there is none, that of ship 0, which gets lost. */
export function free_ship_record(): ShipId {
    for (let ship = 0; ship < SHIP_TEMPLATE_FIRST; ship++) {
        if (ship_ptr(ship).type === ID_NONE) {
            return ship;
        }
    }
    return 0;
}

/**
 * Puts a used ship of this type into g.shipyard_target_slot, as it was fitted out before, and lets the player name it. It has no guns, sailors and
 * supplies, but after a trade-in those guns and sailors that were in this place and that it has room for.
 * @addr 1E5F:D03A
 */
export function shipyard_write_bought_ship(type: ShipTypeId): void {
    const [model, used] = [ship_type_ptr(type), ship_ptr(u8(type + SHIP_TEMPLATE_FIRST))];
    const [supply, place] = [supply_ptr(g.shipyard_target_slot), ship_slot_ptr(g.shipyard_target_slot)];
    const record = free_ship_record();
    const ship = ship_ptr(record);
    ship.max_guns = model.max_guns;
    ship.type = type;
    ship.flags = used.flags;
    ship.max_sailors = used.max_sailors;
    ship.max_cargo = u16(model.capacity - ship.max_guns - ship.max_sailors);

    place.durability = place.max_durability = used_durability(model);
    place.turn = model.turn;
    place.power = model.power;
    place.ship = record;
    if (g.traded_in_ship === ID_NONE) {
        place.guns = 0;
        place.sailors = 0;
        place.status = SHIP;
    } else {
        place.guns = u8(uint_min(place.guns, ship.max_guns));
        place.sailors = uint_min(place.sailors, ship.max_sailors);
    }

    supply.water = supply.food = supply.lumber = supply.shot = 0;
    supply.lookout = 25;
    supply.helm = 50;
    supply.captain = g.shipyard_captain;
    supply.load = 0;
    supply.figurehead = 0;
    for (let i = 0; i < CARGO_PLACES; i++) {
        supply.set_cargo_goods(i, ID_NONE);
        supply.set_cargo_qty(i, 0);
    }

    dialog_vendor_say(Say.name_it);
    name_ship(ship);
}

/** The bookkeeper tells how low the Shipyard will go, if there is one: exactly if he knows Accounting, else 5 % too low to 4 % too high. Returns what he said. */
function bookkeeper_guesses(lowest: s32): s32 | undefined {
    const bookkeeper = crew_find_by_post(Post.bookkeeper);
    if (bookkeeper === ID_NONE) {
        return undefined;
    }
    const percent = 95 + (person_ptr(bookkeeper).skills & ACCOUNTING ? 5 : u8(rand_n(10)));
    crew_say_bookkeeper_first();
    const guess = ldiv(lmul(percent, lowest), 100);
    text_print_message(Say.mate_guesses, guess);
    ui_wait_key_caret();
    ui_window_close();
    return guess;
}

/** Option `pad_bookkeeper_offer`: the number that a bookkeeper has said last in this Shipyard, and for which price. */
class Said {
    #price: s32 = 0;
    #guess: s32 | undefined;

    public heard(price: s32, guess: s32): void {
        [this.#price, this.#guess] = [price, guess];
    }
    /** What he said for this price, if he did. */
    public for(price: s32): s32 | undefined {
        return price === this.#price ? this.#guess : undefined;
    }
    public forget(): void {
        this.#guess = undefined;
    }
}
/** @unsaved forgotten when the hero comes into the Shipyard and when he leaves it (shipyard_main); a game is never saved in there */
export const bookkeeper_said = new Said();

/**
 * The player offers less than the price. Returns what he pays, or undefined if the Shipyard doesn't accept it; one time in five it gets so angry that
 * the hero isn't welcome for the rest of the day. The lowest price goes by the hero's Charm, with option `mate_jobs` also by Negotiation. Esc at the number pad: he takes the ship for the whole price. Option `pad_bookkeeper_offer`: the number pad begins with what the
 * bookkeeper has said.
 */
function haggle(price: s32, funds: s32): { readonly pays: s32 | undefined } {
    const less = g.hero.charm + (can_negotiate() ? 5 * NEGOTIATION_PERCENT : 0);
    const lowest = ldiv(lmul(s16(500 - less), price), 500);
    const guess = bookkeeper_guesses(lowest);
    if (guess !== undefined && opt.pad_bookkeeper_offer) {
        bookkeeper_said.heard(price, guess);
    }
    dialog_vendor_say(Say.how_much);
    const most = Math.min(funds, price) as s32;
    const said = opt.pad_bookkeeper_offer ? bookkeeper_said.for(price) : undefined;
    const offer = starting_with(said === undefined ? undefined : Math.min(said, most) as s32, () => ask_number(0, most));
    if (offer === undefined) {
        return { pays: opt.ship_haggle_esc ? undefined : price };
    }
    if (offer >= lowest) {
        vendor_says(Say.accepts, offer);
        return { pays: offer };
    }
    if (rand_n(5) === 0) {
        g.day_flags |= ANGRY;
        vendor_says(Say.angry);
    } else {
        vendor_says(Say.refused);
    }
    return { pays: undefined };
}

/**
 * The price, haggling, paying, and the name of the ship. `price_tens`: in tens of gold, before the port's prices. What the Shipyard gives for a
 * traded-in ship counts as gold. Returns 1 if the hero has bought it.
 * @addr 1E5F:DC0D
 */
export function shipyard_negotiate_purchase(type: ShipTypeId, price_tens: u16): s16 {
    const price = in_gold(price_tens);
    const traded_in = g.traded_in_ship;
    let funds = s32(g.gold);
    let credit: s32 = 0;
    if (traded_in !== ID_NONE) {
        credit = resale_value(traded_in);
        funds = s32(funds + credit);
        g.shipyard_captain = supply_ptr(traded_in).captain;
    }
    const is_new = g.shipyard_is_new_order !== 0;
    const { pays } = vendor_asks(is_new ? Say.price_new : Say.price_used, price) ? { pays: price } : haggle(price, funds);
    if (pays === undefined) {
        return 0;
    }
    if (funds < pays) {
        vendor_says(Say.no_gold);
        return 0;
    }
    g.gold = u32(funds - pays);
    ui_refresh_panels();
    with_cargo_rows((amounts, kinds) => {
        const left = new CargoRows(kinds, amounts);
        left.set_kind(0, ID_NONE);
        if (traded_in !== ID_NONE) {
            report_sale(traded_in, credit);
            shipyard_unload_tradein(traded_in, amounts, kinds, 0);
            if (opt.trade_in_record || (is_new && opt.new_ship_full_slots)) {
                ship_ptr(ship_slot_ptr(traded_in).ship).type = ID_NONE;
            }
        }
        shipyard_write_bought_ship(type);
        gameEvent?.({ kind: "shipBought", port: g.cur_port, type, name: ship_name(g.shipyard_target_slot), gold: pays, is_new });
        share_out(left, amounts, kinds);
    });
    return 1;
}

/** If something of the traded-in ship's cargo is left over, the other ships can take it. */
function share_out(left: CargoRows, amounts: u16, kinds: u16): void {
    if (left.kind(0) !== ID_NONE) {
        fleet_draw_crew_list();
        ship_redistribute_leftover_2(amounts, 0, kinds);
        building_draw_screen(Building.shipyard);
    }
}

// ------------------------------------------------------------ used ships
/** There is room for so many in used_ships_t. */
export const USED_SHIPS_FOR_SALE = 5;

/** Praises a type of ship. */
const praise = (type: ShipTypeId): void => vendor_says(g.ship_type_texts(type));

/** Shipyard > Used Ship. Option `earned_ships`: not everybody gets every ship. @addr 1E5F:E1F9 */
export function shipyard_cmd_used_ship(): void {
    g.shipyard_is_new_order = 0;
    if (shipyard_assign_captain() === 0) {
        return;
    }
    const stock = used_ships_ptr(0);
    const offers: u8[] = []; // for each row of the list, where in `stock` it is
    for (let i: u8 = 0; i < USED_SHIPS_FOR_SALE; i++) {
        if (stock.types(i) !== ID_NONE) {
            offers.push(i);
        }
    }
    const count = fill_list(offers.map((i: u8) => u8(stock.types(i) + SHIP_TEMPLATE_FIRST)));
    let row: s16;
    let type: ShipTypeId;
    do {
        row = ui_list_window(List.ship_model | ListFlag.close, count);
        if (row === NOTHING_CHOSEN) {
            return;
        }
        type = u8(g.list_result(u16(row)) - SHIP_TEMPLATE_FIRST);
        ship_card_draw(type, CardOf.used);
        praise(type);
    } while (!sells_to_hero(type) || !vendor_asks(Say.buy_this_one));
    if (shipyard_negotiate_purchase(type, ship_type_ptr(type).price) === 0) {
        return;
    }
    if (g.shipyard_captain !== g.hero_id) {
        person_ptr(g.shipyard_captain).post = Post.captain;
    }
    stock.set_types(offers[row]!, ID_NONE);
}

// ------------------------------------------------------------ new ships
/** This type can be had with any hull everywhere. */
const TEKKOUSEN = 22;
const HULLS = 6;

/** Durability of a new ship with this hull. */
const durability_with_hull = (type: ShipType, hull: u8): u8 => u8(uint_min(u16(idiv16(imul16(hull + 8, type.durability), 10)), 100));

/** The player chooses the wood for the hull; he can't leave the list. Returns 0 (Teak) to 5 (Steel). @addr 1E5F:DE80 */
export function shipyard_choose_hull(type_id: ShipTypeId): u8 {
    const type = ship_type_ptr(type_id);
    const { industry } = g.cur_port_economy;
    const hulls = type_id === TEKKOUSEN ? HULLS : udiv16(u16(industry - uint_min(500, industry)), 200) + 3;
    const count = fill_list(Array.from({ length: hulls }, (_, i) => s16(i)));
    for (;;) {
        dialog_vendor_say(Say.which_hull);
        let hull: s16 | undefined;
        do {
            hull = choose_from_list(List.hull, count);
        } while (hull === undefined);
        shipyard_draw_durability(durability_with_hull(type, u8(hull)));
        if (vendor_asks(Say.is_this_ok)) {
            return u8(hull);
        }
    }
}

/** Can a port with so much industry build it? */
const can_build = (type: ShipTypeId): boolean => u16(ship_type_ptr(type).industry_div10 * 10) <= g.cur_port_economy.industry;

/** What this Shipyard can build, as ships for List.ship_model. */
function list_models(): u16 {
    const row = g.shipyard_availability(g.cur_port_economy.shipyard_level);
    const models: s16[] = [];
    for (let i: u8 = 0; i < 8 && row.type(i) !== ID_NONE; i++) {
        if (can_build(row.type(i))) {
            models.push(u8(row.type(i) + SHIP_TEMPLATE_FIRST));
        }
    }
    return fill_list(models);
}

/**
 * The player orders a new ship: model, hull, price, name, room. It is in g.shipyard_target_slot from now on, but can't be used yet. Option `earned_ships`: not everybody gets every ship.
 * @addr 1E5F:DF3E
 */
export function shipyard_choose_model(): void {
    const count = list_models();
    let type_id: ShipTypeId;
    do {
        const chosen = choose_from_list(List.ship_model, count);
        if (chosen === undefined) {
            return;
        }
        type_id = u8(chosen - SHIP_TEMPLATE_FIRST);
        ship_card_draw(type_id, CardOf.model);
        praise(type_id);
    } while (!sells_to_hero(type_id) || !vendor_asks(Say.this_model));

    const type = ship_type_ptr(type_id);
    const hull = shipyard_choose_hull(type_id);
    if (shipyard_negotiate_purchase(type_id, u16(tens_with_hull(type, hull))) === 0) {
        return;
    }
    vendor_says(Say.starts_building);
    const slot = g.shipyard_target_slot;
    if (opt.new_ship_full_slots && g.traded_in_ship !== ID_NONE) {
        release_captain(supply_ptr(slot));
    }
    const [place, economy] = [ship_slot_ptr(slot), g.cur_port_economy];
    const ship = ship_ptr(place.ship);
    place.status = SHIP_BEING_BUILT;
    ship.flags = u8((ship.flags & ~HULL) | hull);
    place.durability = place.max_durability = durability_with_hull(type, hull);
    supply_ptr(slot).captain = u8(g.cur_port | PORT_DOCK_FLAG);
    ship_card_draw(type_id, CardOf.model);
    shipyard_draw_durability(place.durability);
    g.numpad_cancellable = 0;
    shipyard_capacity_control(slot);
    economy.build_days = u8(udiv16(u16((100 - udiv16(economy.industry, 50)) * type.durability), 100));
    vendor_says(Say.days_to_build, economy.build_days);
}

/** Shipyard > New Ship: an order, or the one that is being built. @addr 1E5F:E126 */
export function shipyard_cmd_new_ship(): void {
    g.shipyard_is_new_order = 1;
    g.shipyard_swap_slot = g.traded_in_ship = ID_NONE;
    const economy = g.cur_port_economy;
    if (economy.build_days !== ID_NONE) {
        shipyard_check_in_build();
        return;
    }
    if (!can_build(g.shipyard_availability(economy.shipyard_level).type(0))) {
        vendor_says(Say.builds_no_ships);
        return;
    }
    const free = ship_list_free_slots();
    if (g.list_result(0) < SLOT_DOCK_FIRST && (free !== 0 || !opt.new_ship_full_slots)) { // the docks are full, or the list is empty and this an old number
        mouse_hide();
        ui_open_window(21, 192, 30, 72, 0);
        text_print_message(Say.dock_full);
        ui_wait_key_caret();
        ui_window_close();
        mouse_show();
        return;
    }
    if (ship_list_free_slots() === 0) {
        vendor_says(Say.trade_one_in);
        g.shipyard_target_slot = shipyard_select_ship_sell(opt.new_ship_full_slots ? 1 : 0);
        if (g.shipyard_target_slot === ID_NONE) {
            return;
        }
    } else {
        g.shipyard_target_slot = u8(g.list_result(0));
    }
    vendor_says(Say.new_ship);
    shipyard_choose_model();
}

/** A ship has been ordered here: how many days it still takes, or it's ready. @addr 1E5F:DBD7 */
export function shipyard_check_in_build(): void {
    const days = g.cur_port_economy.build_days;
    if (days === 0) {
        shipyard_deliver_ship();
        return;
    }
    vendor_says(Say.not_ready, days, days === 1 ? G.str_day_singular : G.str_day_plural);
}

/** Where the ship is that is being built in this port. */
function built_here(): ShipSlotId {
    for (let slot = 0; slot < SUPPLIES.count; slot++) {
        if (supply_ptr(slot).captain === u8(g.cur_port | PORT_DOCK_FLAG) && is_being_built(ship_slot_ptr(slot))) {
            return slot;
        }
    }
    return 0;
}

/**
 * The new ship is ready. If the player takes it now, it sails with the fleet, perhaps in exchange for another ship. That one is sold together with its
 * crew and its cargo.
 * @addr 1E5F:DA80
 */
export function shipyard_deliver_ship(): void {
    const slot = built_here();
    g.shipyard_target_slot = ID_NONE;
    vendor_says(Say.ready);
    dialog_vendor_say(Say.take_it_now);
    ship_list_free_slots();
    if (ui_yes_no() === 0 || shipyard_assign_captain() === 0) {
        vendor_says(Say.keeps_it);
        return;
    }
    const place = ship_slot_ptr(slot);
    place.status = u8((place.status & ~SHIP_BEING_BUILT) | SHIP);
    const captain = g.shipyard_captain;
    supply_ptr(slot).captain = captain;
    if (captain !== g.hero_id) {
        person_ptr(captain).post = Post.captain;
    }
    g.cur_port_economy.build_days = ID_NONE;
    gameEvent?.({ kind: "shipDelivered", port: g.cur_port, type: ship_ptr(place.ship).type, name: ship_name(slot) });
    const target = g.shipyard_target_slot;
    if (target !== ID_NONE) {
        ship_swap_slots(slot, target);
    }
    const traded_in = g.traded_in_ship !== ID_NONE;
    if (traded_in) {
        g.traded_in_ship = slot;
    }
    if (!(traded_in && opt.trade_in_delivery)) {
        ship_compact_slots(); // the old ship is in `slot` now, and this may move it to another place
    }
    if (traded_in) {
        with_cargo_rows((amounts, kinds) => {
            shipyard_unload_tradein(opt.trade_in_delivery ? target : slot, amounts, kinds, 1);
            shipyard_sell_tradein();
            if (opt.trade_in_delivery) {
                ship_compact_slots();
            }
            share_out(new CargoRows(kinds, amounts), amounts, kinds);
        });
    }
    person_ptr(captain).post = captain === g.hero_id ? Post.commodore : Post.captain;
}
