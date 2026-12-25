// Option `discovery_mission_left` (decomp repo, docs/port/options.md), also a part of `royal_missions`: the ruler's mission to make discoveries, when hardly any are left. The mission itself is in the story script,
// SNR0 section 10: its part 1 is the offer (adventure_missions.ts); in part 2 the hero shows the ruler one discovery at each visit, until they are worth enough. Here is only what the script forgets.
import { g } from "../../gen/globals.ts";
import type { DiscoveryId } from "../../gen/ids.ts";
import { DISCOVERIES } from "../../gen/limits.ts";
import type { Discovery } from "../../gen/types.ts";
import { uint_min } from "../../kl/math.ts";
import { u16 } from "../../x86/int.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { discovery_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ruler_panel } from "../story/guild_messages.ts";
import { snr_panels_close_all } from "../story/panels.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { MISSING, SOLD } from "./collector.ts";
import { Job, job, MissionPart } from "./job.ts";
import { ruler_gives_title } from "./job_steps.ts";

/** The discoveries of this game that nobody knows of yet, neither a collector nor the ruler: also those that the hero hasn't found. */
function not_reported(): Discovery[] {
    const left: Discovery[] = [];
    for (let id: DiscoveryId = 0; id < DISCOVERIES.count; id++) {
        const discovery = discovery_ptr(id);
        if ((discovery.flags & (MISSING | SOLD)) === 0) {
            left.push(discovery);
        }
    }
    return left;
}

/** Are they worth as much as the ruler will ask for? The script has 50, 100 or 150 points: its variable job.overseas is 0 to 2, by the hero's title. */
export function enough_to_discover(): boolean {
    let points: u16 = 0;
    for (const { value } of not_reported()) {
        points = u16(points + value);
    }
    return points >= u16(50 * (job.overseas + 1));
}

/** The ruler gives the hero his title, as the script does it. */
function is_content(): void {
    ruler_panel();
    text_print_ours("nothing_to_discover");
    ui_wait_key_caret();
    ruler_gives_title();
    snr_panels_close_all();
}

/**
 * Meet Ruler, before the script goes on. With the mission going on, the last discovery that is left is enough for him; and if there is none any more, he is content at once. Returns true in that case:
 * the script has nothing more to say.
 */
export function discoveries_are_all_reported(): boolean {
    const { section, subsection } = g.snr_shared;
    if (!(opt.discovery_mission_left || opt.royal_missions) || section !== Job.discoveries || subsection !== MissionPart.goes_on || g.cur_port !== g.hero_fleet.home_port) {
        return false;
    }
    const left = not_reported();
    if (left.length === 0) {
        is_content();
        return true;
    }
    if (left.length === 1) {
        job.set({ amount: uint_min(u16(job.amount), left[0]!.value) });
    }
    return false;
}
