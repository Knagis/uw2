// Whom a port belongs to: the nation that 75 % of it support (port.md section 8). Gold that the hero invests moves the support to his own nation.
import { g } from "../../gen/globals.ts";
import type { NationId, PersonId } from "../../gen/ids.ts";
import { NATION_NONE } from "../../gen/limits.ts";
import { uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { SUPPORT_COSTS } from "../../shared/rules.ts";
import { mul16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { fame_ptr, nation_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { nation_of } from "../world/fleets.ts";
import { port_notes } from "./port_notes.ts";

const NATION = 0x0F; // person_t.nation_flags
export const CONTROLLER = 7; // port_t.flags: the nation that the port belongs to, or NATION_NONE
export const CONTROLS = 75; // percent of support
const EVERYBODY = 100;

const MOST_TRADE_FAME = 50_000, BEST_FRIEND = 200;
/** How much more the hero's nation likes him for a port that he won for it, and how much less the one that lost it. */
const FRIENDSHIP = 5;

export const NATIONS_WITH_PORTS: readonly NationId[] = [0, 1, 2, 3, 4, 5];

/** The hero's nation. */
export const own_nation = (): NationId => g.hero.nation_flags & NATION;

/**
 * The nation of this commander's fleet, by its number. For the hero that is the one for which he has begun, also after Defect; option `defector_helpers`: the one that he serves now.
 */
export const commanders_nation = (commander: PersonId): NationId =>
    (opt.defector_helpers && commander === g.hero_id ? own_nation() : nation_of(person_ptr(commander).fleet));

/** The nation that the current port belongs to, or NATION_NONE. */
export const port_nation = (): NationId => port_ptr(g.cur_port).flags & CONTROLLER;

/** How many percent of the current port support the hero's nation. A pirate has none. */
export function own_support(): u8 {
    const own = own_nation();
    return own === NATION_NONE ? 0 : g.cur_port_economy.support(own);
}

/** Is the current port the capital of a nation? 0 = no, else 0x8000 + the number of the nation. @addr 0FC4:B44C */
export function port_is_capital(): u16 {
    const nation = NATIONS_WITH_PORTS.find((n) => nation_ptr(n).capital_port === g.cur_port);
    return nation === undefined ? 0 : u16(0x8000 | nation);
}

/**
 * The hero has invested this much in the current port, and more people there support his nation: one percent for each `level` gold (its Economy
 * or its Industry). The others lose as much together, each the same if possible. A pirate takes support away from everybody and gets none.
 * Option `dearer_ports`: one percent for SUPPORT_COSTS times as much gold.
 */
export function shift_support(amount: u16, level: u16): void {
    const port = g.cur_port_economy;
    const own = own_nation();
    const points = udiv16(amount, opt.dearer_ports ? mul16(level, SUPPORT_COSTS) : level);
    const gain = u8(uint_min(points, own === NATION_NONE ? EVERYBODY : u16(EVERYBODY - port.support(own))));
    if (own !== NATION_NONE) {
        port.set_support(own, u8(port.support(own) + gain));
    }
    const others = NATIONS_WITH_PORTS.filter((n) => n !== own && port.support(n) > 0);
    if (others.length === 0) {
        return;
    }
    const each = u8(udiv16(gain, others.length));
    let left = u8(urem16(gain, others.length)); // still to be taken from somebody
    for (const n of others) {
        const support = port.support(n);
        if (support < each) {
            left = u8(left + each - support);
        }
        port.set_support(n, support < each ? 0 : u8(support - each));
    }
    let before: u8;
    do {
        before = left;
        for (const n of others) {
            if (left > 0 && port.support(n) > 0) {
                port.set_support(n, u8(port.support(n) - 1));
                left--;
            }
        }
    } while (left !== before); // until nobody has any left
}

/**
 * The support in the current port has changed: does it belong to another nation now? A nation that loses it to the hero likes him less. If the
 * hero's own nation gets it, it likes him more, and he gets as much trade fame as Economy and Industry of the port together. Option
 * `dearer_ports`: the fame only the first time.
 * @addr 1E5F:EBD3
 */
export function port_refresh_controller(): void {
    const [port, economy] = [port_ptr(g.cur_port), g.cur_port_economy];
    g.shipyard_port = port;
    const own = own_nation();
    const fame = fame_ptr(g.hero_id);
    const before = u8(port.flags & CONTROLLER);
    const now = NATIONS_WITH_PORTS.findLast((n) => economy.support(n) >= CONTROLS) ?? NATION_NONE;
    port.flags = u8(port.flags & ~CONTROLLER) | now;
    if (before !== NATION_NONE && now !== before && before !== own) {
        const friendship = fame.nation_fame(before);
        fame.set_nation_fame(before, u8(friendship - uint_min(FRIENDSHIP, friendship)));
    }
    if (before !== own && now === own) {
        if (!opt.dearer_ports || port_notes.wins(g.cur_port)) {
            fame.trade = u16(fame.trade + uint_min(u16(MOST_TRADE_FAME - fame.trade), u16(economy.industry + economy.commerce)));
        }
        fame.set_nation_fame(own, u8(uint_min(fame.nation_fame(own) + FRIENDSHIP, BEST_FRIEND)));
    }
    if (now !== before) {
        gameEvent?.({ kind: "portChangedHands", port: g.cur_port, from: before, to: now });
    }
}
