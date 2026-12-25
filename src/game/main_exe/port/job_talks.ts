// The Guild's jobs that are the port's own (option `guild_jobs`; decomp repo, docs/port/guild_goods.md): what the Guild and the head trader say about them, from the
// offer to the end; debts are in debts.ts, goods to take somewhere in transports.ts, pirates in pirates.ts. For its own jobs the original has a story script (SNR0 sections 1 to 5). This takes its place at the same doors,
// says its texts where they fit, and keeps the job in its variables (port/job.ts), so the DOS game can go on with it.
import { G, g } from "../../gen/globals.ts";
import type { GoodsId, PersonId, PortId } from "../../gen/ids.ts";
import { uint_min } from "../../kl/math.ts";
import { text_puts } from "../../kl/text/console.ts";
import { type s16, s32, u16, u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { Ended, journal_job_agreed } from "../core/job_journal.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { snr_gold_sub } from "../story/effects.ts";
import { snr_guild_message } from "../story/guild_messages.ts";
import { Panel, snr_panel_open, snr_panels_close_all } from "../story/panels.ts";
import { set_story_var, STORY_HERE } from "../story/script.ts";
import { snr_match_shared_route } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ways_by_sea, ways_to_ports } from "../world/sea_distance.ts";
import { drawn_debt } from "./debt_offers.ts";
import { bank_hears_of_debt, debt_runs_out, guild_asks_about_debt, offer_debt } from "./debts.ts";
import { day_in_months, Job, job, Var } from "./job.ts";
import { dice, drawn_goods_job, drawn_letter, EUROPEAN_PORTS, type GoodsJob, type Letter } from "./job_offers.ts";
import {
    asks, by_days, days_left, draw_offers, end_job, get_gold, guild_says, hand_over_goods, keep_fame, MOST_IN_SCRIPT, pay_for_job, pays_somebody, says, says_and_waits, script_text, somebody_says, Speaker,
} from "./job_steps.ts";
import { type JobTerms, job_terms } from "./job_terms.ts";
import { drawn_pirate, pirates_seen } from "./pirate_offers.ts";
import { guild_asks_about_pirate, guild_hears_of_pirate, is_pirate_beaten, offer_pirate, pirate_hunt_runs_out } from "./pirates.ts";
import { About, first_found, recent_jobs } from "./recent_jobs.ts";
import { is_known, nearest_seller, text_put_position_of, with_region_of } from "./sellers.ts";
import { Building } from "./town.ts";
import { drawn_transport } from "./transport_offers.ts";
import { are_loaded, guild_asks_about_transport, is_transport_written_off, market_hears_of_transport, offer_transport } from "./transports.ts";

// ------------------------------------------------------------ the offer in the Guild
/** As much as that of the original. */
const LEAST_ADVANCE: s32 = 10_000;
/** The advance, a part of the payment: a tenth, at least LEAST_ADVANCE, but never more than half; in hundreds. */
export const advance_of = (payment: s32): s32 =>
    s32(Math.min(Math.max(lmul(ldiv(payment, 1000), 100), LEAST_ADVANCE), lmul(ldiv(payment, 200), 100)));

/** A line of the Guild's list that isn't the original's. */
export interface OwnOffer {
    /** See Job. */
    readonly kind: u16;
    /** In which part of its chapter the script has such a job when the Guild has given it to the hero. */
    readonly part: u8;
    /** The Guild tells about it and asks the hero. If he agrees, job.kind and everything else about the job are set, else job.kind is 0. */
    ask(): void;
}

/** "The head trader at the port of Lisbon needs someone to buy some goods for him. Will you go and talk to him?" */
function offer_goods({ wanted, amount, months, payment, fame }: GoodsJob): void {
    const port = g.cur_port, about = wanted.goods;
    const advance = advance_of(payment), rest = s32(payment - advance);
    job.set({ port, addressee: u16(port_ptr(port).name) });
    const agrees = asks(2);
    job.set({
        kind: agrees ? Job.buy_goods : 0, subject: about, amount, months, payment: u16(Math.min(rest, MOST_IN_SCRIPT)), fame, advance: u16(Math.min(advance, MOST_IN_SCRIPT)),
        goods_name: g.goods_names(about),
    });
    if (agrees) {
        job_terms.agree({ kind: Job.buy_goods, port, about, payment: rest, advance });
    }
    snr_panels_close_all();
}

/** Where the letter goes, how much time there is, and what the Guild there pays. */
function offer_letter({ target, months, payment, fame }: Letter): void {
    const port = g.cur_port, { name } = port_ptr(target);
    guild_says(() => {
        if (is_known(target)) {
            text_print_ours("letter_to", name);
        } else {
            text_print_ours("letter_to_around", name);
            text_put_position_of(target);
        }
    });
    ui_wait_key_caret();
    guild_says(() => text_print_ours("letter_payment", months, g.word_month, g.plural_endings(months > 1 ? 0 : 1), payment));
    const agrees = ui_yes_no() !== 0;
    job.set({
        kind: agrees ? Job.letter : 0, port, target, addressee: name, months, payment: u16(Math.min(payment, MOST_IN_SCRIPT)), fame, deadline: day_in_months(months),
    });
    if (agrees) {
        job_terms.agree({ kind: Job.letter, port, about: target, payment });
    }
    snr_panels_close_all();
}

const LINES = [0, 1, 2] as const;
const KINDS: readonly u16[] = [Job.transport, Job.buy_goods, Job.letter, Job.pirates, Job.debt];

/**
 * The three jobs of today, option `guild_jobs`: three different kinds. In Europe a line is what the script has drawn, unless that is in the list already; else, and everywhere outside Europe, where the
 * script has only letters, it is any of the other kinds. Each kind is in three lists out of five. A kind for which there is nothing here isn't offered: no pirate is near enough, nobody here would want to
 * have or to send anything, nobody owes anything. If fewer than three kinds are left, there are more letters. What goes to another port never goes to the same one twice; the debtor and the pirate are
 * always different people, because a debtor who is a pirate is much farther away. None is about the same goods, port or person as the last job that the hero has taken or the
 * last mission that his ruler has offered him, and if possible not as the two before them. A line that is missing is the script's: there is no other port at all.
 */
export function own_offers(): (OwnOffer | undefined)[] {
    job_terms.forget(); // he has no job now
    if (!opt.guild_jobs) {
        return [];
    }
    const all_ways = ways_by_sea(), ways = all_ways.to_ports, targets: PortId[] = [];
    const to_a_port = <T>(draw: (others: readonly PortId[]) => T | undefined): T | undefined => first_found(recent_jobs.to_avoid(About.port), (some) => draw([...targets, ...some] as PortId[]));
    const letter_for = (seed: u16): OwnOffer | undefined => {
        const letter = to_a_port((others) => drawn_letter(seed, ways, others));
        targets.push(...(letter ? [letter.target] : []));
        return letter && { kind: Job.letter, part: 0, ask: () => offer_letter(letter) };
    };
    const offer_of = (kind: u16, seed: u16): OwnOffer | undefined => {
        switch (kind) {
            case Job.transport: {
                const transport = to_a_port((others) => drawn_transport(seed, ways, others));
                targets.push(...(transport ? [transport.target] : []));
                return transport && { kind, part: 0, ask: () => offer_transport(transport) };
            }
            case Job.buy_goods: {
                const goods = drawn_goods_job(seed, ways, recent_jobs.to_avoid(About.goods) as readonly (readonly GoodsId[])[]);
                return goods && { kind, part: 0, ask: () => offer_goods(goods) };
            }
            case Job.pirates: {
                const seen = pirates_seen(ways), hunt = first_found(recent_jobs.to_avoid(About.enemy), (others) => drawn_pirate(seed, seen, others as readonly PersonId[]));
                return hunt && { kind, part: 0, ask: () => offer_pirate(hunt) };
            }
            case Job.debt: {
                const debt = first_found(recent_jobs.to_avoid(About.debtor), (others) => drawn_debt(seed, all_ways, others as readonly PersonId[]));
                return debt && { kind, part: 1, ask: () => offer_debt(debt) };
            }
            default:
                return letter_for(seed);
        }
    };
    // from all three seeds, so that the kind of a line says nothing about its level, which goes by its own seed
    const random = dice(u16(job.offer_seed(0) + job.offer_seed(1) + job.offer_seed(2))), left = [...KINDS];
    return LINES.map((i) => {
        const seed = job.offer_seed(i), of_script = g.cur_port < EUROPEAN_PORTS ? left.indexOf(u16(job.offer(i) + 1)) : -1;
        for (let at = of_script; left.length > 0; at = -1) {
            const [kind] = left.splice(at === -1 ? random(u16(left.length)) : at, 1), offer = offer_of(kind!, seed);
            if (offer) {
                return offer;
            }
        }
        return letter_for(seed);
    });
}

// ------------------------------------------------------------ the head trader
/** "Will you bring me 100 lots of Silk within 11 months?" */
function head_trader_offers({ payment, about, advance = s32(job.advance) }: JobTerms): void {
    snr_guild_message(0);
    snr_panel_open(Panel.building);
    text_puts(G.str_head_trader);
    const seller = nearest_seller(u8(about), ways_to_ports());
    if (seller) {
        with_region_of(seller.port, (region) => text_print_ours("job_goods_from", region));
    }
    text_print_ours("job_payment", s32(payment + advance));
    if (ui_yes_no() === 0) {
        says_and_waits(56);
        end_job(Ended.turned_down);
        return;
    }
    says_and_waits(58);
    get_gold(advance);
    job.set({ deadline: day_in_months(u16(job.months)) });
    g.snr_shared.subsection = 1;
    journal_job_agreed(job.chapter, 1);
}

/** The job has come to nothing: the head trader wants his advance back, if need be from the bank. A job from before the port kept the advance has the original's terms: only who gives up pays it back. */
function wants_advance_back({ advance }: JobTerms, is_late: boolean): void {
    if (advance === undefined) {
        if (!is_late) {
            snr_gold_sub(Var.advance);
        }
        return;
    }
    pays_somebody(Speaker.head_trader, advance, { purse: "job_advance_back", account: "job_advance_from_account", loan: "job_advance_as_loan" });
}

/** "Are you going to give up?", and what that costs: the advance, if the hero would have to give it back. */
function asks_about_giving_up(days: s16, { advance = 0 }: JobTerms): boolean {
    somebody_says(Speaker.head_trader, () => {
        script_text(by_days(days, [65, 67, 69]));
        if (advance > 0) {
            text_print_ours("job_advance_at_stake", advance);
        }
    });
    return ui_yes_no() !== 0;
}

/** The hero brings all or a part of the goods, or nothing, or too late. */
function head_trader_waits(terms: JobTerms): void {
    const days = days_left(), missing = u16(job.amount);
    if (days < 0) {
        says_and_waits(76);
        keep_fame(8);
        wants_advance_back(terms, true);
        end_job(Ended.failed);
        return;
    }
    const brought = hand_over_goods();
    job.set({ goods_name: g.goods_names(job.subject), days_left: u16(days) });
    if (brought === missing) {
        says_and_waits(60);
        pay_for_job(terms);
        end_job(Ended.done);
    } else if (brought > 0) {
        says_and_waits(by_days(days, [70, 72, 74]));
    } else {
        says_and_waits(62);
        if (asks_about_giving_up(days, terms)) {
            keep_fame(9);
            wants_advance_back(terms, false);
            end_job(Ended.turned_down);
        }
    }
}

// ------------------------------------------------------------ letters
/** The Guild of the target gets the letter and pays: too late half of the gold, and no trade fame for it. */
function letter_arrives(terms: JobTerms): void {
    const { name } = port_ptr(terms.port);
    job.set({ sender: name });
    if (days_left() < 0) {
        guild_says(() => text_print_ours("letter_late", name));
        ui_wait_key_caret();
        get_gold(ldiv(terms.payment, 2));
        end_job(Ended.late);
    } else {
        says_and_waits(92);
        says_and_waits(78);
        pay_for_job(terms);
        end_job(Ended.done);
    }
    draw_offers();
}

/** Job Assignment while the hero has such a letter, in any Guild: he can give up. In the original only the Guild that gave it to him asks. */
export function guild_asks_about_letter(): void {
    snr_match_shared_route(g.cur_port, Building.guild); // for the script's texts
    const days = days_left(), is_late = days < 0, { name } = port_ptr(u8(job.target));
    if (is_late) {
        guild_says(() => text_print_ours("letter_overdue", name));
    } else {
        job.set({ days_left: u16(days), addressee: name });
        says_and_waits(82);
        says(by_days(days, [84, 86, 88]));
    }
    const gives_up = ui_yes_no() !== 0;
    snr_panels_close_all();
    if (gives_up) {
        keep_fame(is_late ? 8 : 9);
        end_job(is_late ? Ended.failed : Ended.turned_down);
        draw_offers();
    }
}

/** Job Assignment while the hero has such a job, in any Guild. False: goods to buy, about which only the head trader talks. */
export function guild_asks_about({ kind }: JobTerms): boolean {
    switch (kind) {
        case Job.transport:
            guild_asks_about_transport();
            return true;
        case Job.letter:
            guild_asks_about_letter();
            return true;
        case Job.pirates:
            guild_asks_about_pirate();
            return true;
        case Job.debt:
            guild_asks_about_debt();
            return true;
        default:
            return false;
    }
}

/**
 * Does the hero who has such a job stand at the door of a building where somebody waits for him: for a letter the Guild of its target, for goods the head trader, first that of the port where he takes
 * them on board and then that of their target, a month after the deadline any, for a debt any bank, for a pirate who has lost his fleet any Guild?
 */
export function is_waited_for({ kind, port, about }: JobTerms, building: u8): boolean {
    switch (kind) {
        case Job.debt:
            return building === Building.bank;
        case Job.pirates:
            return building === Building.guild && is_pirate_beaten();
        case Job.letter:
            return building === Building.guild && g.cur_port === about;
        case Job.transport:
            return building === Building.market && (is_transport_written_off() || g.cur_port === (are_loaded() ? about : port));
        default:
            return building === Building.market && g.cur_port === port;
    }
}

/**
 * What they tell him there. Whatever is said, he goes in afterwards; the script sends him out again, but this can be the port where he has taken the job, and for months he couldn't trade there.
 * snr_match_shared_route has been called, for the script's texts.
 */
export function tell_of_own_job(terms: JobTerms): void {
    if (terms.kind === Job.debt) {
        bank_hears_of_debt();
    } else if (terms.kind === Job.transport) {
        market_hears_of_transport();
    } else if (terms.kind === Job.pirates) {
        guild_hears_of_pirate();
    } else if (terms.kind === Job.letter) {
        letter_arrives(terms);
    } else if (g.snr_shared.subsection === 0) {
        head_trader_offers(terms);
    } else {
        head_trader_waits(terms);
    }
    snr_panels_close_all();
    g.snr_shared.set_vars(STORY_HERE, 1);
}

/** The time goes on, in the street or at sea: jobs for which nobody waits any longer end by themselves. */
export function job_runs_out(): void {
    debt_runs_out();
    pirate_hunt_runs_out();
}
