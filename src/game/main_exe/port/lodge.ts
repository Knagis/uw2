// The Lodge (port.md section 6): a bed for the night, sailors to talk to and to hire, and who supports the port.
import { G, g } from "../../gen/globals.ts";
import type { NationId, PersonId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEETS, FLEETS_PER_NATION, ID_NONE, NATION_NONE } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { pal_fade_to_black } from "../../kl/pal/fade.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { call_handler } from "../../machine/far_call.ts";
import { ds } from "../../machine/mem.ts";
import { s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { first_mate_says } from "../core/crew.ts";
import { text_print_message } from "../core/messages.ts";
import { nation_ptr, person_ptr, port_economy_ptr, port_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, ui_clear_window_text, ui_lower_face_window, ui_person_say } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { building_command, building_restore_screen, is_greeted, ui_draw_parchment, with_menu } from "./building.ts";
import { owes_debt } from "./debts.ts";
import { CONTROLLER } from "./controller.ts";
import { IN_THE_PUB, kind_of_fleet, port_collect_present_sailors, tavern_patron_gossip, tavern_patron_hire } from "./pub_guests.ts";

const MENU = 4, SAILOR_MENU = 3, KINDS_OF_FLEETS = 2; // in MENU.DAT
const CHECK_IN = 0; // item of the menu
const PORT_INFO = 4; // bit of g.menu_disabled_mask

const SLEEPS = 0x80; // g.day_flags: the hero sleeps until midnight

/** An entry of g.list_result that says: they are all in the Pub. */
const NOT_HERE: s16 = ID_NONE;

// ------------------------------------------------------------ Gossip
/**
 * Lists the people who are in this port and stay at the Lodge, as person IDs; returns how many. If there are only people in the Pub, the first
 * entry is 0xFF, and it returns how many those are.
 * @addr 0FC4:314C
 */
export function lodge_collect_sailors(): u16 {
    const in_port = port_collect_present_sailors();
    let n: u16 = 0;
    for (let i = 0; i < in_port; i++) {
        const person = g.list_result(i);
        if ((person_ptr(u8(person)).traits & IN_THE_PUB) === 0) {
            g.set_list_result(n++, person);
        }
    }
    if (n === 0) {
        g.set_list_result(0, NOT_HERE);
        return in_port;
    }
    return n;
}

/** Like lodge_collect_sailors, but returns 0 if nobody is here; then the first mate or another guest has said so. @addr 1E5F:AC56 */
export function lodge_collect_and_list(): u16 {
    const count = lodge_collect_sailors();
    if (count === 0) {
        first_mate_says(67);
        return 0;
    }
    if (g.list_result(0) === NOT_HERE) {
        ui_lower_face_window(port_ptr(g.cur_port).flags & CONTROLLER, g.lodge_gossip_face);
        text_print_message(68);
        ui_wait_key_caret();
        ui_window_close();
        return 0;
    }
    return count;
}

/** The functions of the Pub that follow talk to this person. */
function talk_to(person: PersonId): void {
    g.tavern_patron_id = person;
    g.tavern_patron = person_ptr(person);
}

/** @addr 1E5F:993D */
export function lodge_patron_gossip(person: PersonId): s16 {
    talk_to(person);
    return tavern_patron_gossip();
}

/** In contrast to the Pub, his loyalty doesn't matter. @addr 1E5F:994D */
export function lodge_patron_hire(person: PersonId): s16 {
    talk_to(person);
    return tavern_patron_hire(0);
}

/** Meet, in the menu for a sailor. @addr 1E5F:ACA9 */
export function lodge_sailor_cmd_meet(): void {
    lodge_patron_gossip(g.lodge_sailor);
}

/** Hire, in the menu for a sailor. @addr 1E5F:ACB2 */
export function lodge_sailor_cmd_hire(): void {
    lodge_patron_hire(g.lodge_sailor);
}

const POST_COMMODORE = 1, POST_CAPTAIN = 2;

/** Somebody in another fleet says who he is. `kinds`: the texts of KINDS_OF_FLEETS. */
function introduces_himself({ given_name, family_name, fleet, post }: Person, kinds: u16): void {
    const nation = g.nation_names(udiv16(fleet, FLEETS_PER_NATION));
    const kind = ds.rd16(kinds + 2 * kind_of_fleet(fleet));
    if (post === POST_COMMODORE) {
        text_print_message(73, family_name, nation, kind);
    } else {
        text_print_message(74, given_name, g.post_names(post === 0 ? POST_CAPTAIN : post), kind, nation);
    }
}

/**
 * Someone at the Lodge, whose window is open already, says something; then the player can meet or hire him. The hero's own people and
 * pirates have nothing more to say; option `guild_jobs`: but the hero asks one who owes gold to the bank. Returns 0 for the hero's own people, else 1.
 * @addr 1E5F:ACBB
 */
export function lodge_sailor_exchange(id: PersonId): s16 {
    const say = (message: u16): void => {
        text_print_message(message);
        ui_wait_key_caret();
    };
    return with_menu(KINDS_OF_FLEETS, (kinds) => with_menu(SAILOR_MENU, (items) => {
        const person = person_ptr(id);
        g.lodge_sailor = id;
        g.lodge_sailor_person = person;
        const { fleet } = person;
        if (fleet === g.hero.fleet) {
            say(u16(69 + rand_n(3)));
            return 0;
        }
        if (fleet >= FLEET_PIRATE_FIRST && fleet < FLEETS.count) {
            say(u16(859 + rand_n(2)));
            if (owes_debt(id)) {
                lodge_patron_gossip(id);
            }
            return 1;
        }
        say(72);
        ui_clear_window_text();
        if (fleet === ID_NONE) {
            text_print_message(75);
        } else {
            introduces_himself(person, kinds);
        }
        building_command(2, items, (item) => g.lodge_sailor_cmds(item));
        return 1;
    }));
}

/** Gossip: talk to the people at the Lodge, one after another. @addr 1E5F:AE56 */
export function lodge_cmd_gossip(): void {
    for (let count; (count = lodge_collect_and_list()) !== 0; ) {
        building_restore_screen();
        const chosen = choose_from_list(List.person, count);
        if (chosen === undefined) {
            return;
        }
        const person = u8(chosen);
        ui_person_say(person);
        lodge_sailor_exchange(person);
        ui_window_close();
    }
}

// ------------------------------------------------------------ the others
/** Check In: the hero sleeps until the next morning. It costs nothing. The calendar sees g.day_flags and does the rest. @addr 1E5F:AE9B */
export function lodge_cmd_check_in(): void {
    g.day_flags |= SLEEPS;
    pal_fade_to_black();
}

/** Port Info: how much the port supports each nation, and which one it belongs to. @addr 1E5F:AEA6 */
export function lodge_cmd_port_info(): void {
    const economy = port_economy_ptr(g.cur_port);
    const controller = port_ptr(g.cur_port).flags & CONTROLLER;
    ui_draw_parchment();
    text_set_pos(35, 152);
    text_puts(G.str_support_title);
    for (let nation: NationId = 0; nation < NATION_NONE; nation++) {
        const y = (nation + 11) * 16;
        text_set_pos(21, y);
        text_printf(G.fmt_support, g.nation_names(nation), economy.support(nation));
        if (nation === controller) {
            text_set_pos(46, y);
            text_puts(G.str_support_ally);
        }
    }
    ui_wait_key_caret();
}

/** Does the current port belong to a nation for good? Then Port Info has nothing to say. */
function is_capital(): boolean {
    for (let nation: NationId = 0; nation < NATION_NONE; nation++) {
        if (nation_ptr(nation).capital_port === g.cur_port) {
            return true;
        }
    }
    return false;
}

/** The Lodge, from the greeting until the hero goes to bed or the player presses Esc in its menu. @addr 1E5F:AF53 */
export function lodge_main(): void {
    if (is_greeted()) {
        dialog_vendor_say(66);
    }
    g.lodge_gossip_face = u16(rand_n(0x3FFF) | 0xC000);
    with_menu(MENU, (items) => {
        let item: u8;
        do {
            if (is_capital()) {
                g.menu_disabled_mask = PORT_INFO;
            }
            item = building_command(3, items, (i) => g.lodge_cmds(i));
            building_restore_screen();
        } while (item !== CANCELLED && item !== CHECK_IN);
    });
}
