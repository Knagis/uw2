// How a ruler offers a mission of the port's own (option `royal_missions`; decomp repo, docs/port/royal_missions.md), and how he asks whether the hero gives it up. The missions themselves are in
// royal_talks.ts and royal_errands.ts.
import { g } from "../../gen/globals.ts";
import { u16, u8 } from "../../x86/int.ts";
import { Ended, journal_job_agreed } from "../core/job_journal.ts";
import { type OurText, text_print_ours } from "../core/our_texts.ts";
import { fame_ptr, nation_ptr } from "../core/tables.ts";
import { ruler_panel } from "../story/guild_messages.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { halve_fame, story_yes_no } from "./halved_fame.ts";
import { Job, job, MissionPart } from "./job.ts";
import { end_job, script_text } from "./job_steps.ts";
import { recent_jobs } from "./recent_jobs.ts";
import { overlooks_refusal } from "./royal_missions.ts";
import { royal, type RoyalTerms } from "./royal_terms.ts";

// ------------------------------------------------------------ talking
/** Writes a text of the script. */
export function says(text: u16): void {
    ruler_panel();
    script_text(text);
}
export function says_and_waits(text: u16): void {
    says(text);
    ui_wait_key_caret();
}
export function says_ours(name: OurText, ...args: number[]): void {
    ruler_panel();
    text_print_ours(name, ...args);
}

/** The script's texts for a kind of mission: "Hello there" and the one after it, "What? You refuse to do my bidding?!", what the hero gets for it (after it the one for somebody with a title), and "Go. Leave this place." */
export interface Texts {
    readonly greeting: u16;
    readonly refused: u16;
    readonly reward: u16;
    readonly given_up: u16;
}

const YES = 1; // bit of story flags 0 to 7: the answer to the ruler's offer

/** What the next one shouldn't be about. Discoveries and treasures come only once, unless the hero gives up. */
function remember(terms: RoyalTerms): void {
    if (terms.kind !== Job.discoveries) {
        recent_jobs.add({ kind: terms.kind, about: terms.kind === Job.royal_trade ? terms.about : terms.kind === Job.fleet ? terms.captain : nation_ptr(terms.about).capital_port });
    }
}

/** The ruler wants something, and `asks` for it. If the hero agrees, the mission goes on with these terms; if not, it's over, and the function returns false. */
export function offer({ greeting, refused, reward }: Texts, asks: () => void, terms?: RoyalTerms): boolean {
    says_and_waits(greeting);
    says_and_waits(u16(greeting + 1));
    asks();
    if (terms) {
        remember(terms); // also after a NO
    }
    if (!story_yes_no()) {
        if (!overlooks_refusal()) {
            says_and_waits(refused);
            halve_fame();
        }
        end_job(Ended.turned_down);
        return false;
    }
    says_and_waits(fame_ptr(g.hero_id).title === 0 ? reward : u16(reward + 1));
    g.set_snr_shared_flags(0, u8(g.snr_shared_flags(0) | YES));
    g.snr_shared.subsection = MissionPart.goes_on;
    if (terms) {
        royal.agree(terms);
    }
    journal_job_agreed(job.chapter, MissionPart.goes_on);
    return true;
}

/** The hero has brought nothing. `asks`: does he want to give up? True: he does. */
export function may_give_up({ given_up }: Texts, asks: () => void): boolean {
    asks();
    const gives_up = story_yes_no();
    if (gives_up) {
        says_and_waits(given_up);
        halve_fame();
        end_job(Ended.turned_down);
    }
    return gives_up;
}
