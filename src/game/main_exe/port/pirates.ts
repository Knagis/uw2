// Defeat Pirates as the Guild's own job (option `guild_jobs`; decomp repo, docs/port/guild_pirates.md): one pirate by name, beaten in a battle or a duel with the hero, paid in any
// Guild. In the original (SNR0 section 4) it is one to three fleets of any pirates, paid by the Guild that gave the job. Its texts are used where they fit.
import { g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { NATION_NONE } from "../../gen/limits.ts";
import type { Fleet } from "../../gen/types.ts";
import { type s16, u16, u8 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { strongest } from "../battle/setup.ts";
import { Ended } from "../core/job_journal.ts";
import { text_print_message } from "../core/messages.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { fleet_ptr, person_ptr } from "../core/tables.ts";
import { snr_panels_close_all } from "../story/panels.ts";
import { snr_match_shared_route } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ui_clear_window_text } from "../ui/talk.ts";
import { go_home, lie_in_wait } from "../world/orders.ts";
import { roads_of } from "../world/sea_distance.ts";
import { day_in_months, Job, job } from "./job.ts";
import { by_days, days_left, draw_offers, earn_fame, end_job, get_gold, guild_says, is_given_up_on, is_quiet, keep_fame, mate_tells, MOST_IN_SCRIPT, says, says_and_waits } from "./job_steps.ts";
import { Beaten, type JobTerms, job_terms, type PirateKept } from "./job_terms.ts";
import { type PirateHunt, ships_of_fleet } from "./pirate_offers.ts";
import { with_region_of } from "./sellers.ts";
import { fleet_recalc_strength } from "./ships.ts";
import { Building } from "./town.ts";
import { fate_of as fate_of_wanted, guest_tells_where, type Hunted } from "./wanted.ts";

type PirateJob = JobTerms & { readonly pirate: PirateKept };
/** The terms of the job that the hero has now, if it is such a pirate. */
function pirate_now(): PirateJob | undefined {
    const { now } = job_terms;
    return now?.pirate && { ...now, pirate: now.pirate };
}

/** Who he is. */
const who = ({ about, pirate }: PirateJob): Hunted => ({ ...pirate, commander: u8(about) });
/** The pirate whom the Guild wants, if the hero has such a job. */
export function wanted_pirate(): Hunted | undefined {
    const now = pirate_now();
    return now && who(now);
}
/** What has become of him. */
const fate_of = (now: PirateJob): Beaten => fate_of_wanted(who(now));
/** Has he lost his fleet, whoever has beaten him? Then any Guild has something to say about it. */
export function is_pirate_beaten(): boolean {
    const now = pirate_now();
    return now !== undefined && fate_of(now) !== Beaten.no;
}

// ------------------------------------------------------------ the offer in the Guild
/**
 * The fleet has lost all but so many of its ships, the last ones first, as in the battles that nobody sees. The flagship stays, and then the one in the first place, where the game would put a new one
 * at the end of the month.
 */
export function keep_ships(fleet: Fleet, most: u16): void {
    const ships = ships_of_fleet(fleet), flagship = strongest(ships.map((slot) => ({ slot })))?.slot;
    for (const ship of ships.filter(({ p }) => p !== flagship?.p).slice(u16(most - 1))) {
        ship.status = 0;
    }
    fleet_recalc_strength(fleet);
}

/** Who he is, how many ships he has and where he was seen; how much time there is, and what any Guild pays. */
export function offer_pirate({ pirate, port, ships, months, payment, fame }: PirateHunt): void {
    const { given_name, family_name, portrait, fleet } = person_ptr(pirate);
    guild_says(() => text_print_message(946));
    ui_wait_key_caret();
    guild_says(() => with_region_of(port, (region) => text_print_ours("pirate_wanted", given_name, family_name, ships, g.plural_endings(ships === 1 ? 1 : 0), region)));
    ui_wait_key_caret();
    guild_says(() => text_print_ours("pirate_payment", months, g.word_month, g.plural_endings(months > 1 ? 0 : 1), payment));
    const agrees = ui_yes_no() !== 0;
    job.set({
        kind: agrees ? Job.pirates : 0, port: g.cur_port, target: pirate, subject: NATION_NONE, amount: 1, overseas: 0, months, payment: u16(Math.min(payment, MOST_IN_SCRIPT)), fame, deadline: day_in_months(months),
    });
    if (agrees) {
        job.is_beaten_late = false;
        keep_ships(fleet_ptr(fleet), ships);
        job_terms.agree({ kind: Job.pirates, port: g.cur_port, about: pirate, payment, pirate: { fleet, face: portrait, beaten: Beaten.no } });
        lie_in_wait(fleet_ptr(fleet), port, roads_of(port));
    }
    snr_panels_close_all();
}

/** The job is over, and he still has his fleet: he sails home, as any other. */
function end_hunt(ended: Ended, { pirate }: PirateJob): void {
    go_home(fleet_ptr(pirate.fleet));
    end_job(ended);
}

// ------------------------------------------------------------ the pirate loses his fleet
/** Somebody is about to lose his fleet, to the hero or to another one. If the hero is after him, that is remembered: only the first time counts. */
export function pirate_loses_fleet(commander: PersonId, by_hero: boolean): void {
    const now = pirate_now();
    if (now?.about === commander && fate_of(now) === Beaten.no) {
        const beaten = !by_hero ? Beaten.by_others : days_left() < 0 ? Beaten.late : Beaten.in_time;
        job_terms.agree({ ...now, pirate: { ...now.pirate, beaten } });
    }
}

/**
 * After a battle in which the hero has taken their fleets from these commanders. The script counts any pirate as one of its own job, so its variables are put right, for the DOS game. A mate says so if
 * it was the one whom the Guild wants.
 */
export function pirate_hunt_after_battle(beaten: readonly PersonId[]): void {
    const now = pirate_now();
    if (!now) {
        return;
    }
    const how = now.pirate.beaten, is_late = how === Beaten.late, by_hero = is_late || how === Beaten.in_time;
    job.set({ amount: by_hero ? 0 : 1 });
    job.is_beaten_late = is_late;
    if (by_hero && beaten.includes(u8(now.about))) {
        const { given_name, family_name } = person_ptr(u8(now.about));
        mate_tells("pirate_beaten", given_name, family_name, is_late ? ldiv(now.payment, 2) : now.payment);
    }
}

// ------------------------------------------------------------ in the Pub
/**
 * A guest to whom the hero has bought a drink tells near which port the pirate is, in any Pub, or that he has lost his fleet to somebody else. Returns 1, or 0 if the hero needn't know that:
 * then the guest tells something else.
 */
export function guest_tells_of_pirate(): s16 {
    const now = pirate_now(), fate = now && fate_of(now);
    if (!now || fate === Beaten.in_time || fate === Beaten.late) {
        return 0;
    }
    ui_clear_window_text();
    if (fate === Beaten.by_others) {
        text_print_ours("pirate_gone_pub");
        ui_wait_key_caret();
        return 1;
    }
    guest_tells_where(who(now));
    return 1;
}

// ------------------------------------------------------------ the Guild
/** The hero comes into any Guild when the pirate has lost his fleet: it pays, too late only half of the gold, or somebody else was faster. Then it has other jobs for him. */
export function guild_hears_of_pirate(): void {
    const now = pirate_now(), fate = now ? fate_of(now) : Beaten.no;
    if (!now || fate === Beaten.no) {
        return;
    }
    if (fate === Beaten.by_others) {
        guild_says(() => text_print_ours("pirate_gone"));
        ui_wait_key_caret();
        end_job(Ended.failed);
    } else if (fate === Beaten.late) {
        says_and_waits(98);
        get_gold(ldiv(now.payment, 2));
        end_job(Ended.late);
    } else {
        says_and_waits(100);
        get_gold(now.payment);
        earn_fame("piracy", job.fame);
        end_job(Ended.done);
    }
    draw_offers();
}

/** Job Assignment in any Guild while the pirate still has his fleet: the hero can give up. */
export function guild_asks_about_pirate(): void {
    const now = pirate_now();
    if (!now) {
        return;
    }
    snr_match_shared_route(g.cur_port, Building.guild); // for the script's texts
    const days = days_left(), is_late = days < 0, { given_name, family_name } = person_ptr(u8(now.about));
    if (is_late) {
        guild_says(() => text_print_ours("pirate_overdue", given_name, family_name));
    } else {
        guild_says(() => text_print_ours("pirate_still_there", given_name, family_name));
        ui_wait_key_caret();
        job.set({ days_left: u16(days) });
        says(by_days(days, [102, 104, 106]));
    }
    const gives_up = ui_yes_no() !== 0;
    snr_panels_close_all();
    if (gives_up) {
        keep_fame(is_late ? 8 : 9, ["piracy"]);
        end_hunt(is_late ? Ended.failed : Ended.turned_down, now);
        draw_offers();
    }
}

// ------------------------------------------------------------ a month after the deadline
/**
 * The time goes on, in the street or at sea in ordinary weather: a month after the deadline the job ends by itself, without a penalty if somebody else was faster. For a pirate whom the hero has beaten
 * the Guild pays whenever he comes.
 */
export function pirate_hunt_runs_out(): void {
    const now = pirate_now();
    if (!now || !is_given_up_on() || !is_quiet()) {
        return;
    }
    const fate = fate_of(now), { given_name, family_name } = person_ptr(u8(now.about));
    if (fate === Beaten.no) {
        keep_fame(8, ["piracy"]);
        end_hunt(Ended.failed, now);
        mate_tells("pirate_too_late", given_name, family_name);
    } else if (fate === Beaten.by_others) {
        end_job(Ended.failed);
        mate_tells("pirate_gone_mate");
    }
}
