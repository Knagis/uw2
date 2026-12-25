// Puts a battle on the board before it begins: whose fleets take part (g.battle_sides), their ships and what these can do (g.battle_units), and where they lie (battle.md section 3).
// A fleet of the computer has one commander for all its ships; in the hero's each ship has a captain.
import { g } from "../../gen/globals.ts";
import type { HexDirectionId, PersonId } from "../../gen/ids.ts";
import { BATTLE_SIDES, FLEET_SHIPS, ID_NONE, NATION_NONE } from "../../gen/limits.ts";
import { type BattleSide, BattleUnit, Fleet, type Person, type ShipSlot, type Supply } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { ds } from "../../machine/mem.ts";
import { idiv16, irem16, mul16, s16, shr16, u16, u8, udiv16 } from "../../x86/int.ts";
import { person_ptr, ship_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { sailors_at_work } from "../port/crew_split.ts";
import { fleet_recalc_strength, GUN_KIND, is_ship } from "../port/ships.ts";
import { HAS_SAILS } from "../sea/fleet_speed.ts";
import { fleet_of, is_merchant, nation_of } from "../world/fleets.ts";
import { battle_hex_on_map, DIRECTIONS, hex_at, HexBit, is_free } from "./hexes.ts";
import { battle_make_map } from "./make_map.ts";
import { battle_view_center_flagship } from "./map_view.ts";
import { ATTACKER, battle_hero_slot_index, battle_unit_side, DEFENDER, HELPER, is_friend, is_heros, NO_SHIP, Role, ships_of, SIDE_SHIFT, UnitOrder } from "./units.ts";

const has_sails = (slot: ShipSlot): boolean => (ship_ptr(slot.ship).flags & HAS_SAILS) !== 0;

// ------------------------------------------------------------ what a ship can do
/** The orders with which a ship begins; the braver its captain, the more likely it chases the enemy. Merchants flee. @addr 0000:EE63 */
export function battle_init_unit_orders(unit: BattleUnit): u8 {
    const { captain, shots, slot } = unit;
    let orders: u8 = captain.courage >= rand_n(50) ? UnitOrder.attack | UnitOrder.chase : UnitOrder.attack;
    if (shots !== 0 && has_sails(slot)) {
        orders |= UnitOrder.fire;
    }
    if (is_merchant(captain.fleet) && nation_of(captain.fleet) !== NATION_NONE) {
        orders |= UnitOrder.flee;
    }
    return orders;
}

/**
 * The shots of a ship of the computer: up to two fifths as many as it can have guns, those of merchants and of galleys only up to one. Four of the ten pirates have numbers like merchants, and only so many shots
 * (option `pirate_shot_setup`).
 */
function shots_of_computer({ captain, slot }: BattleUnit): u16 {
    const ship = ship_ptr(slot.ship);
    const some = udiv16(ship_type_ptr(ship.type).max_guns, 5);
    const is_pirate = nation_of(captain.fleet) === NATION_NONE;
    const has_few = (is_merchant(captain.fleet) && !(opt.pirate_shot_setup && is_pirate)) || !has_sails(slot);
    return u16((has_few ? 0 : some) + rand_n(some));
}

/** How well a captain fights when his ship boards another one or is boarded. `parts`: so many thirds of it count. */
function boarding_strength({ swordplay, battle_level }: Person, parts: u16): u8 {
    const strength = u16(udiv16(mul16(swordplay, battle_level), 100) + shr16(swordplay, 1));
    return u8(udiv16(u16(mul16(strength, parts)), 3));
}

/** How hard guns hit over 1 to 5 hexes: not at all beside the ship, then less and less; and nothing beyond their range. */
const FORCE_OVER: readonly u8[] = [0, 10, 9, 8, 7];
const FARTHEST = 5;

/**
 * Shots, firepower and range of the guns, and the strength when boarding, which is a third less for all ships of the computer but the `first` one in each fleet. That needn't be its
 * flagship. @addr 0000:EFF3
 */
export function battle_setup_unit_stats(unit: BattleUnit, first: s16, side: BattleSide): void {
    const is_own = is_heros(side);
    unit.shots = is_own ? supply_ptr(battle_hero_slot_index(unit)).shot : shots_of_computer(unit);
    const kind = unit.slot.status & GUN_KIND;
    const range = u8(g.gun_range(kind));
    unit.gun_range = range;
    for (let i = 0; i < FARTHEST; i++) {
        unit.set_firepower(i, i < range ? u8(mul16(FORCE_OVER[i]!, g.gun_strength(kind))) : 0);
    }
    unit.boarding = boarding_strength(unit.captain, is_own || first !== 0 ? 3 : 2);
}

// ------------------------------------------------------------ the ships of a side
/** The first ship of those with the highest durability when new, also if it has no crew (option `crewless_flagship`). Undefined: there are none. */
export function strongest<T extends { readonly slot: ShipSlot }>(ships: readonly T[]): T | undefined {
    const with_crew = opt.crewless_flagship ? ships.filter(({ slot }) => slot.sailors !== 0) : [];
    return (with_crew.length !== 0 ? with_crew : ships).reduce<T | undefined>((best, ship) => ship.slot.max_durability > (best?.slot.max_durability ?? 0) ? ship : best, undefined);
}

/**
 * Decides which ship is the flagship: in the hero's fleet the one that he commands himself. It is the first in the chain of the ships of this side, and the others follow in their order.
 * @addr 0000:EEDC
 */
export function battle_choose_flagship(side_number: u8, side: BattleSide): void {
    const places = Array.from({ length: FLEET_SHIPS }, (_, i) => places_of(side_number).at(s16(i)));
    const ships = places.filter(({ slot }) => slot.p !== 0);
    const found = is_heros(side) ? ships.findLast((unit) => supply_ptr(battle_hero_slot_index(unit)).captain === g.hero_id) : strongest(ships);
    const flagship = found?.p ? found : places[0]!;
    side.flagship = flagship;
    flagship.orders = UnitOrder.attack | UnitOrder.flagship;
    let last = flagship;
    for (const unit of ships) {
        if (unit.p !== flagship.p) {
            last.next = unit;
            last = unit;
        }
    }
    let number: u8 = 0;
    for (const unit of ships_of(side)) {
        unit.role = u8((unit.role & ~Role.number) | number++);
    }
}

/** The ten records for the ships of a side. */
const places_of = (side_number: u8): BattleUnit => g.battle_units(u16(side_number * FLEET_SHIPS));

/** Are these the hero's fleet and who helps him, or the enemies? */
const is_heros_party = (side_number: u8): boolean => (side_number & 1) === (g.battle_player_attacks !== 0 ? ATTACKER : DEFENDER);

/**
 * How many percent of the sailors on this ship of the hero fight: those who are neither at the helm nor on lookout. But the original asks the ship with the number `helm` for its lookouts. For the usual 50 % that is no
 * ship but the end of the name of his second one, normally 0: so the lookouts fight, too. Other numbers can be letters of a name, and then the share is more than 100. Option `combat_share`.
 */
function fighters({ lookout, helm }: Supply): u8 {
    return u8(100 - (opt.combat_share ? lookout : supply_ptr(helm).lookout) - helm);
}

/**
 * Makes the units of this side from the ships of its fleet. Returns how many there are. Of the computer's sailors every fourth one fights, on galleys every second. Option
 * `escape_without_fighters`: the hero's ships on which Crew shows nobody for combat begin with Escape.
 * @addr 0000:F17C
 */
export function battle_setup_units(side_number: u8, side: BattleSide): u8 {
    const is_own = is_heros(side);
    const whose = is_heros_party(side_number) ? (is_own ? Role.hero : Role.helps_hero) : side_number < HELPER ? Role.enemy : Role.helps_enemy;
    let count: u8 = 0;
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const unit = places_of(side_number).at(i);
        ds.write(unit.p, new Uint8Array(BattleUnit.size - 1)); // all but combat_pct
        const slot = side.fleet.ships(i);
        if (!is_ship(slot)) {
            continue;
        }
        const supply = supply_ptr(i);
        unit.role = u8(side_number << SIDE_SHIFT | i | whose);
        unit.captain = person_ptr(is_own ? supply.captain : side.commander);
        unit.slot = slot;
        unit.combat_pct = is_own ? fighters(supply) : has_sails(slot) ? 25 : 50;
        battle_setup_unit_stats(unit, count === 0 ? 1 : 0, side);
        unit.orders = battle_init_unit_orders(unit);
        if (opt.escape_without_fighters && is_own && sailors_at_work(slot.sailors, supply).combat === 0) {
            unit.orders = u8(unit.orders & ~(UnitOrder.attack | UnitOrder.chase)); // as Escape in Order; battle_choose_flagship gives the flagship its own
        }
        count++;
    }
    battle_choose_flagship(side_number, side);
    return count;
}

/** The durability of all these ships when new, 0 if they are the hero's or of who helps him. @addr 0000:F307 */
export function battle_side_enemy_max_durability(side: BattleSide): s16 {
    if (is_friend(side.flagship)) {
        return 0;
    }
    let sum: s16 = 0;
    for (const { slot } of ships_of(side)) {
        sum = s16(sum + slot.max_durability);
    }
    return sum;
}

/**
 * Fleets, ships and strength of all sides, from their commanders. Returns the durability of all enemy ships when new: the base of the experience after the battle. @addr 0000:F32B
 */
export function battle_side_strengths(): s16 {
    g.battle_player_strength = g.battle_enemy_strength = 0;
    let base: s16 = 0;
    for (let i = 0; i < BATTLE_SIDES; i++) {
        const side = g.battle_sides(i);
        if (side.commander === ID_NONE) {
            [side.fleet, side.ships, side.flagship, side.cur] = [new Fleet(0), 0, NO_SHIP, NO_SHIP];
            continue;
        }
        const fleet = fleet_of(side.commander);
        side.fleet = fleet;
        fleet_recalc_strength(fleet);
        if (is_heros_party(i)) {
            g.battle_player_strength = u16(g.battle_player_strength + fleet.power);
        } else {
            g.battle_enemy_strength = u16(g.battle_enemy_strength + fleet.power);
        }
        side.ships = battle_setup_units(i, side);
        side.cur = side.flagship;
        base = s16(base + battle_side_enemy_max_durability(side));
    }
    return base;
}

// ------------------------------------------------------------ where they lie
/** All ships of a side begin in the direction in which their fleet has sailed. @addr 0000:F3DC */
export function battle_fleet_set_facing(side: BattleSide): void {
    const facing = irem16(idiv16(5 * side.fleet.heading as s16, 7), DIRECTIONS) as HexDirectionId;
    for (const unit of ships_of(side)) {
        unit.facing = facing;
    }
}

const is_place = (col: s16, row: s16): boolean => battle_hex_on_map(col, row) !== 0 && is_free(hex_at(col, row));
/** A hex at random, less than `far` columns and rows away. */
const somewhere = (col: s16, row: s16, far: u8): readonly [col: s16, row: s16] => [s16(rand_n(u16(2 * far)) + col - far), s16(rand_n(u16(2 * far)) + row - far)];

/** Places the flagship at this hex, or if a ship can't be there near it; and the other ships around the flagship. @addr 0000:F410 */
export function battle_place_fleet(col: s16, row: s16, side: BattleSide): void {
    let [center_col, center_row] = [col, row];
    while (!is_place(center_col, center_row)) {
        [center_col, center_row] = somewhere(col, row, 8);
    }
    const bit = HexBit.attackers_ship << (battle_unit_side(side.flagship) & 1);
    for (const unit of ships_of(side)) {
        let [x, y] = [center_col, center_row];
        while (!is_place(x, y)) {
            [x, y] = somewhere(center_col, center_row, 4);
        }
        unit.pos = hex_at(x, y);
        g.set_battle_map(unit.pos, u8(g.battle_map(unit.pos) | bit));
    }
}

/** A fleet that is two tiles of the world away from the defender's is 16 hexes away in the battle; nothing is farther. */
const place_from = (there: u16, defender: u16): s16 => s16(8 * Math.min(Math.max(s16(there - defender + 2), 0), 4));

/** Places all fleets on the map, as they are around the defender's fleet on the sea. @addr 0000:F4F5 */
export function battle_place_fleets(): void {
    const { x, y } = g.battle_sides(DEFENDER).fleet;
    for (let i = 0; i < BATTLE_SIDES; i++) {
        const side = g.battle_sides(i);
        if (side.fleet.p !== 0) {
            battle_fleet_set_facing(side);
            battle_place_fleet(s16(place_from(side.fleet.x, x) + 10), s16(place_from(side.fleet.y, y) + 8), side);
        }
    }
}

/**
 * Puts a battle between these commanders on the board; ID_NONE: nobody helps. Draws nothing. Returns the durability of all enemy ships when new, the base of the experience after the battle.
 * @addr 0000:F5EE
 */
export function battle_setup_field(attacker: PersonId, defender: PersonId, helps_attacker: PersonId, helps_defender: PersonId): s16 {
    const commanders = [attacker, defender, helps_attacker, helps_defender] as const;
    for (let i = 0; i < BATTLE_SIDES; i++) {
        g.battle_sides(i).commander = commanders[i]!;
    }
    g.battle_player_attacks = attacker === g.hero_id || helps_attacker === g.hero_id ? 1 : 0;
    const base = battle_side_strengths();
    battle_make_map();
    battle_place_fleets();
    battle_view_center_flagship();
    return base;
}
