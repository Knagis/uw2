// Residences: in 12 ports somebody lives there with whom the hero can do business (port.md section 6). Here are the two teachers; the collectors are in
// collector.ts, the cartographers in cartographer.ts.
import { g } from "../../gen/globals.ts";
import { NOBLES } from "../../gen/limits.ts";
import type { Noble, Person } from "../../gen/types.ts";
import { uint_min } from "../../kl/math.ts";
import { call_handler } from "../../machine/far_call.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, imul16, s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { first_mate_says } from "../core/crew.ts";
import { noble_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ui_named_panel_open, ui_talk_message } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { has_gold, take_gold } from "./gold.ts";
import { ui_refresh_panels } from "./side_panels.ts";

// ------------------------------------------------------------ whoever lives here
/** What this person does: noble_t.kind. */
export const Kind = { collector: 0, cartographer: 1 } as const;
/** noble_t.contract: the hero has a contract with this person; and how much less than 5 parts of the price this person pays. */
export const CONTRACT = 0x10, PAYS_LESS = 3;

export const has_contract = (): boolean => (g.residence_noble.contract & CONTRACT) !== 0;
/** Parts of the price that this person pays, 2 to 5. */
export const pays_parts = (): u8 => u8(5 - (g.residence_noble.contract & PAYS_LESS));

/** The window of whoever lives here, for person_says and person_asks. It stays open until ui_window_close. */
export function person_appears(): void {
    ui_named_panel_open(g.residence_noble.portrait, u16(g.residence_noble.name));
}
/** The person who lives here says something, until the player has read it. */
export function person_says(id: u16, ...args: number[]): void {
    ui_talk_message(id, ...args);
    ui_wait_key_caret();
}
/** The person who lives here asks something. True: YES. */
export function person_asks(id: u16, ...args: number[]): boolean {
    ui_talk_message(id, ...args);
    return ui_yes_no() !== 0;
}

/** The hero has a contract with this person from now on, and with nobody else who does the same. */
export function sign_contract(person: Noble): void {
    for (let i = 0; i < NOBLES.count; i++) {
        const other = noble_ptr(i);
        if (other.kind === person.kind) {
            other.contract = u8(other.contract & ~CONTRACT);
        }
    }
    person.contract = u8(person.contract | CONTRACT);
    gameEvent?.({ kind: "contractSigned", port: g.cur_port, with: person.kind === Kind.collector ? "collector" : "cartographer" });
}

// ------------------------------------------------------------ lessons
/** person_t.skills: what can be learned. */
export const Skill = { gunnery: 4, cartography: 8, celestial_navigation: 0x10 } as const;

/** One of his seven abilities, in the order of g.ability_names. */
function ability_of({ leadership, seamanship, knowledge, intuition, courage, swordplay, charm }: Person, which: u8): u8 {
    return [leadership, seamanship, knowledge, intuition, courage, swordplay, charm][which]!;
}

const ABILITIES = 3; // that each skill needs

/**
 * The first ability in which the hero isn't good enough to learn something: its place in the list, 0 to 2. `ability`: which ones he needs; `least`: how much
 * of each. Undefined: he can learn it.
 */
export function missing_ability(ability: (place: u16) => u8, least: readonly u8[]): u16 | undefined {
    for (let place = 0; place < ABILITIES; place++) {
        if (ability_of(g.hero, ability(place)) < least[place]!) {
            return place;
        }
    }
    return undefined;
}

const MOST: u16 = 60_000;

/**
 * What a lesson costs: the less the more Charm the hero has, from 60,000 down to 43,800 gold. The original cuts the price to 16 bits before it compares it
 * with 60,000, so with a Charm from 5 to 49 it's something between 4,464 and 55,528 (option lesson_price_wrap).
 */
export function lesson_price(): u16 {
    const price = imul16(100, s16(idiv16(5000, udiv16(g.hero.charm, 5) + 1) + 200));
    return opt.lesson_price_wrap && price > MOST ? MOST : uint_min(u16(price), MOST);
}

/** The hero pays and has the skill from now on. */
export function learn(skill: typeof Skill[keyof typeof Skill], price: u16): void {
    take_gold(s32(price));
    g.hero.skills = u8(g.hero.skills | skill);
    gameEvent?.({ kind: "skillLearned", port: g.cur_port, skill, price });
}

/** Says what the hero needs to learn something, if he isn't good enough. Returns whether he can learn it. `needs`: message "You need %s ..." */
function is_good_enough(ability: (place: u16) => u8, least: readonly u8[], needs: u16, come_back: u16): boolean {
    const missing = missing_ability(ability, least);
    if (missing === undefined) {
        return true;
    }
    person_says(needs, g.ability_names(ability(missing)));
    person_says(come_back, least[missing]!);
    return false;
}

/** Professor Juliano and the hero agree on a lesson, or not. Returns the price. */
function agree_on_navigation(): u16 | undefined {
    if (!person_asks(1420)) {
        return undefined;
    }
    if (g.hero.skills & Skill.celestial_navigation) {
        person_says(751);
        return undefined;
    }
    if (!is_good_enough((place) => g.navigation_abilities(place), [70, 80, 70], 752, 1079)) {
        return undefined;
    }
    const price = lesson_price();
    person_says(503, price);
    if (!has_gold(s32(price))) {
        person_says(504);
        return undefined;
    }
    return person_asks(505) ? price : undefined;
}

/** Professor Juliano in Naples teaches Celestial Navigation. @addr 2DFF:0A40 */
export function residence_celestial_navigation(): void {
    person_appears();
    person_says(750);
    const price = agree_on_navigation();
    if (price !== undefined) {
        learn(Skill.celestial_navigation, price);
    }
    person_says(753);
    if (price !== undefined) {
        ui_refresh_panels();
    }
    ui_window_close();
}

/** Dr. Wolf and the hero agree on a lesson, or not. Returns the price. */
function agree_on_gunnery(): u16 | undefined {
    if (!person_asks(743)) {
        return undefined;
    }
    if (g.hero.skills & Skill.gunnery) {
        person_says(744);
        return undefined;
    }
    if (!is_good_enough((place) => g.gunnery_abilities(place), [75, 65, 80], 745, 1080)) {
        return undefined;
    }
    const price = lesson_price();
    if (!person_asks(567, price)) {
        return undefined;
    }
    if (!has_gold(s32(price))) {
        person_says(747);
        return undefined;
    }
    return price;
}

/** Dr. Wolf in Hamburg teaches Gunnery. @addr 2DFF:0B9C */
export function residence_gunnery_lesson(): void {
    person_appears();
    const price = agree_on_gunnery();
    person_says(749);
    if (price !== undefined) {
        learn(Skill.gunnery, price);
        ui_refresh_panels();
    }
    ui_window_close();
}

// ------------------------------------------------------------ the door
/** A Residence: whoever lives in this port, or a locked door. @addr 2DFF:0CD7 */
export function residence_dispatch(): void {
    for (let i = 0; i < NOBLES.count; i++) {
        g.residence_noble = noble_ptr(i);
        if (g.residence_noble.port === g.cur_port) {
            call_handler(g.residence_handlers(g.residence_noble.kind));
            return;
        }
    }
    g.residence_noble = noble_ptr(NOBLES.count);
    first_mate_says(933);
}
