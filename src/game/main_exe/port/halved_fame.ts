// Option `halved_fame` (decomp repo, docs/port/halved_fame.md): at 30 places the stories' scripts halve all three kinds of the hero's fame. Here is what the option changes there: the
// adventure fame stays, and the player is asked before half of the others goes.
import { G, g } from "../../gen/globals.ts";
import type { NobleId } from "../../gen/ids.ts";
import type { Fame, Noble } from "../../gen/types.ts";
import { ds } from "../../machine/mem.ts";
import { type u16, udiv16 } from "../../x86/int.ts";
import { type OurText, text_print_ours } from "../core/our_texts.ts";
import { fame_ptr, noble_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { is_own_story_on } from "../story/stories.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { FIRST_MISSION, MissionPart } from "./job.ts";
import { gives_up_goods, is_about_transport } from "./lost_goods.ts";
import { first_mate_warns } from "./questions.ts";
import { CONTRACT } from "./residence.ts";
import { is_refusal_free } from "./royal_missions.ts";

/** Nobody asks about less than this. */
const WORTH_A_QUESTION = 1000;
/** Has he so much fame, of one of the kinds that he would lose, that he is asked first? */
export const is_worth_a_question = (...kinds: readonly u16[]): boolean => kinds.some((fame) => fame >= WORTH_A_QUESTION);

const half = (fame: u16): u16 => udiv16(fame, 2);
/** What the script does when the hero turns his ruler down, for the port's own missions; the adventure fame stays there in any case. */
export function halve_fame(): void {
    const fame = fame_ptr(g.hero_id);
    fame.trade = half(fame.trade);
    fame.piracy = half(fame.piracy);
}
/** "... trade 4500 to 2250, piracy 300 to 150. Do you accept that?", without a kind that he hasn't got. */
function print_losses({ trade, piracy }: Fame): void {
    if (trade === 0) {
        text_print_ours("half_of_piracy", piracy, half(piracy));
    } else if (piracy === 0) {
        text_print_ours("half_of_trade", trade, half(trade));
    } else {
        text_print_ours("half_of_both", trade, half(trade), piracy, half(piracy));
    }
}

/** The first mate says what it would cost, and asks. True: YES, or it isn't worth a question. */
function accepts_loss(why: OurText): boolean {
    const fame = fame_ptr(g.hero_id);
    return !is_worth_a_question(fame.trade, fame.piracy) || first_mate_warns(() => {
        text_print_ours(why);
        print_losses(fame);
    });
}

// ------------------------------------------------------------ the ruler's missions
/** Does this answer cost the hero half of his fame? The question is that of the story that is running: whether he takes the ruler's mission, or whether he gives it up. */
function turns_ruler_down(yes: boolean): boolean {
    return g.snr_vars_ptr === G.snr_shared_vars && g.snr_section >= FIRST_MISSION && (g.snr_subsection === MissionPart.offer ? !yes : g.snr_subsection === MissionPart.goes_on && yes);
}

/**
 * YES or NO to a question of a story. Options `halved_fame`, `royal_missions`: a mission that is refused or given up needs a second YES, if it costs something. Without it the ruler asks again whether the
 * hero takes the mission, and one that he has goes on. Option `transport_given_up`: who gives up a transport has to agree to its price.
 */
export function story_yes_no(): boolean {
    const { text_left, text_right, text_x, text_y } = g;
    for (;;) {
        const yes = ui_yes_no() !== 0;
        if (yes && is_about_transport()) {
            return gives_up_goods();
        }
        if (!(opt.halved_fame || opt.royal_missions) || !turns_ruler_down(yes) || (!yes && is_refusal_free()) || accepts_loss(yes ? "half_if_given_up" : "half_if_refused")) {
            return yes;
        }
        [g.text_left, g.text_right, g.text_x, g.text_y] = [text_left, text_right, text_x, text_y]; // the ruler's question is still there
        if (yes) {
            return false;
        }
    }
}

const ADVENTURE = 4; // fame_t.adventure
/** Option `halved_fame`, and `royal_missions` for the ruler's missions: would a script that writes this number to this address take adventure fame from the hero? None does it but to halve it. */
export const takes_adventure_fame = (at: u16, fame: u16): boolean =>
    (opt.halved_fame || (opt.royal_missions && g.snr_vars_ptr === G.snr_shared_vars)) && at === fame_ptr(g.hero_id).p + ADVENTURE && fame < ds.rd16(at);

/** The hero wants to sell a collector the very discovery that his ruler is waiting for. The first mate says what it costs, whatever that is, and asks. */
export function sells_what_ruler_wants(): boolean {
    const fame = fame_ptr(g.hero_id);
    return first_mate_warns(() => {
        if (fame.trade === 0 && fame.piracy === 0) {
            text_print_ours("wanted_sold_no_fame");
        } else {
            text_print_ours("wanted_sold");
            print_losses(fame);
        }
    });
}

// ------------------------------------------------------------ contracts
interface Patron {
    readonly noble: NobleId;
    /** What the first mate says about a contract with somebody else. */
    readonly warning: OurText;
    /** The last part of the hero's story in which this person sees at the door whether they still have a contract. The first is the one after it was signed. */
    readonly until: { readonly section: number; readonly part: number };
}
/** Heroes whose story punishes a contract with somebody else: Ernst's with Mercator, and Pietro's with the Duchess Franco. The game's list of collectors has only her butler, Marco, who receives everybody. */
const PATRONS: Readonly<Record<number, Patron>> = {
    3: { noble: 9, warning: "half_if_ernst_signs", until: { section: 4, part: 4 } },
    4: { noble: 0, warning: "half_if_pietro_signs", until: { section: 3, part: 2 } },
};

/** The patron with whom the hero has a contract that he would break by one with this person, as long as his story minds it. */
function betrayed_by(person: Noble): Patron | undefined {
    const patron = PATRONS[g.hero_id];
    if (!patron || !is_own_story_on()) {
        return undefined;
    }
    const { section, subsection } = g.snr_hero, { until } = patron, noble = noble_ptr(patron.noble);
    const minds = section < until.section || (section === until.section && subsection <= until.part);
    return minds && noble.kind === person.kind && noble.p !== person.p && (noble.contract & CONTRACT) !== 0 ? patron : undefined;
}

/** The hero has agreed to a contract with this person. Option `halved_fame`: if his story takes half of his fame for it, he is asked once more. False: he doesn't sign. */
export function still_signs(person: Noble): boolean {
    const patron = opt.halved_fame ? betrayed_by(person) : undefined;
    return !patron || accepts_loss(patron.warning);
}
