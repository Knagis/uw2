// Transport Goods as the Guild's own job (option `guild_jobs`; decomp repo, docs/port/guild_transport.md): the offer in the Guild, the head trader of the same port who loads the goods, the
// one of the other port who pays for them, and what the hero owes if some are missing. In the original (SNR0 section 1) he has to fetch the goods in another port and the payment there, too, and nobody
// asks about goods that he has sold. Its texts are used where they fit. Any goods of the same kind will do, wherever they come from. More than a month after the deadline nobody waits for them any more, and
// any head trader makes the hero buy them.
import { g } from "../../gen/globals.ts";
import type { GoodsId } from "../../gen/ids.ts";
import { uint_max, uint_min } from "../../kl/math.ts";
import { type s16, s32, u16, u8 } from "../../x86/int.ts";
import { lmul } from "../../x86/longmath.ts";
import { Ended, journal_job_agreed } from "../core/job_journal.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { port_ptr, region_prices_ptr } from "../core/tables.ts";
import { load_goods } from "../story/effects.ts";
import { snr_panels_close_all } from "../story/panels.ts";
import { set_story_flag } from "../story/script.ts";
import { snr_match_shared_route } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { day_in_months, Job, job } from "./job.ts";
import { down_to_ten, LEAST_PIECES } from "./job_offers.ts";
import {
    asks, by_days, days_left, draw_offers, end_job, get_gold, guild_says, hand_over_goods, is_given_up_on, keep_fame, MOST_IN_SCRIPT, pay_for_job, pays_somebody, says_and_waits, script_text, somebody_says,
    Speaker,
} from "./job_steps.ts";
import { type JobTerms, job_terms, type TransportKept } from "./job_terms.ts";
import { price_paid_in } from "./market_prices.ts";
import { is_known, text_put_position_of } from "./sellers.ts";
import { goods_on_board, room_for_goods } from "./ships.ts";
import { Building } from "./town.ts";
import { fame_for_lots, payment_for_fewer, share_of, type Transport } from "./transport_offers.ts";

type TransportJob = JobTerms & { readonly transport: TransportKept };
/** The terms of the job that the hero has now, if it is such a transport. */
function transport_now(): TransportJob | undefined {
    const { now } = job_terms;
    return now?.transport && { ...now, transport: now.transport };
}

/** The goods are on board, and the time runs; else the head trader of the first port is still waiting. */
export const are_loaded = (): boolean => g.snr_shared.subsection === 1;
/** The script's flag for goods that have arrived. */
const HAS_DELIVERED = 0;

/** "" or "s", for "%d lot%s". */
export const ending = (count: u16): u16 => g.plural_endings(count === 1 ? 1 : 0);
/** What the lots that are missing in the other port cost, if the hero brings no more. */
const price_of = (missing: u16, { transport }: TransportJob): s32 => lmul(missing, transport.price);

// ------------------------------------------------------------ the offer in the Guild
/** "I need you to transport some goods from the port of Lisbon to London. Will you take on this job?" */
export function offer_transport({ target, goods, price, lots, level, months, payment, fame }: Transport): void {
    const port = g.cur_port, { name } = port_ptr(target);
    job.set({ port, target, addressee: port_ptr(port).name, sender: name });
    let agrees: boolean;
    if (is_known(target)) {
        agrees = asks(0);
    } else {
        guild_says(() => {
            text_print_ours("transport_to_around", name);
            text_put_position_of(target);
            text_print_ours("transport_question");
        });
        agrees = ui_yes_no() !== 0;
    }
    job.set({ kind: agrees ? Job.transport : 0, subject: goods, amount: lots, months, payment: u16(Math.min(payment, MOST_IN_SCRIPT)), fame, goods_name: g.goods_names(goods) });
    if (agrees) {
        job_terms.agree({ kind: Job.transport, port, about: target, payment, transport: { goods, lots, price, level } });
    }
    snr_panels_close_all();
}

// ------------------------------------------------------------ the head traders
/** What this Market pays for these goods today. */
export const paid_here = (goods: GoodsId): u16 => u16(price_paid_in(g.cur_port_economy, region_prices_ptr(g.cur_port_economy.price_zone), goods));

/**
 * He has the goods, but no more than the ships have room for: with too little room the hero may come again. The time runs from now on. A missing lot costs at least what this Market pays for it today,
 * else it could pay to sell them here and to give up.
 */
function head_trader_loads(terms: TransportJob): void {
    const { transport, payment: most } = terms, { goods, lots: wanted, level } = transport, price = uint_max(transport.price, paid_here(goods));
    const lots = uint_min(wanted, u16(down_to_ten(s32(room_for_goods(goods)))));
    if (lots < LEAST_PIECES) {
        says_and_waits(12);
        return;
    }
    const payment = lots < wanted ? payment_for_fewer(most, lots, wanted) : most, fame = lots < wanted && level ? uint_min(job.fame, fame_for_lots(level, lots)) : job.fame;
    job.set({ amount: lots, goods_name: g.goods_names(goods), sender: port_ptr(u8(terms.about)).name });
    says_and_waits(job.months > 1 ? 16 : 14);
    if (lots < wanted) {
        somebody_says(Speaker.head_trader, () => text_print_ours("transport_more", wanted));
        ui_wait_key_caret();
    }
    somebody_says(Speaker.head_trader, () => text_print_ours("transport_payment", payment, price));
    if (ui_yes_no() === 0) {
        says_and_waits(20);
        end_job(Ended.turned_down);
        return;
    }
    says_and_waits(22);
    load_goods(goods, lots);
    job.set({ deadline: day_in_months(u16(job.months)), payment: u16(Math.min(payment, MOST_IN_SCRIPT)), fame });
    set_story_flag(HAS_DELIVERED, false);
    job_terms.agree({ ...terms, payment, transport: { ...transport, lots, price } });
    g.snr_shared.subsection = 1;
    journal_job_agreed(job.chapter, 1);
}

/** The hero pays for missing lots. `is_told`: he knows already how much it is. */
function charge(speaker: u16, gold: s32, missing: u16, is_told = false): void {
    if (!is_told) {
        somebody_says(speaker, () => text_print_ours("transport_charge", gold, missing, ending(missing)));
        ui_wait_key_caret();
    }
    pays_somebody(speaker, gold, { account: "transport_from_account", loan: "transport_as_loan" });
}

/** The payment for what he has brought, less the price of what is missing: if the hero agrees the job is over, without any fame. Else he can still bring the rest. */
function settle(terms: TransportJob): void {
    const { payment, transport: { lots } } = terms, missing = u16(job.amount), delivered = u16(lots - missing);
    const cost = price_of(missing, terms), rest = s32(share_of(payment, delivered, lots) - cost);
    somebody_says(Speaker.head_trader, () => {
        if (rest < 0) {
            text_print_ours("transport_settle_costs", s32(-rest), missing, ending(missing));
        } else {
            text_print_ours("transport_settle", cost, missing, ending(missing), rest);
        }
    });
    if (ui_yes_no() === 0) {
        return;
    }
    if (rest < 0) {
        charge(Speaker.head_trader, s32(-rest), missing, true);
    } else {
        says_and_waits(24);
        get_gold(rest);
    }
    end_job(delivered > 0 ? Ended.done : Ended.turned_down);
}

/** The hero brings all, or a part, or nothing, or too late. */
function head_trader_gets(terms: TransportJob): void {
    const days = days_left(), brought = hand_over_goods(), missing = u16(job.amount);
    if (days < 0) {
        says_and_waits(52);
        if (brought > 0) {
            somebody_says(Speaker.head_trader, () => text_print_ours("transport_late"));
            ui_wait_key_caret();
        }
        if (missing > 0) {
            charge(Speaker.head_trader, price_of(missing, terms), missing);
        }
        keep_fame(8);
        end_job(Ended.failed);
        return;
    }
    if (missing === 0) {
        says_and_waits(24);
        pay_for_job(terms);
        end_job(Ended.done);
        return;
    }
    job.set({ days_left: u16(days), goods_name: g.goods_names(job.subject) });
    says_and_waits(brought > 0 ? by_days(days, [46, 48, 50]) : 38);
    settle(terms);
}

/** Nobody waits for the goods any longer: the hero has to buy all that never arrived, and keeps what he has of them on board. */
function head_trader_sells(terms: TransportJob): void {
    const missing = u16(job.amount), cost = price_of(missing, terms);
    somebody_says(Speaker.head_trader, () => text_print_ours("transport_yours_now", port_ptr(u8(terms.about)).name, cost, missing, ending(missing)));
    ui_wait_key_caret();
    charge(Speaker.head_trader, cost, missing, true);
    keep_fame(8);
    end_job(Ended.failed);
}

/** Are the goods on board, and more than a month late? Then the head trader of any port settles it. */
export const is_transport_written_off = (): boolean => are_loaded() && is_given_up_on();

/** The hero comes into the Market where the goods are waiting, or into the one where they are expected; or into any, when they are far too late. */
export function market_hears_of_transport(): void {
    const now = transport_now();
    if (now) {
        (is_transport_written_off() ? head_trader_sells : are_loaded() ? head_trader_gets : head_trader_loads)(now);
    }
}

// ------------------------------------------------------------ the end without a payment
/** "If you give up now, you have to pay 7400 gold for 148 missing lots. Are you giving up?", in time after how much of it is left. */
function names_the_price(days: s16, gold: s32, missing: u16): void {
    if (days > 0) {
        text_print_ours("transport_days", days, ending(u16(days)));
    } else if (days === 0) {
        text_print_ours("transport_last_day");
    }
    text_print_ours("transport_at_stake", gold, missing, ending(missing));
}

/** The Guild asks how it is going, and whether the hero gives up; then it takes back what is on board, and he pays for the rest. */
function asks_about_goods(terms: TransportJob): void {
    const days = days_left(), is_late = days < 0, { name } = port_ptr(u8(terms.about));
    const missing = u16(Math.max(0, job.amount - goods_on_board(u8(job.subject)))), cost = price_of(missing, terms);
    if (is_late) {
        guild_says(() => {
            text_print_ours("transport_overdue", name);
            if (missing === 0) {
                text_print_ours("transport_give_up");
            }
        });
    } else {
        job.set({ sender: name, goods_name: g.goods_names(job.subject), days_left: u16(days) });
        guild_says(() => script_text(27));
    }
    if (missing > 0) {
        ui_wait_key_caret();
        guild_says(() => names_the_price(days, cost, missing));
    } else if (!is_late) {
        ui_wait_key_caret();
        guild_says(() => script_text(by_days(days, [29, 31, 33])));
    }
    if (ui_yes_no() === 0) {
        return;
    }
    if (hand_over_goods() > 0) {
        guild_says(() => text_print_ours("transport_taken_back"));
        ui_wait_key_caret();
    }
    if (missing > 0) {
        charge(Speaker.guild, cost, missing, true);
    }
    keep_fame(is_late ? 8 : 9);
    end_job(is_late ? Ended.failed : Ended.turned_down);
}

/** Job Assignment in any Guild while the hero has such a job: he can give up. Before the goods are on board that costs nothing. Then the Guild has other jobs for him. */
export function guild_asks_about_transport(): void {
    const now = transport_now();
    if (!now) {
        return;
    }
    snr_match_shared_route(g.cur_port, Building.guild); // for the script's texts
    if (are_loaded()) {
        asks_about_goods(now);
    } else {
        guild_says(() => text_print_ours("transport_not_loaded", port_ptr(now.port).name));
        if (ui_yes_no() !== 0) {
            end_job(Ended.turned_down);
        }
    }
    snr_panels_close_all();
    if (job.chapter === 0) {
        draw_offers();
    }
}
