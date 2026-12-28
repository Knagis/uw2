// The ships of the hero: lists of them, what is on board, how fast they are, and their places in the fleet and in the dock (port.md section 4,
// sea.md section 4). The lists fill g_list_result, which other code reads afterwards, sometimes even when nothing was written to it (port.md
// 4.2), so it stays in DGROUP.
import { g } from "../../gen/globals.ts";
import type { GoodsId, ShipSlotId } from "../../gen/ids.ts";
import { CARGO_PLACES, DOCK_SLOTS, FLEET_SHIPS, ID_NONE, PORT_DOCK_FLAG, SLOT_DOCK_FIRST, SUPPLIES } from "../../gen/limits.ts";
import { type Fleet, ShipSlot, Supply } from "../../gen/types.ts";
import { uint_min } from "../../kl/math.ts";
import { ds } from "../../machine/mem.ts";
import { plainText } from "../../machine/text_trace.ts";
import { idiv16, imul16, mul16, s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { Post } from "../core/crew.ts";
import { sailing_level } from "../core/mate_jobs.ts";
import { person_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { fair_split } from "./crew_split.ts";

const WHAT = 0x30; // ship_slot_t.status: what is in the slot
export const SHIP = 0x10;
export const SHIP_BEING_BUILT = 0x20;
export const GUN_KIND = 7;

const ACTIVE = 1; // fleet_t.flags

/** Is there a ship in this place? One that is being built doesn't count. */
export const is_ship = (slot: ShipSlot): boolean => (slot.status & WHAT) === SHIP;
export const is_being_built = (slot: ShipSlot): boolean => (slot.status & WHAT) === SHIP_BEING_BUILT;
export const is_free = (slot: ShipSlot): boolean => !is_ship(slot) && !is_being_built(slot);

/** The name of the ship in this place, for listeners. */
export const ship_name = (slot: ShipSlotId): string => plainText(u16(ship_ptr(ship_slot_ptr(slot).ship).name));

// ------------------------------------------------------------ lists
/** Lists the ships in the hero's fleet; returns how many. @addr 0FC4:2E8A */
export function fleet_count_active_ships(): u16 {
    let n: u16 = 0;
    for (let slot = 0; slot < SLOT_DOCK_FIRST; slot++) {
        if (is_ship(ship_slot_ptr(slot))) {
            g.set_list_result(n++, slot);
        }
    }
    return n;
}

/** Places of the hero's fleet for one more ship. One that he can still fetch from a Shipyard, e.g. his ruler's, has its place already. */
export function free_fleet_places(): u16 {
    let n: u16 = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        n = u16(n + (is_free(ship_slot_ptr(slot)) ? 1 : 0));
    }
    return n;
}

/** The ship that is being built for the hero in this port, or that he can fetch there. Undefined: none. */
export function ship_being_built_here(): ShipSlotId | undefined {
    const here = u8(g.cur_port | PORT_DOCK_FLAG);
    for (let slot = 0; slot < SUPPLIES.count; slot++) {
        if (supply_ptr(slot).captain === here && is_being_built(ship_slot_ptr(slot))) {
            return slot;
        }
    }
    return undefined;
}

/** So many of these goods all ships in the hero's fleet carry together. */
export function goods_on_board(goods: GoodsId): s32 {
    let amount: s32 = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const supply = supply_ptr(slot);
        for (let i: u8 = 0; i < CARGO_PLACES && is_ship(ship_slot_ptr(slot)); i++) {
            amount = s32(amount + (supply.cargo_goods(i) === goods ? supply.cargo_qty(i) : 0));
        }
    }
    return amount;
}

/** So many more of these goods the ships in the hero's fleet can take: only a ship that has some on board already, or one of its five places empty. */
export function room_for_goods(goods: GoodsId): u16 {
    let room: u16 = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const ship = ship_slot_ptr(slot), supply = supply_ptr(slot);
        let has_place = false;
        for (let i: u8 = 0; i < CARGO_PLACES; i++) {
            has_place ||= supply.cargo_goods(i) === goods || supply.cargo_goods(i) === ID_NONE;
        }
        if (is_ship(ship) && has_place) {
            const free = s16(ship_ptr(ship.ship).max_cargo - ship_cargo_used(slot));
            room = u16(room + (free > 0 ? free : 0));
        }
    }
    return room;
}

/** Lists the ships in the hero's fleet except his own; returns how many. @addr 0FC4:2EC9 */
export function ship_list_not_hero_captained(): u16 {
    const ships = fleet_count_active_ships();
    let n: u16 = 0;
    for (let i = 0; i < ships; i++) {
        const slot = u8(g.list_result(i));
        if (supply_ptr(slot).captain !== g.hero_id) {
            g.set_list_result(n++, slot);
        }
    }
    return n;
}

/** Lists the free ship slots, the dock's before the fleet's; returns how many. @addr 0FC4:2F14 */
export function ship_list_free_slots(): u16 {
    let n: u16 = 0;
    const add_if_free = (slot: ShipSlotId): void => {
        if (is_free(ship_slot_ptr(slot))) {
            g.set_list_result(n++, slot);
        }
    };
    for (let i = 0; i < DOCK_SLOTS.count; i++) {
        add_if_free(SLOT_DOCK_FIRST + i);
    }
    for (let i = 0; i < SLOT_DOCK_FIRST; i++) {
        add_if_free(i);
    }
    return n;
}

// ------------------------------------------------------------ load and speed
/** Room taken by water, food, lumber, shot and goods. Water and food are counted in tenths. @addr 0000:5A8A */
export function ship_cargo_used(slot: ShipSlotId): s16 {
    const supply = supply_ptr(slot);
    let used = s16(idiv16(s16(supply.food), 10) + supply.lumber + supply.shot + idiv16(s16(supply.water), 10));
    for (let i = 0; i < CARGO_PLACES; i++) {
        if (supply.cargo_goods(i) !== ID_NONE) {
            used = s16(used + supply.cargo_qty(i));
        }
    }
    return used;
}

/**
 * Room taken by everything on board, every gun as 1. At sea the side panel keeps it in supply_t.load, and that makes the ship slower.
 * @addr 0000:5ADF
 */
export function ship_total_load(slot: ShipSlotId): s16 {
    const ship = ship_slot_ptr(slot);
    return s16(ship_cargo_used(slot) + ship.guns + ship.sailors);
}

/**
 * Like ship_total_load, but with the guns by their weight, e.g. 2 for a Cannon and 0.4 for a Saker. The dialogs for cargo keep it in
 * supply_t.load, so it only counts until the fleet is at sea; the market works it out for nothing.
 * @addr 0000:5B05
 */
export function ship_slot_total_load(slot: ShipSlotId): s16 {
    const ship = ship_slot_ptr(slot);
    const guns = idiv16(s16(g.gun_weights(ship.status & GUN_KIND) * ship.guns), 10);
    return s16(ship_cargo_used(slot) + guns + ship.sailors);
}

/**
 * How fast a ship in the hero's fleet is when the wind is good: that's how fast Ship Info and Assign Crew say it is. Depends on its power,
 * on the sailors at the helm, its load, and the captain's Navigation Level and Seamanship. 0 to 40.
 * @addr 0FC4:C0DC
 */
export function ship_nominal_speed(slot: ShipSlotId): u16 {
    const [ship, supply] = [ship_slot_ptr(slot), supply_ptr(slot)];
    const type_id = ship_ptr(ship.ship).type;
    const type = ship_type_ptr(type_id);
    const captain = person_ptr(supply.captain);
    // the table says for each kind of sails how good they are, not for each type of ship
    const sails = g.wind_sail_table(opt.nominal_speed_sails ? type.sail_kind : type_id);
    const at_helm = fair_split(ship.sailors, supply)?.helm;
    const crew = uint_min(100, u16(ldiv(at_helm === undefined ? imul16(supply.helm, s16(ship.sailors)) : imul16(100, at_helm), type.min_sailors))); // percent of what it needs
    const load = uint_min(150, u16(idiv16(s16(-100 * supply.load), type.capacity) + 180)); // percent; 150 = up to 30 % full
    let speed = idiv16(s16(mul16(ship.power, sails) * 4), 150);
    speed = idiv16(s16(crew * speed), 100);
    speed = s16(udiv16(u16(load * speed), 100));
    const skilled = uint_min(30, u16(idiv16(s16(sailing_level(supply.captain) * speed), 10) + speed));
    return uint_min(40, u16(idiv16(s16(captain.seamanship * skilled), 75)));
}

/**
 * Option helm_shown_red: is the number of sailors at the helm red, because it's below the ship type's Minimum Crew? Then the ship is slower, as ship_nominal_speed and
 * sea_fleet_speed work it out: the same as `helm % x sailors < 100 x Minimum Crew`, or with option crew_split_rounding the sailors that Crew shows.
 */
export function helm_in_red(slot: ShipSlotId): boolean {
    if (!opt.helm_shown_red) {
        return false;
    }
    const [ship, supply] = [ship_slot_ptr(slot), supply_ptr(slot)];
    const { min_sailors } = ship_type_ptr(ship_ptr(ship.ship).type);
    const at_helm = fair_split(ship.sailors, supply)?.helm;
    return at_helm === undefined ? imul16(supply.helm, s16(ship.sailors)) < imul16(100, min_sailors) : at_helm < min_sailors;
}

/** The lookouts see this many tiles at most, those of the ship that has the most of them: more don't see farther (sea_status_panel_draw). */
export const FARTHEST_LOOKOUT = 12;

/** Option lookouts_shown_red: are this many sailors on lookout of a ship, as Crew shows them, more than see farther? */
export const lookouts_in_red = (shown: number): boolean => opt.lookouts_shown_red && shown > FARTHEST_LOOKOUT;

/** Who sails a ship, how much is on board, and the percentage of the sailors at the helm. */
export type Sailing = Pick<Supply, "captain" | "helm" | "load">;

/** Kinds of sails in g.wind_sail_table, for each angle between the wind and the heading. */
const KINDS_OF_SAILS = 8;

/**
 * How fast a ship is now, 0 to 40: with its sails and this wind, the sailors at the helm, its load, and what its captain can do. `angle`:
 * between the wind and the heading, in eighths of a circle. Only for choosing the slowest ship of a fleet, whose Tacking and Power Fleet Info
 * and the panel at sea show: in ship_nominal_speed the sails count only 4 / 150 of this, so here nearly every ship is as fast as its
 * captain's Seamanship allows. The sails are looked up with the ship's type, which is wrong; option `nominal_speed_sails` corrects that.
 */
export function ship_speed_now(slot: ShipSlot, { captain, helm, load }: Sailing, angle: u8): u16 {
    const type_id = ship_ptr(slot.ship).type;
    const type = ship_type_ptr(type_id);
    const person = person_ptr(captain);
    const sails = u16(g.wind_sail_table(u16(angle * KINDS_OF_SAILS + (opt.nominal_speed_sails ? type.sail_kind : type_id))) * slot.power);
    const manned = uint_min(100, u16(ldiv(lmul(s16(slot.sailors), helm), type.min_sailors)));
    const loaded = uint_min(180, u16(idiv16(s16(imul16(100, load)), type.capacity)));
    const driven = u16(idiv16(s16(mul16(manned, sails)), 100));
    const moved = udiv16(u16(mul16(driven, uint_min(150, u16(180 - loaded)))), 100);
    const steered = uint_min(30, u16(idiv16(s16(mul16(moved, sailing_level(captain))), 10) + moved));
    return uint_min(40, u16(idiv16(s16(mul16(steered, person.seamanship)), 75))); // not a table size
}

/** Works out how strong a fleet is: a fifth of the durability of its ships. A fleet without any is no longer active. @addr 0FC4:81CF */
export function fleet_recalc_strength(f: Fleet): void {
    let durability: s16 = 0;
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const ship = f.ships(i);
        if (is_ship(ship)) {
            durability = s16(durability + ship.durability);
        }
    }
    f.power = u8(idiv16(s16(durability + 4), 5));
    if (durability === 0) {
        f.flags &= ~ACTIVE;
    }
}

// ------------------------------------------------------------ places in the fleet and in the dock
/**
 * The hero loses a ship, with everything on board; the place in the fleet and the ship's record are free afterwards. Its captain is an
 * ordinary mate again, unless it's the hero.
 * @addr 0000:5B3F
 */
export function ship_remove(slot: ShipSlotId): void {
    const [supply, place] = [supply_ptr(slot), ship_slot_ptr(slot)];
    const ship = ship_ptr(place.ship);
    ship.type = ID_NONE;
    ship.flags = ship.max_guns = 0;
    ship.max_cargo = ship.max_sailors = 0;

    place.power = place.turn = place.max_durability = place.durability = place.guns = 0xFF;
    place.sailors = 0;
    place.status = 0;

    supply.water = supply.food = supply.lumber = supply.shot = 0;
    for (let i = 0; i < CARGO_PLACES; i++) {
        supply.set_cargo_goods(i, ID_NONE);
        supply.set_cargo_qty(i, 0);
    }
    supply.load = 0;
    if (supply.captain !== g.hero_id) {
        person_ptr(supply.captain).post = Post.navigator;
    }
    supply.captain = ID_NONE;
    supply.morale = supply.figurehead = 0;
    supply.lookout = 50; // meant for `helm`, perhaps: 25 goes into `lookout` just before. Whoever puts a ship here sets both again
}

/** Two memory areas of the same size change places. */
function swap_memory(a: u16, b: u16, size: number): void {
    const [from_a, from_b] = [ds.readCopy(a, size), ds.readCopy(b, size)];
    ds.write(a, from_b);
    ds.write(b, from_a);
}

/** The ships in two places change them, with their supplies, crew and captains. @addr 1E5F:1F65 */
export function ship_swap_slots(a: ShipSlotId, b: ShipSlotId): void {
    swap_memory(u16(ship_slot_ptr(a).p), u16(ship_slot_ptr(b).p), ShipSlot.size);
    swap_memory(u16(supply_ptr(a).p), u16(supply_ptr(b).p), Supply.size);
}

/** Fills every gap with the next ship behind it, from place `first` to the one before `end`. */
function close_gaps(first: ShipSlotId, end: ShipSlotId, is_gap: (slot: ShipSlot) => boolean): void {
    for (let slot = first; slot < end; slot++) {
        if (!is_gap(ship_slot_ptr(slot))) {
            continue;
        }
        for (let other = u8(slot + 1); other < end; other = u8(other + 1)) {
            if (is_ship(ship_slot_ptr(other))) {
                ship_swap_slots(slot, other);
                break;
            }
        }
    }
}

/** Moves the ships of the fleet to its first places, and those in the dock to the dock's. A ship that is being built stays. @addr 1E5F:1FE4 */
export function ship_compact_slots(): void {
    close_gaps(0, SLOT_DOCK_FIRST, (slot) => !is_ship(slot));
    close_gaps(SLOT_DOCK_FIRST, SLOT_DOCK_FIRST + DOCK_SLOTS.count, is_free);
}
