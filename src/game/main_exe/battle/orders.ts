// The commands Plan and Order of the hero's flagship: what his other ships do when it's their turn (battle.md section 8). The plan is for the whole fleet and is kept in the orders of the flagship itself,
// which nobody else needs; Order changes those of a single ship. Both are written into the message box, and a cursor there chooses what to change.
import { G, g } from "../../gen/globals.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { plainText } from "../../machine/text_trace.ts";
import { s16, type u16, u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { set_hit_rect } from "../ui/menu.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { ship_in_battle } from "./battle_scene.ts";
import { battle_clear_message_box } from "./box.ts";
import { battle_pick_enemy_ship, battle_pick_own_ship, panel_follows_cursor } from "./hex_picker.ts";
import { battle_panel_guard, battle_panel_show } from "./map_view.ts";
import { Mark, marks } from "./hexes.ts";
import { marks_away, say_in_box } from "./player_moves.ts";
import { battle_mark_enemy_ships, battle_mark_own_ships } from "./ship_marks.ts";
import { NO_SHIP, Role, UnitOrder } from "./units.ts";

const Say = { give_orders: 773, target: 774 } as const; // messages
const SETTINGS = 3;
const TEXT_COLUMN = 54;

/** Does the ship have this order? */
const has = (unit: BattleUnit, order: number): boolean => (unit.orders & order) !== 0;
/** The order becomes its opposite. */
function toggle(unit: BattleUnit, order: number): void {
    unit.orders = u8(unit.orders ^ order);
}

/** For the mouse: a click outside of the message box is Esc. */
const box_is_menu = (): void => set_hit_rect(SETTINGS, 424, 328, 192, 152);

/** Runs `change`. If the ship has other orders afterwards, listeners hear of it. */
function change_orders(unit: BattleUnit, change: () => void): void {
    const { orders, target } = unit;
    change();
    if (unit.orders !== orders || unit.target.p !== target.p) {
        gameEvent?.({ kind: "ordersChanged", ship: ship_in_battle(unit), orders: unit.orders });
    }
}

/** Lets the player choose one of the three settings whose names these are, addresses of texts. CANCELLED: Esc. */
function pick_setting(columns: u8, names: readonly (readonly u16[])[]): u8 {
    const labels = names.map((texts) => texts.map((p) => plainText(p).trim()).join(" "));
    return itemLabels.during({ names: labels }, () => ui_grid_picker(SETTINGS, columns, Grid.cancellable));
}

// ------------------------------------------------------------ Plan
/** What can be changed in Plan: each is one thing with its bit set and another without it. */
const PLAN = [UnitOrder.flee, UnitOrder.fight_back, UnitOrder.chase] as const;

/** The plan as the player sees it: "Fight", "Pack", "Chase". Addresses of the texts. (That "Pack" is the order to fight back is the original's.) */
function plan_names(): readonly u16[] {
    const unit = g.battle_cur_unit;
    return [
        has(unit, UnitOrder.flee) ? G.str_plan_flee : G.str_plan_fight,
        has(unit, UnitOrder.fight_back) ? G.str_plan_pack : G.str_plan_fanout,
        has(unit, UnitOrder.chase) ? G.str_plan_chase : G.str_plan_defend,
    ];
}

/** Writes the plan in one line. @addr 0000:B12A */
export function battle_print_plan(): void {
    plan_names().forEach((name) => text_printf(name));
    g.con_bg = 7;
}

/**
 * The plan that the flagship has now goes to a ship. Who chases also attacks, and who defends doesn't. `changed`: only these bits of PLAN. In the original it's always all of them, so a ship loses its
 * own order to attack, too.
 */
function give_plan(unit: BattleUnit, changed: number): void {
    const plan = g.battle_cur_unit.orders;
    const bits = changed & UnitOrder.chase ? changed | UnitOrder.attack : changed;
    const wanted = plan & UnitOrder.chase ? plan | UnitOrder.attack : plan & ~UnitOrder.attack;
    unit.orders = u8((unit.orders & ~bits) | (wanted & bits));
}

/**
 * Plan: shows the plan as it was, and below it as it is now, where the player can change it until he presses Esc. Then all his other ships have it. In the original also if he has changed nothing,
 * and as the plan begins without Chase, opening Plan and closing it turns "Attack" into "Escape" in the orders of every ship. Option `plan_changes_orders`: only what he has chosen here goes to the
 * ships. Returns 0: the turn goes on. @addr 0000:B17B
 */
export function battle_menu_plan(): s16 {
    battle_clear_message_box();
    text_puts(G.str_plan_before_colors);
    battle_print_plan();
    text_puts(G.str_plan_before_end);
    for (let i = 0; i < SETTINGS; i++) {
        set_hit_rect(i, s16(56 * i + 440), 368, 48, 16);
    }
    box_is_menu();
    let changed = 0;
    for (;;) {
        g.con_bg = 0;
        text_set_pos(57, 352);
        text_puts(G.str_plan_arrow_colors);
        text_printf(G.str_plan_arrows);
        text_set_pos(TEXT_COLUMN, 368);
        text_puts(G.str_plan_colors);
        battle_print_plan();
        text_puts(G.str_plan_end);
        const chosen = pick_setting(SETTINGS, plan_names().map((name) => [name]));
        if (chosen === CANCELLED) {
            break;
        }
        toggle(g.battle_cur_unit, PLAN[chosen]!);
        changed |= PLAN[chosen]!;
    }
    for (let unit = g.battle_cur_unit.next; unit.p !== 0; unit = unit.next) {
        change_orders(unit, () => give_plan(unit, opt.plan_changes_orders ? changed : UnitOrder.flee | UnitOrder.fight_back | UnitOrder.chase));
    }
    battle_clear_message_box();
    return 0;
}

// ------------------------------------------------------------ Order
const HELPER_SIDE = 0x20; // unit.role: side 2 or 3

/** The address of the text that says whose ship the target is, `enemy` or `support` (who helps him), and of the one that says which. */
export const target_names = ({ role }: BattleUnit, enemy: u16, support: u16): readonly [whose: u16, which: u16] =>
    [(role & HELPER_SIDE) === 0 ? enemy : support, g.fleet_slot_labels(role & Role.number)];

/**
 * Marks some ships, asks this, and lets the player choose one of them. NO_SHIP: none is in view, or Esc. Option `panel_shows_ship`: the panel shows the one under the cursor, and afterwards what it
 * showed before, or with `keep` the chosen ship.
 */
function choose_ship(mark: () => s16, question: u16, pick: () => BattleUnit, keep: boolean): BattleUnit {
    marks.fill(Mark.no_ship);
    if (mark() === 0) {
        return NO_SHIP;
    }
    say_in_box(question);
    const unit = panel_follows_cursor(pick, keep);
    marks_away();
    return unit;
}

/** "Give orders to which ship?" NO_SHIP: none. Option `panel_shows_ship`: the panel shows the chosen ship afterwards. @addr 0000:B2DE */
export function battle_select_own_ship(): BattleUnit {
    return choose_ship(battle_mark_own_ships, Say.give_orders, battle_pick_own_ship, true);
}

/** "Select your target." NO_SHIP: none. @addr 0000:B497 */
export function battle_assign_target(): BattleUnit {
    return choose_ship(battle_mark_enemy_ships, Say.target, battle_pick_enemy_ship, false);
}

/** The three orders of a ship as the player sees them. Addresses of the texts. */
const order_names = (unit: BattleUnit): readonly (readonly [order: u16, ...is: u16[]])[] => [
    [G.str_orders_tactic, has(unit, UnitOrder.attack) ? G.str_orders_attack : G.str_orders_escape],
    [G.str_orders_method, has(unit, UnitOrder.fire) ? G.str_orders_fire : G.str_orders_rush],
    [G.str_orders_target, ...has(unit, UnitOrder.has_target) ? target_names(unit.target, G.str_orders_enemy, G.str_orders_support) : [G.str_orders_delegate]],
];

/** Writes the orders of a ship into the message box, each in a line, and says where they are for the cursor. @addr 0000:B339 */
export function battle_order_panel(unit: BattleUnit): void {
    const [tactic, method, target] = order_names(unit);
    text_puts(G.str_orders_colors);
    text_set_pos(TEXT_COLUMN, 336);
    text_printf(tactic![0]);
    text_puts(G.str_orders_tactic_color);
    text_printf(tactic![1]!);

    text_set_pos(TEXT_COLUMN, 352);
    text_puts(G.str_orders_method_color);
    text_printf(method![0]);
    text_puts(G.str_orders_method_color_2);
    text_printf(method![1]!);

    text_set_pos(TEXT_COLUMN, 368);
    text_puts(G.str_orders_target_color);
    text_printf(target![0]);
    text_puts(G.str_orders_target_color_2);
    if (has(unit, UnitOrder.has_target)) {
        text_printf(target![1]!);
        text_printf(G.fmt_orders_target, target![2]!);
    } else {
        text_puts(G.str_orders_space);
        text_puts(target![1]!);
    }
    for (let i = 0; i < SETTINGS; i++) {
        set_hit_rect(i, 496, s16(16 * i + 336), 128, 16);
    }
    box_is_menu();
    g.con_bg = 7;
    text_puts(G.str_orders_end);
}

/** Lets the player choose one of the orders of a ship and changes it. Who attacks also chases. Choosing the target of a ship that has one takes it away. Returns false for Esc. */
function change_one(unit: BattleUnit): boolean {
    battle_order_panel(unit);
    switch (pick_setting(1, order_names(unit))) {
        case 0:
            toggle(unit, UnitOrder.attack);
            unit.orders = u8(has(unit, UnitOrder.attack) ? unit.orders | UnitOrder.chase : unit.orders & ~UnitOrder.chase);
            return true;
        case 1:
            toggle(unit, UnitOrder.fire);
            return true;
        case 2:
            toggle(unit, UnitOrder.has_target);
            unit.target = has(unit, UnitOrder.has_target) ? battle_assign_target() : NO_SHIP;
            if (unit.target.p === 0) {
                unit.orders = u8(unit.orders & ~UnitOrder.has_target);
            }
            return true;
        default:
            return false;
    }
}

/** The player changes the orders of a ship until he presses Esc. Option `panel_shows_ship`: the panel shows that ship meanwhile, and the flagship afterwards. @addr 0000:B4F2 */
export function battle_edit_ship_orders(unit: BattleUnit): void {
    battle_clear_message_box();
    battle_panel_show(unit);
    battle_panel_guard(() => change_orders(unit, () => {
        while (change_one(unit)) {
            // and the next one
        }
    }));
    battle_panel_show(undefined);
    battle_clear_message_box();
}

/** Order: the player chooses ships, one after the other, and changes the orders of each, until Esc. Returns 0: the turn goes on. @addr 0000:B5AA */
export function battle_menu_order(): s16 {
    for (let unit; (unit = battle_select_own_ship()).p !== 0; ) {
        battle_edit_ship_orders(unit);
    }
    return 0;
}
