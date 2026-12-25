// Ashore the crew repairs the ships with the lumber on board (sea.md section 10). In a port that's the shipyard's business.
import { G, g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { FLEET_SHIPS } from "../../gen/limits.ts";
import type { ShipSlot } from "../../gen/types.ts";
import { uint_min } from "../../kl/math.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, mul16, s16, s32, shl16, u16, u8 } from "../../x86/int.ts";
import { crew_say_first_mate_first, first_mate_says } from "../core/crew.ts";
import { text_print_message } from "../core/messages.ts";
import { ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { fleet_count_active_ships, fleet_recalc_strength, is_ship } from "../port/ships.ts";
import { gfx_draw_long_bar_frame, gfx_fill_long_bar } from "../ui/bars.ts";
import { List, ListFlag, ui_list_window } from "../ui/list.ts";
import { set_hit_rect } from "../ui/menu.ts";
import { ask_number } from "../ui/number_pad.ts";
import { CANCELLED, Grid, ui_grid_picker } from "../ui/picker.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { sea_draw_side_panel } from "./side_panels.ts";

const Message = { all_whole: 418, no_lumber: 419, nothing_missing: 420, how_much_lumber: 421 } as const;
const POINTS_PER_LUMBER = 5;

/** What can be repaired: the text, where it is in the window, how many columns wide, and the format of the numbers behind it. */
const VALUES = [
    { text: 1380, y: 112, width: 10, format: G.fmt_repair_durability },
    { text: 1381, y: 144, width: 7, format: G.fmt_repair_tacking },
    { text: 1382, y: 176, width: 5, format: G.fmt_repair_power },
] as const;
const LEFT = 24, RIGHT = 43, NUMBERS = 11, BAR = 2; // columns
const BAR_BELOW = 20; // pixels

/** The same three values of a ship: what they are now, and what they can be at most. */
function values_of(ship: ShipSlot): readonly (readonly [now: u8, most: u8])[] {
    const type = ship_type_ptr(ship_ptr(ship.ship).type);
    return [[ship.durability, ship.max_durability], [ship.turn, type.turn], [ship.power, type.power]];
}

/** The player chooses a ship. Returns its place in the list, -1 for Esc. @addr 2DFF:66C2 */
export function ui_ship_list_repair(): s16 {
    return ui_list_window(List.ship_repair | ListFlag.close, fleet_count_active_ships());
}

/** Opens the window about a ship, still without the numbers, and returns true. If nothing is missing, the mate says so, and there is no window. @addr 2DFF:66D2 */
export function shore_repair_stat_window(ship: ShipSlot): boolean {
    if (values_of(ship).every(([now, most]) => now === most)) {
        first_mate_says(Message.all_whole);
        return false;
    }
    ui_window_open(20, 96, 24, 128, 0);
    g.text_right = RIGHT;
    g.text_left = LEFT;
    for (const { text, y } of VALUES) {
        text_set_pos(s16(g.text_left), y);
        text_print_message(text);
        gfx_draw_long_bar_frame(s16(g.text_left + BAR), s16(y + BAR_BELOW));
    }
    return true;
}

/** Writes the numbers and the bars into that window, and says where the cursor can go. @addr 2DFF:67AD */
export function shore_repair_draw_bars(ship: ShipSlot): void {
    g.text_left = LEFT;
    g.text_right = RIGHT;
    text_puts(G.str_repair_colors);
    g.menu_count = VALUES.length;
    values_of(ship).forEach(([now, most], i) => {
        const { y, width, format } = VALUES[i]!;
        set_hit_rect(i, s16(shl16(g.text_left, 3)), y, 8 * width, 16);
        text_set_pos(s16(g.text_left + NUMBERS), y);
        text_printf(format, now, most);
        gfx_fill_long_bar(s16(g.text_left + BAR), s16(y + BAR_BELOW), idiv16(mul16(100, now), most));
    });
    set_hit_rect(VALUES.length, 160, 96, 192, 128);
}

/** Takes lumber from the ships, from the first ones first. @addr 2DFF:692D */
export function shore_use_lumber(amount: u16): void {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_ship(ship_slot_ptr(slot))) {
            const supply = supply_ptr(slot);
            const taken = uint_min(supply.lumber, amount);
            supply.lumber = u16(supply.lumber - taken);
            amount = u16(amount - taken);
        }
    }
}

/** All the lumber of the fleet. */
function lumber_on_board(): u16 {
    let lumber: u16 = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_ship(ship_slot_ptr(slot))) {
            lumber = u16(lumber + supply_ptr(slot).lumber);
        }
    }
    return lumber;
}

/** The player says how much lumber to use for one value of a ship (see VALUES), 5 points for each. @addr 2DFF:6986 */
export function shore_repair_stat(slot: ShipSlotId, stat: u8): void {
    const lumber = lumber_on_board();
    if (lumber === 0) {
        first_mate_says(Message.no_lumber);
        return;
    }
    const ship = ship_slot_ptr(slot);
    const [now, most] = values_of(ship)[stat]!;
    const missing = s16(most - now);
    if (missing === 0) {
        first_mate_says(Message.nothing_missing);
        return;
    }
    const useful = uint_min(lumber, u16(idiv16(s16(missing + POINTS_PER_LUMBER - 1), POINTS_PER_LUMBER)));
    crew_say_first_mate_first();
    text_print_message(Message.how_much_lumber, useful);
    const amount = ask_number(0, s32(s16(useful)));
    ui_window_close();
    if (amount === undefined) {
        return;
    }
    shore_use_lumber(u16(amount));
    sea_draw_side_panel();
    const repaired = u8(uint_min(most, u16(now + POINTS_PER_LUMBER * amount)));
    if (stat === 0) {
        ship.durability = repaired;
    } else if (stat === 1) {
        ship.turn = repaired;
    } else {
        ship.power = repaired;
    }
    if (amount !== 0) {
        gameEvent?.({ kind: "shipRepaired", ship: slot, value: stat, by: u8(repaired - now), lumber: u16(amount) });
    }
}

/** Repair: the player chooses a ship and then what to repair, again and again until Esc. @addr 2DFF:6B1C */
export function shore_repair(): void {
    for (let row = ui_ship_list_repair(); row >= 0; row = ui_ship_list_repair()) {
        const slot = u8(g.list_result(u16(row)));
        const ship = ship_slot_ptr(slot);
        if (!shore_repair_stat_window(ship)) {
            continue;
        }
        for (;;) {
            shore_repair_draw_bars(ship);
            const stat = ui_grid_picker(u8(g.menu_count), 1, Grid.cancellable);
            if (stat === CANCELLED) {
                break;
            }
            shore_repair_stat(slot, stat);
        }
        ui_window_close();
    }
    fleet_recalc_strength(g.hero_fleet);
}
