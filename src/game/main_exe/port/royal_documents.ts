// What the ruler gives the hero together with a title, with the option `royal_missions` (decomp repo, docs/port/royal_missions.md): a Letter of Marque for a fleet that he has beaten, a Tax Free Permit
// for goods. They are the original's items, and worth as much as those that he can ask for in a palace; only the permit stays for half a year more.
import { g } from "../../gen/globals.ts";
import type { ItemId, NationId } from "../../gen/ids.ts";
import { PERMIT_FREE_FROM } from "../../shared/rules.ts";
import { u8 } from "../../x86/int.ts";
import { last_free_place, LETTERS_OF_MARQUE, TAX_FREE_PERMITS } from "../core/documents.ts";
import { find_in_inventory } from "../core/lists.ts";
import type { OurText } from "../core/our_texts.ts";
import { fame_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { NATIONS_WITH_PORTS, own_nation, port_nation } from "./controller.ts";
import { ENEMY } from "./palace.ts";
import { says_ours } from "./royal_offer.ts";
import { type Kept, royal } from "./royal_terms.ts";

export type Document = "letter" | "permit";
const FIRST: Readonly<Record<Document, ItemId>> = { letter: LETTERS_OF_MARQUE, permit: TAX_FREE_PERMITS };
const TEXTS: Readonly<Record<Document, { readonly own: OurText; readonly friend: OurText }>> = {
    letter: { own: "royal_marque", friend: "royal_marque_of" },
    permit: { own: "royal_permit", friend: "royal_permit_of" },
};

/**
 * That of his own nation if the hero hasn't got it, but no permit that he can have for nothing. Else that of the nation that likes him best, of those in whose palace he could surely ask for one:
 * others may seize him at the door. `enemy`: he has just fought against this one for his ruler. Undefined: there is none for him.
 */
export function document_for(kind: Document, enemy?: NationId): NationId | undefined {
    const fame = fame_ptr(g.hero_id), own = own_nation(), is_missing = (nation: NationId): boolean => {
        const item = u8(FIRST[kind] + nation);
        return find_in_inventory(item) === -1 && !royal.kept.some((one) => one.item === item);
    };
    if (is_missing(own) && !(kind === "permit" && fame.title >= PERMIT_FREE_FROM)) {
        return own;
    }
    const friends = NATIONS_WITH_PORTS.filter((nation) => nation !== own && nation !== enemy && fame.nation_fame(nation) > ENEMY && is_missing(nation));
    return friends.toSorted((a, b) => fame.nation_fame(b) - fame.nation_fame(a))[0];
}

/** Puts it among the hero's items. False: he carries too much already. */
function hands_over(item: ItemId): boolean {
    const place = last_free_place();
    if (place === undefined) {
        return false;
    }
    g.set_inventory(place, item);
    if (item >= TAX_FREE_PERMITS) {
        royal.lasting = [...royal.lasting, item];
    }
    return true;
}

/** With the new title the ruler gives the hero a document. If he can't carry it, the ruler keeps it for him. */
export function ruler_gives_document(kind: Document, enemy?: NationId): void {
    const nation = document_for(kind, enemy);
    if (nation === undefined) {
        return;
    }
    const { own, friend } = TEXTS[kind], item: ItemId = u8(FIRST[kind] + nation);
    says_ours(nation === own_nation() ? own : friend, g.nation_adjectives(nation));
    ui_wait_key_caret();
    if (!hands_over(item)) {
        royal.kept = [...royal.kept, { item, by: own_nation() }];
        says_ours("royal_document_kept");
        ui_wait_key_caret();
    }
}

/** Meet Ruler: what this ruler has kept for the hero he gives him now, as much as he can carry. */
export function ruler_gives_what_he_kept(): void {
    const is_here = ({ by }: Kept): boolean => by === own_nation() && by === port_nation();
    const wanted = royal.kept.filter(({ item }) => find_in_inventory(item) === -1), here = wanted.filter(is_here); // he may have asked for one himself since
    const left = here.filter(({ item }) => !hands_over(item));
    royal.kept = [...wanted.filter((one) => !is_here(one)), ...left];
    if (here.length > left.length) {
        says_ours("royal_document_given");
        ui_wait_key_caret();
    }
    if (left.length > 0) {
        says_ours("royal_document_kept");
        ui_wait_key_caret();
    }
}
