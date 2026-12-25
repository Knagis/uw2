// The hero's mates: who they are, who has which duty, and who speaks for the crew (JohanLi's sailors.md).
import { g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, MATES_MOST } from "../../gen/limits.ts";
import { u16, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_person_say } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { fill_list } from "./lists.ts";
import { text_print_message } from "./messages.ts";
import { person_ptr, supply_ptr } from "./tables.ts";

/** Duties: person_t.post. */
export const Post = { none: 0, commodore: 1, captain: 2, first_mate: 3, bookkeeper: 4, chief_navigator: 5, navigator: 6 } as const;

/** person_t.traits: this person says rough things ("Cap'n" for "Commodore"). */
export const ROUGH = 0x08;

/** The mates in the order of g_mate_roster, which can have gaps. */
export function mates(): PersonId[] {
    const found: PersonId[] = [];
    for (let i = 0; i < MATES_MOST; i++) {
        const person = g.mate_roster(i);
        if (person !== ID_NONE) {
            found.push(person);
        }
    }
    return found;
}

/** Is this person the captain of a ship in the hero's fleet? */
function commands_ship(person: PersonId): boolean {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (supply_ptr(slot).captain === person) {
            return true;
        }
    }
    return false;
}

/** The first mate with this duty (see Post), or ID_NONE. @addr 0000:5A42 */
export function crew_find_by_post(post: u8): PersonId {
    return mates().find((person) => person_ptr(person).post === post) ?? ID_NONE;
}

/** Does the hero or his chief navigator know this? `skill`: a bit of person_t.skills. */
export const navigator_knows = (skill: u8): boolean =>
    [g.hero_id, crew_find_by_post(Post.chief_navigator)].some((person) => person !== ID_NONE && (person_ptr(person).skills & skill) !== 0);

/** Lists the hero and all his mates, as person IDs; returns how many. @addr 0FC4:2F92 */
export function person_list_hero_and_crew(): u16 {
    return fill_list([g.hero_id, ...mates()]);
}

/** Lists all mates in g.list_result; returns how many. @addr 0FC4:2FC1 */
export function fleet_count_mates(): u16 {
    return fill_list(mates());
}

/**
 * Lists those who could become the captain of another ship: the hero himself, if he commands none, and all mates who aren't captains.
 * Returns how many.
 * @addr 0FC4:2FE9
 */
export function fleet_list_free_mates(): u16 {
    const free = mates().filter((person) => person_ptr(person).post > Post.captain);
    return fill_list(commands_ship(g.hero_id) ? free : [g.hero_id, ...free]);
}

/**
 * Who of the `count` people that fleet_list_free_mates has put into g.list_result becomes the captain of a new ship: the first one. Option `captains_without_jobs`: the hero if he is
 * there, else the first mate without a job of his own (Post.navigator), and only if there is none the first one. With nobody it's whoever g.list_result has from before.
 */
export function new_captain(count: u16): PersonId {
    const first = u8(g.list_result(0));
    if (!opt.captains_without_jobs || first === g.hero_id) {
        return first;
    }
    for (let i = 0; i < count; i++) {
        const person = u8(g.list_result(i));
        if (person_ptr(person).post === Post.navigator) {
            return person;
        }
    }
    return first;
}

/**
 * Opens the window of the mate who speaks for the crew, and returns who that is. `order`: duties; the first one that somebody has decides. If
 * there are only others, the last mate speaks, and without any mate somebody with a random face (ID_NONE).
 * @addr 0000:8ED9
 */
export function crew_pick_spokesman(order: readonly u8[]): PersonId {
    const with_duty = order.map(crew_find_by_post).find((person) => person !== ID_NONE);
    const speaker = with_duty ?? mates().at(-1) ?? ID_NONE;
    ui_person_say(speaker);
    return speaker;
}

/** A mate is going to say something about money: opens his window, and the caller writes the text. See crew_pick_spokesman. @addr 0000:8F3F */
export function crew_say_bookkeeper_first(): PersonId {
    return crew_pick_spokesman([Post.bookkeeper, Post.first_mate, Post.chief_navigator, Post.captain, Post.navigator]);
}

/**
 * A mate is going to say something: opens his window, and the caller writes the text, e.g.
 * `crew_say_first_mate_first(); text_print_message(839); ui_wait_key_caret(); ui_window_close();`. See crew_pick_spokesman.
 * @addr 0000:8F64
 */
export function crew_say_first_mate_first(): PersonId {
    return crew_pick_spokesman([Post.first_mate, Post.bookkeeper, Post.chief_navigator, Post.captain, Post.navigator]);
}

/** The window that a mate has just opened: the text, until the player has read it. */
function say_and_close(id: u16, args: readonly number[]): void {
    text_print_message(id, ...args);
    ui_wait_key_caret();
    ui_window_close();
}

/** A mate says something about money, until the player has read it. See crew_say_bookkeeper_first, and text_print_message for `args`. */
export function bookkeeper_says(id: u16, ...args: number[]): void {
    crew_say_bookkeeper_first();
    say_and_close(id, args);
}

/** A mate says something, until the player has read it. See crew_say_first_mate_first, and text_print_message for `args`. */
export function first_mate_says(id: u16, ...args: number[]): void {
    crew_say_first_mate_first();
    say_and_close(id, args);
}

/** Many messages have two versions: `id`, and after it what somebody rough says. ID_NONE is polite. */
export const in_the_words_of = (speaker: PersonId, id: u16): u16 => speaker !== ID_NONE && person_ptr(speaker).traits & ROUGH ? u16(id + 1) : id;

/** first_mate_says for such a message. */
export function first_mate_says_his_way(id: u16, ...args: number[]): void {
    const speaker = crew_say_first_mate_first();
    say_and_close(in_the_words_of(speaker, id), args);
}
