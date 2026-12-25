// Collect Debt as the Guild's own job (option `guild_jobs`; decomp repo, docs/port/guild_debts.md): the offer in the Guild, the debtor in the Pub, in the Lodge or at sea, any bank that takes
// the money, and what happens if the hero stays away. The original's (SNR0 section 5, tavern_patron_debtor) begins and ends in Venice; its texts are used where they fit.
import { g } from "../../gen/globals.ts";
import type { PersonId, PortId } from "../../gen/ids.ts";
import { ID_NONE, NATION_NONE } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { speakers } from "../../machine/speakers.ts";
import { mul16, type s16, s32, u16, udiv16 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { duel_challenged_by } from "../battle/duel.ts";
import { battle_talk_opponent } from "../battle/ending.ts";
import { Ended } from "../core/job_journal.ts";
import { text_print_message } from "../core/messages.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { fame_ptr, fleet_ptr, person_ptr, port_economy_ptr, port_ptr } from "../core/tables.ts";
import { sea_enter } from "../sea/enter.ts";
import { sea_draw_dials } from "../sea/side_panels.ts";
import { wheel_position_hide } from "../sea/wheel_position.ts";
import { building_after_duel } from "../story/effects.ts";
import { Panel, snr_panels_close_all } from "../story/panels.ts";
import { snr_match_shared_route } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ui_clear_talk_top, ui_clear_window_text, ui_person_say, ui_protagonist_window_open } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { nation_of } from "../world/fleets.ts";
import { flee_from_port } from "../world/orders.ts";
import { EXISTS } from "../world/persons.ts";
import { bank_balance, HEAD_OFFICE } from "./bank.ts";
import { type Debt, port_near, port_to_run_to } from "./debt_offers.ts";
import { receive_gold } from "./gold.ts";
import { is_worth_a_question } from "./halved_fame.ts";
import { day_in_months, Job, job } from "./job.ts";
import {
    by_days, days_left, draw_offers, earn_fame, end_job, get_gold, guild_says, is_given_up_on, is_quiet, keep_fame, mate_tells, MOST_IN_SCRIPT, pay_from_all, script_text, somebody_says, Speaker,
    tenths_of,
} from "./job_steps.ts";
import { type DebtKept, type JobTerms, job_terms } from "./job_terms.ts";
import { first_mate_warns } from "./questions.ts";
import { with_region_of } from "./sellers.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import { Building } from "./town.ts";

const INGOT = 10_000, INGOTS_IN_UNIT = 5; // gold; the script counts debts in units of 50,000
const gold_of = ({ ingots }: DebtKept): s32 => s32(mul16(ingots, INGOT));
/** In the script the bank takes 5 times 10,000 gold for each unit, each a number with a sign: with 4 units or more it would take all that the hero has. */
const MOST_UNITS = 3;
/** job.subject: he hasn't paid yet; 0 when he has. */
const NOT_PAID = 0xFF;
const has_paid = (): boolean => job.subject === 0;
const debtor = (): Person => person_ptr(job.target as PersonId);
const has_fleet = ({ fleet }: Person): boolean => fleet !== ID_NONE;

/** The terms of the job that the hero has now, if it is such a debt. */
function debt_now(): (JobTerms & { readonly debt: DebtKept }) | undefined {
    const { now } = job_terms;
    return now?.debt && { ...now, debt: now.debt };
}

// ------------------------------------------------------------ the offer in the Guild
/** Who owes how much, and in what part of the world he is; how much time there is, and what the bank pays. */
export function offer_debt({ debtor: person, port, ingots, months, payment, fame, piracy }: Debt): void {
    const { given_name, family_name, portrait, fleet } = person_ptr(person);
    guild_says(() => with_region_of(port, (region) => {
        if (fleet === ID_NONE) {
            text_print_ours("debt_of", given_name, family_name, ingots, region);
        } else if (nation_of(fleet) === NATION_NONE) {
            text_print_ours("debt_of_pirate", given_name, family_name, ingots, region);
        } else {
            text_print_ours("debt_of_merchant", given_name, family_name, ingots, g.nation_names(nation_of(fleet)), region);
        }
    }));
    ui_wait_key_caret();
    guild_says(() => text_print_ours("debt_payment", months, g.word_month, g.plural_endings(months > 1 ? 0 : 1), payment));
    const agrees = ui_yes_no() !== 0;
    job.set({
        kind: agrees ? Job.debt : 0, port: HEAD_OFFICE, addressee: port_ptr(HEAD_OFFICE).name, target: person, subject: NOT_PAID, amount: uint_min(udiv16(ingots, INGOTS_IN_UNIT), MOST_UNITS),
        months, payment: u16(Math.min(payment, MOST_IN_SCRIPT)), fame, deadline: day_in_months(months),
    });
    if (agrees) {
        if (fleet === ID_NONE) {
            person_ptr(person).port = port;
        }
        job_terms.agree({ kind: Job.debt, port: HEAD_OFFICE, about: person, payment, debt: { ingots, face: portrait, piracy, refused: 0 } });
    }
    snr_panels_close_all();
}

// ------------------------------------------------------------ the debtor
/** Do they talk about him in the Pub of this port, because he is in the same part of the world? In the original only in every third port. */
export function is_talk_of(person: Person): boolean {
    if (!is_own_debt()) {
        return false;
    }
    const port = has_fleet(person) ? port_near(fleet_ptr(person.fleet)) : person.port;
    return port !== ID_NONE && port_economy_ptr(port).price_zone === port_economy_ptr(g.cur_port).price_zone;
}
/** Has the hero such a job now? */
export const is_own_debt = (): boolean => debt_now() !== undefined;
/** He has paid, and nobody needs to know any more where he is. */
export const is_debt_paid = (): boolean => is_own_debt() && has_paid();

/** What the debtor does. The original's knows only the first and the last. */
const Does = { runs: 0, draws_sword: 1, pays: 2 } as const;
const Says = { hero: 608, pays: 609, runs: 610, gives_in: 612, foiled: 613, satisfied: 614 } as const; // messages

/** He has paid: the gold is the hero's until he comes to a bank. */
function gets_money(debtor_id: PersonId, gold: s32): void {
    job.subject = 0;
    receive_gold(gold);
    gameEvent?.({ kind: "debtorMet", port: g.cur_port, debtor: debtor_id, gold });
}

/**
 * The hero speaks to the debtor, whose window is open. A lucky hero gets the money; else the debtor may run, or want to fight: one who has lost pays, and one who hasn't runs. His window is still open
 * afterwards. Returns what he wanted to do, and whether he has paid.
 */
function talks_to(id: PersonId, debt: DebtKept): { readonly does: u16; readonly pays: boolean } {
    const person = person_ptr(id), speaker = speakers.current;
    const { ingots } = debt;
    const debtor_says = (write: () => void): void => {
        gfxContext.during(speaker ? { speaker } : {}, () => {
            ui_clear_window_text();
            write();
        });
        ui_wait_key_caret();
    };

    ui_protagonist_window_open(g.hero_id);
    text_print_message(Says.hero, person.given_name, person.family_name);
    ui_wait_key_caret();
    const does = rand_n(100) > g.hero.luck ? rand_n(3) : Does.pays;
    let answer: u16 = Says.pays, pays = does === Does.pays;
    if (does === Does.draws_sword) {
        debtor_says(() => text_print_ours("debt_sword"));
        pays = wins_duel(id);
        answer = Says.gives_in;
    } else if (does === Does.runs) {
        debtor_says(() => text_print_message(Says.runs));
    }
    if (pays) {
        debtor_says(() => text_print_message(answer, ingots));
    }
    ui_clear_talk_top();
    text_print_message(pays ? Says.satisfied : Says.foiled);
    ui_wait_key_caret();
    ui_window_close();
    if (pays) {
        gets_money(id, gold_of(debt));
    } else {
        gameEvent?.({ kind: "debtorMet", port: g.cur_port, debtor: id, gold: 0 });
    }
    return { does, pays };
}

/** The duel, and then the building or the sea again, with both of them in their windows. */
function wins_duel(id: PersonId): boolean {
    ui_window_close();
    ui_window_close();
    wheel_position_hide();
    const has_won = duel_challenged_by(person_ptr(id));
    if (g.cur_port === ID_NONE) {
        sea_enter();
        sea_draw_dials(); // else they are empty until the hero sails on
    } else {
        building_after_duel();
    }
    ui_person_say(id);
    ui_protagonist_window_open(g.hero_id);
    return has_won;
}

/**
 * In the Pub or in the Lodge the hero speaks to the debtor of such a job. If he runs he goes to another port; or back to his ship, and sails.
 * Returns 1 if he is still there afterwards, 0 if not. Undefined: this isn't such a job.
 */
export function meet_debtor(): s16 | undefined {
    const now = debt_now(), person = g.tavern_patron;
    if (!now) {
        return undefined;
    }
    const { pays } = talks_to(g.tavern_patron_id, now.debt);
    if (pays) {
        ui_refresh_panels();
        return 1;
    }
    const port = port_to_run_to();
    if (has_fleet(person)) {
        flee_from_port(fleet_ptr(person.fleet), port);
    } else {
        person.port = port;
    }
    return 0;
}

/**
 * Gossip with the commander of another fleet, whose window is open: if he is the debtor of such a job he pays, refuses, or fights a duel with the hero on the spot. After that he won't talk about it at sea
 * any more. Returns false after a duel, because the sea has been drawn again: the menu doesn't come back, as after a battle. Undefined: he has nothing to say about it, and his window is still open.
 */
export function meet_debtor_at_sea(commander: PersonId): boolean | undefined {
    const now = debt_now();
    if (!now || !owes_debt(commander) || now.debt.refused !== 0) {
        return undefined;
    }
    const { does, pays } = talks_to(commander, now.debt);
    ui_window_close();
    if (!pays) {
        job_terms.agree({ ...now, debt: { ...now.debt, refused: 1 } });
    }
    return does !== Does.draws_sword;
}

/** Is he the debtor of such a job, and hasn't paid yet? */
export const owes_debt = (person: PersonId): boolean => is_own_debt() && !has_paid() && job.target === person;

/** The hero has beaten his fleet. */
export function beaten_debtor_pays(person: PersonId): void {
    const { debt } = debt_now()!;
    battle_talk_opponent(Panel.upper, person_ptr(person));
    text_print_message(Says.gives_in, debt.ingots);
    ui_wait_key_caret();
    snr_panels_close_all();
    gets_money(person, gold_of(debt));
}

// ------------------------------------------------------------ the bank
/** He gives up, or is too late: so many tenths of his fame are left. */
function give_up(tenths: u16, ended: Ended): void {
    keep_fame(tenths, ["trade", "piracy"]);
    end_job(ended);
}

/** Somebody in the Guild or in the bank asks how it is going, and whether he gives up. True: he has. */
function asks_about_debt(speaker: u16): boolean {
    const days = days_left(), is_late = days < 0, { given_name, family_name } = debtor();
    if (is_late) {
        somebody_says(speaker, () => text_print_ours("debt_overdue", given_name, family_name));
    } else {
        job.set({ days_left: u16(days), sender: given_name, family_name });
        somebody_says(speaker, () => script_text(131));
        ui_wait_key_caret();
        somebody_says(speaker, () => script_text(by_days(days, [133, 135, 137])));
    }
    if (ui_yes_no() === 0) {
        return false;
    }
    give_up(is_late ? 8 : 9, is_late ? Ended.failed : Ended.turned_down);
    return true;
}

const TRUST_LOST = 5; // tenths of his trade fame that he keeps
/** The money is spent, or the hero has kept it. */
function lose_trust(gold: s32): void {
    pay_from_all(gold);
    keep_fame(TRUST_LOST);
    end_job(Ended.money_spent);
}

const banker_says = (write: () => void): void => {
    somebody_says(Speaker.bank, write);
    ui_wait_key_caret();
};

/** The hero comes in without all of the debtor's money. The first mate asks him first, if he has trade fame to lose. False: they don't tell the bank, for now. */
function owns_up(): boolean {
    const { trade } = fame_ptr(g.hero_id);
    return !is_worth_a_question(trade) || first_mate_warns(() => text_print_ours("debt_owning_up", trade, tenths_of(trade, TRUST_LOST)));
}

/**
 * The hero comes into any bank: without having found the debtor, or with the money, and gets his reward. What he doesn't carry any more comes from his account; if that isn't enough either, he has broken
 * his word, if he says so (owns_up).
 */
export function bank_hears_of_debt(): void {
    const now = debt_now();
    if (!now || !has_paid()) {
        asks_about_debt(Speaker.bank);
        return;
    }
    const { payment, debt } = now, gold = gold_of(debt), missing = s32(Math.max(0, gold - s32(g.gold)));
    if (missing > 0 && bank_balance() < missing) {
        if (!owns_up()) {
            return;
        }
        banker_says(() => script_text(127));
        lose_trust(gold);
        banker_says(() => text_print_ours("debt_as_loan", s32(-bank_balance())));
        ui_refresh_panels();
        return;
    }
    banker_says(() => script_text(121));
    pay_from_all(gold);
    if (missing > 0) {
        banker_says(() => text_print_ours("debt_rest_from_account", missing));
    }
    const is_late = days_left() < 0;
    banker_says(() => script_text(is_late ? 125 : 123));
    get_gold(is_late ? ldiv(payment, 2) : payment);
    if (!is_late) {
        earn_fame("trade", job.fame);
        earn_fame("piracy", debt.piracy);
    }
    end_job(is_late ? Ended.late : Ended.done);
}

// ------------------------------------------------------------ the Guild
/** Job Assignment in any Guild while the hero has such a job: he can give up, or hears where the money goes. Then the Guild has other jobs for him. */
export function guild_asks_about_debt(): void {
    snr_match_shared_route(g.cur_port, Building.guild); // for the script's texts
    if (has_paid()) {
        guild_says(() => text_print_ours("debt_bring_it"));
        ui_wait_key_caret();
        snr_panels_close_all();
        return;
    }
    const has_given_up = asks_about_debt(Speaker.guild);
    snr_panels_close_all();
    if (has_given_up) {
        draw_offers();
    }
}

// ------------------------------------------------------------ a month after the deadline
/**
 * The time goes on, in the street or at sea in ordinary weather: a month after the deadline the job ends by itself, as if the hero had given up or spent the money. If the debtor is gone for good it
 * ends at once, without any penalty.
 */
export function debt_runs_out(): void {
    const now = debt_now();
    if (!now || !is_quiet()) {
        return;
    }
    const { given_name, family_name, nation_flags, portrait } = debtor();
    if (!has_paid() && ((nation_flags & EXISTS) === 0 || portrait !== now.debt.face)) {
        end_job(Ended.failed);
        mate_tells("debt_written_off");
    } else if (is_given_up_on()) {
        if (has_paid()) {
            lose_trust(gold_of(now.debt));
            mate_tells("debt_fetched");
        } else {
            give_up(8, Ended.failed);
            mate_tells("debt_too_late", given_name, family_name);
        }
    }
}
