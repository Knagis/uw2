// Accessors of the state tables: record number -> typed pointer.
import { g } from "../../gen/globals.ts";
import type {
    DiscoveryId, FleetId, HeroId, ItemId, MarketRegionId, NationId, NobleId, PersonId, PortId,
    ShipId, ShipSlotId, ShipTypeId, WaitressId,
} from "../../gen/ids.ts";
import {
    DISCOVERIES, DOCK_SLOTS, FAME, FLEETS, ITEMS, NATIONS, NOBLES, PERSONS, PORT_ECONOMY, PORTS, REGION_PRICES, SHIP_TYPES,
    SHIPS, SLOT_DOCK_FIRST, SUPPLIES, type Table, USED_SHIPS, WAITRESSES,
} from "../../gen/limits.ts";
import {
    Discovery, Fame, Fleet, Item, Nation, Noble, Person, Port, PortEconomy, RegionPrices, Ship, ShipSlot, ShipType, Supply,
    UsedShips, Waitress,
} from "../../gen/types.ts";
import { u16, u8, udiv16 } from "../../x86/int.ts";

const record = (table: Table, i: u8): u16 => u16(table.base + i * table.size);

/** @addr 0000:5938 */
export const nation_ptr = (i: NationId): Nation => new Nation(record(NATIONS, i));
/** @addr 0000:5942 */
export const fame_ptr = (i: HeroId): Fame => new Fame(record(FAME, i));
/** @addr 0000:5952 */
export const person_ptr = (i: PersonId): Person => new Person(record(PERSONS, i));
/** Who it is whose record this is: the opposite of person_ptr. */
export const id_of_person = (p: Person): PersonId => u8(udiv16(p.p - PERSONS.base, PERSONS.size));
/** @addr 0000:5962 */
export const noble_ptr = (i: NobleId): Noble => new Noble(record(NOBLES, i));
/** @addr 0000:5972 */
export const waitress_ptr = (i: WaitressId): Waitress => new Waitress(record(WAITRESSES, i));
/** @addr 0000:597C */
export const fleet_ptr = (i: FleetId): Fleet => new Fleet(record(FLEETS, i));
/** @addr 0000:598C */
export const supply_ptr = (i: ShipSlotId): Supply => new Supply(record(SUPPLIES, i));
/** Slots 0..9 are in the hero's fleet record, 10..39 in dock. @addr 0000:59AC */
export const ship_slot_ptr = (i: ShipSlotId): ShipSlot =>
    i < SLOT_DOCK_FIRST ? g.hero_fleet.ships(i) : new ShipSlot(record(DOCK_SLOTS, i)).at(-SLOT_DOCK_FIRST);
/** @addr 0000:59CE */
export const ship_ptr = (i: ShipId): Ship => new Ship(record(SHIPS, i));
/** @addr 0000:59DE */
export const ship_type_ptr = (i: ShipTypeId): ShipType => new ShipType(record(SHIP_TYPES, i));
/** @addr 0000:59EE */
export const port_ptr = (i: PortId): Port => new Port(record(PORTS, i));
/** @addr 0000:59FE */
export const port_economy_ptr = (i: PortId): PortEconomy => new PortEconomy(record(PORT_ECONOMY, i));
/** @addr 0000:5A0E */
export const region_prices_ptr = (i: MarketRegionId): RegionPrices => new RegionPrices(record(REGION_PRICES, i));
/** @addr 0000:5A18 */
export const used_ships_ptr = (i: u8): UsedShips => new UsedShips(record(USED_SHIPS, i));
/** @addr 0000:5A22 */
export const discovery_ptr = (i: DiscoveryId): Discovery => new Discovery(record(DISCOVERIES, i));
/** @addr 0000:5A32 */
export const item_ptr = (i: ItemId): Item => new Item(record(ITEMS, i));
