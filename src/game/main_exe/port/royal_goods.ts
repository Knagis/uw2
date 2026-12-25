// The goods that the ruler wants with the option `royal_missions` (decomp repo, docs/port/royal_missions.md): such as the Guild asks for (job_offers.ts), but as much of them as the whole fleet can carry.
import { g } from "../../gen/globals.ts";
import type { GoodsId } from "../../gen/ids.ts";
import { FLEET_SHIPS } from "../../gen/limits.ts";
import { FULL_FAME_FROM, ROYAL_COST, ROYAL_PAYS, ROYAL_ROOM } from "../../shared/rules.ts";
import { mul16, s32, u16, u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { port_economy_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr } from "../core/tables.ts";
import { ways_to_ports } from "../world/sea_distance.ts";
import { by_level, type Dice, down_to_ten, drawn_goods, LEAST_PIECES, level_with_something, SHIPS_OF_SPECIALTY, type Wanted, wanted_goods } from "./job_offers.ts";
import type { Seller } from "./sellers.ts";
import { is_ship } from "./ships.ts";

const PERCENT = 100;
const SAILORS_A_BARREL = 10; // a day, of water and of food

/** How many ships the hero has, and how much cargo they can carry together beside water and food for ROYAL_ROOM.days_of_food days, each with the smallest crew that it needs. */
export function room_for_goods(): { readonly ships: u16; readonly room: u16 } {
    let ships: u16 = 0, room: u16 = 0;
    for (let slot: u8 = 0; slot < FLEET_SHIPS; slot++) {
        const ship = ship_slot_ptr(slot);
        if (is_ship(ship)) {
            const { max_cargo, type } = ship_ptr(ship.ship), barrels = s32(ldiv(mul16(ship_type_ptr(type).min_sailors, 2 * ROYAL_ROOM.days_of_food), SAILORS_A_BARREL));
            ships++;
            room = u16(room + Math.max(0, max_cargo - barrels));
        }
    }
    return { ships, room };
}

/** How many percent of that room the ruler wants to have filled. One time in five it takes one more ship of the average size; a fleet of ten can't have one more. */
export function percent_for_ruler(ships: u16, random: Dice): u16 {
    const { least, most, ship_more_in } = ROYAL_ROOM;
    if (random(ship_more_in) === 0 && ships > 0 && ships < FLEET_SHIPS) {
        return u16(ldiv(mul16(PERCENT, u16(ships + 1)), ships));
    }
    return u16(random(u16(most - least + 1)) + least);
}

export interface GoodsForRuler {
    readonly goods: GoodsId;
    readonly amount: u16;
    /** The nearest port that sells them. */
    readonly seller: Seller;
}

/**
 * So many of these goods, for a mission of this level: as many as the fleet can carry, of a port's specialty not more than it sells before it is sold out; but however small the fleet is, as many as bring
 * the full fame in the Guild (there is no deadline, and he takes them in parts). Never more than cost ROYAL_COST.
 */
export function goods_for_ruler(wanted: Wanted, level: u16, percent: u16): GoodsForRuler {
    const { goods, seller } = wanted, { port, price } = seller, { ships, room } = room_for_goods();
    const pieces = ldiv(lmul(room, percent), PERCENT), affordable = ldiv(ROYAL_COST[level - 2]!, price);
    const obtainable = port_economy_ptr(port).specialty === goods && ships > 0 ? ldiv(lmul(room, SHIPS_OF_SPECIALTY), ships) : pieces;
    return { goods, seller, amount: u16(Math.max(LEAST_PIECES, down_to_ten(s32(Math.min(affordable, Math.max(FULL_FAME_FROM[level - 1]!, Math.min(pieces, obtainable))))))) };
}

/** What he wants for a mission of this level. The hero is in his capital. `to_avoid`: see by_level in job_offers.ts. Undefined: there is nothing that he couldn't have here. */
export function drawn_for_ruler(random: Dice, title_level: u16, to_avoid: readonly (readonly GoodsId[])[] = [[]]): GoodsForRuler | undefined {
    const of_level = by_level(wanted_goods(ways_to_ports()), to_avoid);
    const level = level_with_something(title_level, (one) => of_level(one).length > 0);
    return level === undefined ? undefined : goods_for_ruler(drawn_goods(random, level, of_level), title_level, percent_for_ruler(room_for_goods().ships, random));
}

/** The gold that he pays for so many of them. */
export const paid_by_ruler = (pieces: u16, price: u16): s32 => ldiv(lmul(mul16(pieces, price), ROYAL_PAYS), PERCENT);
