// The hero's ships as the trader sees them: how much they carry, how fast they are, how many sailors they need, and what another ship would be worth.
import { g } from "../../../src/game/gen/globals.ts";
import type { PersonId, ShipSlotId, ShipTypeId } from "../../../src/game/gen/ids.ts";
import { person_ptr, port_economy_ptr } from "../../../src/game/main_exe/core/tables.ts";
import { opt } from "../../../src/game/main_exe/options.ts";
import { mates, Post } from "../crew.ts";
import { active_ships, ship_in } from "../fleet.ts";
import { lowest_offer, value_of } from "../shipyard.ts";
import type { Guide, PortFacts, ShipFacts } from "./guide.ts";
import { ANGLES, WINDS } from "./legs.ts";
import type { Fleet } from "./plan.ts";

/** Of the sailors, in percent: so many at the helm, the rest on lookout. Nobody fights. */
export const HELM = 90, LOOKOUT = 10;
/** Some more than needed, because now and then one is lost. */
const SPARE = 1;
/** So many sailors make a ship as fast as it can be. */
export const crew_for = (min_sailors: number): number => Math.ceil(min_sailors * 100 / HELM) + SPARE;

/** The bunks that a ship keeps: for its sailors, no more. No guns. The rest is room for cargo. */
export const bunks_for = (ship: ShipFacts): number => Math.min(ship.bunks, crew_for(ship.min_sailors) + 1);
export const room_of = (ship: ShipFacts): number => ship.capacity - bunks_for(ship);

const KINDS_OF_SAILS = 8, ROWED_WIND = 3;

/** What the cargo does to the speed, in percent: a full small ship is slow, and a big one isn't (the original's mistake, option cargo_speed_wrap). */
const load_factor = (load: number, capacity: number): number => (!opt.cargo_speed_wrap && load >= 328 ? 150 : Math.min(150, Math.max(0, 180 - 100 * load / capacity)));

export interface Captain {
    readonly seamanship: number;
    readonly sea_level: number;
}
/** Most mates that can be hired are like this. */
const A_MATE: Captain = { seamanship: 68, sea_level: 2 };

/**
 * About how many half knots a ship makes with each strength of the wind and at each angle to it: the formula of the game (sea.md section 4). A row of 8 angles for each strength. Square sails are bad against
 * the wind, where Tacking counts, too.
 */
export function half_knots(ship: Pick<ShipFacts, "sail_kind" | "turn" | "power" | "capacity" | "has_oars">, load: number, captain: Captain): number[] {
    const laden = ship.power / 150 * load_factor(load, ship.capacity) / 100;
    return Array.from({ length: WINDS * ANGLES }, (_, i) => {
        const angle = i % ANGLES, wind = Math.floor(i / ANGLES);
        const driven = g.wind_sail_table(angle * KINDS_OF_SAILS + ship.sail_kind) * laden * (ship.has_oars ? Math.max(wind, ROWED_WIND) : wind);
        const steered = Math.min(40, Math.min(30, driven * (1 + captain.sea_level / 10)) * captain.seamanship / 75);
        return angle >= 3 && angle <= 5 ? steered * ship.turn / 100 : steered;
    });
}

/** How full ships are on average. With this, 640 legs in all waters took 1.0 times what is reckoned, most of them 0.8 to 1.3 times. */
const LADEN = 0.87;

export interface Vessel {
    readonly room: number;
    readonly crew: number;
    /** See half_knots. */
    readonly speeds: readonly number[];
    /** Undefined: a ship that he only thinks of. */
    readonly slot?: ShipSlotId;
}

export function vessel_in(guide: Guide, slot: ShipSlotId): Vessel {
    const { ship, supply, type } = ship_in(slot), facts = guide.ships[ship.type]!;
    return { slot, room: ship.max_cargo, crew: Math.min(crew_for(type.min_sailors), ship.max_sailors), speeds: half_knots(facts, facts.capacity * LADEN, person_ptr(supply.captain as PersonId)) };
}

/** A ship that he could buy. */
export const vessel_of = (ship: ShipFacts): Vessel => ({ room: room_of(ship), crew: crew_for(ship.min_sailors), speeds: half_knots(ship, ship.capacity * LADEN, A_MATE) });

/** The fleet for the planner, the biggest ship first. */
export function fleet_of(vessels: readonly Vessel[]): Fleet {
    return {
        rooms: vessels.map(({ room }) => room), crews: vessels.map(({ crew }) => crew),
        speeds: Array.from({ length: WINDS * ANGLES }, (_, i) => Math.max(2, Math.min(...vessels.map(({ speeds }) => speeds[i]!)))),
    };
}
export const vessels_now = (guide: Guide): Vessel[] => active_ships().map((slot) => vessel_in(guide, slot)).sort((a, b) => b.room - a.room);

/** The game allows no more. */
export const MOST_SHIPS = 10;

/** Mates who can become captains. */
export const free_mates = (): PersonId[] => mates().filter((mate) => person_ptr(mate).post !== Post.captain);

/** What a used ship costs him after haggling, with the bunks and the room changed, when the port's prices are `level` percent. */
export const cost_of = (ship: ShipFacts, level = 100): number => lowest_offer(Math.floor(ship.price * level / 100)) + ship.price / 10;
/** The price level for ships in the port where he is: the mean of all goods. */
export const ship_level = (): number => {
    const economy = port_economy_ptr(g.cur_port);
    return Array.from({ length: 10 }, (_, i) => economy.price_index(i)).reduce((sum, level) => sum + level, 0) / 10 + 50;
};

/** The types of used ships that can be on offer in this port: the ones that it could build, and by its Economy some others. */
export function types_offered(guide: Guide, port: PortFacts, economy: number): ShipTypeId[] {
    const built = port.models.filter((type) => guide.ships[type]!.industry <= port.industry);
    return [...new Set([...built, ...guide.shared_models.slice(0, Math.floor(Math.min(economy, 680) / 40) + 1)])];
}

/** What a new one costs, with the cheapest hull, bunks and room as he likes them. */
export const cost_of_new = (ship: ShipFacts, level = 100): number => lowest_offer(Math.floor(ship.price * 0.8 * level / 100));
/** In how many days it's built; the more Industry, the sooner. */
export const days_to_build = (ship: ShipFacts, industry: number): number => Math.floor((100 - Math.floor(industry / 50)) * ship.durability / 100);

/** A ship that a Shipyard has or can build. */
export interface Offer {
    readonly ship: ShipFacts;
    readonly cost: number;
    /** Undefined: it's a used one, there at once. */
    readonly days?: number;
}

/** Without those that are worse than another one in every way, and what costs more than so much gold; the biggest few. */
export function worth_a_look(offers: readonly Offer[], gold: number): Offer[] {
    const all = offers.filter(({ cost }, i) => cost <= gold && offers.findIndex((other) => other.ship === offers[i]!.ship && other.cost === cost) === i).map((offer) => ({ offer, vessel: vessel_of(offer.ship) }));
    const speed = ({ vessel }: (typeof all)[number]): number => vessel.speeds.slice(ORDINARY_WIND * ANGLES, (ORDINARY_WIND + 1) * ANGLES).reduce((sum, one) => sum + one, 0);
    const is_better = (a: (typeof all)[number], b: (typeof all)[number]): boolean => {
        const no_worse = a.vessel.room >= b.vessel.room && speed(a) >= speed(b) && a.offer.cost <= b.offer.cost && (a.offer.days ?? 0) <= (b.offer.days ?? 0);
        return no_worse && (a.vessel.room > b.vessel.room || speed(a) > speed(b) || a.offer.cost < b.offer.cost || (a.offer.days ?? 0) < (b.offer.days ?? 0));
    };
    return all.filter((one) => !all.some((other) => is_better(other, one))).sort((a, b) => b.vessel.room - a.vessel.room).slice(0, MOST_OFFERS).map(({ offer }) => offer);
}
const ORDINARY_WIND = 3;
/** So many he thinks about. */
const MOST_OFFERS = 5;

export interface Purchase extends Offer {
    /** The ship that goes for it; undefined: one more. */
    readonly instead_of: ShipSlotId | undefined;
    /** What it earns within the time in which it has to pay for itself, less what it costs. */
    readonly gain: number;
}

/**
 * The best ship to buy; undefined: none pays. `compare`: what he will have in the end with the ships and the gold that he has now, and what with these ships and so much gold, if he thinks `ahead` days ahead.
 * A ship pays if what it earns in `days` is more than its price. `on_board`: what the goods on a ship are worth that he can't sell here; whoever gives the ship away loses them. `must_gain`: only for a gain of more than so many times its price, if `compare` isn't exact.
 */
export function best_purchase(
    offers: readonly Offer[], vessels: readonly Vessel[], gold: number, may_add: boolean, compare: (vessels: readonly Vessel[], gold: number) => readonly [number, number],
    { ahead, days, on_board = () => 0, must_gain = 0 }: { readonly ahead: number; readonly days: number; readonly on_board?: (slot: ShipSlotId) => number; readonly must_gain?: number },
): Purchase | undefined {
    if (offers.length === 0) {
        return undefined;
    }
    const smallest = vessels.at(-1)!;
    let best: Purchase | undefined;
    for (const offer of offers) {
        const vessel = vessel_of(offer.ship);
        const others: (readonly [ShipSlotId | undefined, readonly Vessel[], number])[] = [];
        if (may_add && vessels.length < MOST_SHIPS) {
            others.push([undefined, vessels, 0]);
        }
        if (smallest.slot !== undefined && vessel.room > smallest.room * BIGGER) {
            others.push([smallest.slot, vessels.slice(0, -1), value_of(smallest.slot) - on_board(smallest.slot)]);
        }
        for (const [instead_of, rest, back] of others) {
            const cost = offer.cost - back, fleet = [...rest, vessel].sort((a, b) => b.room - a.room);
            if (cost > gold * MOST_SPENT || gold - cost < fleet.reduce((sum, { room }) => sum + room, 0) * FOR_GOODS) {
                continue; // more ships are no use without gold to fill them
            }
            const [now, then] = compare(fleet, gold - cost), a_day = (then + cost - now) / ahead, gain = a_day * (days - (offer.days ?? 0)) - cost;
            if (gain > Math.max(best?.gain ?? 0, cost * must_gain)) {
                best = { ...offer, instead_of, gain };
            }
        }
    }
    return best;
}
/** At most this part of his gold for ships; and so much must be left for each place on all of them, enough for cheap goods. */
export const MOST_SPENT = 0.65;
const FOR_GOODS = 25;
/** A ship that takes the place of another one must have so much more room. */
export const BIGGER = 1.15;
