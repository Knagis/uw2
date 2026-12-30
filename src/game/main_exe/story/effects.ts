// What a story changes in the game: gold, goods, ships, mates, what its random numbers are, and a duel. Nearly all of it works with numbers in the variables of the
// story, so a function gets the number of a variable and not the value.
import { G, g } from "../../gen/globals.ts";
import type { GoodsId, PersonId, ShipId, ShipSlotId, ShipTypeId, WaitressId } from "../../gen/ids.ts";
import { CARGO_PLACES, FLEET_SHIPS, ID_NONE, MATES_MOST, PORT_DOCK_FLAG, SHIP_TEMPLATE_FIRST } from "../../gen/limits.ts";
import { Supply } from "../../gen/types.ts";
import { file_close } from "../../kl/fileio/file.ts";
import { uint_min } from "../../kl/math.ts";
import { pal_fade_to_target } from "../../kl/pal/fade.ts";
import { str_copy } from "../../kl/str.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { plainText } from "../../machine/text_trace.ts";
import { s16, s32, u16, u32, u8, urem16 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { duel_scripted } from "../battle/duel.ts";
import { read_colony_record } from "../core/colony.ts";
import { fleet_list_free_mates, new_captain, Post } from "../core/crew.ts";
import { file_open_or_exit } from "../core/files.ts";
import {
    discovery_ptr, fame_ptr, fleet_ptr, item_ptr, nation_ptr, noble_ptr, person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr,
    supply_ptr, used_ships_ptr, waitress_ptr,
} from "../core/tables.ts";
import { opt } from "../options.ts";
import { building_draw_screen } from "../port/building.ts";
import { receive_gold } from "../port/gold.ts";
import { story_yes_no } from "../port/halved_fame.ts";
import { nine_tenths } from "../port/ship_card.ts";
import { fleet_recalc_strength, is_being_built, is_free, is_ship, SHIP, SHIP_BEING_BUILT, ship_cargo_used } from "../port/ships.ts";
import { ui_refresh_panels } from "../port/side_panels.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { fleet_recompute_course } from "../world/orders.ts";
import { snr_panels_close_all } from "./panels.ts";
import { clear_flags_up_to, set_story_flag, set_story_var, story_var } from "./script.ts";

// ------------------------------------------------------------ addresses
/** The tables that a story can look at and change, by the number in its script. */
const TABLES: readonly ((index: u8) => u16)[] = [
    (i) => nation_ptr(i).p,
    (i) => fame_ptr(i).p,
    () => G.gold, // and what follows it: the bank account, the hero's ID
    (i) => person_ptr(i).p,
    (i) => noble_ptr(i).p,
    (i) => waitress_ptr(i).p,
    () => G.days_at_sea, // and what follows it: the list of mates, the inventory
    (i) => ship_slot_ptr(i).p,
    (i) => fleet_ptr(i).p,
    (i) => supply_ptr(i).p,
    (i) => ship_ptr(i).p,
    (i) => ship_type_ptr(i).p,
    (i) => port_ptr(i).p,
    (i) => port_economy_ptr(i).p,
    (i) => region_prices_ptr(i).p,
    (i) => used_ships_ptr(i).p,
    (i) => discovery_ptr(i).p,
    (i) => item_ptr(i).p,
    (i) => {
        const file = file_open_or_exit(G.str_colony_dat);
        read_colony_record(file, i, G.colony_text);
        file_close(file);
        return G.colony_text;
    },
    (i) => u16(G.goods_names + 2 * i),
];

/** Address of a field in a record of one of the TABLES; of a discovery's name or description too, which are read from COLONY.DAT for it. @addr 2DFF:4434 */
export function snr_record_field_ptr(group: u8, index: u8, field: u8): u16 {
    const base = TABLES[group]?.(index) ?? 0;
    return u16(base + field);
}

// ------------------------------------------------------------ gold
/** In a port the gold is on the screen. */
function gold_has_changed(): void {
    if (g.cur_port !== ID_NONE) {
        ui_refresh_panels();
    }
}

/** The hero has so much gold now, whatever he had before. Option `duchess_gold`: he keeps what he has if that is more. @addr 2DFF:47D3 */
export function snr_gold_set(variable: u8): void {
    const gold = u32(s16(story_var(variable)));
    g.gold = opt.duchess_gold && g.gold > gold ? g.gold : gold; // the original cuts it to 600,000,000, though 16 bits can't be that much
    gold_has_changed();
}

/** @addr 2DFF:480F */
export function snr_gold_add(variable: u8): void {
    receive_gold(s32(s16(story_var(variable))));
    gold_has_changed();
}

/**
 * If he doesn't have so much, he loses all of it. A negative amount counts as more than he has (option snr_e7_negative_gold); no script has one.
 * @addr 2DFF:4851
 */
export function snr_gold_sub(variable: u8): void {
    const amount = s16(story_var(variable));
    const takes_all = opt.snr_e7_negative_gold ? s32(amount) >= s32(g.gold) : u32(amount) >= g.gold;
    g.gold = takes_all ? 0 : u32(g.gold - amount);
    gold_has_changed();
}

/** Gold is shown as ingots of 10,000 and the rest; this is the number of ingots. @addr 2DFF:4935 */
export function snr_gold_ingots(variable: u8): void {
    set_story_var(variable, u16(ldiv(g.gold, 10_000)));
}

// ------------------------------------------------------------ YES and NO
/** The answer goes into a flag. After NO, the flags before it in the same byte are cleared, too (option snr_e9_flag_clear). Option `halved_fame`: see story_yes_no. @addr 2DFF:48EE */
export function snr_store_yes_no_flag(flag: u8): void {
    if (story_yes_no()) {
        set_story_flag(flag, true);
    } else if (opt.snr_e9_flag_clear) {
        set_story_flag(flag, false);
    } else {
        clear_flags_up_to(flag);
    }
}

// ------------------------------------------------------------ random numbers
/** A random number from 0 to bound - 1, from the generator of the stories. 0 for bound 0, and then the generator stays as it is. @addr 2DFF:495F */
export function snr_random(variable: u8, bound: u16): void {
    if (bound !== 0) {
        g.snr_rng = u32(lmul(g.snr_rng, 0x5D588B65) + 1);
    }
    set_story_var(variable, bound === 0 ? 0 : urem16((g.snr_rng >>> 8) & 0x7FFF, bound));
}

/** Back to the moment of snr_rng_save, as far as 16 bits can tell. From there on the same numbers come again, e.g. when the hero asks about the same job. @addr 2DFF:49B3 */
export function snr_rng_restore(variable: u8): void {
    g.snr_rng = u32(s16(story_var(variable)) << 8);
}

/** @addr 2DFF:49D1 */
export function snr_rng_save(variable: u8): void {
    set_story_var(variable, u16(g.snr_rng >>> 8));
}

// ------------------------------------------------------------ goods
/** Free room in a ship. */
const room_in = (slot: ShipSlotId): u16 => u16(ship_ptr(ship_slot_ptr(slot).ship).max_cargo - ship_cargo_used(slot));

/** Places of the ships in the fleet. */
function ships_of_fleet(): ShipSlotId[] {
    const ships: ShipSlotId[] = [];
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_ship(ship_slot_ptr(slot))) {
            ships.push(slot);
        }
    }
    return ships;
}

/** The free room of all ships in the fleet. @addr 2DFF:49F6 */
export function snr_free_cargo(variable: u8): void {
    set_story_var(variable, u16(ships_of_fleet().reduce((sum, slot) => sum + room_in(slot), 0)));
}

/** Where in a ship more of these goods can go: to those on board, else to the first empty place. Undefined: there are five other kinds already. */
function place_for(goods: u8, supply: Supply): u16 | undefined {
    let empty: u16 | undefined;
    for (let i = 0; i < CARGO_PLACES; i++) {
        if (supply.cargo_goods(i) === goods) {
            return i;
        }
        if (empty === undefined && supply.cargo_goods(i) === ID_NONE) {
            empty = i;
            supply.set_cargo_qty(i, 0);
        }
    }
    return empty;
}

/** Loads goods into the ships of the fleet, one ship after another. What doesn't fit is lost, without a word: see room_for_goods. */
export function load_goods(goods: GoodsId, amount: u16): void {
    let left = amount;
    for (const slot of ships_of_fleet()) {
        const room = room_in(slot);
        const supply = supply_ptr(slot);
        const place = room === 0 ? undefined : place_for(goods, supply);
        if (place !== undefined) {
            const part = uint_min(left, room);
            supply.set_cargo_goods(place, goods);
            supply.set_cargo_qty(place, u16(supply.cargo_qty(place) + part));
            left = u16(left - part);
        }
        if (left === 0) {
            return;
        }
    }
}
/** load_goods with what is in these variables. @addr 2DFF:4607 */
export function snr_load_goods(goods_variable: u8, amount_variable: u8): void {
    load_goods(u8(story_var(goods_variable)), story_var(amount_variable));
}

/** Takes goods off the ships of the fleet. Returns how much of them is still on board. */
export function unload_goods(goods: GoodsId, amount: u16): u16 {
    let wanted = amount;
    let still_there: u16 = 0;
    for (const slot of ships_of_fleet()) {
        const supply = supply_ptr(slot);
        for (let i = 0; i < CARGO_PLACES; i++) {
            if (supply.cargo_goods(i) !== goods) {
                continue;
            }
            const part = uint_min(wanted, supply.cargo_qty(i));
            wanted = u16(wanted - part);
            supply.set_cargo_qty(i, u16(supply.cargo_qty(i) - part));
            still_there = u16(still_there + supply.cargo_qty(i));
            if (supply.cargo_qty(i) === 0) {
                supply.set_cargo_goods(i, ID_NONE);
            }
        }
    }
    return still_there;
}
/** unload_goods with what is in these variables. Afterwards the second one says how much is still on board. @addr 2DFF:470A */
export function snr_unload_goods(goods_variable: u8, amount_variable: u8): void {
    set_story_var(amount_variable, unload_goods(u8(story_var(goods_variable)), story_var(amount_variable)));
}

// ------------------------------------------------------------ ships and mates
/** The first place in the fleet for which this is true; if there is none, the number of places. */
function first_place(is_right: (slot: ShipSlotId) => boolean): ShipSlotId {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_right(slot)) {
            return slot;
        }
    }
    return FLEET_SHIPS;
}

/** The first record that no ship uses. If there is none, the number behind the last one, which is that of a template. */
function free_ship_record(): ShipId {
    for (let ship = 0; ship < SHIP_TEMPLATE_FIRST; ship++) {
        if (ship_ptr(ship).type === ID_NONE) {
            return ship;
        }
    }
    return SHIP_TEMPLATE_FIRST;
}

/** The supplies of the ship in this place of the fleet. Behind the last place the original has a null pointer, so it writes to the beginning of DGROUP. */
const supplies_at = (slot: ShipSlotId): Supply => (slot < FLEET_SHIPS ? supply_ptr(slot) : new Supply(0));

/**
 * The hero gets a new ship of this type, fitted out like a used one, but a little stronger. It counts as one that is being built: snr_commission_ship finishes it, or, if it
 * is from a ruler, he can fetch it from the Shipyard of this port. Nothing checks whether there is room: with ten ships, it is written over the beginning of the next
 * fleet, and if all ship records are taken, it shares that of another ship.
 * @addr 2DFF:4A5B
 */
export function snr_create_pending_ship(type: ShipTypeId): void {
    const [model, template] = [ship_type_ptr(type), ship_ptr(u8(type + SHIP_TEMPLATE_FIRST))];
    const slot = first_place((other) => is_free(ship_slot_ptr(other)));
    const [place, supply] = [g.hero_fleet.ships(slot), supplies_at(slot)];
    const record = free_ship_record();
    const ship = ship_ptr(record);

    place.max_durability = nine_tenths(model);
    place.durability = place.max_durability;
    place.turn = model.turn;
    place.power = model.power;
    place.guns = 0;
    place.sailors = 0;
    place.ship = record < SHIP_TEMPLATE_FIRST ? record : 0;
    place.status = SHIP_BEING_BUILT;

    supply.water = supply.food = supply.lumber = supply.shot = 0;
    supply.lookout = 25;
    supply.helm = 50;
    supply.captain = u8(g.cur_port | PORT_DOCK_FLAG);
    supply.load = 0;
    for (let i = 0; i < CARGO_PLACES; i++) {
        supply.set_cargo_goods(i, ID_NONE);
        supply.set_cargo_qty(i, 0);
    }

    ship.max_guns = template.max_guns;
    ship.type = type;
    ship.flags = template.flags;
    ship.max_sailors = template.max_sailors;
    ship.max_cargo = u16(model.capacity - ship.max_guns - ship.max_sailors);
    g.cur_port_economy.build_days = 0;
}

/**
 * The ship that snr_create_pending_ship has made is ready and belongs to the fleet. Its name is in g.snr_text_buf, its captain is the hero if he has no ship, else
 * the first mate who isn't a captain.
 * @addr 2DFF:4BA3
 */
export function snr_commission_ship(): void {
    const free = fleet_list_free_mates();
    const slot = first_place((other) => is_being_built(ship_slot_ptr(other)));
    const [place, supply] = [g.hero_fleet.ships(slot), supplies_at(slot)];
    place.status = u8((place.status & ~SHIP_BEING_BUILT) | SHIP);
    const captain: PersonId = new_captain(free); // if there is nobody, whoever was in the list before
    supply.captain = captain;
    if (captain === g.hero_id) {
        g.hero.post = Post.commodore;
    } else {
        person_ptr(captain).post = Post.captain;
    }
    g.cur_port_economy.build_days = ID_NONE;
    const ship = ship_ptr(place.ship);
    str_copy(u16(ship.name), G.snr_text_buf);
    fleet_recalc_strength(g.hero_fleet);
    gameEvent?.({ kind: "shipDelivered", port: g.cur_port, type: ship.type, name: plainText(u16(ship.name)) });
}

/** This person joins the hero's crew, for the wage that he has in the table. If there are 30 mates already, he isn't in the list. @addr 2DFF:4C49 */
export function snr_add_mate(person: PersonId): void {
    for (let i = 0; i < MATES_MOST; i++) {
        if (g.mate_roster(i) === ID_NONE) {
            g.set_mate_roster(i, person);
            break;
        }
    }
    const mate = person_ptr(person);
    mate.post = Post.navigator;
    mate.fleet = g.hero.fleet;
    mate.port = g.hero.port;
    gameEvent?.({ kind: "mateJoined", mate: person });
}

/** A waitress likes the hero more, at most 100. No script uses it: they change her record themselves. @addr 2DFF:4C9F */
export function snr_op_barmaid_love(waitress: WaitressId, points: u8): void {
    const { affection } = waitress_ptr(waitress);
    waitress_ptr(waitress).affection = u8(uint_min(u16(affection + points), 100));
}

// ------------------------------------------------------------ other fleets
/** A story has given the fleet whose number is in a variable a new mission or target: finds out where it goes now. @addr 2DFF:45EC */
export function snr_fleet_recompute_course(variable: u8): void {
    fleet_recompute_course(fleet_ptr(u8(story_var(variable))));
}

// ------------------------------------------------------------ duels
const FRAME_IN_PORT = 3; // picture in GRAPH.DAT: everything around the view and the panels

/** A duel with this person. Then the building, where the story goes on, is drawn again. Who won is in g.duel_balance. @addr 2DFF:489E */
export function snr_op_duel(person: PersonId): void {
    const opponent = person_ptr(person);
    snr_panels_close_all();
    duel_scripted(1, opponent, g.hero);
    building_after_duel();
}

/** Everything around the inside of the building where the hero is, and then that. */
export function building_after_duel(): void {
    for (let page = 0; page < 2; page++) {
        pic_draw_graph_record(0, 0, FRAME_IN_PORT);
        g.map_view_phase = u8(g.map_view_phase ^ 1);
    }
    ui_refresh_panels();
    building_draw_screen(g.snr_building);
    pal_fade_to_target();
}
