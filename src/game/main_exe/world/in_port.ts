// What the computer's fleets do in a port: merchants invest and trade there, and at home every fleet is repaired, sells its goods and gets something
// new to do (JohanLi's fleet-objectives.md, "Investing and trading").
import { g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, PRICE_CATEGORIES } from "../../gen/limits.ts";
import { type Fleet, type PortEconomy, WorldPos } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { mul16, s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { nation_ptr, port_economy_ptr, port_ptr, region_prices_ptr } from "../core/tables.ts";
import { NATIONS_WITH_PORTS } from "../port/controller.ts";
import { level_paid, set_level_asked, set_level_paid } from "../port/market_month.ts";
import { market_goods_category, PRICE_LEVEL_BASE } from "../port/market_prices.ts";
import { fleet_recalc_strength } from "../port/ships.ts";
import { is_beside_merchant } from "./escorts.ts";
import { fleet_of, FleetFlag, is_free_pirate, is_livelier, Order, nation_of, position, set_place } from "./fleets.ts";
import { new_money } from "./fleet_refill.ts";
import { counts_in_port, gets_orders, merchant_sails_on, money_to_spend, patrols, spends_own_money, stays_for_escort } from "./nation_fleets.ts";
import { days_in_port, npc_objective_argument, npc_select_objective } from "./orders.ts";
import { pirate_gets_orders } from "./pirates_at_sea.ts";

/** One day less for g.port_fleet to wait. Returns how many days are left. @addr 2DFF:627F */
export function npc_dec_arrival_delay(): u16 {
    if (g.port_fleet.days > 0) {
        g.port_fleet.days--;
    }
    return g.port_fleet.days;
}

const ITEMS_ON_BOARD = 4, FIRST_ITEM = 50, ITEMS_TO_FIND = 20;

/**
 * g.port_fleet is at home. When it has waited long enough, it sells its goods (which makes everything cheaper there), is repaired, perhaps finds an
 * item, gets new money, and then something to do. It may also be in another port, if it has to wait there for others of its kind. Option `livelier_seas`: see world/nation_fleets.ts and
 * world/pirates_at_sea.ts.
 * @addr 2DFF:6296
 */
export function npc_home_turnaround(): void {
    if (npc_dec_arrival_delay() !== 0) {
        return;
    }
    const fleet = g.port_fleet;
    if (fleet.cargo_goods !== ID_NONE && counts_in_port(g.fleet_skip)) {
        const port = port_economy_ptr(fleet.target);
        const sold = market_goods_category(fleet.cargo_goods);
        for (let goods = 0; goods < PRICE_CATEGORIES; goods++) {
            const fall = u16(rand_n(3) + (goods === sold ? 2 : 0));
            const level = level_paid(port, goods);
            set_level_paid(port, goods, u8(level - uint_min(level, fall)));
        }
    }
    for (let i = 0; i < FLEET_SHIPS; i++) {
        fleet.ships(i).durability = fleet.ships(i).max_durability;
    }
    for (let i: u8 = 0; i < ITEMS_ON_BOARD && rand_n(u16(2 * (i + 1))) === 0; i++) {
        if (fleet.items(i) === ID_NONE) {
            fleet.set_items(i, u8(rand_n(ITEMS_TO_FIND) + FIRST_ITEM));
        }
    }
    fleet_recalc_strength(fleet);
    fleet.money = new_money(g.port_fleet_nation);
    fleet.cargo_goods = ID_NONE;
    fleet.cargo_qty = 0;
    if (is_livelier(g.fleet_skip)) {
        gets_orders(g.fleet_skip, fleet);
        return;
    }
    if (is_free_pirate(g.fleet_skip)) {
        pirate_gets_orders(g.fleet_skip, fleet);
        return;
    }
    fleet.mission = u8(npc_select_objective());
    npc_objective_argument();
}

/** g.port_fleet has done what it came for. Option `livelier_seas`: a merchant may have other ports to call at. */
function sails_home(): void {
    if (is_livelier(g.fleet_skip)) {
        merchant_sails_on(g.fleet_skip, g.port_fleet);
        return;
    }
    g.port_fleet.mission = Order.go_home;
    npc_objective_argument();
}

const MOST_INVESTED = 50_000;

/** Support that a nation gains is lost by the others, one point each in turn until nothing is left to take. */
function take_support(port: PortEconomy, gain: u16): void {
    const others = NATIONS_WITH_PORTS.filter((nation) => nation !== g.port_fleet_nation);
    let left = uint_min(gain, others.reduce<u16>((sum, nation) => u16(sum + port.support(nation)), 0));
    while (left > 0) {
        for (const nation of others) {
            if (left > 0 && port.support(nation) !== 0) {
                port.set_support(nation, u8(port.support(nation) - 1));
                left--;
            }
        }
    }
}

/**
 * g.port_fleet invests: half of its money, in the Market or the Shipyard, whichever is less developed; and more people there support its nation. Not
 * with less than 200 gold, nor in its own capital. Then it sails home. Option `livelier_seas`: only some of them change anything, see counts_in_port.
 * @addr 2DFF:63A1
 */
export function npc_port_invest(): void {
    if (npc_dec_arrival_delay() !== 0) {
        return;
    }
    const fleet = g.port_fleet;
    const port = port_economy_ptr(fleet.target);
    const is_own = spends_own_money(g.fleet_skip, fleet), money = money_to_spend(g.fleet_skip, fleet), half = u16(money >>> 1);
    if (money >= 2 && nation_ptr(g.port_fleet_nation).capital_port !== fleet.target && counts_in_port(g.fleet_skip)) {
        const invest = (before: u16): u16 => u16(Math.min(before + mul16(half, 100), MOST_INVESTED));
        const in_market = port.industry > port.commerce ? port.commerce_invest !== MOST_INVESTED : port.industry_invest === MOST_INVESTED;
        if (in_market) {
            port.commerce_invest = invest(port.commerce_invest);
        } else {
            port.industry_invest = invest(port.industry_invest);
        }
        if (is_own) {
            fleet.money = u16(fleet.money - half);
        }

        const nation = g.port_fleet_nation;
        const gain = uint_min(udiv16(u16(6 * (money - half)), 10), u16(100 - port.support(nation)));
        port.set_support(nation, u8(port.support(nation) + gain));
        take_support(port, gain);
    }
    sails_home();
}

const FIRST_GOODS = 10, GOODS_TO_BUY = 16;
const MOST_CARGO = 1000;

/**
 * g.port_fleet trades: buys as much as it can carry, or pay, of one kind of goods from Food to Iron Ore or so; the price there goes up by 3 to 5 %.
 * Not in its own capital. Then it sails home. Option `livelier_seas`: it sells what it has from its last port, may sail on to another one, and only some change the price, see counts_in_port.
 * @addr 2DFF:651D
 */
export function npc_port_trade(): void {
    if (npc_dec_arrival_delay() !== 0) {
        return;
    }
    const fleet = g.port_fleet;
    const port = port_economy_ptr(fleet.target);
    if (nation_ptr(g.port_fleet_nation).capital_port !== fleet.target) {
        const goods = u8(rand_n(GOODS_TO_BUY) + FIRST_GOODS);
        const category = market_goods_category(goods);
        const base = s16(region_prices_ptr(port.price_zone).sell_base(goods));
        const price = ldiv(lmul(base, port.price_index(category) + PRICE_LEVEL_BASE), 100);
        const is_own = spends_own_money(g.fleet_skip, fleet), gold = s32(mul16(money_to_spend(g.fleet_skip, fleet), 100));
        if (gold >= price) {
            const amount = uint_min(MOST_CARGO, u16(ldiv(gold, price)));
            const level = port.price_index(category);
            if (counts_in_port(g.fleet_skip)) {
                set_level_asked(port, category, u8(level + uint_min(u16(rand_n(3) + 3), u16(100 - level))));
            }
            if (is_own) {
                fleet.money = u16(fleet.money + ldiv(lmul(amount, price), -100));
            }
            fleet.cargo_goods = goods;
            fleet.cargo_qty = amount;
        }
    }
    sails_home();
}

/**
 * The day of a fleet in a port. Only those that go home, invest or trade do anything there; one that guards the port stays for good. Option `livelier_seas`: nobody does.
 * @addr 2DFF:6653
 */
export function fleet_ai_in_port(fleet: Fleet): void {
    if (is_beside_merchant(g.fleet_skip)) {
        return;
    }
    if (stays_for_escort(g.fleet_skip, fleet)) {
        return;
    }
    g.port_fleet = fleet;
    if ((is_livelier(g.fleet_skip) || is_free_pirate(g.fleet_skip)) && fleet.mission > Order.lie_in_wait) { // orders from a time without the option, for which it would lie here for good; who lies in wait is at sea, and only comes by here
        fleet.mission = Order.go_home;
        fleet.target = fleet.home_port;
    }
    if (fleet.mission < Order.lie_in_wait || fleet.mission === Order.guard_port) {
        g.port_fleet_nation = nation_of(g.fleet_skip);
        switch (fleet.mission) {
            case Order.go_home:
                npc_home_turnaround();
                break;
            case Order.invest:
                npc_port_invest();
                break;
            case Order.trade:
                npc_port_trade();
                break;
        }
    }
}

/**
 * A fleet has come to its destination: it's in the port that it was sent to, for 8 to 15 days before it does anything. One that lies in wait for
 * others stays outside. Option `livelier_seas`: a patrol does, too, the others stay a third as long, and a pirate who lies low for two months.
 * @addr 0FC4:A1A3
 */
export function npc_arrive_port(fleet: Fleet): void {
    if (patrols(g.fleet_skip)) {
        return;
    }
    fleet.flags |= FleetFlag.in_port | FleetFlag.arrived;
    switch (fleet.mission) {
        case Order.go_home:
        case Order.invest:
        case Order.trade:
        case Order.guard_port:
            set_place(position(fleet), new WorldPos(port_ptr(fleet.target).p));
            break;
        case Order.lie_in_wait:
            fleet.flags &= ~FleetFlag.in_port;
            break;
        case Order.hunt:
        case Order.hunt_2:
        case Order.hunt_for_good:
        case Order.guard_fleet:
        case Order.meet_hero: // never: fleet_jump_waypoint doesn't call this for them
            set_place(position(fleet), position(fleet_of(fleet.target as PersonId)));
            break;
    }
    fleet.days = days_in_port(g.fleet_skip, u8(rand_n(8) + 8));
    fleet_ai_in_port(fleet);
}
