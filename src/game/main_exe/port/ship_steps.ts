// Option `earned_ships` (decomp repo, docs/port/earned_ships.md, 3): which ships a Shipyard sells to the hero, and what the shipwright says when he doesn't.
import { g } from "../../gen/globals.ts";
import type { ShipTypeId } from "../../gen/ids.ts";
import { NATION_NONE, SHIP_TEMPLATE_FIRST } from "../../gen/limits.ts";
import { PATRON_GOLD, SHIPS, STEPS, type Track, TRACKS } from "../../shared/rules.ts";
import { u16, u8 } from "../../x86/int.ts";
import { LETTERS_OF_MARQUE } from "../core/documents.ts";
import { find_in_inventory } from "../core/lists.ts";
import type { OurText } from "../core/our_texts.ts";
import { fame_ptr, ship_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { vendor_says_ours_and } from "../ui/talk.ts";
import { own_nation, port_is_capital, port_nation } from "./controller.ts";
import { deserves_letter } from "./palace.ts";
import { port_notes } from "./port_notes.ts";

/** The hero's own step on each track, 1 to 5: by the fame that counts there or by his own Navigation or Battle Level, whichever is higher. */
export function own_steps(): Readonly<Record<Track, u16>> {
    const { trade, piracy, adventure } = fame_ptr(g.hero_id), { sea_level, battle_level } = g.hero;
    const step = (fame: u16, level: u8): u16 => u16(STEPS.filter((one) => fame >= one.fame || level >= one.level).length);
    return { trade: step(trade, sea_level), war: step(piracy, battle_level), adventure: step(adventure, sea_level) };
}

/** Has the hero put so much gold into this Shipyard that he gets the ships of the next step there? */
const is_patron = (own: u16): boolean => port_notes.gold_in(g.cur_port) >= (PATRON_GOLD[own - 1] ?? Infinity);
/** Does the port belong to a nation whose Letter of Marque he has with him? Not if it is nobody's: the item behind the six letters is Portugal's Tax Free Permit. */
function has_letter(): boolean {
    const nation = port_nation();
    return nation !== NATION_NONE && find_in_inventory(u8(LETTERS_OF_MARQUE + nation)) !== -1;
}

/** Why the Shipyard doesn't sell a ship to the hero. */
export interface Refusal {
    /** The tracks on which he is nearest to it. */
    readonly tracks: readonly Track[];
    /** The only step that is missing he could have in another way here: with the Letter of Marque of his nation, or as a patron of the Shipyard. */
    readonly or: "letter" | "patron" | undefined;
}
/** Undefined: it sells ships of this type to him, for his title or because he has reached its step on one track. */
export function refusal(type: ShipTypeId): Refusal | undefined {
    const ship = SHIPS[type]!, own = own_steps(), letter = has_letter();
    const here = (track: Track): number => own[track] + (is_patron(own[track]) || (track === "war" && letter) ? 1 : 0);
    const missing = TRACKS.map((track) => ({ track, steps: (ship[track] ?? Infinity) - here(track) })), least = Math.min(...missing.map(({ steps }) => steps));
    if (least <= 0 || fame_ptr(g.hero_id).title >= ship.title) {
        return undefined;
    }
    const is_near = (track: Track): boolean => ship[track] === u16(own[track] + 1);
    const letter_helps = is_near("war") && port_nation() === own_nation() && port_nation() !== NATION_NONE && deserves_letter(fame_ptr(g.hero_id));
    return {
        tracks: missing.filter(({ steps }) => steps === least).map(({ track }) => track),
        or: letter_helps ? "letter" : TRACKS.some(is_near) && port_is_capital() === 0 ? "patron" : undefined, // nobody can invest in a capital
    };
}

/** By the names of the tracks. */
const FOR_WHOM: Readonly<Record<string, OurText>> = {
    "trade": "ship_for_merchant", "war": "ship_for_captain", "adventure": "ship_for_explorer", "trade war": "ship_for_merchant_captain", "trade adventure": "ship_for_merchant_explorer",
    "war adventure": "ship_for_captain_explorer", "trade war adventure": "ship_for_all",
};
/** The shipwright says for whom he keeps such ships. */
export function refuse({ tracks, or }: Refusal, type: ShipTypeId): void {
    vendor_says_ours_and(or && (or === "letter" ? "ship_or_letter" : "ship_or_patron"), FOR_WHOM[tracks.join(" ")]!, ship_ptr(u8(type + SHIP_TEMPLATE_FIRST)).name);
}

/** Does the Shipyard sell this type of ship to the hero? If not, the shipwright says why. Without the option always. */
export function sells_to_hero(type: ShipTypeId): boolean {
    const why = opt.earned_ships ? refusal(type) : undefined;
    if (why) {
        refuse(why, type);
    }
    return why === undefined;
}
