// The debts that the Guild offers with the option `guild_jobs` (decomp repo, docs/port/guild_debts.md): who owes the bank how much, how far away he is, and what the hero gets for
// it. Numbers only, as in job_offers.ts; what is said about them is in debts.ts.
import { g } from "../../gen/globals.ts";
import type { FleetId, PersonId, PortId } from "../../gen/ids.ts";
import { FLEETS, ID_NONE, PERSONS, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { s32, u16, u8 } from "../../x86/int.ts";
import { is_hidden } from "../core/hidden_ports.ts";
import { fleet_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { fleet_of, FleetFlag, is_merchant, type Place } from "../world/fleets.ts";
import { WORLD_WIDTH } from "../world/local_route.ts";
import { EXISTS, STAYS } from "../world/persons.ts";
import { NO_WAY, type Ways, ways_to_ports } from "../world/sea_distance.ts";
import { type Dice, dice, drawn_level_there, gold_for_way, level_of_way, months_for_way, ports_by_level } from "./job_offers.ts";
import { CELLS_A_DAY } from "./sellers.ts";

const PIRATES_FIRST: FleetId = 60;

/** Persons from this one up to the last wander from port to port, without a job. */
const FIRST_WANDERER: PersonId = 79;

/** What the hero agrees to. */
export interface DebtTerms {
    /** Gold ingots, of 10,000 gold each. */
    readonly ingots: u16;
    /** Gold for him. */
    readonly payment: s32;
    /** Trade fame. */
    readonly fame: u16;
    readonly piracy: u16;
    readonly months: u16;
}
/** Somebody who owes gold to the bank. */
export interface Debt extends DebtTerms {
    readonly debtor: PersonId;
    /** Where he is, or near which port his fleet is; if nobody was so far away, he flees to this port when the hero agrees. */
    readonly port: PortId;
}

/** For each level, from 1 on: gold ingots, the hero's gold for each day of the way there, and fame. */
const INGOTS: readonly u16[] = [5, 10, 30, 50, 100], GOLD_A_DAY: readonly u16[] = [1000, 2000, 3000, 6000, 8000], FAME: readonly u16[] = [100, 200, 350, 600, 1000];
const LEAST_PAYMENT: s32 = 5000; // as much as in the original
/** So far he gets in a month: he has three times as long as he needs for the way there, because he has to look for the debtor. */
const MONTH_OF_SEARCH = 10 * CELLS_A_DAY;

/** What a debt of this level brings if the debtor is so far away. For somebody with a fleet half as much gold again, because it sails on, and twice the piracy fame. */
export function debt_terms(way: u16, level: u16, has_fleet = false): DebtTerms {
    const a_day = GOLD_A_DAY[level - 1]!, fame = FAME[level - 1]!;
    return {
        ingots: INGOTS[level - 1]!, payment: s32(Math.max(LEAST_PAYMENT, gold_for_way(way, has_fleet ? u16(a_day + (a_day >>> 1)) : a_day))), fame, piracy: has_fleet ? u16(2 * fame) : fame,
        months: months_for_way(way, MONTH_OF_SEARCH),
    };
}

// ------------------------------------------------------------ who it is
/** The port that is nearest to this place on the map, even if there is land between them. */
export function port_near({ x, y }: Place): PortId {
    let nearest: PortId = 0, shortest = Infinity;
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        const { x: port_x, y: port_y } = port_ptr(port), across = Math.max(x, port_x) - Math.min(x, port_x), down = Math.max(y, port_y) - Math.min(y, port_y);
        const away = Math.max(Math.min(across, WORLD_WIDTH - across), down);
        if (away < shortest) {
            [nearest, shortest] = [port, away];
        }
    }
    return nearest;
}

/** Is he somewhere ashore, where the hero could find him? */
const wanders = ({ nation_flags, fleet, port }: Person): boolean => (nation_flags & EXISTS) !== 0 && fleet === ID_NONE && port < PORT_SUPPLY_FIRST && !is_hidden(port);

/** The commanders of the merchant fleets that are so far away, with `pirates` also theirs. Not those of convoys or voyaging fleets, no rivals, and none whom a story needs or who lies in a port that it hides. */
function captains_there(level: u16, pirates: boolean, ways: Ways): PersonId[] {
    const all: PersonId[] = [];
    for (let id: FleetId = 0; id < FLEETS.count; id++) {
        const fleet = fleet_ptr(id), is_pirate = id > PIRATES_FIRST;
        const fits = is_pirate ? pirates : id < PIRATES_FIRST && is_merchant(id);
        if (fits && (fleet.flags & (FleetFlag.active | FleetFlag.story)) === FleetFlag.active && (person_ptr(fleet.admiral).nation_flags & EXISTS) !== 0) {
            const way = ways.to(fleet);
            if (way !== NO_WAY && level_of_way(way) === level && !((fleet.flags & FleetFlag.in_port) !== 0 && is_hidden(port_near(fleet)))) {
                all.push(fleet.admiral);
            }
        }
    }
    return all;
}
/** Does a debtor of this level command a fleet, if one is there? Never, one in three, every second. The higher ones can be pirates. */
const has_fleet = (level: u16, random: Dice): boolean => level > 1 && random(level < 4 ? 3 : 2) === 0;

/**
 * The debt that this line of the list stands for: one of those who are as far away as fits the level, but none of `others`. If nobody is there, one of the wandering sailors has fled so far; those who
 * never leave their port don't. Undefined: there is nobody.
 */
export function drawn_debt(seed: u16, ways: Ways, others: readonly PersonId[]): Debt | undefined {
    const random = dice(seed), ports = ports_by_level(ways.to_ports), drawn = drawn_level_there(random, ports);
    if (!drawn) {
        return undefined;
    }
    const { level, paid } = drawn, is_new = (id: PersonId): boolean => !others.includes(id);
    const one_of = <T>(some: readonly T[]): T | undefined => (some.length > 0 ? some[random(u16(some.length))] : undefined);
    const captain = has_fleet(paid, random) ? one_of(captains_there(level, paid >= 4, ways).filter(is_new)) : undefined;
    if (captain !== undefined) {
        const fleet = fleet_of(captain);
        return { debtor: captain, port: port_near(fleet), ...debt_terms(ways.to(fleet), paid, true) };
    }
    const all: PersonId[] = [];
    for (let id = FIRST_WANDERER; id < PERSONS.count; id++) {
        if (wanders(person_ptr(id)) && is_new(id)) {
            all.push(id);
        }
    }
    const there = one_of(all.filter((id) => ports[level]!.includes(person_ptr(id).port)));
    const debtor = there ?? one_of(all.filter((id) => (person_ptr(id).nation_flags & STAYS) === 0));
    if (debtor === undefined) {
        return undefined;
    }
    const port = there === undefined ? one_of(ports[level]!)! : person_ptr(there).port;
    return { debtor, port, ...debt_terms(ways.to_ports[port]!, paid) };
}

/** Whoever runs away gets so far in ten days. */
const RUNS = 10 * CELLS_A_DAY;
/** The port to which a debtor runs from this one: any that isn't farther away, or the nearest one; none that the hero's story hides. */
export function port_to_run_to(): PortId {
    const ways = ways_to_ports(), others = ways.map((_, port) => u8(port)).filter((port) => port !== g.cur_port && ways[port] !== NO_WAY && !is_hidden(port));
    const near = others.filter((port) => ways[port]! <= RUNS);
    return near.length > 0 ? near[rand_n(u16(near.length))]! : others.reduce((nearest, port) => (ways[port]! < ways[nearest]! ? port : nearest));
}
