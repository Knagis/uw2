// The treasure that the ruler wants, with the option `royal_missions` (decomp repo, docs/port/royal_missions.md): farther away with a higher title, and the hero is sent from town to town on the way to it.
// The rest is the original's: the Guild and the guest who has the map, the map, and what the ruler says and pays (SNR0 section 11). In the original it is the first one in the table that is left, wherever
// it is, and any town in the half of the world to which the title belongs.
import { g } from "../../gen/globals.ts";
import type { DiscoveryId, ItemId, PersonId, PortId } from "../../gen/ids.ts";
import { DISCOVERIES, ID_NONE, ITEM_TREASURE_FIRST, PERSONS } from "../../gen/limits.ts";
import { rand_n } from "../../kl/math.ts";
import { TREASURE_DETOUR, TREASURE_FAME } from "../../shared/rules.ts";
import { mul16, s16, u16, u8 } from "../../x86/int.ts";
import { find_in_inventory } from "../core/lists.ts";
import { discovery_ptr, person_ptr } from "../core/tables.ts";
import { snr_guild_message_1 } from "../story/guild_messages.ts";
import { NO_WAY, ports_by_way, ways_by_sea, ways_to_ports } from "../world/sea_distance.ts";
import { FOUND, MISSING, SIGHTED, SOLD } from "./collector.ts";
import { type Dice, level_of_way, level_with_something } from "./job_offers.ts";
import { job } from "./job.ts";
import { does_exist, LOOKING_FOR_WORK_FIRST } from "./job_people.ts";
import { earn_fame } from "./job_steps.ts";
import { ARCTIC } from "./royal_discovery.ts";
import { mission_dice, mission_level } from "./royal_missions.ts";
import { offer, says, type Texts } from "./royal_offer.ts";
import { CELLS_A_DAY } from "./sellers.ts";

// ------------------------------------------------------------ which one
const TREASURE_LAST: ItemId = 96; // for the ruler; the other three belong to the stories

/** The places where a treasure can still be dug up for the ruler: they are no discoveries of this game, and the hero hasn't bought the map yet, nor dug there. */
export function treasures_left(): DiscoveryId[] {
    const left: DiscoveryId[] = [];
    for (let id: DiscoveryId = 0; id < DISCOVERIES.count; id++) {
        const { item, flags } = discovery_ptr(id);
        if ((flags & (MISSING | SIGHTED | FOUND | SOLD)) === MISSING && item >= ITEM_TREASURE_FIRST && item <= TREASURE_LAST) {
            left.push(id);
        }
    }
    return left;
}

/**
 * One that is as far away as the mission's level asks; if there is none, one of the next lower level that has some, or else of the next higher one. In the Arctic, weeks from any port, only if no other is
 * left, as with the discoveries. Undefined: none is left.
 */
export function drawn_treasure(random: Dice): DiscoveryId | undefined {
    const ways = ways_by_sea(), left = treasures_left(), closer = left.filter((id) => !ARCTIC.includes(id));
    const all = (closer.length > 0 ? closer : left).map((id) => ({ id, level: level_of_way(ways.to(discovery_ptr(id))) }));
    const level = level_with_something(mission_level(), (one) => all.some((treasure) => treasure.level === one)), some = all.filter((treasure) => treasure.level === level);
    return some.length > 0 ? some[random(u16(some.length))]!.id : undefined;
}

// ------------------------------------------------------------ at the ruler's
const FOR_TREASURE: Texts = { greeting: 237, refused: 240, reward: 241, given_up: 243 };

/** False: there is none. Then the script goes on. */
export function offers_treasure(): boolean {
    const id = drawn_treasure(mission_dice());
    if (id === undefined) {
        return false;
    }
    job.set({ subject: discovery_ptr(id).item, target: ID_NONE });
    job.port = ID_NONE;
    offer(FOR_TREASURE, () => {
        snr_guild_message_1(); // "I want you to find me a treasure called ..."
        says(239);
    });
    return true;
}

/** The hero comes home, before the script takes the treasure from him: it brings fame, too. */
export function treasure_brings_fame(): void {
    if (find_in_inventory(u8(job.subject)) !== -1) {
        earn_fame("adventure", TREASURE_FAME);
    }
}

// ------------------------------------------------------------ the towns on the way to it
/** In the last three ports of the table nobody knows anything about treasures, as in the original (port_id_above_96). */
const LAST_PORT: PortId = 96;
const MOST_DETOUR = s16(mul16(TREASURE_DETOUR, CELLS_A_DAY));

/** How far a port is from here, and how much farther the way to the treasure is by way of it. */
interface Stop {
    readonly port: PortId;
    readonly way: u16;
    readonly detour: s16;
}
/** Those of these ports in which the hero isn't, the ones that are least out of his way first. None if the treasure isn't in the world. */
function stops(ports: readonly PortId[]): Stop[] {
    for (let id: DiscoveryId = 0; id < DISCOVERIES.count; id++) {
        const place = discovery_ptr(id);
        if (place.item === job.subject) {
            const ways = ways_to_ports(), from_treasure = new Map(ports_by_way(place).map(({ port, way }) => [port, way])), direct = from_treasure.get(g.cur_port) ?? 0;
            return ports.flatMap((port) => {
                const way = ways[port]!, rest = from_treasure.get(port);
                return port === g.cur_port || port > LAST_PORT || way === NO_WAY || rest === undefined ? [] : [{ port, way, detour: s16(way + rest - direct) }];
            }).toSorted((a, b) => a.detour - b.detour);
        }
    }
    return [];
}
const on_the_way = ({ detour }: Stop): boolean => detour <= MOST_DETOUR;

/**
 * The port whose Guild knows more: not much out of the way, and as far away as the jobs one or two levels lower than the mission go. If there is none like that, any that isn't much out of the way, or
 * the one that is least. Undefined: none.
 */
export function guild_on_the_way(): PortId | undefined {
    const level = mission_level(), all = stops(Array.from({ length: LAST_PORT + 1 }, (_, port) => u8(port))), near = all.filter(on_the_way);
    const right = near.filter(({ way }) => [level - 1, level - 2].includes(level_of_way(way))), some = [right, near].find((ports) => ports.length > 0) ?? all.slice(0, 1);
    return some[rand_n(u16(some.length))]?.port;
}

/** Who has the map: somebody in a port that isn't much out of the way either, nor farther away than that Guild was. If there is nobody, whoever is least out of the way. Undefined: nobody is in another port. */
export function informant_on_the_way(): PersonId | undefined {
    const people = Array.from({ length: PERSONS.count - LOOKING_FOR_WORK_FIRST }, (_, i): PersonId => u8(LOOKING_FOR_WORK_FIRST + i)).filter(does_exist);
    const all = stops([...new Set(people.map((id) => person_ptr(id).port))]), farthest = u16(mission_level() - 1);
    const near = all.filter((stop) => on_the_way(stop) && level_of_way(stop.way) <= farthest), ports = (near.length > 0 ? near : all.slice(0, 1)).map(({ port }) => port);
    const some = people.filter((id) => ports.includes(person_ptr(id).port));
    return some[rand_n(u16(some.length))];
}
