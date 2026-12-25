// The hero's ships, for reading.
import { g } from "../../src/game/gen/globals.ts";
import type { ShipSlotId } from "../../src/game/gen/ids.ts";
import { FLEET_SHIPS } from "../../src/game/gen/limits.ts";
import type { Ship, ShipSlot, ShipType, Supply } from "../../src/game/gen/types.ts";
import { ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../../src/game/main_exe/core/tables.ts";
import { is_ship } from "../../src/game/main_exe/port/ships.ts";

/** The places of the ships that sail with the hero, in the order of the game's lists and tables. */
export const active_ships = (): ShipSlotId[] => Array.from({ length: FLEET_SHIPS }, (_, slot) => slot as ShipSlotId).filter((slot) => is_ship(ship_slot_ptr(slot)));

/** Everything about the ship in a place. */
export const ship_in = (slot: ShipSlotId): { readonly place: ShipSlot; readonly ship: Ship; readonly type: ShipType; readonly supply: Supply } => {
    const place = ship_slot_ptr(slot), ship = ship_ptr(place.ship);
    return { place, ship, type: ship_type_ptr(ship.type), supply: supply_ptr(slot) };
};

/** The ship that the hero commands. */
export const flagship = (): ShipSlotId | undefined => active_ships().find((slot) => supply_ptr(slot).captain === g.hero_id);
