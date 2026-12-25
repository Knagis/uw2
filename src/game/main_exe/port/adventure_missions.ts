// Options `discovery_mission_left` and `treasure_search_ends` (decomp repo, docs/port/halved_fame.md): which mission the ruler has for a hero whose adventure fame is his
// greatest: to make discoveries or to find a treasure. The story script draws one of the two (SNR0 section 0), but if there are no more of ONE of them, it takes neither: a letter to another ruler
// or a treaty with one. And it doesn't see that hardly any discoveries are left, nor a treasure whose map the hero has bought without bringing it: then its search for the next one never ends (section 11).
import { g } from "../../gen/globals.ts";
import type { u16, u8 } from "../../x86/int.ts";
import { fame_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { enough_to_discover } from "./discovery_mission.ts";
import { Job, job, MissionPart } from "./job.ts";
import { not_found } from "./royal_discovery.ts";
import { Drawn, drawn_royal_mission, FameOf, ports_of_nation, wants_certain_discovery } from "./royal_missions.ts";
import { treasures_left } from "./royal_treasure.ts";

const ALL_TREASURES = 7, ALL_DISCOVERIES = 50;

/**
 * The script has drawn the next mission, whenever the hero enters a building and has enough fame for one. If it's for the adventure fame, and the letter or the treaty only comes because all
 * discoveries are reported, or all treasures brought, it's again one of these, and the ruler looks at both when he offers it. Any other letter or treaty stays. Option `royal_missions`: its own chances.
 */
export function drawn_mission(kind: u16): u16 {
    if (opt.royal_missions) {
        return drawn_royal_mission();
    }
    const all_brought = g.snr_shared_vars(Drawn.treasures_brought) === ALL_TREASURES, all_reported = g.snr_shared_vars(Drawn.discoveries_reported) === ALL_DISCOVERIES;
    if (g.snr_shared_vars(Drawn.greatest_fame) !== FameOf.adventure || g.snr_shared_vars(Drawn.for_that_fame) === 0 || all_brought === all_reported) {
        return kind;
    }
    if (all_reported) {
        return opt.discovery_mission_left ? Job.discoveries : kind;
    }
    return opt.treasure_search_ends ? Job.treasure : kind;
}

/** Are there discoveries enough for what the ruler will ask for? */
const something_to_discover = (): boolean => (wants_certain_discovery() ? not_found().length > 0 : enough_to_discover());

/** What the ruler wants in place of such a mission for which too little is left; undefined: enough is. The letter or the treaty is for one who has neither. */
function another_mission(kind: u8): u8 | undefined {
    const neither = fame_ptr(g.hero_id).title > 1 ? Job.treaty : Job.royal_letter;
    if (kind === Job.discoveries && (opt.discovery_mission_left || opt.royal_missions) && !something_to_discover()) {
        return treasures_left().length > 0 ? Job.treasure : neither;
    }
    if (kind === Job.treasure && (opt.treasure_search_ends || opt.royal_missions) && treasures_left().length === 0) {
        return something_to_discover() ? Job.discoveries : neither;
    }
    if (kind === Job.allied_ports && opt.royal_missions && ports_of_nation().to_win === 0) {
        return Job.royal_trade;
    }
    return undefined;
}

/** Meet Ruler, before the script goes on: he is about to offer a mission, and it's one that the hero can do. */
export function choose_adventure_mission(): void {
    const { section, subsection } = g.snr_shared;
    const kind = subsection === MissionPart.offer && g.cur_port === g.hero_fleet.home_port ? another_mission(section) : undefined;
    if (kind !== undefined) {
        g.snr_shared.section = kind;
        job.set({ kind });
    }
}
