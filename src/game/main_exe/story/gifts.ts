// Options `story_gifts` and `duchess_gold` (decomp repo, docs/port/story_gifts.md): what the heroes' stories give, and what they take away with it.
import { G, g } from "../../gen/globals.ts";
import type { HeroId, ItemId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE, ITEM_MAP_FIRST, ITEM_TREASURE_FIRST } from "../../gen/limits.ts";
import { u16, u8 } from "../../x86/int.ts";
import { LETTERS_OF_MARQUE, TAX_FREE_PERMITS } from "../core/documents.ts";
import { find_in_inventory } from "../core/lists.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { discovery_ptr, item_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { own_nation } from "../port/controller.ts";
import { is_one_enough, shop_offer } from "../port/item_shop.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { Panel, snr_panel_draw_portrait, snr_panel_open, snr_panels_close_all } from "./panels.ts";

// ------------------------------------------------------------ gifts for which no script looks for a free place
/**
 * Each comes onto a fixed place, whatever is there: Joao's Aqua Tiara and Rapier, Catalina's Saber, Otto's Short Sword, Leather Armor and Letter of Marque, Pietro's Sextant and Telescope, Ali's
 * Cat. No script writes one of these items onto a place that it has looked for.
 */
const GIFTS: readonly ItemId[] = [0x34, 0x03, 0x0F, 0x01, 0x10, 0x20, 0x15, 0x18, 0x19];

/**
 * A script writes this byte to this address. Where does it go? With option `story_gifts` a gift whose place is taken goes onto the first free one. Undefined: nowhere, because there is none, or because
 * the hero has this weapon or armour already.
 */
export function goes_to(at: u16, value: u8): u16 | undefined {
    const place = u16(at - G.inventory); // below it it is large
    if (!opt.story_gifts || place >= INVENTORY_SIZE || !GIFTS.includes(value) || g.inventory(place) === ID_NONE) {
        return at;
    }
    const free = is_one_enough(item_ptr(value)) && find_in_inventory(value) !== -1 ? -1 : find_in_inventory(ID_NONE);
    return free === -1 ? undefined : u16(G.inventory + free);
}

// ------------------------------------------------------------ Pietro brings Poseidon's Staff
/** Where Joao's story is then, and where the scene begins in that part: in any building of Massawa but the residence. Who has 20 items loses the last one there. */
const StaffScene = { hero: 0 as HeroId, section: 3, subsection: 12, begins: 0x0090 } as const;
const PIETRO_FACE = 4;

const is_staff_scene = (): boolean =>
    g.hero_id === StaffScene.hero && g.snr_section === StaffScene.section && g.snr_subsection === StaffScene.subsection && g.snr_ip === StaffScene.begins;

const DUG_UP = 0x10; // discovery_t.flags
const NATIONS_OF_DOCUMENTS = 6;

/** How much the hero needs one of the things that no shop takes, the least first. A treasure, or the map of one that is still buried, comes last. */
function need_for(item: ItemId): number {
    if (item >= TAX_FREE_PERMITS && item < TAX_FREE_PERMITS + NATIONS_OF_DOCUMENTS) {
        return 0; // it runs out anyway
    }
    if (item >= ITEM_MAP_FIRST && item < ITEM_TREASURE_FIRST && (discovery_ptr(item_ptr(item).stat).flags & DUG_UP) !== 0) {
        return 1;
    }
    if (item >= LETTERS_OF_MARQUE && item < LETTERS_OF_MARQUE + NATIONS_OF_DOCUMENTS) {
        return item === LETTERS_OF_MARQUE + own_nation() ? 3 : 2; // he can ask for another one
    }
    return 4;
}

/** All 20 items are such that he can't get rid of them. The one that he needs least goes to the last place, whose item the script takes. */
function gives_what_he_needs_least(): void {
    const last = u16(INVENTORY_SIZE - 1);
    let least = last;
    for (let place: u16 = 0; place < last; place++) {
        if (need_for(g.inventory(place)) < need_for(g.inventory(least))) {
            least = place;
        }
    }
    const item = g.inventory(least);
    g.set_inventory(least, g.inventory(last));
    g.set_inventory(last, item);
}

/**
 * The hero's own story is about to be told. Option `story_gifts`: Pietro waits until he has a free place for the staff, says so, and nothing else happens here. If the hero has nothing that he can sell
 * or use up, he can't make room: then Pietro makes his exchange.
 */
export function pietro_waits(): boolean {
    if (!opt.story_gifts || !is_staff_scene() || find_in_inventory(ID_NONE) !== -1) {
        return false;
    }
    const can_make_room = Array.from({ length: INVENTORY_SIZE }, (_, place) => item_ptr(g.inventory(u16(place)))).some((item) => shop_offer(item) !== 0);
    if (!can_make_room) {
        gives_what_he_needs_least();
        return false;
    }
    snr_panel_open(Panel.upper);
    snr_panel_draw_portrait(PIETRO_FACE);
    text_print_ours("pietro_waits", u16(g.hero.given_name));
    ui_wait_key_caret();
    snr_panels_close_all();
    return true;
}

// ------------------------------------------------------------ the Duchess pays Pietro
/** Option `duchess_gold`: does a script that writes this number to this address take the hero's savings from him? Pietro's sponsor pays off his debt by setting his account to 0. */
export const takes_savings = (at: u16, value: u16): boolean => opt.duchess_gold && at === G.bank_hundreds && value === 0 && g.bank_hundreds > 0;
