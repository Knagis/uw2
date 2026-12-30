// The Palace in the capital of a nation (port.md section 7). An enemy is seized at the door, and a commoner sent away, unless the ruler has asked for him.
// The others can see the ruler, who has missions, documents and reports for them, enter his service, and take the gold and the ships that he gives.
// Sphere of Influence is in palace_sphere.ts.
import { g } from "../../gen/globals.ts";
import type { ItemId, NationId, ShipSlotId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE, NATION_NONE, NOBLE_KING_FIRST, PORT_DOCK_FLAG, SHIP_TEMPLATE_FIRST, SLOT_DOCK_FIRST, SUPPLIES } from "../../gen/limits.ts";
import type { Fame, Ship } from "../../gen/types.ts";
import { rand_n, uint_max, uint_min } from "../../kl/math.ts";
import { pal_fade_to_black, pal_fade_to_target } from "../../kl/pal/fade.ts";
import { timer_wait_tenths } from "../../kl/timer/timer.ts";
import { call_handler } from "../../machine/far_call.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { plainText } from "../../machine/text_trace.ts";
import { idiv16, imul16, mul16, s16, s32, u16, u32, u8, urem16 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { bookkeeper_says, first_mate_says, fleet_list_free_mates } from "../core/crew.ts";
import { Ending, game_ending } from "../core/ending.ts";
import { LETTERS_OF_MARQUE, last_free_place, TAX_FREE_PERMITS } from "../core/documents.ts";
import { find_in_inventory } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { fame_ptr, nation_ptr, noble_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { PERMIT_FREE_FROM } from "../../shared/rules.ts";
import { opt } from "../options.ts";
import { snr_create_pending_ship } from "../story/effects.ts";
import { STORY_OVER } from "../story/script.ts";
import { is_own_story_on, snr_dispatch_protagonist, snr_dispatch_shared } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { name_entry, name_ship, Named, ui_name_entry_prompt } from "../ui/name_entry.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, ui_person_say, ui_ruler_panel_open, ui_ruler_say, vendor_says, vendor_says_ours } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { choose_adventure_mission } from "./adventure_missions.ts";
import { bank_balance, owes_too_much, set_bank_balance } from "./bank.ts";
import { building_command, building_restore_screen, port_building_menu, with_menu } from "./building.ts";
import { own_nation, port_nation } from "./controller.ts";
import { discoveries_are_all_reported } from "./discovery_mission.ts";
import { has_gold, receive_gold, take_gold } from "./gold.ts";
import { BEFORE_THE_RULER, FIRST_MISSION, job, Mission } from "./job.ts";
import { new_ship_in_dock } from "./moor.ts";
import { vendor_asks } from "./questions.ts";
import { ruler_has_told_all } from "./royal_talks.ts";
import { ruler_ships } from "./ruler_ships.ts";
import { fleet_count_active_ships, free_fleet_places, ship_being_built_here, ship_list_free_slots } from "./ships.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import { Building } from "./town.ts";

/** Menus in MENU.DAT. */
const PALACE_MENU = 16, RULER_MENU = 55;
/** Bits of g.menu_disabled_mask. */
const GREY = { defect: 2, gold_and_ship: 0x0C, letter_of_marque: 2 } as const;

const DUKE = 9; // fame_t.title: the highest
const DUKE_STORY = 2; // g.options: the end of the game for a Duke is still to come

// ------------------------------------------------------------ the ruler
const serves_this_ruler = (): boolean => own_nation() === port_nation();

/** The king says something, until the player has read it. */
export function ruler_says(id: u16, ...args: number[]): void {
    ui_ruler_say(id, ...args);
    ui_wait_key_caret();
}

/** The king asks something. True: YES. */
function ruler_asks(id: u16, ...args: number[]): boolean {
    ui_ruler_say(id, ...args);
    return ui_yes_no() !== 0;
}

/** The king appears at the bottom of the screen. ruler_says writes beside his portrait. */
export function ruler_appears(): void {
    ui_ruler_panel_open(g.palace_ruler.portrait, u16(g.palace_ruler.name));
}

/** Address of the hero's title: "Duke". For somebody without one it's an empty text. */
const hero_title = (): u16 => u16(g.title_names(fame_ptr(g.hero_id).title));

/** The ruler appears and welcomes the hero. @addr 1E5F:C12E */
export function palace_ruler_welcome(): void {
    ruler_appears();
    ruler_says(1073, hero_title(), g.hero.family_name);
}

// ------------------------------------------------------------ documents
/** Where a new document can go. Undefined: the bookkeeper has said why not: the hero has it (message `has_it`), or carries too much already. */
function place_for(document: ItemId, has_it: u16): u16 | undefined {
    if (find_in_inventory(document) !== -1) {
        bookkeeper_says(has_it);
        return undefined;
    }
    const place = last_free_place();
    if (place === undefined) {
        bookkeeper_says(865);
    }
    return place;
}

const LETTER_FROM = 1000;
/** Would a ruler give the hero his Letter of Marque? Only to a pirate with fame, and no greater fame in anything else. */
export const deserves_letter = ({ trade, piracy, adventure }: Fame): boolean => piracy >= LETTER_FROM && piracy >= trade && piracy >= adventure;

/** Meet Ruler > Letter of Marque: costs nothing, but only for a pirate with fame, and no greater fame in anything else. @addr 1E5F:C5B7 */
export function palace_cmd_letter_of_marque(): void {
    const { trade, piracy, adventure } = fame_ptr(g.hero_id);
    const nation = port_nation();
    const letter = u8(LETTERS_OF_MARQUE + nation);
    const place = place_for(letter, 864);
    if (place === undefined) {
        return;
    }
    vendor_says(866);
    if (piracy < LETTER_FROM) {
        vendor_says(867);
        return;
    }
    if (piracy < trade || piracy < adventure) {
        vendor_says(868);
        return;
    }
    vendor_says(869);
    ruler_appears();
    ruler_says(870, g.hero.family_name);
    ruler_says(871);
    g.set_inventory(place, letter);
    gameEvent?.({ kind: "letterOfMarque", port: g.cur_port, nation, item: letter });
}

/** What a Tax Free Permit costs, in 10,000 gold: the less the higher the hero's title. From Viscount (6) on his own ruler gives it for nothing. */
function permit_price(): u16 {
    const { title } = fame_ptr(g.hero_id);
    if (!serves_this_ruler()) {
        return u16(11 - title);
    }
    return title < PERMIT_FREE_FROM ? u16(7 - title) : 0;
}

/**
 * Meet Ruler > Tax Free Permit: with it the hero pays no tax, a fifth of the price, in the markets of this nation, until the end of March or September. In the
 * last three months of that time he is warned.
 * @addr 1E5F:C6C3
 */
export function palace_cmd_tax_free_permit(): void {
    const nation = port_nation();
    const permit = u8(TAX_FREE_PERMITS + nation);
    const place = place_for(permit, 872);
    if (place === undefined) {
        return;
    }
    vendor_says(873);
    if (urem16(g.date.month, 6) < 3) {
        vendor_says(874);
    }
    if (!vendor_asks(875)) {
        return;
    }
    vendor_says(869);
    ruler_appears();
    ruler_says(876, g.hero.family_name);
    const tens_of_thousands = permit_price();
    const price = imul16(tens_of_thousands, 10_000);
    if (price !== 0) {
        if (!ruler_asks(877, tens_of_thousands)) {
            return;
        }
        if (!has_gold(price)) {
            bookkeeper_says(878);
            return;
        }
        take_gold(price);
    }
    ruler_says(1032);
    g.set_inventory(place, permit);
    gameEvent?.({ kind: "taxFreePermit", port: g.cur_port, nation, item: permit, price });
}

// ------------------------------------------------------------ Meet Ruler
/**
 * Meet Ruler: the stories come first, e.g. a mission for which the ruler has been looking for the hero. If they leave time for it, he can ask for reports
 * and documents. Options `discovery_mission_left` and `treasure_search_ends`: a mission to make discoveries or to find a treasure only if enough of them are left. Option `royal_missions`: some missions are
 * the port's own.
 * @addr 1E5F:C85A
 */
export function palace_cmd_meet_ruler(): void {
    if (serves_this_ruler() && (job.mission & Mission.invited) !== 0) {
        g.snr_shared.section = u8(job.next_mission);
        g.snr_shared.subsection = 0;
        snr_dispatch_shared(g.cur_port, Building.palace);
    }
    choose_adventure_mission();
    if (snr_dispatch_protagonist(g.cur_port, BEFORE_THE_RULER) === 0 || discoveries_are_all_reported() || ruler_has_told_all()
        || snr_dispatch_shared(g.cur_port, BEFORE_THE_RULER) === 0) {
        return;
    }
    building_restore_screen();
    with_menu(RULER_MENU, (items) => {
        let item: u8;
        do {
            if (!serves_this_ruler()) {
                g.menu_disabled_mask = GREY.letter_of_marque;
            }
            item = port_building_menu(30, 104, 3, items);
            if (item !== CANCELLED) {
                call_handler(g.ruler_cmds(item));
            }
            building_restore_screen();
        } while (item !== CANCELLED);
    });
}

// ------------------------------------------------------------ Defect
const AFTER_THE_HERO: NationId = 7; // nation_t.enemy
/** nation_t.aid. The second one is counted, but nobody ever gets it. */
export const Aid = { gold: 0, unused: 1, ship_type: 2, ships: 3 } as const;

/**
 * Defect: from now on the hero serves this nation. His old ruler likes him 30 points less (but not if he liked him less than that anyway), the new one 10
 * points more and at least 100. The gold that the new one had for him is gone, but not the ships: they are of type 0, Balsas. Option `defect_ships`: they are gone too.
 * @addr 1E5F:C92D
 */
export function palace_cmd_defect(): void {
    ruler_appears();
    ruler_says(458, g.hero.family_name);
    if (ui_yes_no() === 0) {
        ruler_says(459);
        return;
    }
    ruler_says(460);
    const fame = fame_ptr(g.hero_id);
    const { hero } = g;
    const [from, to] = [u8(hero.nation_flags & 7), port_nation()];
    hero.nation_flags = u8(to | (hero.nation_flags & 0xF0));
    g.hero_fleet.home_port = g.cur_port;
    const nation = nation_ptr(to);
    if (nation.enemy === AFTER_THE_HERO) {
        nation.enemy = NATION_NONE; // the pirates
    }
    for (const what of opt.defect_ships ? [Aid.gold, Aid.unused, Aid.ship_type, Aid.ships] : [Aid.gold, Aid.unused, Aid.ship_type]) {
        nation.set_aid(what, 0);
    }
    const before = fame.nation_fame(from);
    fame.set_nation_fame(from, before >= 30 ? u8(before - 30) : before); // not a table size
    fame.set_nation_fame(to, u8(uint_max(100, uint_min(u16(fame.nation_fame(to) + 10), 200))));
    gameEvent?.({ kind: "defected", port: g.cur_port, from, to });
}

// ------------------------------------------------------------ help from the ruler
const NOTHING_FOR_YOU = 461, FOR_THE_GLORY = 463, PROVIDES_SHIP = 464, NAME_IT = 555; // messages

/** Gold: what the ruler has for the hero, all at once. Every month it gets more if he likes him (nation_monthly_royal_aid). @addr 1E5F:CA4A */
export function palace_cmd_gold_aid(): void {
    const nation = nation_ptr(port_nation());
    const thousands = nation.aid(Aid.gold);
    if (thousands === 0) {
        vendor_says(NOTHING_FOR_YOU);
        return;
    }
    const gold = s32(mul16(thousands, 1000));
    if (s32(g.gold + gold) > 600_000_000) {
        vendor_says(530);
        return;
    }
    vendor_says(462, thousands);
    receive_gold(gold);
    nation.set_aid(Aid.gold, 0);
    gameEvent?.({ kind: "goldFromRuler", port: g.cur_port, nation: port_nation(), gold });
    ui_refresh_panels();
    vendor_says(FOR_THE_GLORY);
}

/**
 * Ship: one of the ships that the ruler has for the hero, who can name it. It counts as one that the Shipyard of this port has just finished, so there must
 * be room in the fleet, a mate for it, and nothing else being built here. A ship that still waits for him elsewhere isn't counted in the fleet: option `gift_ship_place`. Option `ruler_ships`: see
 * ship_for_title.
 * @addr 1E5F:CAD2
 */
export function palace_cmd_ship_aid(): void {
    if (opt.ruler_ships) {
        ship_for_title();
        return;
    }
    const nation = nation_ptr(port_nation());
    if (nation.aid(Aid.ships) === 0) {
        vendor_says(NOTHING_FOR_YOU);
        return;
    }
    ship_list_free_slots(); // places in docks come first in this list, if there are any
    if (g.list_result(0) < SLOT_DOCK_FIRST || (opt.gift_ship_place ? free_fleet_places() === 0 : fleet_count_active_ships() >= SLOT_DOCK_FIRST)) {
        vendor_says(531);
        return;
    }
    if (fleet_list_free_mates() === 0) {
        vendor_says(532);
        return;
    }
    if (ship_being_built_here() !== undefined) {
        vendor_says(NOTHING_FOR_YOU);
        return;
    }
    const type = nation.aid(Aid.ship_type);
    vendor_says(PROVIDES_SHIP, ship_ptr(u8(SHIP_TEMPLATE_FIRST + type)).name);
    snr_create_pending_ship(type);
    nation.set_aid(Aid.ships, u8(nation.aid(Aid.ships) - 1));
    const slot = ship_being_built_here();
    if (slot !== undefined) {
        const ship = ship_ptr(ship_slot_ptr(slot).ship);
        dialog_vendor_say(NAME_IT);
        ui_name_entry_prompt(2, 8);
        while (name_entry(8, u16(ship.name)) !== Named.done) {
            // it needs a name
        }
        ui_window_close();
        tell_ship_from_ruler(ship);
    }
    vendor_says(552);
    vendor_says(FOR_THE_GLORY);
}
const tell_ship_from_ruler = (ship: Ship): void => gameEvent?.({ kind: "shipFromRuler", port: g.cur_port, nation: port_nation(), type: ship.type, name: plainText(u16(ship.name)) });

/** Option `ruler_ships`: the ship for the lowest of the hero's titles that still has one. It goes into the dock of the Harbor, so he needs neither a mate nor a place in the fleet for it. If the dock is full, it goes on waiting. */
function ship_for_title(): void {
    const { next } = ruler_ships;
    if (!next) {
        vendor_says(NOTHING_FOR_YOU);
        return;
    }
    const ship = new_ship_in_dock(next.type, next.hull);
    if (!ship) {
        vendor_says_ours("ruler_ship_no_room");
        return;
    }
    ruler_ships.take(next);
    vendor_says(PROVIDES_SHIP, ship_ptr(u8(SHIP_TEMPLATE_FIRST + next.type)).name);
    dialog_vendor_say(NAME_IT);
    name_ship(ship);
    tell_ship_from_ruler(ship);
    vendor_says_ours("ruler_ship_in_dock");
    vendor_says(FOR_THE_GLORY);
}

// ------------------------------------------------------------ an enemy
/**
 * The ruler takes 4/5 of the hero's gold and of his account. A debt gets smaller, too. The original calculates with 4 * gold in 32 bits with a sign: from
 * 536,870,912 gold on he gets some instead. And if he still owes something that can't be divided by 100, that counts as 256 gold less
 * (option arrest_fine). Option `too_much_debt`: a debt stays as it is.
 */
function take_four_fifths(): void {
    const account = bank_balance();
    const left = s32(account + ldiv(s32(account * 4), -5));
    g.gold = u32(opt.arrest_fine ? ldiv(g.gold + 4, 5) : g.gold + ldiv(s32(g.gold << 2), -5));
    if (opt.too_much_debt && account < 0) {
        return;
    }
    if (opt.arrest_fine) {
        set_bank_balance(left);
        return;
    }
    const hundreds = s16(ldiv(left, 100));
    g.bank_hundreds = hundreds;
    g.bank_remainder = u8(left - imul16(100, hundreds));
}

/**
 * The guards want to seize the hero, whom this nation hates. A good swordsman escapes. Otherwise he is brought before the ruler, pays, and is forgiven.
 * @addr 1E5F:CC1F
 */
export function palace_arrest(nation: NationId): void {
    const roll = u8(rand_n(150));
    const { swordplay, battle_level } = g.hero;
    const escaped = u8(idiv16(s16(swordplay * battle_level), 100) + swordplay) >= roll;
    const gold = g.gold;
    ui_person_say(g.hero_id);
    text_print_message(escaped ? 446 : 445);
    ui_wait_key_caret();
    ui_window_close();
    pal_fade_to_black();
    if (escaped) {
        timer_wait_tenths(20);
        pal_fade_to_target();
        first_mate_says(448);
    } else {
        building_restore_screen();
        timer_wait_tenths(15);
        pal_fade_to_target();
        ruler_appears();
        ruler_says(449, g.hero.family_name);
        ruler_says(450);
        ruler_says(451);
        ruler_says(1417);
        ruler_says(452);
        take_four_fifths();
        fame_ptr(g.hero_id).set_nation_fame(nation, 100);
        ui_refresh_panels();
    }
    gameEvent?.({ kind: "arrested", port: g.cur_port, nation, escaped, gold: s32(gold - g.gold) });
}

// ------------------------------------------------------------ the door and the menu
/** What a nation thinks of the hero: up to this much he may be seized. */
export const ENEMY = 80;

/** The two parts of Ali's story that only go on at the Sultan's in Istanbul: until then the Harbor there sends him back (in the second one only the Sultan's own subject). */
const SULTAN_WAITS = { hero: 5, port: 2, parts: [[1, 1], [4, 0]] } as const;

function is_story_at_ruler(): boolean {
    const { section, subsection } = g.snr_hero;
    return g.hero_id === SULTAN_WAITS.hero && g.cur_port === SULTAN_WAITS.port && is_own_story_on() && SULTAN_WAITS.parts.some(([s, sub]) => s === section && sub === subsection);
}

/** Without a title the hero only gets in if his own ruler is looking for him. Pirates get in. Option `story_opens_palace`: and Ali, while the Sultan waits for him in his story. */
function is_admitted(): boolean {
    return fame_ptr(g.hero_id).title !== 0 || own_nation() === NATION_NONE
        || (serves_this_ruler() && (job.mission & (Mission.invited | Mission.offered)) !== 0) || (opt.story_opens_palace && is_story_at_ruler());
}

/** The hero can't change sides while he is on a mission, or should go and get one. */
function may_defect(): boolean {
    const { chapter } = job;
    const on_mission = chapter !== 0 && chapter !== STORY_OVER && s16(job.kind) >= FIRST_MISSION;
    return !serves_this_ruler() && !on_mission && (job.mission & (Mission.invited | Mission.offered)) === 0;
}

/**
 * The Palace, from the guard at the door until the player presses Esc in its menu. When a Duke has finished any command, the game is over. Option `too_much_debt`: the guard stops whoever owes the bank
 * too much; only what the hero's own story has to tell at the ruler's is told.
 * @addr 1E5F:CDB4
 */
export function palace_main(): void {
    const nation = port_nation();
    g.palace_ruler = noble_ptr(u8(nation + NOBLE_KING_FIRST));
    const friendship = fame_ptr(g.hero_id).nation_fame(nation);
    if (friendship <= ENEMY && rand_n(100) > friendship) {
        vendor_says(443, g.hero.given_name, g.hero.family_name);
        palace_arrest(nation);
        return;
    }
    if (!is_admitted()) {
        vendor_says(84);
        return;
    }
    if (owes_too_much()) {
        // the Sultan has sent for Ali, and until he has seen him no other building of Istanbul lets him in: that scene goes on
        if (snr_dispatch_protagonist(g.cur_port, BEFORE_THE_RULER) !== 0) {
            vendor_says_ours("palace_owes_too_much");
        }
        return;
    }
    if (fame_ptr(g.hero_id).title === 0) {
        vendor_says(576);
    } else {
        vendor_says(444, hero_title(), g.hero.family_name);
    }
    building_restore_screen();
    with_menu(PALACE_MENU, (items) => {
        let item: u8;
        do {
            if (!may_defect()) {
                g.menu_disabled_mask = GREY.defect;
            }
            if (!serves_this_ruler()) {
                g.menu_disabled_mask |= GREY.gold_and_ship;
            }
            item = building_command(4, items, (i) => g.palace_cmds(i));
            if (item !== CANCELLED && fame_ptr(g.hero_id).title === DUKE && (g.options & DUKE_STORY) !== 0) {
                game_ending(Ending.duke);
            }
            building_restore_screen();
        } while (item !== CANCELLED);
    });
}
