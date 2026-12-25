// The hero and the fleets beside him: Navigation > Gossip and Battle (sea.md section 14). Both can lead to a battle, and after it the menu doesn't come back.
import { g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { ID_NONE, NATION_NONE } from "../../gen/limits.ts";
import { u16, u8 } from "../../x86/int.ts";
import { battle_start } from "../battle/start.ts";
import { text_print_message } from "../core/messages.ts";
import { person_ptr, port_ptr } from "../core/tables.ts";
import { own_nation } from "../port/controller.ts";
import { meet_debtor_at_sea } from "../port/debts.ts";
import { fleet_draw_mate_card } from "../port/info_cards.ts";
import { Job, job } from "../port/job.ts";
import { tavern_patron_sell_treasure_map } from "../port/pub_guests.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List, NOTHING_CHOSEN, ui_list_window } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ui_person_say } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { fleet_of, nation_of, Order } from "../world/fleets.ts";
import { fleet_list_nearby } from "./nearby.ts";
import { sea_asks, sea_note } from "./notes.ts";

const NEAR = 2; // tiles
const nation_name = (person: PersonId): u16 => g.nation_names(person_ptr(person).nation_flags & 0xF);

// ------------------------------------------------------------ Gossip
/** What a commander says about his orders: the messages are in the order of Order, with a single one for the three kinds of hunting. */
const FIRST_ORDER = 152, NO_ORDERS = 216;
/** fleet_t.mission: none. And what it counts as here if he is after the hero himself. */
const NOTHING_TO_DO = 0xFF, AFTER_HERO = 11;

/** Says what the orders of this commander are. Returns true if he attacks the hero now. */
function says_orders(commander: PersonId): boolean {
    const { mission, target } = fleet_of(commander);
    const hunts = mission >= Order.hunt && mission <= Order.hunt_for_good;
    const order = hunts && target === g.hero_id ? AFTER_HERO : mission;
    switch (order) {
        case NOTHING_TO_DO:
            text_print_message(NO_ORDERS, person_ptr(commander).given_name, nation_name(commander));
            return false;
        case Order.invest:
        case Order.trade:
            text_print_message(u16(FIRST_ORDER + order), port_ptr(target).name);
            return false;
        case Order.hunt:
        case Order.hunt_2:
        case Order.hunt_for_good:
            text_print_message(FIRST_ORDER + Order.hunt, person_ptr(target).given_name, nation_name(target));
            return false;
        case Order.go_home:
        case Order.lie_in_wait:
        case Order.attack_merchants:
            text_print_message(u16(FIRST_ORDER + order));
            return order !== Order.go_home;
        case Order.guard_fleet:
        case Order.guard_port:
        case Order.meet_hero:
        case AFTER_HERO:
            text_print_message(u16(FIRST_ORDER + order - 2));
            return order === AFTER_HERO;
        default: // no fleet has such orders
            return false;
    }
}

/**
 * The commander of another fleet says what he is doing; or he has the map of the treasure that the hero looks for, and sells it. Returns false if he attacks the hero, after
 * the battle. Option `guild_jobs`: a debtor pays, or not; also false after a duel with him. @addr 1E5F:1CAB
 */
export function sea_gossip_fleet(commander: PersonId): boolean {
    ui_person_say(commander);
    if (job.chapter !== 0 && job.kind === Job.treasure && u8(job.target) === commander) {
        tavern_patron_sell_treasure_map();
        ui_window_close();
        return true;
    }
    const debt_is_settled = meet_debtor_at_sea(commander);
    if (debt_is_settled !== undefined) {
        return debt_is_settled;
    }
    const attacks = says_orders(commander);
    ui_wait_key_caret();
    ui_window_close();
    if (attacks) {
        battle_start(commander, g.hero_id, ID_NONE, ID_NONE);
    }
    return !attacks;
}

/** Navigation > Gossip: the player talks to the commanders of the fleets beside him, until Esc. Returns false if there was a battle. @addr 1E5F:261F */
export function cmd_order_negotiate(): boolean {
    for (;;) {
        const count = fleet_list_nearby(NEAR);
        if (count === 0) {
            sea_note(225);
            return true;
        }
        const commander = choose_from_list(List.commodore, count);
        if (commander === undefined) {
            return true;
        }
        if (!sea_gossip_fleet(u8(commander))) {
            return false;
        }
    }
}

// ------------------------------------------------------------ Battle
const Message = { nobody: 778, too_dark: 781, own_nation: 782 } as const;
const DAWN = 15, DUSK = 60; // 5:00 and 20:00 in steps of 20 minutes

/** The player chooses whom to attack, and sees who that is before he says YES. Returns the commander, or ID_NONE. @addr 0FC4:1010 */
export function battle_pick_enemy_fleet(): PersonId {
    for (;;) {
        const count = fleet_list_nearby(NEAR);
        if (count === 0) {
            sea_note(Message.nobody);
            return ID_NONE;
        }
        const row = ui_list_window(List.enemy_fleet, count);
        ui_window_close();
        if (row === NOTHING_CHOSEN) {
            return ID_NONE;
        }
        fleet_draw_mate_card(u8(g.list_result(u16(row))), 15, 0);
        if (ui_yes_no() !== 0) {
            return u8(g.list_result(u16(row)));
        }
    }
}

/** Navigation > Battle: only by day. For a fleet of the hero's own nation the game asks once more, unless he is a pirate. @addr 0FC4:124C */
export function sea_cmd_battle(): void {
    if (g.time_tick < DAWN || g.time_tick >= DUSK) {
        sea_note(Message.too_dark);
        return;
    }
    let enemy: PersonId;
    do {
        enemy = battle_pick_enemy_fleet();
        if (enemy === ID_NONE) {
            return;
        }
    } while (nation_of(person_ptr(enemy).fleet) === own_nation() && own_nation() !== NATION_NONE && !sea_asks(Message.own_nation));
    battle_start(g.hero_id, enemy, ID_NONE, ID_NONE);
}
