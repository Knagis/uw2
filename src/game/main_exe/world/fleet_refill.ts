// The computer's fleets at the end of a month: new ships, new commanders, and better ships for the hero's rivals (JohanLi's fleets.md).
import { g } from "../../gen/globals.ts";
import type { FleetId, NationId, PersonId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEET_SHIPS, FLEETS, FLEETS_PER_NATION, ID_NONE, NATIONS, PERSONS, SHIP_TEMPLATE_FIRST } from "../../gen/limits.ts";
import type { Fleet, Person, ShipSlot } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { LIES_LOW } from "../../shared/rules.ts";
import { idiv16, s16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { Post } from "../core/crew.ts";
import { fame_ptr, fleet_ptr, nation_ptr, person_ptr, port_ptr, ship_ptr, ship_type_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { fleet_recalc_strength, is_ship, SHIP } from "../port/ships.ts";
import { FleetFlag, FleetKind, kind_of, Order, nation_of, position, set_place } from "./fleets.ts";
import { npc_assign_port_objective } from "./orders.ts";
import { EXISTS, FIRST_OTHER, sailor_generate_new } from "./persons.ts";
import { home_of } from "./pirates_at_sea.ts";

// ------------------------------------------------------------ ships
/** A new ship of the template in slot.ship, with all the sailors and guns that it has room for. Warships get better guns. @addr 0FC4:816E */
export function fleet_slot_from_template(is_warship: s16, slot: ShipSlot): void {
    const template = ship_ptr(slot.ship);
    const type = ship_type_ptr(template.type);
    slot.max_durability = slot.durability = type.durability;
    slot.turn = type.turn;
    slot.power = type.power;
    slot.guns = template.max_guns;
    slot.status = u8(rand_n(3) + (is_warship !== 0 ? 1 : 4)) | SHIP;
    slot.sailors = template.max_sailors;
}

/** One of the three or four kinds of ships that 16 bits of a table stand for, 4 bits each; `which` = 0: the lowest ones. */
const pick_ship = (kinds: u16, which: u16): u8 => u8((kinds >>> u16(4 * which)) & 0x0F);

/**
 * How powerful a nation is, which decides about its new ships. The original forgets to go on from the first nation to the others, so for all of them,
 * and the pirates, it's the power of Portugal. Option `fleets_by_power`.
 */
const power_for = (nation: NationId): s16 => s16(nation_ptr(opt.fleets_by_power ? nation : 0).power);

/** Which of its three lists of ships a nation uses: a powerful one has better ships. */
const tier_of = (power: s16): s16 => Math.min(idiv16(power, 500), 2) as s16;

/** Puts a new ship into this place if there is none. Returns true if it did. */
function fill_place(place: ShipSlot, kinds: u16, first_template: u8, is_warship: s16): boolean {
    if (is_ship(place)) {
        return false;
    }
    place.ship = u8(pick_ship(kinds, rand_n(3)) + first_template);
    fleet_slot_from_template(is_warship, place);
    return true;
}

/**
 * Shares out the new ships of a month among the fleets of one kind of each nation, from the first fleet on; with more power there are more. A fleet
 * without a commander is filled up to ten ships, one with a commander only gets a ship in its first place.
 */
function refill(first: u8, end: u8, power_per_ship: u8, kinds: (i: u16) => u16, first_template: u8, is_warship: s16): void {
    for (let nation = 0; nation < NATIONS.count; nation++) {
        const power = power_for(nation);
        const list = kinds(u16(3 * nation + tier_of(power)));
        let ships = s16(idiv16(power, power_per_ship) + 5);
        for (let n = first; n < end && ships !== 0; n++) {
            const fleet = fleet_ptr(u8(nation * FLEETS_PER_NATION + n));
            for (let i: u8 = 0; i < FLEET_SHIPS && ships !== 0; i++) {
                if (fill_place(fleet.ships(i), list, first_template, is_warship)) {
                    ships--;
                }
                if (fleet.flags & FleetFlag.active) {
                    break;
                }
            }
            fleet_recalc_strength(fleet);
        }
    }
}

const SMALL_SHIPS: u8 = SHIP_TEMPLATE_FIRST, LARGE_SHIPS: u8 = SHIP_TEMPLATE_FIRST + 8;

/** New ships for the merchants. See refill. @addr 0FC4:8215 */
export function fleet_refill_merchant(): void {
    refill(FleetKind.merchants, FleetKind.convoy, 50, (i) => g.refill_tmpl_merchant(i), SMALL_SHIPS, 0);
}

/** New ships for the convoys. @addr 0FC4:8309 */
export function fleet_refill_convoy(): void {
    refill(FleetKind.convoy, FleetKind.voyaging, 75, (i) => g.refill_tmpl_convoy(i), LARGE_SHIPS, 1);
}

/**
 * New ships for the voyaging fleets. Here the number that a nation gets counts fleets and not ships, so it's always enough for all of them.
 * @addr 0FC4:83FE
 */
export function fleet_refill_voyaging(): void {
    for (let nation = 0; nation < NATIONS.count; nation++) {
        const power = power_for(nation);
        const list = g.refill_tmpl_voyaging(u16(3 * nation + tier_of(power)));
        let fleets = s16(idiv16(power, 75) + 5);
        for (let n: u8 = FleetKind.voyaging; --fleets !== 0 && n < FLEETS_PER_NATION; n++) {
            const fleet = fleet_ptr(u8(nation * FLEETS_PER_NATION + n));
            for (let i = 0; i < FLEET_SHIPS; i++) {
                fill_place(fleet.ships(i), list, SMALL_SHIPS, 1);
                if (fleet.flags & FleetFlag.active) {
                    break;
                }
            }
            fleet_recalc_strength(fleet);
        }
    }
}

// ------------------------------------------------------------ commanders
/** What a fleet has to spend: in hundreds of gold, more for a powerful nation. */
export function new_money(nation: NationId): u16 {
    const luck = rand_n(3);
    return u16(luck + idiv16(s16(nation_ptr(nation).power), 10) + 1);
}

/**
 * The fleet starts again in the capital of its nation, under a new commander: with gold, without goods and items. It waits there for 5 to 14 days. Option `livelier_seas`: a pirate in his own port, and for two months.
 * @addr 0FC4:86A8
 */
export function fleet_relaunch(nation: NationId, id: FleetId, admiral: PersonId): void {
    const hides = opt.livelier_seas && id > FLEET_PIRATE_FIRST, home = hides ? home_of(id) : nation_ptr(nation).capital_port;
    const [port, fleet] = [port_ptr(home), fleet_ptr(id)];
    g.fleet_skip = id;
    set_place(position(fleet), port);
    npc_assign_port_objective(Order.go_home, home, fleet);
    fleet.money = new_money(nation);
    fleet.cargo_goods = ID_NONE;
    fleet.cargo_qty = 0;
    for (let i = 0; i < 4; i++) {
        fleet.set_items(i, ID_NONE);
    }
    fleet.home_port = home;
    const days = u8(rand_n(10) + 5);
    fleet.days = hides ? LIES_LOW : days;
    fleet.flags = FleetFlag.active | FleetFlag.in_port | FleetFlag.arrived;
    fleet.admiral = admiral;
    fleet_recalc_strength(fleet);
}

const WOMAN = 0x10, NATION = 0x0F; // person_t.nation_flags
const CHARACTER = 3; // person_t.traits
const PIRATE = 2; // character: can be a pirate

/** The first person from number 6 on for whom this is true; undefined: there is none. */
function find_person(is_right: (person: Person) => boolean): PersonId | undefined {
    for (let id = FIRST_OTHER; id < PERSONS.count; id++) {
        if (is_right(person_ptr(id))) {
            return id;
        }
    }
    return undefined;
}

/**
 * Finds a commander for a fleet that has none, and starts it again: half of the time somebody who has no job, else a new person. If there is nobody,
 * or no room for a new person, the fleet has to wait for the next month.
 * @addr 0FC4:875A
 */
export function fleet_offer_commander(id: s16, _fleet: Fleet): void {
    const nation = nation_of(u8(id));
    const are_pirates = id >= FLEET_PIRATE_FIRST;
    let admiral: PersonId | undefined;
    if (rand_n(2) === 0) {
        admiral = find_person(({ nation_flags, fleet, traits }) => (nation_flags & EXISTS) !== 0 && fleet === ID_NONE
            && (are_pirates ? (traits & CHARACTER) >= PIRATE : (nation_flags & NATION) === nation && (nation_flags & WOMAN) === 0));
    } else {
        admiral = find_person(({ nation_flags }) => (nation_flags & EXISTS) === 0);
        if (admiral !== undefined) {
            const random = u8(rand_n(are_pirates ? 6 : 2)); // a pirate can come from any nation
            sailor_generate_new(admiral, are_pirates ? random : nation, are_pirates ? PIRATE : random);
        }
    }
    if (admiral === undefined) {
        return;
    }
    const person = person_ptr(admiral);
    person.fleet = u8(id);
    person.port = ID_NONE;
    person.post = Post.commodore;
    fleet_relaunch(nation, u8(id), admiral);
}

/**
 * Looks for commanders for the fleets that have none. They should have 4 or 5 ships for that, but the game only looks at the first place for a ship,
 * ten times: any ship there is enough. Option `commander_ships`.
 * @addr 0FC4:88B4
 */
export function fleet_monthly_commanders(): void {
    for (let id = 0; id < FLEETS.count; id++) {
        const fleet = fleet_ptr(id);
        if (kind_of(id) === 0 || fleet.flags & FleetFlag.active) {
            continue;
        }
        let ships: u16 = 0;
        for (let i = 0; i < FLEET_SHIPS; i++) {
            if (is_ship(fleet.ships(opt.commander_ships ? i : 0))) {
                ships++;
            }
        }
        if (u16(rand_n(2) + 4) <= ships) {
            fleet_offer_commander(id, fleet);
        }
    }
}

// ------------------------------------------------------------ rivals
const FOLLOWS_HERO = 4; // person_t.traits: gets better ships together with the rivals

/** Which of the four lists of ships this person's fleet uses: the six heroes have 0, 1, 2, 0, 0, 3. Undefined: he isn't a rival. */
function rival_kind(id: PersonId, person: Person): u8 | undefined {
    if (id < FIRST_OTHER) {
        return id < 3 ? id : id === 5 ? 3 : 0;
    }
    const number = kind_of(person.fleet);
    const commands = person.traits & FOLLOWS_HERO && person.nation_flags & EXISTS && person.post === Post.commodore;
    if (!commands || (person.fleet < FLEET_PIRATE_FIRST && number < FleetKind.convoy)) {
        return undefined;
    }
    return number < FleetKind.voyaging ? 1 : 2;
}

/** Where a rival's new ship goes: the first free place, or that of the ship with the smallest number. Undefined: nowhere, which can't happen. */
function place_for_ship(fleet: Fleet): ShipSlot | undefined {
    let [worst, lowest]: [ShipSlot | undefined, u8] = [undefined, ID_NONE];
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const place = fleet.ships(i);
        if (!is_ship(place)) {
            return place;
        }
        if (place.ship < lowest) {
            [worst, lowest] = [place, place.ship];
        }
    }
    return worst;
}

/**
 * Each rival whose fleet is weaker than the hero's gets a ship, or a better one in place of his worst; a stronger one has a chance of 2 in 3 for it.
 * From the title 5 of the hero on the ships are larger.
 * @addr 0FC4:8C31
 */
export function fleet_monthly_rival_ship(): void {
    fleet_recalc_strength(g.hero_fleet);
    const is_high = udiv16(fame_ptr(g.hero_id).title, 5);
    for (let id = 0; id < PERSONS.count; id++) {
        const person = person_ptr(id);
        const kind = id === g.hero_id ? undefined : rival_kind(id, person);
        if (kind === undefined || person.fleet >= FLEETS.count) {
            continue;
        }
        const fleet = fleet_ptr(person.fleet);
        fleet_recalc_strength(fleet);
        if (fleet.power >= g.hero_fleet.power && rand_n(3) === 0) {
            continue;
        }
        const place = place_for_ship(fleet);
        if (!place) {
            return;
        }
        place.ship = u8(pick_ship(g.protagonist_fleet_tmpl(kind), is_high) + SHIP_TEMPLATE_FIRST + 9);
        fleet_slot_from_template(1, place);
        fleet_recalc_strength(fleet);
    }
}
