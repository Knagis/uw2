// What all jobs of the port's own have in common (option `guild_jobs`; decomp repo, docs/port/guild_goods.md): how somebody in a building talks about them, how much time is left, gold and fame, and
// the end. Used by job_talks.ts, debts.ts and transports.ts.
import { g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { mul16, s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { crew_say_first_mate_first } from "../core/crew.ts";
import { Ended, journal_job_over } from "../core/job_journal.ts";
import { type OurText, text_print_ours } from "../core/our_texts.ts";
import { fame_ptr } from "../core/tables.ts";
import { unload_goods } from "../story/effects.ts";
import { snr_guild_message_4 } from "../story/guild_messages.ts";
import { Panel, snr_panel_open, snr_print_message_paged } from "../story/panels.ts";
import { snr_match_shared_route, snr_run_shared } from "../story/stories.ts";
import { snr_load_mes_expanded } from "../story/texts.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ui_window_close } from "../ui/window.ts";
import { bank_balance, most_debt, set_bank_balance } from "./bank.ts";
import { MOST_FAME } from "./collector.ts";
import { receive_gold, take_gold } from "./gold.ts";
import { day_in_months, job } from "./job.ts";
import { type JobTerms, job_terms } from "./job_terms.ts";
import { goods_on_board } from "./ships.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import { Building } from "./town.ts";

// ------------------------------------------------------------ talking
/** Texts of the script that say who speaks: "Old Guild Worker", "Head Trader", "Banker". */
export const Speaker = { guild: 4, head_trader: 56, bank: 110 } as const;

/** Writes a text of the script into the panel that is open. */
export function script_text(text: u16): void {
    snr_load_mes_expanded(text);
    snr_print_message_paged();
}
/** Whoever serves the hero here says what `write` writes. */
export function somebody_says(speaker: u16, write: () => void): void {
    snr_panel_open(Panel.building);
    script_text(speaker);
    write();
}
export const guild_says = (write: () => void): void => somebody_says(Speaker.guild, write);
/** The same with a text of the script. Its number is that of the text before it: who is speaking. */
export const says = (speaker: u16): void => somebody_says(speaker, () => script_text(u16(speaker + 1)));
export function says_and_waits(speaker: u16): void {
    says(speaker);
    ui_wait_key_caret();
}
/** YES? */
export const asks = (speaker: u16): boolean => {
    says(speaker);
    return ui_yes_no() !== 0;
};

// ------------------------------------------------------------ the time that is left
/** Below 0 when it is too late; 0 is the last day. */
export const days_left = (): s16 => s16(job.deadline - day_in_months(0));
/** Texts about the time that is left, by its days: none, one, more. */
export const by_days = (days: s16, texts: readonly [u16, u16, u16]): u16 => texts[days > 1 ? 2 : days === 1 ? 1 : 0];

// ------------------------------------------------------------ gold, fame, and the end
/** The variables of the script have 16 bits, and it takes gold for a number with a sign: more than this the DOS game wouldn't pay, but take from the hero. */
export const MOST_IN_SCRIPT = 32_767;

type FameKind = "trade" | "piracy" | "adventure";
/** So many tenths of his fame, rounded as the script does it. */
export const tenths_of = (fame: u16, tenths: u16): u16 => u16(mul16(udiv16(mul16(udiv16(fame, 10), tenths), 10), 10));
/** The hero keeps so many tenths of his fame of these kinds. */
export function keep_fame(tenths: u16, kinds: readonly FameKind[] = ["trade"]): void {
    const fame = fame_ptr(g.hero_id);
    for (const kind of kinds) {
        fame[kind] = tenths_of(fame[kind], tenths);
    }
}
export function earn_fame(kind: FameKind, points: u16): void {
    const fame = fame_ptr(g.hero_id);
    fame[kind] = uint_min(u16(fame[kind] + points), MOST_FAME);
}
/** The hero gets gold in a building. */
export function get_gold(gold: s32): void {
    receive_gold(gold);
    ui_refresh_panels();
}

/**
 * The hero has to pay so much: what he doesn't carry comes from his account at the bank, and what isn't there becomes a loan, up to the most that he can owe. Returns where the last of it came
 * from.
 */
export function pay_from_all(gold: s32): "purse" | "account" | "loan" {
    const carried = s32(Math.min(gold, s32(g.gold)));
    take_gold(carried);
    set_bank_balance(s32(Math.max(-most_debt(), bank_balance() - (gold - carried))));
    return carried === gold ? "purse" : bank_balance() < 0 ? "loan" : "account";
}
/** The same in a building, where somebody says how, with one of these texts: about so much gold, or for a loan about what the hero owes the bank in all now. Nothing if there is no text for it. */
export function pays_somebody(speaker: u16, gold: s32, texts: Partial<Readonly<Record<ReturnType<typeof pay_from_all>, OurText>>>): void {
    const from = pay_from_all(gold), text = texts[from];
    ui_refresh_panels();
    if (text) {
        somebody_says(speaker, () => text_print_ours(text, from === "loan" ? s32(-bank_balance()) : gold));
        ui_wait_key_caret();
    }
}

/** The job is done: the hero's gold, and trade fame for it. */
export function pay_for_job({ payment }: JobTerms): void {
    get_gold(payment);
    earn_fame("trade", job.fame);
}

/** The hero hands over the job's goods, as many as he has on board and as are still missing. Returns how many; job.amount says how many are missing now. */
export function hand_over_goods(): u16 {
    const goods = u8(job.subject), missing = u16(job.amount), brought = uint_min(u16(goods_on_board(goods)), missing);
    unload_goods(goods, brought);
    job.set({ amount: u16(missing - brought) });
    return brought;
}

/** What the script does at the end of a job (operation F1, snr_run_shared). */
export function end_job(ended: Ended): void {
    const kind = job.chapter;
    job_terms.forget();
    g.snr_shared.section = 0;
    g.snr_shared.subsection = 0;
    for (let i = 0; i < 4; i++) {
        g.set_snr_shared_flags(i, 0);
    }
    gameEvent?.({ kind: "jobEnded", job: kind });
    journal_job_over(kind, ended);
}

/** The ruler is content with a mission: "From this day forth, you shall be known as Baron Franco." */
export function ruler_gives_title(): void {
    const fame = fame_ptr(g.hero_id);
    fame.title = u8(fame.title + 1);
    snr_guild_message_4();
    end_job(Ended.done);
}

// ------------------------------------------------------------ a month after the deadline
const MONTH = 30;
const BAD_WEATHER = 0x0F; // g.weather

/** Can a mate speak now, in the street or at sea in ordinary weather? */
export const is_quiet = (): boolean => g.cur_port !== ID_NONE || (g.weather & BAD_WEATHER) === 0;
/** A month after the deadline a job ends by itself. */
export const is_given_up_on = (): boolean => days_left() < -MONTH;

/** A mate says something in the street or at sea, where nobody has asked him. */
export function mate_tells(name: OurText, ...args: number[]): void {
    const { text_left, text_right } = g;
    mouse_hide();
    crew_say_first_mate_first();
    text_print_ours(name, ...args);
    ui_wait_key_caret();
    ui_window_close();
    mouse_show();
    [g.text_left, g.text_right] = [text_left, text_right];
}

// ------------------------------------------------------------ the next jobs
/** The Guild has three jobs for today, as if the hero had just come in without one. */
export function draw_offers(): void {
    if (snr_match_shared_route(g.cur_port, Building.guild) !== 0) {
        snr_run_shared();
    }
}
