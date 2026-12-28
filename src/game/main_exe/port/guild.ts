// The Guild (port.md section 7): jobs, which a story script that all heroes share hands out and follows, and reports about the six nations.
import { G, g } from "../../gen/globals.ts";
import type { NationId } from "../../gen/ids.ts";
import { ID_NONE, ITEM_TREASURE_COUNT, NATION_NONE, PERSONS } from "../../gen/limits.ts";
import { int_abs, rand_n } from "../../kl/math.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s16, u16, u8 } from "../../x86/int.ts";
import { journal_job_agreed } from "../core/job_journal.ts";
import { find_in_inventory } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { fame_ptr, item_ptr, nation_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { text_format_lat_long } from "../sea/position.ts";
import { snr_match_shared_route, snr_run_shared } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, vendor_says, vendor_says_ours } from "../ui/talk.ts";
import { owes_too_much } from "./bank.ts";
import { building_command, building_restore_screen, is_greeted, port_building_menu, ui_draw_parchment, with_menu } from "./building.ts";
import { own_nation } from "./controller.ts";
import { has_gold, take_gold } from "./gold.ts";
import { FIRST_MISSION, Job, job, Mission } from "./job.ts";
import { EUROPEAN_PORTS, is_gone, LOOKING_FOR_WORK_FIRST } from "./job_people.ts";
import { guild_asks_about, own_offers } from "./job_talks.ts";
import { job_terms } from "./job_terms.ts";
import { recent_jobs } from "./recent_jobs.ts";
import { vendor_asks } from "./questions.ts";
import { guild_on_the_way, informant_on_the_way } from "./royal_treasure.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import { Building } from "./town.ts";

const MENU = 1; // in MENU.DAT

// ------------------------------------------------------------ a royal mission
/** 1 if this is one of the ports 97, 98 and 99, where nobody knows anything about treasures. @addr 1E5F:F12A */
export function port_id_above_96(port: u8): s16 {
    return port > 96 ? 1 : 0; // not a table size
}

/** Does the hero carry the treasure that the ruler wants, or the map of it? */
function has_treasure(): boolean {
    const treasure = u8(job.subject);
    return find_in_inventory(treasure) !== -1 || find_in_inventory(u8(treasure - ITEM_TREASURE_COUNT)) !== -1;
}

/**
 * Somebody who is in a port now: near home, or overseas if the hero's mission is for a higher title and chance wants it. Option `royal_missions`: on the way to the treasure. Option `job_person_exists`:
 * nobody who doesn't exist any more.
 */
function choose_informant(): u8 {
    const on_the_way = opt.royal_missions ? informant_on_the_way() : undefined;
    if (on_the_way !== undefined) {
        job.target = on_the_way;
        return on_the_way;
    }
    const overseas = rand_n(u16(job.overseas + 1)) !== 0;
    for (;;) {
        const person = u8(rand_n(PERSONS.count - LOOKING_FOR_WORK_FIRST) + LOOKING_FOR_WORK_FIRST);
        job.target = person;
        const { port } = person_ptr(person);
        if (port !== ID_NONE && !is_gone(person) && (overseas ? port >= EUROPEAN_PORTS && port_id_above_96(port) === 0 : port < EUROPEAN_PORTS)) {
            return person;
        }
    }
}

/**
 * Job Assignment during a mission for a ruler. Only who looks for a treasure gets help: the Guild names a port, and the Guild of that port somebody who knows
 * more. Both are drawn when they are needed, and stay then. Option `royal_missions`: both are on the way to the treasure (royal_treasure.ts).
 * @addr 1E5F:F135
 */
export function guild_royal_clue(): void {
    if (job.kind !== Job.treasure || has_treasure()) {
        vendor_says(595);
        return;
    }
    if (job.port === ID_NONE) {
        job.port = (opt.royal_missions ? guild_on_the_way() : undefined) ?? rand_n(EUROPEAN_PORTS);
    }
    const port_id = u8(job.port);
    const treasure = item_ptr(u8(job.subject));
    if (port_id !== g.cur_port) {
        const port = port_ptr(port_id);
        vendor_says(598, treasure.name, port.name);
        dialog_vendor_say(600, port.name);
        text_format_lat_long(s16(port.x), s16(port.y));
        ui_wait_key_caret();
        return;
    }
    const informant = job.target === ID_NONE ? choose_informant() : u8(job.target);
    const { given_name, family_name } = person_ptr(informant);
    vendor_says(596, given_name, family_name, treasure.name);
    vendor_says(597);
}

// ------------------------------------------------------------ Job Assignment
/** What the jobs are called in the menu; the part of the story script for each has a number one higher. */
const JOBS: readonly u16[] = [G.str_job_transport, G.str_job_buy, G.str_job_letter, G.str_job_pirates, G.str_job_debt];
const OFFERS = 3;

/** The hero can ask about the three jobs of today until he has taken one. Option `guild_jobs`: some of them are the port's own (own_offers). */
function offer_jobs(): void {
    withBuffer(2 * OFFERS, (items) => {
        const offers: u8[] = [], own = own_offers();
        for (let i = 0; i < OFFERS; i++) {
            const offer = u8((own[i]?.kind ?? job.offer(i) + 1) - 1);
            offers.push(offer);
            ds.wr16(items + 2 * i, JOBS[offer]!);
        }
        let item: u8;
        do {
            item = port_building_menu(60, 104, OFFERS, items);
            if (item === CANCELLED) {
                return;
            }
            const offer = offers[item]!;
            g.snr_shared.subsection = u8(offer + 1);
            job.choose_offer(item);
            let part: u8 = 0;
            if (snr_match_shared_route(g.cur_port, Building.guild) !== 0) {
                const own_offer = own[item];
                part = own_offer?.part ?? 0;
                if (own_offer) {
                    own_offer.ask();
                } else {
                    snr_run_shared();
                }
                g.snr_shared.section = u8(job.kind);
                if (job.chapter !== 0) {
                    gameEvent?.({ kind: "jobTaken", port: g.cur_port, job: u8(job.kind) });
                    journal_job_agreed(job.chapter, part);
                    if (job_terms.now) {
                        recent_jobs.add(job_terms.now);
                    }
                }
            }
            g.snr_shared.subsection = job.chapter === 0 ? 0 : part;
        } while (job.chapter === 0);
    });
}

/**
 * Job Assignment: three jobs. While the hero has one, he is reminded of it; during a mission for his ruler he may get help. If the ruler is looking for
 * him, there are no jobs. Option `too_much_debt`: none for whoever owes the bank too much. A job of the option `guild_jobs` he can give up here, but for goods to buy.
 * @addr 1E5F:F280
 */
export function guild_cmd_job_assignment(): void {
    if (job.chapter !== 0) {
        const { now } = job_terms;
        if (now && guild_asks_about(now)) {
            return;
        }
        if (s16(job.kind) >= FIRST_MISSION) {
            guild_royal_clue();
            return;
        }
        const port = u8(job.port);
        if (port === g.cur_port) {
            vendor_says(931);
        } else {
            vendor_says(338, port_ptr(port).name);
        }
        return;
    }
    if (owes_too_much()) {
        vendor_says_ours("guild_owes_too_much");
        return;
    }
    const nation = own_nation();
    const wanted = Mission.waits | Mission.invited;
    if ((job.mission & wanted) === wanted && nation < NATION_NONE) {
        if (nation < 4) {
            vendor_says(u16(410 + nation));
        } else {
            vendor_says(932, g.governor_names(u16(nation - 4)));
        }
        return;
    }
    offer_jobs();
}

// ------------------------------------------------------------ Country Info
const COUNTRIES = 6;
const PRICE = 100;
/** How a nation and the hero, or two nations, stand to each other when they don't care. The game shows the difference from that. */
const INDIFFERENT = { hero: 100, nation: 30 } as const;
const ALLIED = 0x20, BLOCKADE = 0x10; // nation_t.diplomacy

/** Friendship of a nation with the hero, e.g. "-20" in red, seven columns wide. */
function write_friendship(points: u8): void {
    const difference = int_abs(s16(INDIFFERENT.hero - points));
    if (points >= INDIFFERENT.hero) {
        text_puts(G.str_report_plus);
        text_printf(G.fmt_report_plus, difference);
        return;
    }
    text_puts(G.str_report_minus_color);
    const [minus, number] = difference < 10 ? [G.str_report_minus_1, G.fmt_report_minus_1]
        : difference < 100 ? [G.str_report_minus_2, G.fmt_report_minus_2] : [G.str_report_minus_3, G.fmt_report_minus_3]; // not a table size
    text_puts(minus);
    text_printf(number, difference);
}

/** Relation of two nations, e.g. " -20" in red, five columns wide. */
function write_relation(points: u8): void {
    const difference = int_abs(s16(INDIFFERENT.nation - points));
    if (points >= INDIFFERENT.nation) {
        text_puts(G.str_relation_plus);
        text_printf(G.fmt_relation_plus, difference);
        return;
    }
    text_puts(G.str_relation_minus_color);
    text_printf(difference < 10 ? G.fmt_relation_minus_1 : G.fmt_relation_minus_2, difference); // at most -30
}

/**
 * Writes the report about a nation on the parchment: its profit, what it thinks of the hero and of the other nations, and with which of them it is allied
 * (A) or at war (B).
 * @addr 1E5F:F3AD
 */
export function guild_draw_country_report(nation: NationId): void {
    g.guild_nation = nation_ptr(nation);
    const report = g.guild_nation;
    text_puts(G.str_report_colors);
    text_set_pos(18, 144);
    text_print_message(1368, report.power);
    write_friendship(fame_ptr(g.hero_id).nation_fame(nation));
    text_set_pos(27, 176);
    text_print_message(1369);
    text_set_pos(38, 176);
    text_print_message(1370);
    let row = 0;
    for (let other: NationId = 0; other < COUNTRIES; other++) {
        const y = s16((row + 12) * 16);
        text_set_pos(18, y);
        if (other === nation) {
            continue;
        }
        text_printf(G.fmt_report_nation, g.nation_names(other));
        write_relation(report.friendship(other));
        if (report.diplomacy(other) & ALLIED) {
            text_set_pos(42, y);
            text_puts(G.str_alliance);
        }
        if (report.diplomacy(other) & BLOCKADE) {
            text_set_pos(51, y);
            text_puts(G.str_blockade);
        }
        row++;
    }
}

/** Country Info: for 100 gold a report about a nation, whom it wants to harm, and where its merchants are going. @addr 1E5F:F5EE */
export function guild_cmd_country_info(): void {
    dialog_vendor_say(162);
    const nation = port_building_menu(60, 104, COUNTRIES, G.nation_names);
    if (nation === CANCELLED) {
        return;
    }
    g.guild_nation = nation_ptr(nation);
    if (!vendor_asks(86)) {
        vendor_says(87);
        return;
    }
    if (!has_gold(PRICE)) {
        vendor_says(163);
        return;
    }
    take_gold(PRICE);
    ui_refresh_panels();
    ui_draw_parchment();
    guild_draw_country_report(nation);
    const { enemy, target_port } = g.guild_nation;
    const name = g.nation_names(nation);
    if (enemy < NATION_NONE) {
        vendor_says(88, name, g.nation_names(enemy));
    } else {
        vendor_says(enemy === NATION_NONE ? 1367 : 853, name); // after the pirates, or after the hero
    }
    vendor_says(89, port_ptr(target_port).name);
}

/** The Guild, from the greeting until the player presses Esc in its menu. @addr 1E5F:F6F3 */
export function guild_main(): void {
    if (is_greeted()) {
        dialog_vendor_say(85);
    }
    with_menu(MENU, (items) => {
        let item: u8;
        do {
            item = building_command(2, items, (i) => g.guild_cmds(i));
            building_restore_screen();
        } while (item !== CANCELLED);
    });
}
