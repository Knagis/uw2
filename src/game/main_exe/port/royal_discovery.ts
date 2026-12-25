// The one certain discovery that the ruler wants of a hero from Baronet on with the option `royal_missions` (decomp repo, docs/port/royal_missions.md): which one, and what the collector knows of it.
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId, PortId } from "../../gen/ids.ts";
import { DISCOVERIES } from "../../gen/limits.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s16, u16 } from "../../x86/int.ts";
import { COLONY_RECORD_SIZE, file_close_colony, file_open_colony, file_read_colony } from "../core/colony.ts";
import { type OurText, with_our_text } from "../core/our_texts.ts";
import { discovery_ptr, port_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_talk_ours } from "../ui/talk.ts";
import { type PortNear, ports_by_way } from "../world/sea_distance.ts";
import { FOUND, MISSING, SOLD, text_discovery_no_article } from "./collector.ts";
import type { Dice } from "./job_offers.ts";
import { Job } from "./job.ts";
import { royal } from "./royal_terms.ts";
import { CELLS_A_DAY, with_region_of } from "./sellers.ts";

/** Calls `use` with the address of "the " or of an empty text, and that of the discovery's name. */
export function with_discovery(id: DiscoveryId, use: (article: u16, name: u16) => void): void {
    withBuffer(COLONY_RECORD_SIZE, (record) => { // begins with the name
        file_open_colony();
        file_read_colony(id, record);
        file_close_colony();
        use(u16(text_discovery_no_article(s16(id)) === 0 ? G.str_article : G.str_no_article), record);
    });
}

// ------------------------------------------------------------ which one
/** The discoveries of this game that the hero hasn't found yet. All of them are on a coast to which a fleet can come. */
export function not_found(): DiscoveryId[] {
    const left: DiscoveryId[] = [];
    for (let id: DiscoveryId = 0; id < DISCOVERIES.count; id++) {
        if ((discovery_ptr(id).flags & (MISSING | FOUND | SOLD)) === 0) {
            left.push(id);
        }
    }
    return left;
}

/** In the Arctic, two weeks and more from any port, where a hint is of little help. All others are at most ten days from one. */
export const ARCTIC: readonly DiscoveryId[] = [88, 89, 90, 91, 92];
/** One of the nearest ports is named, but none that is so much farther away than the nearest one: that can be on another ocean. */
const PORTS_NAMED = 3, MUCH_FARTHER = 5 * CELLS_A_DAY;

const ports_near = (id: DiscoveryId): PortNear[] => ports_by_way(discovery_ptr(id));

export interface WantedDiscovery {
    readonly id: DiscoveryId;
    /** The port that the collector names: one of the three nearest ones. */
    readonly near: PortId;
}
/** Any that the hero hasn't found; one in the Arctic only if no other one is left. Undefined: he has found them all. */
export function drawn_discovery(random: Dice): WantedDiscovery | undefined {
    const all = not_found(), closer = all.filter((id) => !ARCTIC.includes(id)), some = closer.length > 0 ? closer : all;
    if (some.length === 0) {
        return undefined;
    }
    const id = some[random(u16(some.length))]!, ports = ports_near(id), farthest = u16(ports[0]!.way + MUCH_FARTHER);
    const named = ports.slice(0, PORTS_NAMED).filter(({ way }) => way <= farthest);
    return { id, near: named[random(u16(named.length))]!.port };
}

// ------------------------------------------------------------ what the collector knows
/** Where the part of the world of the nearest port would be wrong, or say little. */
const REGIONS: readonly (readonly [region: OurText, discoveries: readonly DiscoveryId[]])[] = [
    ["region_nile", [1, 2, 3, 4, 5, 6, 7, 8]],
    ["region_southern_africa", [16, 17]],
    ["region_north_america", [37, 38, 43, 44, 70, 71]],
    ["region_south_america", [60, 61, 62]],
    ["region_southeast_asia", [84]],
    ["region_australia", [75, 76, 77, 78, 79, 80]],
    ["region_pacific", [86, 93, 94, 95, 96, 97]],
    ["region_arctic", ARCTIC],
];
function with_region(id: DiscoveryId, use: (name: u16) => void): void {
    const own = REGIONS.find(([, discoveries]) => discoveries.includes(id));
    if (own) {
        with_our_text(own[0], use);
    } else {
        with_region_of(ports_near(id)[0]!.port, use);
    }
}

/** From here on a port is "a long way" off. */
const LONG_WAY = 5 * CELLS_A_DAY;

/**
 * Rumor, while the ruler wants a certain discovery that the hero hasn't found: the collector says in which part of the world it is and names a port there, always the same one. Always true, without a
 * position. The usual rumour comes after it.
 */
export function tells_of_wanted_discovery(): void {
    const { mission } = royal;
    if (mission?.kind !== Job.discoveries || (discovery_ptr(mission.about).flags & FOUND) !== 0) {
        return;
    }
    const { about: id, near } = mission, way = ports_near(id).find(({ port }) => port === near)?.way ?? 0;
    with_discovery(id, (article, name) => with_region(id, (region) => {
        const start = article === G.str_article ? G.str_article_start : G.str_no_article_start;
        ui_talk_ours(way > LONG_WAY ? "wanted_far_from" : "wanted_near", start, name, region, port_ptr(near).name);
    }));
    ui_wait_key_caret();
}
