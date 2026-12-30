// Texts that the port adds for its options, where the original has no message: our own, in the game's English. Each has a name, by which a screen reader and a later translation know
// it (TextSource "ours"), and a template as in MESSAGE.DAT: %s takes the address of a text, %d a number, %% is a percent sign (text_vprintf). How a date or a time is written is here
// too, so that another language can change that in one place.
import { str_len } from "../../kl/str.ts";
import { text_vprintf } from "../../kl/text/printf.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { noteText } from "../../machine/text_trace.ts";
import { u16, u8 } from "../../x86/int.ts";

export const OUR_TEXTS = {
    /** Option `figurehead_question`, said in the Shipyard: the figurehead that the ship has, and the one that the player has chosen. */
    figurehead_again: "This ship already has the %s. Buy the %s all the same?",
    /** Option `gift_ship_place`, said in Harbor > Moor > Commission: the port where the ship is, e.g. one from the hero's ruler. */
    moor_no_place: "There is no place left in your fleet. The ship that waits for you at the Shipyard of %s takes the last one.",
    /** Option `charted_share`, said by a cartographer: how much of the world the hero has charted, in percent. */
    charted: "You have now charted %d%% of the world.",
    /** Option `date_dmy`: a date in the journal, with day, month and year; as wide as the original's " 5/17/1522 ". */
    journal_date: "%02d.%02d.%4d ",
    /** Option `clock_24h`: hours from 0 to 23 and minutes, on the Pocket Watch. */
    clock: "%02d:%02d",
    /** The same in the panel left of a town, in the middle of the place of the original's " 8:00 A.M", which it covers. */
    panel_clock: "  %02d:%02d  ",
    /** Option `wheel_position`, under the wheel at sea: the latitude and the longitude, each as message 126 to 129 writes it ("33@N", "130@E"). */
    wheel_position: "%s %s",
    /** The same option, when the hero wants to equip an instrument and doesn't know how to use it: in place of message 148, "You cannot equip yourself with this item." */
    equip_needs_skill: "You must know Celestial Navigation yourself to equip this.",
    /** Option `market_purse`, in Market Rate after message 151, "The Price Index of Spice Items is 97%.": how much gold the Market still has for such goods. */
    market_purse_left: "I still have %ld gold pieces for them this month.",
    market_purse_none: "I have no gold left for them this month.",
    /** The same in Sell Goods, while the number pad is open and doesn't go up to all that the ship has: how much gold, and for which kind of goods ("Spice"). */
    market_purse_limit: "I only have %ld gold pieces left for %s Items this month.",
    /** Option `market_purse`, said in the Market when it can't pay for even one of the chosen goods. */
    market_purse_empty: "I have no gold left for that. Come back next month.",
    /** Options `bookkeeper_two_ports` and `market_purse`, in Log of Goods: the best port for these goods, the goods, and the second best port. The hero says it like message 848, a bookkeeper like 849. */
    advice_hero: "I remember %s will give you a good price for %s, and so will %s.",
    advice_bookkeeper: "As far as I remember, %s will pay you plenty for %s, and so will %s.",
    /** The best port again, when its Market hasn't gold enough for all that the ships carry. */
    advice_purse: "But %s only has gold for %d lots.",
    /** No Market that the hero knows has any gold left for these goods. */
    advice_none: "I don't know any port that would pay for %s now.",
    /**
     * Option `job_goods_hint`, said in the Market after the greeting while the hero has to bring goods: the goods, and the port that sells them. With `_around` the port's position follows, as message
     * 600 is followed by it; the last one takes a part of the world, one of `region_...`.
     */
    hint_here: "Looking for %s? You can buy some right here.",
    hint_port: "Looking for %s? You'll find some in %s.",
    hint_port_around: "Looking for %s? You'll find some in %s, around",
    hint_region: "Looking for %s? I've heard there is some in %s.",
    /** The parts of the world in which Markets have the same goods, messages 385 to 397, as they are in a sentence. */
    region_iberia: "Iberia",
    region_northern_europe: "Northern Europe",
    region_mediterranean: "the Mediterranean",
    region_north_africa: "North Africa",
    region_ottoman_empire: "the Ottoman Empire",
    region_west_africa: "West Africa",
    region_central_america: "Central America",
    region_south_america: "South America",
    region_east_africa: "East Africa",
    region_middle_east: "the Middle East",
    region_india: "India",
    region_southeast_asia: "Southeast Asia",
    region_far_east: "the Far East",
    /** Option `royal_missions`: more of them, for discoveries that are far away from any port or in none of those. */
    region_nile: "the lands of the Nile",
    region_southern_africa: "Southern Africa",
    region_north_america: "North America",
    region_australia: "Australia",
    region_pacific: "the Pacific",
    region_arctic: "the Arctic",
    /** Option `guild_jobs`, said by the head trader: where the goods come from ("the Far East"), and what the hero gets for them in all. */
    job_goods_from: "There is some in %s. ",
    job_payment: "Your payment would be %ld gold. Please, do it for me.",
    /** He asks whether the hero gives up, and this is what it would cost him. */
    job_advance_at_stake: " I would want my advance of %ld gold back.",
    /** The same, when the hero gives up or is too late: he gives the advance back from the gold he carries; or the rest of it comes from his account; or he owes the bank so much gold in all now. */
    job_advance_back: "I must ask you for my advance, then. That's %ld gold.",
    job_advance_from_account: "You don't have my advance of %ld gold? Then the bank will give me the rest from your account.",
    job_advance_as_loan: "The bank will lend you the rest of my advance. You owe it %ld gold now, at 10%% interest a month.",
    /**
     * Option `guild_jobs`, said in the Guild that has a letter: the port to which it goes, with its position if the hero hasn't seen it; then the time ("2 month" and "s") and the gold. In the Guild
     * of that port, when it was too late: the port from which it comes. In any Guild that he asks about jobs after the deadline: where it should go.
     */
    letter_to: "I have a letter here for the Guild in the port of %s.",
    letter_to_around: "I have a letter here for the Guild in the port of %s, around",
    letter_payment: "If it's there within %d %s%s, they will pay you %ld gold. Will you take it?",
    letter_late: "The letter from %s? You are late. I can only pay you half of what was promised.",
    letter_overdue: "Your letter for %s is overdue. They will only pay you half for it now. Do you want to give up?",
    /** Option `guild_jobs`, said in the Guild that has a debt to collect: the debtor's first and last name, gold ingots, a part of the world; after that debt_payment: the time ("2 month" and "s") and the gold. */
    debt_of: "%s %s owes the Marco Polo Bank %d gold ingots. I've heard he is in %s.",
    /** The same of somebody with a fleet: his names, gold ingots, a nation (but not for pirates) and a part of the world. */
    debt_of_merchant: "%s %s owes the bank %d gold ingots. He leads a merchant fleet of %s, last seen in %s.",
    debt_of_pirate: "%s %s owes the bank %d gold ingots. He leads a pirate fleet, last seen in %s.",
    debt_payment: "If you collect them within %d %s%s, any branch of the bank will pay you %ld gold. Will you do it?",
    /** The debtor says it before a duel. If he loses, he says message 612. */
    debt_sword: "So the bank has sent you? Then draw your sword! You won't get a single coin without a fight.",
    /** In any Guild or bank, when the deadline is over: the debtor's first and last name. The next one in any Guild when he has paid. */
    debt_overdue: "The deadline for %s %s's debt has passed. The bank will only pay you half now. Are you giving up?",
    debt_bring_it: "So you've got the money? Bring it to any branch of the bank, or half of your trade fame is gone.",
    /** The first mate at the door of a bank, when the hero has spent some of the debtor's money: his trade fame now and afterwards. YES and NO follow; after NO the bank doesn't hear of it. */
    debt_owning_up: "Commodore, some of the bank's money is gone. If we say so now, you will lose half of your trade fame: %u to %u. Do you accept that?",
    /** In the bank, when the hero has the debtor's money but doesn't carry all of it: so much came from his account. Or he hasn't got it any more: so much gold he owes the bank in all now. */
    debt_rest_from_account: "I have taken the missing %ld gold from your account.",
    debt_as_loan: "I was a fool to trust you. You owe us %ld gold now, at 10%% interest a month.",
    /** A mate says it, a month after the deadline: the debtor hasn't paid; or he has, and the bank has got its money from the hero. */
    debt_too_late: "Commodore, the Marco Polo Bank isn't waiting for %s %s's money any longer. We've lost the job.",
    debt_fetched: "Commodore, the Marco Polo Bank got tired of waiting for its money and has fetched it from us. The job is lost, and half of your trade fame.",
    /** Nobody will ever see the debtor again. */
    debt_written_off: "Commodore, they say the man who owes the Marco Polo Bank was lost at sea. The bank has written off his debt.",
    /** Option `guild_jobs`, said in the Guild that has goods for a port that the hero hasn't seen: its name, then its position, then the question. For the others the script has a text. */
    transport_to_around: "I've got goods here for the port of %s, around",
    transport_question: " Will you take them there?",
    /** The head trader who has them: how many lots there would be if the ships had more room. Then the gold, and what each missing lot costs. */
    transport_more: "I have %d lots, but there is no room for more on your ships.",
    transport_payment: "I would pay you %ld gold. Each lot that gets lost will cost you %d. You'll do it, won't you?",
    /**
     * The head trader of the other port, when some are missing: what he would take off, for how many lots ("2 missing lot" and "s"), and what is left of the payment; or how much the hero would owe him.
     * After the deadline, when the hero brings some.
     */
    transport_settle: "Shall we settle it now? I'd take off %ld gold for %d missing lot%s and pay you %ld.",
    transport_settle_costs: "Shall we settle it now? You would owe me %ld gold for %d missing lot%s.",
    transport_late: "I'll take the goods, but I can't pay you for them any more.",
    /** In any Guild that he asks about jobs: he hasn't talked to the head trader of this port yet. */
    transport_not_loaded: "The head trader in %s is still waiting for you. Do you want to give up?",
    /** The deadline for this port is over, and the question if nothing is missing. */
    transport_overdue: "The goods for %s are overdue. Nobody will pay you for them any more.",
    transport_give_up: " Do you want to give up?",
    /** Some lots are missing: the days ("2 day" and "s"), or that this is the last one; after the deadline nothing. Then the gold for so many lots ("2 missing lot" and "s"). */
    transport_days: "You have %d day%s left. ",
    transport_last_day: "This is your last day. ",
    transport_at_stake: "If you give up now, you have to pay %ld gold for %d missing lot%s. Are you giving up?",
    /** He gives up. */
    transport_taken_back: "Oh well. I'll have the goods taken off your ships.",
    /** In the Guild or in the Market: for how many missing lots he has to pay how much; the same gold comes from his account; or he owes the bank so much in all now. */
    transport_charge: "You owe us %ld gold for %d missing lot%s.",
    transport_from_account: "You don't have %ld gold? Then the bank will give us the rest from your account.",
    transport_as_loan: "The bank will lend you the rest. You owe it %ld gold now, at 10%% interest a month.",
    /** In any Market, more than a month after the deadline: the port where the goods should have gone, and the gold for so many lots ("2 lot" and "s"). The hero keeps what he has of them. */
    transport_yours_now: "Our goods never arrived in %s. They are yours now. You have to pay %ld gold for %d lot%s.",
    /**
     * Option `guild_jobs`, said in the Guild that wants to be rid of a pirate: his first and last name, how many ships ("2 ship" and "s") he has, a part of the world; then the time ("2 month" and "s") and
     * the gold.
     */
    pirate_wanted: "Get rid of %s %s for me. He has %d ship%s and was last seen in %s.",
    pirate_payment: "If you beat him within %d %s%s, any Guild will pay you %ld gold. Will you do it?",
    /** In any Guild that he asks about jobs, before the script's "You still haven't gotten rid of the pirates?"; the same after the deadline. */
    pirate_still_there: "%s %s is still out there with his fleet.",
    pirate_overdue: "Your time for %s %s is up. I could only pay you half for him now. Are you giving up?",
    /** A mate says it after the battle: the pirate's names, and the gold. */
    pirate_beaten: "Commodore, that was %s %s. Any Guild will pay us %ld gold for him.",
    /** A guest in the Pub: the pirate's names and a port. */
    pirate_near: "%s %s? His fleet was seen near %s.",
    /** Somebody else has taken his fleet from him: a guest in the Pub says it, the Guild, or a mate a month after the deadline. */
    pirate_gone_pub: "The pirate you're after? Somebody else was faster. He has lost his fleet.",
    pirate_gone: "Somebody else has beaten that pirate before you. I can't pay you for that.",
    pirate_gone_mate: "Commodore, somebody else has beaten the pirate we were after. We've lost the job.",
    /** A mate says it a month after the deadline: the pirate still has his fleet. */
    pirate_too_late: "Commodore, the Guild isn't waiting for us to beat %s %s any longer. We've lost the job.",
    /** Options `guild_jobs` and `journal_jobs`: in place of message 1109, "Agreed to defeat 1 pirate within 3 months." */
    journal_pirate: "Agreed to defeat %s %s within %d %s.",
    /** Option `discovery_mission_left`, said by the ruler who wants discoveries when all of them are reported. */
    nothing_to_discover: "There is nothing left in the world to discover?! That's fantastic! Please accept this title.",
    /**
     * Option `halved_fame`, said by the first mate before the player loses half of his trade and piracy fame: why, and right behind it one of `half_of_...`:
     * the fame now and afterwards. YES and NO follow.
     */
    half_if_refused: "Commodore, if you refuse, you will lose half of your fame:",
    half_if_given_up: "Commodore, if you give up, you will lose half of your fame:",
    half_if_ernst_signs: "Commodore, that breaks your contract with Mercator and costs half of your fame:",
    half_if_pietro_signs: "Commodore, that breaks your contract with the Duchess and costs half of your fame:",
    half_of_both: " trade %u to %u, piracy %u to %u. Do you accept that?",
    half_of_trade: " trade %u to %u. Do you accept that?",
    half_of_piracy: " piracy %u to %u. Do you accept that?",
    /** Option `story_gifts`, said by Pietro, who has Poseidon's Staff for Joao, while Joao carries 20 items: his first name. */
    pietro_waits: "Hey, %s! You're stowing quite a bit of luggage there. Come back after you've unloaded something. I've got something for you.",
    /** Option `royal_missions`, said by the ruler: the first refusal in a year. */
    royal_overlooked: "You refuse? Very well, I will overlook it this once. But don't try my patience again this year!",
    /** The same about goods, after the script's "Please bring me 320 lots of Silk.": a part of the world. Then the gold for those that the hero has brought. */
    royal_goods_from: "You will find some in %s. Bring it all at once or in parts, as you like. I pay half of what it costs there.",
    royal_goods_paid: "Here is my half of what they cost: %ld gold.",
    /** The same about a certain discovery: "the " or nothing, and its name. YES and NO follow both; to the second one YES means that he gives up. */
    royal_discovery: "I want you to find %s%s! A collector may know where to look. But it is for me only, so don't sell it to him!",
    royal_discovery_waits: "You still haven't found %s%s? I hope you haven't decided to quit?",
    /**
     * The same about a letter: before the script's "I need someone to take these documents to King Manuel of Portugal.", the town whose Guild has it, and its part of the world; for a town that the hero hasn't seen its
     * position follows. The other ruler, before the hero has it. The ruler at home, before that: to this one and the last one of the treaty YES means that the hero gives up.
     */
    royal_letter_at: "An envoy of mine has left documents in the Guild of %s, in %s.",
    royal_letter_around: "An envoy of mine has left documents in the Guild of %s, in %s, around",
    royal_letter_where: "You bring me documents? Where are they, then? Come back when you have them!",
    royal_letter_missing: "My documents are still in the Guild of %s, in %s! Or do you want to quit?",
    /** About a treaty: after the script's "I would like to make a treaty with Spain." The other ruler, when he has agreed: the town as above. The ruler at home, before it was read out there. */
    royal_treaty_offer: "Once he has signed it, a Guild far away must read it out. He will tell you which one. Will you do it?",
    royal_treaty_at: "But first have it read out in the Guild of %s, in %s!",
    royal_treaty_around: "But first have it read out in the Guild of %s, in %s, around",
    royal_treaty_unread: "He has signed? But the Guild of %s, in %s, still has to read it out! Or do you want to quit?",
    /** The ruler about a fleet that he wants beaten, after the script's "The Portuguese fleet has been attacking our merchant ships.": names, ships, "s" or nothing, a part of the world. YES and NO follow. */
    royal_fleet: "I want you to beat %s %s! He has %d ship%s and was last seen in %s. Do you accept this duty?",
    /** The hero comes home before that. YES and NO follow; YES means that he gives up. */
    royal_fleet_waits: "%s %s is still at sea with his fleet. Don't tell me you're going to give up?",
    /** Somebody else has taken his fleet from him: the ruler, who names another one, or any fleet of the nation if there is nobody else; and a guest in the Pub or the waitress. */
    royal_fleet_gone: "Somebody else has beaten %s %s before you!",
    royal_fleet_next: "Then beat %s %s for me! He has %d ship%s and was last seen in %s.",
    royal_fleet_any: "Then any %s fleet will do. Beat one of them!",
    royal_fleet_gone_pub: "%s %s? Somebody else was faster. He has lost his fleet.",
    /** A mate says it after the battle. */
    royal_fleet_beaten: "Commodore, that was %s %s! Now let's go home and tell our ruler.",
    /** What the ruler gives together with a title for a fleet or for goods: the document of his own nation, or "Turkish"; that he keeps it, since the hero carries too much; and the next time. */
    royal_marque: "And take our Letter of Marque with you!",
    royal_marque_of: "And take the %s Letter of Marque with you! I have asked their ruler for it.",
    royal_permit: "And take our Tax Free Permit with you! It lasts half a year longer than others.",
    royal_permit_of: "And take the %s Tax Free Permit with you! It lasts half a year longer than others.",
    royal_document_kept: "But you carry too much already. I will keep it for you until your next visit.",
    royal_document_given: "Here is what I have kept for you.",
    /** The Guild of that town: the capital where the letter has to go; the two nations. */
    guild_has_letter: "The documents from the envoy? Here they are. They are for the palace of %s.",
    guild_reads_treaty: "Listen, everybody! A treaty between %s and %s! Now you can tell your ruler.",
    /** Option `royal_missions`, said by the collector: "The " or nothing, the name of what the ruler wants, a part of the world, a port. The second one if the port is more than five days away. */
    wanted_near: "%s%s? It should be in %s, not far from %s.",
    wanted_far_from: "%s%s? It should be in %s, but that's a long way from %s.",
    /** The same, said by the waitress who is asked about the hero's job: "the " or nothing, and the name. */
    job_info_wanted: "Hmm, %s%s... If you have a contract with a collector, ask for rumors there.",
    /** The same about a letter or a treaty: the town; when only the way home is left. */
    job_info_letter: "The documents for the palace? The Guild in %s has them.",
    job_info_treaty: "The treaty? The Guild in %s has to read it out.",
    job_info_home: "You have done everything. Now your ruler is waiting for you!",
    /** Option `royal_missions`, said by the first mate before the hero sells a collector what the ruler wants: right behind it one of `half_of_...`, or if there is nothing to lose the other one. YES and NO follow. */
    wanted_sold: "Commodore, the ruler wants it! It brings no fame here and costs half of yours:",
    wanted_sold_no_fame: "Commodore, the ruler wants it! It brings no fame here and ends our mission. Do you accept that?",
    /** Options `royal_missions` and `journal_jobs`: in place of message 1120, "Ordered to discover novel things." */
    journal_discovery: "Ordered to find %s%s.",
    /** The same in place of messages 1117 and 1118: the town with the Guild, and the capital; and the later stops. */
    journal_letter: "Ordered to take documents from the Guild of %s to %s.",
    journal_letter_done: "Delivered the documents in %s. Our ruler is waiting for us.",
    journal_treaty: "%s has signed the treaty. The Guild of %s has to read it out.",
    /** The same in place of message 1123, "Ordered to defeat the Turkish fleet." */
    journal_fleet: "Ordered to defeat %s %s and his fleet.",
    journal_treaty_done: "The treaty was read out in %s. Our ruler is waiting for us.",
    /** Option `mate_jobs`, in place of messages 855 and 856, when nobody can sail to a port by Auto Sail; and in place of the townspeople's 1267. */
    auto_sail_needs_navigator: "To automatically sail to a port, you need a chief navigator with the skill of Celestial Navigation.",
    hint_auto_sail: "Only fleets that have a chief navigator with the skill of 'Celestial Navigation' can use the 'Auto Sail' command.",
    /** Option `navigator_routes`, said by the navigator when the player has chosen a port for Auto Sail: its name, and how many days he expects. With `_no_way` he doesn't set sail. */
    sail_days: "We should reach %s in about %d days.",
    sail_one_day: "We should reach %s in about a day.",
    sail_no_way: "Our map doesn't show a route to %s.",
    /** After that the first mate says this, if the food or the water doesn't last so long. */
    sail_supplies: "But we don't have enough supplies for the trip! Do you want to sail all the same?",
    /** Option `market_stock`, said in the Market when nothing is left of anything. */
    market_sold_out: "Everything is sold out. Come back next month.",
    /** Option `too_much_debt`: Job Assignment in the Guild, and the guard at the palace. Neither says how much is too much. */
    guild_owes_too_much: "You owe the bank too much money. I have no jobs for you.",
    palace_owes_too_much: "You owe the bank too much money. I can't let you in.",
    /**
     * Option `earned_ships`, said in the Shipyard after the praise of a ship, in place of the question whether the hero wants it: its name, and for whom it is, by the tracks on which he is nearest to it.
     * All that is said must fit into six lines of 25 letters.
     */
    ship_for_merchant: "The %s? I keep that for a merchant of name, a nobleman or an old hand at sea.",
    ship_for_captain: "The %s? I keep that for a feared captain, a nobleman or a veteran of many battles.",
    ship_for_explorer: "The %s? I keep that for an explorer of name, a nobleman or an old hand at sea.",
    ship_for_merchant_captain: "The %s? I keep that for a merchant of name, a feared captain, a nobleman or an old hand at sea.",
    ship_for_merchant_explorer: "The %s? I keep that for a merchant or explorer of name, a nobleman or an old hand at sea.",
    ship_for_captain_explorer: "The %s? I keep that for a feared captain, an explorer of name, a nobleman or an old hand at sea.",
    ship_for_all: "The %s? I keep that for a merchant, captain or explorer of name, a nobleman or an old hand at sea.",
    /** The same goes on: a Letter of Marque would do, or gold for the Shipyard. */
    ship_or_letter: " Or bring our Letter of Marque.",
    ship_or_patron: " Or put gold into my Shipyard.",
    /** Option `ruler_ships`, said in the palace after the hero has named a ship from his ruler, in place of message 552, "I'll make the arrangements for you at the shipyard."; and when the dock is full. */
    ruler_ship_in_dock: "It will wait in the dock of our harbor. Choose Moor there to fetch it.",
    ruler_ship_no_room: "His Majesty has a ship for you, but our dock has no room for it. Come back when it does.",
} as const;
export type OurText = keyof typeof OUR_TEXTS;

/** Calls `use` with the address of one of our texts, which is in DGROUP until it returns. */
export function with_our_text<T>(name: OurText, use: (text: u16) => T): T {
    const template = OUR_TEXTS[name];
    return withBuffer(template.length + 1, (text) => {
        for (let i = 0; i < template.length; i++) {
            ds.wr8(text + i, u8(template.charCodeAt(i)));
        }
        ds.wr8(text + template.length, 0);
        noteText(text, u16(str_len(text) + 1), { kind: "ours", name });
        return use(text);
    });
}

/** Writes one of our texts as text_print_message writes a message: `text_print_ours("charted", percent)`. */
export function text_print_ours(name: OurText, ...args: number[]): void {
    with_our_text(name, (text) => text_vprintf(args, text));
}
