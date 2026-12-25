// The Shipyard: its menu, repairs and investments (port.md section 4). Buying is in shipyard_buy.ts, selling in shipyard_trade_in.ts, Remodel in
// shipyard_remodel.ts.
import { G, g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { uint_min } from "../../kl/math.ts";
import { pal_fade_to_target, pal_set_target } from "../../kl/pal/fade.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { s16, s32, u16, u32, u8 } from "../../x86/int.ts";
import { bookkeeper_says } from "../core/crew.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { port_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, used_ships_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ask_number } from "../ui/number_pad.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, vendor_says } from "../ui/talk.ts";
import { building_command, building_restore_screen, with_menu } from "./building.ts";
import { own_support, port_is_capital, port_refresh_controller, shift_support } from "./controller.ts";
import { has_gold, take_gold } from "./gold.ts";
import { port_notes } from "./port_notes.ts";
import { vendor_asks } from "./questions.ts";
import { bookkeeper_said, USED_SHIPS_FOR_SALE } from "./shipyard_buy.ts";
import { fleet_count_active_ships, fleet_recalc_strength } from "./ships.ts";
import { ui_refresh_panels } from "./side_panels.ts";
import { Building } from "./town.ts";

/** Messages. */
const Say = {
    capital: 2, enough: 7, welcome_investment: 8, come_back: 13, so_little: 14, thanks: 15, generous: 16, no_gold_at_all: 28, greeting: 77, in_shape: 204,
    repair_price: 205, not_now: 206, no_gold: 207, get_out: 249, repaired: 1047,
} as const;
const MENU = 22;

const ANGRY = 2; // g.day_flags: the hero has made an insulting offer today
const GREY_USED_SHIP = 2; // g.menu_disabled_mask

// ------------------------------------------------------------ repairs
/** Shipyard > Repair: 20 gold for every point that a ship has lost. @addr 1E5F:E2F4 */
export function shipyard_cmd_repair(): void {
    for (let ships; (ships = fleet_count_active_ships()) !== 0; ) {
        const chosen = choose_from_list(List.ship, ships);
        if (chosen === undefined) {
            return;
        }
        const place = ship_slot_ptr(u8(chosen));
        const type = ship_type_ptr(ship_ptr(place.ship).type);
        const damage = s16(place.max_durability - place.durability - place.turn - place.power + type.turn + type.power);
        if (damage === 0) {
            vendor_says(Say.in_shape);
            continue;
        }
        const price = s32(s16(20 * damage));
        if (!vendor_asks(Say.repair_price, price)) {
            vendor_says(Say.not_now);
            continue;
        }
        if (!has_gold(price)) {
            bookkeeper_says(Say.no_gold);
            continue;
        }
        take_gold(price);
        place.durability = place.max_durability;
        place.turn = type.turn;
        place.power = type.power;
        ui_refresh_panels();
        dialog_vendor_say(Say.repaired);
    }
}

// ------------------------------------------------------------ investments
const INVESTED_MOST = 50000; // a month

/** See shift_support; in the Shipyard the port's Industry decides how much gold is a percent. @addr 1E5F:EAAF */
export function shipyard_invest_support(amount: u16): void {
    shift_support(amount, g.cur_port_economy.industry);
}

/**
 * Shipyard > Invest: raises the Industry at the end of the month and the support for the hero's nation at once. Not in capitals. Option `earned_ships`: enough of it makes him a patron, who gets
 * bigger ships here.
 * @addr 1E5F:ECB4
 */
export function shipyard_cmd_invest(): void {
    const capital = port_is_capital();
    if (capital !== 0) {
        vendor_says(Say.capital, port_ptr(g.cur_port).name, g.nation_names(u8(capital)));
        return;
    }
    const port = g.cur_port_economy;
    if (port.industry_invest >= INVESTED_MOST) {
        vendor_says(Say.enough);
        return;
    }
    dialog_vendor_say(Say.welcome_investment);
    const gold = has_gold(s32(INVESTED_MOST)) ? u16(INVESTED_MOST) : u16(g.gold);
    if (gold === 0) {
        bookkeeper_says(Say.no_gold_at_all);
        return;
    }
    const most = uint_min(gold, u16(INVESTED_MOST - port.industry_invest));
    const amount = u16(ask_number(0, s32(most)) ?? 0);
    if (amount === 0) {
        vendor_says(Say.come_back);
        return;
    }
    vendor_says(amount < 500 ? Say.so_little : amount < 10000 ? Say.thanks : Say.generous);
    port.industry_invest = u16(port.industry_invest + amount);
    shipyard_invest_support(amount);
    if (opt.earned_ships) {
        port_notes.puts_gold(g.cur_port, u32(amount));
    }
    gameEvent?.({ kind: "invested", port: g.cur_port, building: Building.shipyard, gold: amount, support: own_support() });
    port_refresh_controller();
    take_gold(s32(amount));
    ui_refresh_panels();
}

// ------------------------------------------------------------ the menu
function has_used_ships(): boolean {
    const stock = used_ships_ptr(0);
    for (let i = 0; i < USED_SHIPS_FOR_SALE; i++) {
        if (stock.types(i) !== ID_NONE) {
            return true;
        }
    }
    return false;
}

/** The Shipyard, until the player leaves its menu or it throws him out. Option `pad_bookkeeper_offer`: what a bookkeeper has said is forgotten. @addr 1E5F:EDC0 */
export function shipyard_main(): void {
    bookkeeper_said.forget();
    pal_set_target(G.info_palette);
    pal_fade_to_target();
    if (g.day_flags & ANGRY) {
        vendor_says(Say.get_out);
        return;
    }
    g.shipyard_port = port_ptr(g.cur_port);
    dialog_vendor_say(Say.greeting);
    with_menu(MENU, (items) => {
        do {
            if (!has_used_ships()) {
                g.menu_disabled_mask |= GREY_USED_SHIP;
            }
            g.traded_in_ship = g.shipyard_swap_slot = g.shipyard_target_slot = ID_NONE;
            g.shipyard_captain = ID_NONE;
            g.shipyard_is_new_order = 0;
            if (building_command(6, items, (i) => g.shipyard_cmds(i)) === CANCELLED) {
                break;
            }
            building_restore_screen();
        } while ((g.day_flags & ANGRY) === 0);
    });
    bookkeeper_said.forget();
    fleet_recalc_strength(g.hero_fleet);
    pal_select_time_of_day();
    pal_fade_to_target();
}
