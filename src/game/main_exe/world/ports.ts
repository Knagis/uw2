// What happens to the ports without the hero: whom they belong to, checked every midnight, and at the end of the month their Economy, Industry and
// prices (port.md section 9).
import type { NationId } from "../../gen/ids.ts";
import { ID_NONE, NATION_NONE, PORT_ECONOMY, PRICE_CATEGORIES } from "../../gen/limits.ts";
import type { Port, PortEconomy } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { type s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { port_economy_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { CONTROLLER, CONTROLS } from "../port/controller.ts";
import { level_paid, market_month, set_level_asked, set_level_paid } from "../port/market_month.ts";

const MOST_POINTS = 1000; // of Economy or Industry
const GOLD_PER_POINT = 300;
const NORMAL_LEVEL = 50; // port_economy_t.price_index, where 50 means 100 %

/**
 * The month's end for all ports: what was invested makes Economy and Industry grow, a point for 300 gold, and each price level moves by 1 to 5 in the
 * direction of 100 %. Option `market_two_levels`: both levels move, by the same number. Options `market_purse` and `market_stock`: all are full again. @addr 0FC4:790E
 */
export function port_monthly_economy(): void {
    for (let id = 0; id < PORT_ECONOMY.count; id++) {
        const port = port_economy_ptr(id);
        port.commerce = uint_min(MOST_POINTS, u16(udiv16(port.commerce_invest, GOLD_PER_POINT) + port.commerce));
        port.industry = uint_min(MOST_POINTS, u16(udiv16(port.industry_invest, GOLD_PER_POINT) + port.industry));
        port.industry_invest = port.commerce_invest = 0;
        for (let goods = 0; goods < PRICE_CATEGORIES; goods++) {
            const change = rand_n(5) + 1;
            const back = (level: u8): u8 => u8(level <= NORMAL_LEVEL ? level + change : level - change);
            const [asked, paid] = [port.price_index(goods), level_paid(port, goods)];
            set_level_asked(port, goods, back(asked));
            if (opt.market_two_levels) {
                set_level_paid(port, goods, back(paid));
            }
        }
    }
    market_month.refill();
}

/** port_t.flags: a small port far away that somebody has just taken over. Goods from there count double for the nation until it has grown. */
const NEW_COLONY = 8;
const SMALL = 150; // Economy
const FIRST_OVERSEAS = 42; // the ports before it are in Europe and around the Mediterranean

/** The port belongs to this nation from now on. @addr 0FC4:95DE */
export function port_set_controller(id: s16, economy: PortEconomy, port: Port, nation: NationId): void {
    port.flags = u8(port.flags & ~CONTROLLER) | nation;
    if (economy.commerce < SMALL && id >= FIRST_OVERSEAS) {
        port.flags |= NEW_COLONY;
    }
}

/** The port belongs to nobody from now on. @addr 0FC4:9609 */
export function port_reset_controller(port: Port): void {
    port.flags = u8(port.flags & ~(CONTROLLER | NEW_COLONY)) | NATION_NONE;
}

/** A new colony has grown up: all its prices go up by 10 to 14 %, but not above 150 %. @addr 0FC4:9614 */
export function port_controller_rate_boost(port: Port, economy: PortEconomy): void {
    port.flags &= ~NEW_COLONY;
    for (let goods = 0; goods < PRICE_CATEGORIES; goods++) {
        const rise = u16(rand_n(5) + 10);
        const higher = (level: u8): u8 => u8(level + uint_min(u16(100 - level), rise));
        const [asked, paid] = [economy.price_index(goods), level_paid(economy, goods)];
        set_level_asked(economy, goods, higher(asked));
        if (opt.market_two_levels) {
            set_level_paid(economy, goods, higher(paid));
        }
    }
}

/**
 * Midnight for all ports: each belongs to the nation that 75 % of it support now, or to nobody; and the Shipyard there has worked a day on the ship
 * that the hero has ordered. @addr 0FC4:964F
 */
export function port_midnight_refresh(): void {
    for (let id = 0; id < PORT_ECONOMY.count; id++) {
        const [port, economy] = [port_ptr(id), port_economy_ptr(id)];
        const before = u8(port.flags & CONTROLLER);
        for (let nation = 0; nation < NATION_NONE; nation++) {
            const controls = (port.flags & CONTROLLER) === nation;
            if (economy.support(nation) >= CONTROLS && !controls) {
                port_set_controller(id, economy, port, nation);
            } else if (economy.support(nation) < CONTROLS && controls) {
                port_reset_controller(port);
            }
        }
        const now = u8(port.flags & CONTROLLER);
        if (now !== before) {
            gameEvent?.({ kind: "portChangedHands", port: id, from: before, to: now });
        }
        if (port.flags & NEW_COLONY && economy.commerce >= SMALL) {
            port_controller_rate_boost(port, economy);
        }
        if (economy.build_days !== ID_NONE && economy.build_days > 0) {
            economy.build_days--;
        }
    }
}
