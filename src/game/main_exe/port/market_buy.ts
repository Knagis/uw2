// The market: Buy Goods (port.md sections 3.2 and 3.3). The hero chooses goods, agrees to the price or haggles, chooses a ship and says how much
// he wants.
import { G, g } from "../../gen/globals.ts";
import type { GoodsId, ShipSlotId } from "../../gen/ids.ts";
import { CARGO_PLACES, FLEET_SHIPS, ID_NONE, MARKET_PLACES, PORT_DOCK_FLAG, PRICE_CATEGORIES } from "../../gen/limits.ts";
import { uint_max, uint_min } from "../../kl/math.ts";
import { text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { mul16, s16, s32, shr16, u16, u32, u8, udiv16 } from "../../x86/int.ts";
import { lmul, uldiv } from "../../x86/longmath.ts";
import { bookkeeper_says, crew_find_by_post, crew_say_bookkeeper_first, first_mate_says, Post } from "../core/crew.ts";
import { journal_add_entry, LogKind } from "../core/journal.ts";
import { text_print_message } from "../core/messages.ts";
import { fame_ptr, person_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { set_hit_rect, ui_yes_no } from "../ui/menu.ts";
import { ask_number, starting_with } from "../ui/number_pad.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { dialog_vendor_say, dialog_vendor_say_ours, ui_person_say, vendor_says } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { ui_draw_parchment } from "./building.ts";
import { CONTROLLER } from "./controller.ts";
import { market_month, set_level_asked, stock_left } from "./market_month.ts";
import { base_at, goods_at, market_buy_price, market_goods_category, market_has_tax_permit } from "./market_prices.ts";
import { fleet_count_active_ships, ship_cargo_used } from "./ships.ts";
import { ui_refresh_panels } from "./side_panels.ts";

/** Bits of market_ship_cargo_flags. */
const Room = { space: 1, place: 2, both: 3 } as const;

/** Is there room on this ship: 1 = it isn't full, 2 = one of its five places for goods is free. Goods can only be bought with both. @addr 1E5F:61C8 */
export function market_ship_cargo_flags(slot: ShipSlotId): u8 {
    const supply = supply_ptr(slot);
    let flags: u8 = ship_cargo_used(slot) < s16(ship_ptr(ship_slot_ptr(slot).ship).max_cargo) ? Room.space : 0;
    for (let i = 0; i < CARGO_PLACES; i++) {
        if (supply.cargo_goods(i) === ID_NONE) {
            flags |= Room.place;
            break;
        }
    }
    return flags;
}

/** market_ship_cargo_flags; with option market_same_goods a place with goods for which `fits` is true counts as free, too. */
function room_on(slot: ShipSlotId, fits: (goods: GoodsId) => boolean): u8 {
    const flags = market_ship_cargo_flags(slot);
    if (opt.market_same_goods) {
        const supply = supply_ptr(slot);
        for (let i = 0; i < CARGO_PLACES; i++) {
            if (fits(supply.cargo_goods(i))) {
                return flags | Room.place;
            }
        }
    }
    return flags;
}

export const SOLD_OUT = 90; // port_economy_t.price_index, for the specialty: the hero has bought too much of it

/** So many of these goods, which are for sale here, are left (option `market_stock`). */
function left_of(goods: GoodsId): s32 {
    let place: u8 = 0;
    while (place < MARKET_PLACES && goods_at(place) !== goods) {
        place++;
    }
    return stock_left(g.cur_port_economy, goods, base_at(place));
}

/**
 * The places of the market's list that sell something: those of the region for which the port's Economy is enough, then the specialty, if it has one and it isn't sold out. Option `market_stock`:
 * without those that are sold out until the next month.
 */
export function market_places(): { readonly places: readonly u8[]; readonly regional: number } {
    const port = g.cur_port_economy;
    const { specialty } = port;
    const in_stock = specialty !== ID_NONE && port.specialty_need * 10 <= port.commerce && port.price_index(market_goods_category(specialty)) < SOLD_OUT;
    const is_left = (one: u8): boolean => !opt.market_stock || left_of(goods_at(one)) > 0;
    const places: u8[] = [];
    let place: u8 = 0;
    for (; place < MARKET_PLACES && g.cur_region_prices.goods(place) !== ID_NONE; place++) {
        if (g.cur_region_prices.commerce_need(place) * 10 <= port.commerce && is_left(place)) {
            places.push(place);
        }
    }
    const regional = places.length;
    if (in_stock && is_left(place)) {
        places.push(place);
    }
    return { places, regional };
}

/**
 * Can the hero buy anything at all? 0 = yes; otherwise a mate has said what is missing: room or gold. One ship may have the space and another
 * one the free place; then it's yes, but he'll find no ship to load. Option `market_same_goods`: a ship with five kinds of goods counts as having a place, whatever the
 * market sells, so that the player can at least see the goods and the prices.
 * @addr 1E5F:621F
 */
export function market_buy_precheck(): s16 {
    if (fleet_count_active_ships() === 0) {
        return 1;
    }
    let room = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if ((supply_ptr(slot).captain & PORT_DOCK_FLAG) === 0) { // ID_NONE has this bit, too
            room |= room_on(slot, (goods) => goods !== ID_NONE);
        }
    }
    if (room !== Room.both) {
        first_mate_says(room === Room.space ? 27 : 26);
        return 1;
    }
    if (g.gold === 0) {
        bookkeeper_says(28);
        return 1;
    }
    return 0;
}

/**
 * After a purchase everything gets dearer in this port, these goods most: by one percent for each `Economy + 500` gold, at most 10, and by one for each 1000 gold, at most 3.
 * `spent`: what it cost; the original takes only its lowest 16 bits (option market_rise_wrap: all of it). Option `market_two_levels`: only what the port sells gets dearer.
 */
function raise_prices(goods: GoodsId, spent: u32): void {
    const port = g.cur_port_economy;
    const raise = (category: u16, by: u16): void => {
        set_level_asked(port, category, u8(uint_min(100, u16(port.price_index(category) + by))));
    };
    const counted = opt.market_rise_wrap ? spent : u16(spent);
    raise(market_goods_category(goods), u16(Math.min(10, uldiv(counted, u16(port.commerce + 500)))));
    for (let category: u16 = 0; category < PRICE_CATEGORIES; category++) {
        raise(category, u16(Math.min(3, uldiv(counted, 1000))));
    }
}

/**
 * The price has been agreed: which ship, and how much? Then the goods are loaded and paid, the prices rise, and it is written into the voyage log.
 * Nothing is bought if the player presses Esc or says 0.
 *
 * The goods go into the first place of the ship that is empty or has the same goods; but a ship with five kinds can't be chosen (option `market_same_goods`: if it has these,
 * it can). How much the prices rise depends on the lowest 16 bits of what it cost, so 65,536 gold count as nothing (option `market_rise_wrap`: all of it counts).
 * Option `market_stock`: the number pad goes up to what the market still has.
 * @addr 1E5F:6381
 */
export function market_buy_transaction(goods: GoodsId, price: u16): void {
    const ships = fleet_count_active_ships();
    let slot: ShipSlotId;
    do {
        const chosen = choose_from_list(List.ship_room, ships);
        if (chosen === undefined) {
            return;
        }
        slot = u8(chosen);
    } while (room_on(slot, (carried) => carried === goods) !== Room.both);
    dialog_vendor_say(9, g.goods_names(goods));
    const affordable = s32(uldiv(g.gold, price));
    const free = s16(ship_ptr(ship_slot_ptr(slot).ship).max_cargo) - ship_cargo_used(slot);
    const amount = ask_number(0, s32(Math.min(affordable, free, left_of(goods))));
    if (amount === undefined || amount === 0) {
        return;
    }
    const supply = supply_ptr(slot);
    for (let i = 0; i < CARGO_PLACES; i++) {
        if (supply.cargo_goods(i) === ID_NONE || supply.cargo_goods(i) === goods) {
            journal_add_entry(LogKind.goods_bought, goods, 0, price, u16(amount));
            g.gold = u32(g.gold - lmul(price, amount));
            supply.set_cargo_goods(i, goods);
            supply.set_cargo_qty(i, u16(supply.cargo_qty(i) + amount));
            break;
        }
    }
    raise_prices(goods, mul16(u16(amount), price));
    market_month.sells(g.cur_port_economy, goods, amount);
    gameEvent?.({ kind: "goodsBought", port: g.cur_port, ship: slot, goods, amount, price });
    ui_refresh_panels();
}

const NEGOTIATION = 1, ACCOUNTING = 2; // person_t.skills

/**
 * The hero offers a lower price, until the market accepts one. The lowest price is 5 % below what it asks, and 5 % more for each title of the hero
 * if the port belongs to his nation. It accepts half the way down to there, and names a price a quarter of the way. Somebody who knows about it
 * gets the lowest price after the first offer that was too low: the hero with Negotiation, or a bookkeeper with Accounting. No random numbers. Option `pad_bookkeeper_offer`:
 * after the market has named a price, the number pad begins with it. Option `mate_jobs`: a bookkeeper with Negotiation will do, too.
 * @addr 1E5F:6562
 */
export function market_buy_negotiate(place: u8, goods: GoodsId): void {
    const hero = person_ptr(g.hero_id);
    const is_friend = ((g.cur_port_display.flags & CONTROLLER) ^ (hero.nation_flags & 0xF)) === 0;
    const title = is_friend ? fame_ptr(g.hero_id).title : 0;
    const price = market_buy_price(place);
    const lowest = udiv16(u16(mul16(price, u16(19 - title))), 20);
    const accepted = u16(price - shr16(price - lowest, 1));

    let negotiator = hero; // whose skill in Negotiation counts
    /** Opens the window of whoever talks the market into its lowest price. False: nobody can do that. */
    const negotiator_speaks = (): boolean => {
        if (negotiator.skills & NEGOTIATION) {
            ui_person_say(g.hero_id);
            return true;
        }
        const id = crew_find_by_post(Post.bookkeeper);
        if (id === ID_NONE) {
            return false;
        }
        const bookkeeper = person_ptr(id);
        if (!opt.haggle_hero_skill) {
            negotiator = bookkeeper; // the next time, and that's wrong
        }
        if (!(bookkeeper.skills & (opt.mate_jobs ? ACCOUNTING | NEGOTIATION : ACCOUNTING))) {
            return false;
        }
        crew_say_bookkeeper_first();
        return true;
    };

    let named: u16 | undefined; // option `pad_bookkeeper_offer`: the price that the market has named last
    for (;;) {
        dialog_vendor_say(6, price);
        const offer = starting_with(opt.pad_bookkeeper_offer && named !== undefined ? s32(named) : undefined, () => ask_number(0, s32(price)));
        if (offer === undefined || offer === 0) {
            return;
        }
        if (offer >= accepted) {
            vendor_says(10);
            dialog_vendor_say(150, g.goods_names(goods), offer);
            market_buy_transaction(goods_at(place), u16(offer));
            return;
        }
        if (u16(accepted - lowest) <= 1) {
            vendor_says(11);
            continue;
        }
        named = uint_max(lowest, u16(price - shr16(accepted - lowest, 1)));
        vendor_says(12, named);
        if (negotiator_speaks()) {
            text_print_message(851, lowest);
            ui_wait_key_caret();
            ui_window_close();
            vendor_says(852, lowest);
            dialog_vendor_say(9, g.goods_names(goods));
            market_buy_transaction(goods_at(place), lowest);
            return;
        }
    }
}

/** Writes the table of goods with their prices, and says where the cursor can go. `places`: those of the market that have something. */
function draw_goods_table(places: readonly u8[], regional: number): void {
    ui_draw_parchment();
    places.forEach((place, n) => {
        const right = u8(n & 1); // two columns of goods
        if (n < 2 && n < regional) {
            text_set_pos(right * 21 + 16, 144);
            text_print_message(406);
        }
        const y = s16(((n & ~1) + 14) * 12);
        text_set_pos(right * 22 + 16, y);
        text_printf(n < regional ? G.fmt_market_goods : G.fmt_market_specialty, g.goods_names(goods_at(place)), market_buy_price(place));
        set_hit_rect(n, s16(right * 176 + 128), y, 160, 16);
    });
    set_hit_rect(places.length, 104, 136, 368, 160);
}

const CHEAP = 40, ACCEPTABLE = 60; // port_economy_t.price_index

/** A mate says what he thinks of the price. */
function assess_price(goods: GoodsId): void {
    const level = g.cur_port_economy.price_index(market_goods_category(goods));
    bookkeeper_says(level <= CHEAP ? 23 : level <= ACCEPTABLE ? 25 : 24);
}

/** The verb for a name of goods: "Glass Beads are", "Arms are", all others "is". */
function verb_for(goods: GoodsId): u16 {
    return g.market_plural_goods(0) === goods || g.market_plural_goods(1) === goods ? G.str_market_are : G.str_market_is;
}

/** The market shows what it sells, until the player presses Esc or nothing more can be bought. @addr 1E5F:6746 */
export function market_buy_goods_loop(): void {
    const port = g.cur_port_economy;
    const { specialty } = port;
    const has_specialty = specialty !== ID_NONE && port.specialty_need * 10 <= port.commerce;
    let { places, regional } = market_places();

    for (;;) {
        if (opt.market_stock) { // the last purchase may have taken all that was left of something
            ({ places, regional } = market_places());
            if (places.length === 0) {
                dialog_vendor_say_ours("market_sold_out");
                ui_wait_key_caret();
                return;
            }
        }
        const in_stock = places.length > regional;
        if (!has_specialty) {
            dialog_vendor_say(3);
        } else if (in_stock) {
            dialog_vendor_say(5, g.goods_names(specialty), verb_for(specialty));
        } else {
            dialog_vendor_say(4, g.goods_names(specialty));
        }
        draw_goods_table(places, regional);
        const chosen = ui_grid_picker(u8(places.length), 2, Grid.cancellable);
        if (chosen === CANCELLED) {
            return;
        }
        const place = places[chosen]!;
        const price = market_buy_price(place);
        if (shr16(price, 1) > g.gold) {
            bookkeeper_says(22);
            continue;
        }
        const goods = goods_at(place);
        assess_price(goods);
        dialog_vendor_say(150, g.goods_names(goods), price);
        if (ui_yes_no()) {
            market_buy_transaction(goods, price);
        } else {
            market_buy_negotiate(place, goods);
        }
        if (market_buy_precheck() !== 0) {
            return;
        }
    }
}

/** Buy Goods. @addr 1E5F:6AEB */
export function market_cmd_buy_goods(): void {
    if (market_buy_precheck() === 0) {
        vendor_says(market_has_tax_permit() ? 762 : 763);
        market_buy_goods_loop();
    }
}
