// Option `transport_given_up`: who doesn't bring the goods of the original's Transport Goods (SNR0 section 1) has to pay for them, as with the option `guild_jobs` (transports.ts), whose own jobs never come here.
// In the original he keeps what he has on board, or what he got for it, when he gives the job up or is too late.
import { G, g } from "../../gen/globals.ts";
import type { PortId } from "../../gen/ids.ts";
import { uint_max } from "../../kl/math.ts";
import { type s32, u16, u8 } from "../../x86/int.ts";
import { lmul } from "../../x86/longmath.ts";
import { Ended } from "../core/job_journal.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { snr_panels_close_all } from "../story/panels.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { Job, job } from "./job.ts";
import { pays_somebody, somebody_says, Speaker } from "./job_steps.ts";
import { price_of_lost_lot } from "./transport_offers.ts";
import { ending, paid_here } from "./transports.ts";

/** The part of the script after the goods have been loaded. */
const ON_THE_WAY = 1;

/** How many lots are missing, and what they cost: as much as one can get for them in one of the two ports, usually or today. */
function what_is_missing(): { readonly lots: u16; readonly gold: s32 } {
    const goods = u8(job.subject), from: PortId = u8(job.port), to: PortId = u8(job.target), lots = u16(job.amount);
    return { lots, gold: lmul(lots, uint_max(price_of_lost_lot(goods, from, to), paid_here(goods))) };
}

/** The story that is running has asked whether the hero gives up the transport. */
export const is_about_transport = (): boolean =>
    opt.transport_given_up && g.snr_vars_ptr === G.snr_shared_vars && g.snr_section === Job.transport && g.snr_subsection === ON_THE_WAY;

/** He has said YES: "If you give up now, you have to pay 7400 gold for 148 missing lots. Are you giving up?" */
export function gives_up_goods(): boolean {
    const { lots, gold } = what_is_missing();
    somebody_says(Speaker.head_trader, () => text_print_ours("transport_at_stake", gold, lots, ending(lots)));
    return ui_yes_no() !== 0;
}

/** The script has ended the job of this chapter in this part. If the goods haven't arrived, he pays for them now; when he is too late, he hears here how much. */
export function pays_for_lost_goods(chapter: u8, part: u8, ended: Ended | undefined): void {
    if (!opt.transport_given_up || chapter !== Job.transport || part !== ON_THE_WAY || ended === undefined || ended === Ended.done) {
        return;
    }
    const { lots, gold } = what_is_missing();
    if (ended === Ended.failed) {
        somebody_says(Speaker.head_trader, () => text_print_ours("transport_yours_now", port_ptr(u8(job.target)).name, gold, lots, ending(lots)));
        ui_wait_key_caret();
    }
    pays_somebody(Speaker.head_trader, gold, { account: "transport_from_account", loan: "transport_as_loan" });
    snr_panels_close_all();
}
