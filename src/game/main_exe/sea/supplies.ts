// Supplies and crew at sea (sea.md section 6).
import { g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { FLEET_SHIPS, ID_NONE } from "../../gen/limits.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, mul16, s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { uldiv } from "../../x86/longmath.ts";
import { first_mate_says } from "../core/crew.ts";
import { person_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { is_ship } from "../port/ships.ts";
import { SeaState } from "./sea_state.ts";
import { sea_crew_check_game_over, sea_rats_daily, sea_scurvy_daily } from "./illness.ts";

const ILL = 20; // supply_t.morale: below this sailors die
const HEALTHY = 100;

/**
 * The crew shrinks by (20 - morale) % + 1. With morale above 20 that is negative, and as an unsigned number it is huge, so the
 * WHOLE crew is lost. Only a borrowed supply slot makes this happen (sea.md section 6); option `crew_loss_negative`. @addr 0FC4:8F4E
 */
export function sea_ship_crew_loss(slot: ShipSlotId): void {
    const ship = ship_slot_ptr(slot);
    const { morale } = supply_ptr(slot);
    if (opt.crew_loss_negative && morale >= ILL) {
        return;
    }
    const loss = idiv16(s16(mul16(ILL - morale, ship.sailors)), 100) + 1;
    ship.sailors = u16(ship.sailors - uint_min(ship.sailors, u16(loss)));
}

/**
 * Works out how heavily each ship of the hero's fleet is loaded, and does nothing with the results: no effect at all.
 * @addr 0FC4:9BA0
 */
export function sea_recalc_fleet_loads(): void {
    // the original adds up the load of each ship (ship_total_load) and drops the sum
}

// ------------------------------------------------------------ what the crews eat and drink
type Stock = "food" | "water"; // supply_t
const ration_of = (stock: Stock): u8 => stock === "food" ? g.food_ration : g.water_ration;

const PERCENT = 100;

/** How much a crew uses up in a day, in tenths of a barrel: a hundredth for each sailor with full rations, half of it while some are ashore. */
function daily_use(stock: Stock, sailors: u16): u16 {
    const per = g.sea_state & SeaState.ashore ? 2 * PERCENT : PERCENT;
    return u16(udiv16(u16(mul16(ration_of(stock), sailors)), per) + 1); // 16 bits are enough: no ship has room for more than 500 sailors
}

/** So many whole days the food and the water of all ships last with the present rations. The ships help each other out. */
export function days_of_supplies(): u16 {
    const ships = Array.from({ length: FLEET_SHIPS }, (_, slot): ShipSlotId => u8(slot)).filter((slot) => is_ship(g.hero_fleet.ships(slot)));
    const days = (stock: Stock): u16 => {
        const [there, a_day] = ships.reduce(([all, use], slot) => [all + supply_ptr(slot)[stock], use + daily_use(stock, ship_slot_ptr(slot).sailors)], [0, 0]);
        return u16(uldiv(there, Math.max(a_day, 1)));
    };
    return Math.min(days("food"), days("water")) as u16;
}

/**
 * The crew of `eater` lives on the supplies of `donor` for a day. The health of the donor's crew changes with it: better with large rations and a
 * good captain. If they are ill, sailors of the eater die, as many as its own health says.
 */
function feed(stock: Stock, donor: ShipSlotId, eater: ShipSlotId): void {
    const supply = supply_ptr(donor);
    supply[stock] = u16(supply[stock] - uint_min(daily_use(stock, ship_slot_ptr(eater).sailors), supply[stock]));
    const missing = s16(PERCENT - udiv16(person_ptr(supply.captain).leadership, 5) - ration_of(stock));
    const health = s16(supply.morale - idiv16(missing, missing > 0 ? 5 : 10));
    supply.morale = u8(Math.max(0, Math.min(health, HEALTHY)));
    if (supply.morale < ILL) {
        sea_ship_crew_loss(eater);
    }
}

/** A day's food for the crew of `eater` from the supplies of `donor`. See feed. @addr 0FC4:8F8E */
export function sea_ship_food_pass(donor: ShipSlotId, eater: ShipSlotId): void {
    feed("food", donor, eater);
}

/** The same with water. @addr 0FC4:9040 */
export function sea_ship_water_pass(donor: ShipSlotId, eater: ShipSlotId): void {
    feed("water", donor, eater);
}

/** Nothing to eat or to drink in the whole fleet: the health of this crew gets worse, and sailors may die. @addr 0FC4:90F0 */
export function sea_ship_starve_health(slot: ShipSlotId): void {
    const supply = supply_ptr(slot);
    supply.morale = u8(supply.morale - uint_min(16, supply.morale));
    if (supply.morale < ILL) {
        sea_ship_crew_loss(slot);
    }
}

/**
 * All ships of the hero's fleet in turn: each crew lives on its own supplies, or on those of the first ship that has some. Returns 1 if there was
 * something. `consume`: 0 = only ask.
 */
function feed_fleet(stock: Stock, consume: s16): s16 {
    const has_some = (slot: ShipSlotId): boolean => is_ship(ship_slot_ptr(slot)) && supply_ptr(slot)[stock] > 0;
    const ships: ShipSlotId[] = [...Array(FLEET_SHIPS).keys()];
    let found: s16 = 0;
    for (const ship of ships.filter((slot) => is_ship(ship_slot_ptr(slot)))) {
        const donor = has_some(ship) ? ship : ships.find(has_some);
        if (donor !== undefined) {
            found = 1;
        }
        if (consume === 0) {
            continue;
        }
        if (donor === undefined) {
            sea_ship_starve_health(ship);
        } else {
            feed(stock, donor, ship);
        }
    }
    return found;
}

/** The fleet eats for a day. Returns 1 if there was any food. `consume`: 0 = it only looks. @addr 0FC4:911E */
export function sea_fleet_food_pass(consume: s16): s16 {
    return feed_fleet("food", consume);
}

/** The fleet drinks for a day. See sea_fleet_food_pass. @addr 0FC4:91F4 */
export function sea_fleet_water_pass(consume: s16): s16 {
    return feed_fleet("water", consume);
}

/** Messages: there is no more food, water, or neither. */
const OUT_OF = { food: 1146, water: 1147, both: 1148 } as const;

/**
 * A night at sea: the crews eat and drink, a mate says if something has run out, then rats and scurvy. Does nothing in a port.
 * @addr 0FC4:9524
 */
export function sea_midnight_supplies(): void {
    if (g.cur_port !== ID_NONE) {
        return;
    }
    const had = { food: sea_fleet_food_pass(0) !== 0, water: sea_fleet_water_pass(0) !== 0 };
    sea_fleet_food_pass(1);
    sea_fleet_water_pass(1);
    const food = had.food && sea_fleet_food_pass(0) === 0;
    const water = had.water && sea_fleet_water_pass(0) === 0;
    if (food || water) {
        gameEvent?.({ kind: "suppliesRanOut", food, water });
        mouse_hide();
        first_mate_says(food && water ? OUT_OF.both : food ? OUT_OF.food : OUT_OF.water);
        mouse_show();
    }
    sea_rats_daily();
    sea_scurvy_daily();
    sea_crew_check_game_over();
}
