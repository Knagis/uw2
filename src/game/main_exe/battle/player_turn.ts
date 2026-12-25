// The turn of the hero's flagship: its menu, with Move, Attack, Info, Plan, Order, Wait, Item and Escape, until one of them ends the turn. The commands themselves are in player_moves.ts (Move, Attack),
// info.ts, orders.ts (Plan, Order), and here.
import { g } from "../../gen/globals.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { call_handler } from "../../machine/far_call.ts";
import { type s16, u16 } from "../../x86/int.ts";
import { inventory_count_items } from "../core/lists.ts";
import { resumable } from "../core/resume.ts";
import { with_menu } from "../port/building.ts";
import { item_cmd_menu } from "../port/items.ts";
import { ui_popup_menu } from "../ui/menu.ts";
import { own_keys, with_letters } from "../ui/shortcuts.ts";
import { battle_clear_message_box, battle_yes_no } from "./box.ts";
import { begin_course, course_end } from "./hex_picker.ts";
import { battle_hex_distance, battle_hex_in_view, battle_hex_is_exit, col_of, row_of } from "./hexes.ts";
import { battle_unit_leave } from "./losses.ts";
import { say_in_box } from "./player_moves.ts";
import { battle_unit_can_fire_from } from "./range.ts";
import { active_enemies, ships_to_order } from "./ship_marks.ts";
import { battle_check_flagship_lost } from "./units.ts";
import { menu_memory } from "../ui/menu_memory.ts";
import { with_looking } from "../ui/looking.ts";
import { battle_look_around } from "./map_view.ts";

const Say = { end_turn: 775, flee: 776 } as const; // messages

/** "Is it OK to end the turn?" and the like. Afterwards the message box is empty. */
function is_sure(question: u16): boolean {
    say_in_box(question);
    const answer = battle_yes_no();
    battle_clear_message_box();
    return answer !== 0;
}

/** Wait: the flagship does nothing more in this turn. Returns 1 if the player is sure. @addr 0000:B5C1 */
export function battle_menu_wait(): s16 {
    return is_sure(Say.end_turn) ? 1 : 0;
}

/** Item: as in Info in a port. Returns 0: the turn goes on. @addr 0000:B5EA */
export function battle_menu_item(): s16 {
    item_cmd_menu();
    return 0;
}

/** Escape: the flagship leaves at the edge of the map, and the battle is over. Returns 1 if the player is sure. @addr 0000:B5F2 */
export function battle_menu_escape(): s16 {
    if (!is_sure(Say.flee)) {
        return 0;
    }
    battle_unit_leave();
    return 1;
}

const MENU = 50; // MENU.DAT
/** In the order of the menu; their first letters, but T for Item, because I is Info. */
const LETTERS = "MAIPOWTE";
const COMMANDS = 8;
const Command = { attack: 1, plan: 3, order: 4, wait: 5, item: 6, escape: 7 } as const;

/** Says in g.menu_disabled_mask which commands aren't possible now. @addr 0000:B620 */
export function battle_menu_disabled_mask(): void {
    const step = g.battle_course_steps;
    const [col, row] = [col_of(course_end()), row_of(course_end())];
    const can_attack = ({ pos }: BattleUnit): boolean => battle_unit_can_fire_from(g.battle_cur_unit, col, row, g.battle_course_facings(step), col_of(pos), row_of(pos)) !== 0
        || battle_hex_distance(col, row, col_of(pos), row_of(pos)) === 1;
    const others = [...ships_to_order()];
    const grey = (command: number, when: boolean): number => (when ? 1 << command : 0);
    g.menu_disabled_mask = u16(grey(Command.attack, ![...active_enemies()].some(can_attack))
        | grey(Command.plan, others.length === 0)
        | grey(Command.order, !others.some(({ pos }) => battle_hex_in_view(col_of(pos), row_of(pos)) !== 0))
        | grey(Command.item, inventory_count_items() === 0)
        | grey(Command.escape, battle_hex_is_exit(col, row) === 0));
}

/**
 * The player chooses a command, and does it. Returns 1 when his turn is over. Option `more_shortcuts`: letters choose, too, and W doesn't ask whether he is sure. Option `look_around`: he can look
 * around while the menu waits.
 */
function next_command(): s16 {
    const command = with_menu(MENU, (items) => {
        battle_menu_disabled_mask();
        return with_letters(LETTERS, () => with_looking(battle_look_around, () => ui_popup_menu(COMMANDS, items, 0)));
    });
    return command === Command.wait && own_keys.was_used ? 1 : call_handler<s16>(g.battle_command_handlers(command));
}

/**
 * The turn of the hero's flagship, g.battle_cur_unit: the player chooses commands until one of them ends the turn. Returns 0 when the battle is over. Before each menu the game can be saved as a snapshot: nothing of
 * the menu is kept anywhere, so going on there is calling this again. @addr 0000:B77A
 */
export function battle_player_turn_menu(): s16 {
    do {
        menu_memory.forget();
        resumable?.("battle");
        begin_course();
    } while (next_command() === 0);
    return battle_check_flagship_lost();
}
