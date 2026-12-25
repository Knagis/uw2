// The pirates that the Guild wants to be rid of with the option `guild_jobs` (decomp repo, docs/port/guild_pirates.md): who it is, with how many ships, and what the hero gets for
// him. Numbers only, as in job_offers.ts; what is said and done is in pirates.ts.
import { g } from "../../gen/globals.ts";
import type { FleetId, PersonId, PortId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEET_SHIPS, FLEETS } from "../../gen/limits.ts";
import type { Fleet, ShipSlot } from "../../gen/types.ts";
import { uint_min } from "../../kl/math.ts";
import { mul16, type s32, u16 } from "../../x86/int.ts";
import { is_hidden } from "../core/hidden_ports.ts";
import { fame_ptr, fleet_ptr, person_ptr } from "../core/tables.ts";
import { FleetFlag, Order } from "../world/fleets.ts";
import { EXISTS } from "../world/persons.ts";
import { nearest_by_sea } from "../world/sea_distance.ts";
import { port_near } from "./debt_offers.ts";
import { dice, drawn_level, level_of_fame, months_there } from "./job_offers.ts";
import { CELLS_A_DAY } from "./sellers.ts";
import { is_ship } from "./ships.ts";

// ------------------------------------------------------------ the numbers: only playing can show whether they are right
/** What a job of a level is like. */
interface PirateLevel {
    /** Which pirates: those in the weaker or in the stronger half of all that there are now ... */
    readonly half: "weaker" | "stronger";
    /** ... or only the two at this end of it. */
    readonly two?: "weakest" | "strongest";
    /** He has at least so many ships, else he isn't worth the gold: he can have lost some when the Guild has sent the hero after him before. */
    readonly least: u16;
    /** He keeps so many at most; the others are gone when the hero agrees. */
    readonly ships: u16;
    /** The port near which he is is at most so many days away. */
    readonly days: u16;
    /** Gold, in any Guild. */
    readonly payment: s32;
    /** Piracy fame, beside that for the battle itself: some 800 for one of the weaker half, 1,550 for one of the stronger. */
    readonly fame: u16;
}
/** For each level, from 1 on. The hero's own goes by his piracy fame alone (level_of_fame). */
export const PIRATE_LEVELS: readonly PirateLevel[] = [
    { half: "weaker", least: 1, ships: 2, days: 8, payment: 10_000, fame: 100 },
    { half: "weaker", least: 3, ships: 4, days: 8, payment: 30_000, fame: 200 },
    { half: "weaker", least: 5, ships: FLEET_SHIPS, days: 8, payment: 80_000, fame: 400 },
    { half: "stronger", two: "weakest", least: 5, ships: FLEET_SHIPS, days: 15, payment: 150_000, fame: 700 },
    { half: "stronger", two: "strongest", least: 5, ships: FLEET_SHIPS, days: 15, payment: 250_000, fame: 1200 },
];
/** Months to look for him, beside twice the way there. */
const MONTHS_OF_SEARCH = 1;
/** It is one of so many that are nearest to the Guild. */
const NEAREST = 2;

// ------------------------------------------------------------ who it can be
/** The fleet before this one, Antonio Khan's, belongs to the stories of three heroes. */
const PIRATES_FIRST: FleetId = FLEET_PIRATE_FIRST + 1;

/** The ships that a fleet has now. */
export function ships_of_fleet(fleet: Fleet): ShipSlot[] {
    const ships: ShipSlot[] = [];
    for (let i = 0; i < FLEET_SHIPS; i++) {
        if (is_ship(fleet.ships(i))) {
            ships.push(fleet.ships(i));
        }
    }
    return ships;
}
export const durability_of = (fleet: Fleet): number => ships_of_fleet(fleet).reduce((sum, { durability }) => sum + durability, 0);

/** Has it somebody in command, and ships, and no story that needs it now? */
export const can_be_hunted = (fleet: Fleet): boolean =>
    (fleet.flags & (FleetFlag.active | FleetFlag.story)) === FleetFlag.active && (person_ptr(fleet.admiral).nation_flags & EXISTS) !== 0 && durability_of(fleet) !== 0;

/** All pirates with a commander, but for those of a story, the weakest first: by the commander's battle level, then by the durability of his ships. */
export function pirates_by_strength(): Fleet[] {
    const all: Fleet[] = [];
    for (let id = PIRATES_FIRST; id < FLEETS.count; id++) {
        const fleet = fleet_ptr(id);
        if (can_be_hunted(fleet)) {
            all.push(fleet);
        }
    }
    const level_of = (fleet: Fleet): number => person_ptr(fleet.admiral).battle_level;
    return all.toSorted((a, b) => level_of(a) - level_of(b) || durability_of(a) - durability_of(b));
}

/** A pirate, and where the hero can look for him. */
export interface Seen {
    readonly fleet: Fleet;
    readonly port: PortId;
    /** From the Guild to this port, in cells of the chart. */
    readonly way: u16;
}
/** The port near which a pirate is: in whose roads he lies in wait, in which he is, or the nearest by sea that the hero's story doesn't hide. */
export function port_of_pirate(fleet: Fleet): PortId {
    if (fleet.mission === Order.lie_in_wait) {
        return fleet.target;
    }
    return (fleet.flags & FleetFlag.in_port) !== 0 ? port_near(fleet) : nearest_by_sea(fleet);
}
/** All that there are, the weakest first. `ways`: from the Guild, see ways_to_ports. */
export const pirates_seen = (ways: readonly u16[]): Seen[] => pirates_by_strength().map((fleet) => {
    const port = port_of_pirate(fleet);
    return { fleet, port, way: ways[port]! };
});

/** Those of them whom a job of this level can be about. With an odd number the one in the middle is one of the weaker half. None in a port that the hero's story hides. */
export function pirates_of_level(level: u16, all: readonly Seen[]): Seen[] {
    const { half, two, least, days } = PIRATE_LEVELS[level - 1]!, middle = all.length - (all.length >> 1), farthest = u16(mul16(days, CELLS_A_DAY) + (CELLS_A_DAY >> 1));
    const some = half === "weaker" ? all.slice(0, middle) : all.slice(middle);
    return (two === "weakest" ? some.slice(0, 2) : two === "strongest" ? some.slice(-2) : some)
        .filter(({ fleet, port, way }) => way < farthest && ships_of_fleet(fleet).length >= least && !is_hidden(port));
}

/** A pirate that the hero is to beat. */
export interface PirateHunt {
    readonly pirate: PersonId;
    /** The port near which he was seen. */
    readonly port: PortId;
    /** So many ships he still has when the hero has agreed. */
    readonly ships: u16;
    readonly months: u16;
    readonly payment: s32;
    /** Piracy fame. */
    readonly fame: u16;
}

/**
 * The pirate that this line of the list stands for: one of the two nearest to the Guild, of those who are as strong as fits the level and near enough, but none of `others`. If there is nobody, one
 * of the next lower level that has somebody. Undefined: there is none at all.
 */
export function drawn_pirate(seed: u16, pirates: readonly Seen[], others: readonly PersonId[]): PirateHunt | undefined {
    const random = dice(seed), of_level = (one: u16): Seen[] => pirates_of_level(one, pirates).filter(({ fleet }) => !others.includes(fleet.admiral));
    let level = drawn_level(random, level_of_fame(fame_ptr(g.hero_id).piracy));
    while (level > 0 && of_level(level).length === 0) {
        level--;
    }
    if (level === 0) {
        return undefined;
    }
    const near = of_level(level).toSorted((a, b) => a.way - b.way).slice(0, NEAREST), { fleet, port, way } = near[random(u16(near.length))]!;
    const { ships, payment, fame } = PIRATE_LEVELS[level - 1]!;
    return { pirate: fleet.admiral, port, ships: uint_min(ships, u16(ships_of_fleet(fleet).length)), months: u16(months_there(way) + MONTHS_OF_SEARCH), payment, fame };
}
