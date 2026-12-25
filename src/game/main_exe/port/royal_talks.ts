// What the ruler says about the missions that are the port's own (option `royal_missions`; decomp repo, docs/port/royal_missions.md), in Meet Ruler: goods, allied ports, and one certain discovery, from the
// offer to the new title; many discoveries, which the hero shows him all at once; letters and treaties (royal_errands.ts); a fleet (royal_fleet.ts); which treasure he wants (royal_treasure.ts). For the other missions, and for the rest of these, the original's story script does it (SNR0 sections 6 to 12). This takes
// its place, says its texts, and leaves in its variables (port/job.ts) what it would have there, so the DOS game can go on.
import { g } from "../../gen/globals.ts";
import type { DiscoveryId, GoodsId } from "../../gen/ids.ts";
import { DISCOVERIES } from "../../gen/limits.ts";
import { uint_min } from "../../kl/math.ts";
import { PORTS_WANTED, third_of_titles } from "../../shared/rules.ts";
import { u16, u8 } from "../../x86/int.ts";
import { discovery_ptr, fame_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { snr_guild_message_7, snr_guild_message_8 } from "../story/guild_messages.ts";
import { snr_panels_close_all } from "../story/panels.ts";
import { snr_match_shared_route } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { fame_for_discovery, FOUND, MISSING, SOLD } from "./collector.ts";
import { BEFORE_THE_RULER, FIRST_MISSION, Job, job, MissionPart } from "./job.ts";
import { earn_fame, end_job, get_gold, hand_over_goods, ruler_gives_title } from "./job_steps.ts";
import { About, recent_jobs } from "./recent_jobs.ts";
import { drawn_discovery, with_discovery } from "./royal_discovery.ts";
import { ruler_gives_document, ruler_gives_what_he_kept } from "./royal_documents.ts";
import { hears_of_errand, is_at_other_ruler, offers_errand, other_ruler_hears } from "./royal_errands.ts";
import { hears_of_fleet, offers_fleet } from "./royal_fleet.ts";
import { drawn_for_ruler, paid_by_ruler } from "./royal_goods.ts";
import { mission_dice, mission_level, ports_of_nation, wants_certain_discovery } from "./royal_missions.ts";
import { may_give_up, offer, says, says_and_waits, says_ours, type Texts } from "./royal_offer.ts";
import { type DiscoveryWanted, type GoodsWanted, royal } from "./royal_terms.ts";
import { offers_treasure, treasure_brings_fame } from "./royal_treasure.ts";
import { with_region_of } from "./sellers.ts";

const FOR_GOODS: Texts = { greeting: 142, refused: 146, reward: 147, given_up: 151 };
const FOR_PORTS: Texts = { greeting: 216, refused: 220, reward: 221, given_up: 226 };
const FOR_DISCOVERIES: Texts = { greeting: 227, refused: 231, reward: 232, given_up: 236 };

// ------------------------------------------------------------ goods
/** False: there is nothing that he couldn't have in his capital. Then the script finds something. */
function offers_goods(): boolean {
    const drawn = drawn_for_ruler(mission_dice(), mission_level(), recent_jobs.to_avoid(About.goods) as readonly (readonly GoodsId[])[]);
    if (!drawn) {
        return false;
    }
    const { goods, amount, seller: { port, price } } = drawn;
    job.set({ subject: goods, amount, goods_name: g.goods_names(goods) });
    offer(FOR_GOODS, () => {
        says_and_waits(144); // "Please bring me 320 lots of Silk."
        with_region_of(port, (region) => says_ours("royal_goods_from", region));
        ui_wait_key_caret();
        says(145);
    }, { kind: Job.royal_trade, about: goods, price });
    return true;
}

/** The hero brings all or a part of the goods, and gets his gold at once; or nothing. */
function waits_for_goods({ about, price }: GoodsWanted): void {
    const missing = u16(job.amount), brought = hand_over_goods();
    job.set({ goods_name: g.goods_names(about) });
    if (brought === 0) {
        may_give_up(FOR_GOODS, () => says(150));
        return;
    }
    says_and_waits(brought === missing ? 149 : 152);
    const gold = paid_by_ruler(brought, price);
    get_gold(gold); // draws the side panel, so before the text
    says_ours("royal_goods_paid", gold);
    ui_wait_key_caret();
    if (brought === missing) {
        ruler_gives_title();
        ruler_gives_document("permit");
    }
}

// ------------------------------------------------------------ allied ports
/** Whether they are won the script sees. */
function offers_ports(): void {
    const { own, to_win } = ports_of_nation(), asked = uint_min(to_win, PORTS_WANTED[third_of_titles(fame_ptr(g.hero_id).title)]!);
    job.set({ ports_asked: asked, amount: u16(own + asked) });
    offer(FOR_PORTS, () => {
        says_and_waits(218);
        says(219);
    });
}

// ------------------------------------------------------------ discoveries
/** He is told about a discovery and writes it down: no collector pays for it any more. The hero gets the fame that he would have there. */
function hears_of(id: DiscoveryId): void {
    const discovery = discovery_ptr(id);
    discovery.flags = u8(discovery.flags | SOLD);
    earn_fame("adventure", fame_for_discovery(discovery));
    job.set({ discovery: id });
}

/** One certain discovery. For the DOS game any will do, up to its value. */
function offers_discovery(): void {
    const { id, near } = drawn_discovery(mission_dice())!; // else he wants something else (adventure_missions.ts)
    job.set({ amount: discovery_ptr(id).value });
    offer(FOR_DISCOVERIES, () => {
        says_and_waits(229);
        with_discovery(id, (article, name) => says_ours("royal_discovery", article, name));
    }, { kind: Job.discoveries, about: id, near });
}
function waits_for_discovery({ about: id }: DiscoveryWanted): void {
    if ((discovery_ptr(id).flags & FOUND) === 0) {
        may_give_up(FOR_DISCOVERIES, () => with_discovery(id, (article, name) => says_ours("royal_discovery_waits", article, name)));
        return;
    }
    hears_of(id);
    snr_guild_message_7();
    ruler_gives_title();
}

/** Many, until they are worth enough: all that the hero has found since, in the order of the table as in the script, but no more than are needed. */
function hears_of_discoveries(): void {
    let has_heard = false;
    for (let id: DiscoveryId = 0; id < DISCOVERIES.count; id++) {
        const { flags, value } = discovery_ptr(id), wanted = u16(job.amount);
        if ((flags & (MISSING | FOUND | SOLD)) !== FOUND) {
            continue;
        }
        hears_of(id);
        if (value >= wanted) {
            snr_guild_message_7();
            ruler_gives_title();
            return;
        }
        job.set({ amount: u16(wanted - value) });
        snr_guild_message_8();
        has_heard = true;
    }
    if (has_heard) {
        says_and_waits(234); // "But the world is still full of marvelous things."
    } else {
        may_give_up(FOR_DISCOVERIES, () => says(235));
    }
}

// ------------------------------------------------------------ Meet Ruler
/** The ruler offers a mission. False: the script does it. */
function offers(kind: u8): boolean {
    switch (kind) {
        case Job.royal_trade:
            return offers_goods();
        case Job.royal_letter:
            return offers_errand(Job.royal_letter);
        case Job.treaty:
            return offers_errand(Job.treaty);
        case Job.fleet:
            return offers_fleet();
        case Job.allied_ports:
            offers_ports();
            return true;
        case Job.discoveries:
            if (wants_certain_discovery()) {
                offers_discovery();
                return true;
            }
            return false;
        case Job.treasure:
            return offers_treasure();
        default:
            return false;
    }
}
/** The hero comes back. False: the script does it. */
function hears_how_it_goes(kind: u8): boolean {
    const { mission, errand } = royal;
    if (errand) {
        return hears_of_errand(errand);
    }
    if (mission?.kind === Job.fleet) {
        hears_of_fleet(mission);
    } else if (mission?.kind === Job.royal_trade) {
        waits_for_goods(mission);
    } else if (mission?.kind === Job.discoveries) {
        waits_for_discovery(mission);
    } else if (kind === Job.discoveries && opt.royal_missions) {
        hears_of_discoveries();
    } else {
        if (kind === Job.treasure && opt.royal_missions) {
            treasure_brings_fame();
        }
        return false;
    }
    return true;
}

function begins_to_talk(): void {
    snr_match_shared_route(g.cur_port, BEFORE_THE_RULER); // for the script's texts, and its place for the question
    job.set({ ruler_face: g.palace_ruler.portrait });
}

/** Meet Ruler, before the script goes on. True: the ruler has said everything about a mission of the port's own, and has no more time for the hero. */
export function ruler_has_told_all(): boolean {
    const { section, subsection } = g.snr_shared, { errand } = royal;
    if (royal.kept.length > 0) {
        job.set({ ruler_face: g.palace_ruler.portrait });
        ruler_gives_what_he_kept();
        snr_panels_close_all();
    }
    if (errand && is_at_other_ruler(errand)) {
        begins_to_talk();
        other_ruler_hears(errand);
        snr_panels_close_all();
        return true;
    }
    if (section < FIRST_MISSION || g.cur_port !== g.hero_fleet.home_port || (subsection !== MissionPart.offer && subsection !== MissionPart.goes_on)) {
        return false;
    }
    if (subsection === MissionPart.offer) {
        royal.end(); // the last one, however that ended
        if (!opt.royal_missions) {
            return false;
        }
    }
    begins_to_talk();
    const has_told = subsection === MissionPart.offer ? offers(section) : hears_how_it_goes(section);
    snr_panels_close_all();
    return has_told;
}
