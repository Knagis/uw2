// What the king is good for: a title makes everything cheaper in the ports of the hero's own nation, by 5 % each, and opens the Palace, where he gets the Tax Free Permit, which saves the 20 % of tax. So
// both are worth something to a trader who buys a lot at home; and so is a port that comes to his nation because he invests in it. The price is fleets that hunt a hero with a title.
//
// How a title comes: palace.ts. Fame for it: the debts of Ali in Istanbul (500 each), and each port that changes hands (its Economy and Industry).
import { g } from "../../../src/game/gen/globals.ts";
import type { GoodsId, PortId } from "../../../src/game/gen/ids.ts";
import { NATION_NONE } from "../../../src/game/gen/limits.ts";
import { fame_ptr, port_economy_ptr, port_ptr } from "../../../src/game/main_exe/core/tables.ts";
import { opt } from "../../../src/game/main_exe/options.ts";
import { CONTROLLER, CONTROLS, own_nation, own_support } from "../../../src/game/main_exe/port/controller.ts";
import { Job } from "../../../src/game/main_exe/port/job.ts";
import { port_notes } from "../../../src/game/main_exe/port/port_notes.ts";
import { SUPPORT_COSTS } from "../../../src/game/shared/rules.ts";
import type { Guide } from "./guide.ts";
import type { Memory } from "./memory.ts";
import { is_wanted, mission, type RoyalMission } from "../palace.ts";
import type { Errand } from "./plan.ts";

const PERMIT = 35, INVENTORY = 20;
/** What the permit saves of what he pays: a sixth of the price with tax. */
const TAX = 1 / 6;
/** What each title takes off. */
const REBATE = 0.05;
const HIGHEST = 9;
/** No Market takes more in a month. */
export const MOST_IN_A_MONTH = 50_000;

/** The fame that he needs before the king thinks of a title for him. */
export const fame_for = (title: number): number => 500 * title * title;
export const greatest_fame = (): number => {
    const { trade, piracy, adventure } = fame_ptr(g.hero_id);
    return Math.max(trade, piracy, adventure);
};
export const title_now = (): number => fame_ptr(g.hero_id).title;
export const has_permit = (nation: number): boolean => Array.from({ length: INVENTORY }, (_, i) => g.inventory(i)).includes(PERMIT + nation);
/** What the own king wants for a permit; it's good until the end of March or September. */
export const permit_price = (): number => Math.max(0, 7 - title_now()) * 10_000;
/** Months until then. */
export const permit_months = (): number => (14 - g.date.month) % 6 + (30 - g.date.day) / 30;

/** What he spends in a month in each port, from his own memory. */
export type Spending = (port: PortId) => number;

/**
 * What the next title would save in a month: 5 % at home, and with the first one the permit; less what the fleets that hunt him then cost, `hunted`, as a part of what he earns in a month (only the first
 * title makes the difference).
 */
export function worth_a_month(guide: Guide, memory: Memory, spends: Spending, earns: number, hunted: number): number {
    const own = own_nation(), at_home = guide.ports.filter(({ id }) => memory.nation(id) === own).reduce((sum, { id }) => sum + spends(id), 0);
    return at_home * REBATE + (title_now() === 0 ? Math.max(0, at_home * TAX - permit_price() / 6) - earns * hunted : 0);
}

/** The ports of the hero's nation, as Country Info or the map of the world tell. */
const own_ports = (guide: Guide): number => guide.ports.filter(({ id }) => (port_ptr(id).flags & CONTROLLER) === own_nation()).length;

/** Is what the king wanted done? */
export function is_done(guide: Guide): boolean {
    const now = mission();
    return now !== undefined && now.kind === Job.allied_ports && own_ports(guide) >= now.amount;
}

/** Goods that the Market at home sells and the king may ask for; so much of each is enough. He takes them along to the Palace. */
export const FOR_KING: readonly { readonly goods: GoodsId; readonly amount: number }[] = [{ goods: 33, amount: 16 }, { goods: 37, amount: 6 }]; // Copper Ore, Carpet
/**
 * What he takes on: to win some ports, and to bring goods that he has with him, `has`. The king's own Market is closed until he has them, and letters lead far away, so for anything else he says no, and it
 * costs half of his fame.
 */
export const accepts = (offer: RoyalMission, has: (goods: GoodsId) => number): boolean =>
    offer.kind === Job.allied_ports || (offer.kind === Job.royal_trade && has(offer.subject as GoodsId) >= offer.amount);

/** Where he has to go for the title, each worth so much. `home`: the capital. */
export function errands_for(guide: Guide, memory: Memory, { home, worth, days }: { readonly home: PortId; readonly worth: number; readonly days: number }): Errand[] {
    const now = mission();
    if (now?.kind === Job.allied_ports && !is_done(guide)) {
        const missing = Math.min(3, now.amount - own_ports(guide)), ports = easy_ports(guide, memory);
        return Array.from({ length: missing }, (_, i) => ({ ports: ports.filter((_port, n) => n % missing === i), worth: worth / missing, days }));
    }
    return now ? is_done(guide) ? [{ ports: [home], worth, days }] : [] : is_wanted().waits ? [{ ports: [home], worth, days }] : [];
}

/** So much gold makes a port his nation's; `level`: its Economy, for gold in the Market, or its Industry, for the Shipyard. */
export const price_of_port = (level: number, support: number): number => Math.max(0, CONTROLS - support) * level * (opt.dearer_ports ? SUPPORT_COSTS : 1);
/** Free ports that he can win with the investments of one month, the cheapest first. */
const easy_ports = (guide: Guide, memory: Memory): PortId[] => guide.ports.filter(({ id, is_capital }) => !is_capital && memory.nation(id) === NATION_NONE && price_of_port(memory.economy(id), 0) <= MOST_IN_A_MONTH)
    .sort((a, b) => memory.economy(a.id) - memory.economy(b.id)).map(({ id }) => id);

/** The trade fame that a port brings when he wins it. With option `dearer_ports` it does so only once: the notes are only kept then. */
export const fame_of_port = (port: PortId, economy: number, industry: number): number => (port_notes.save().won.includes(port) ? 0 : economy + industry);

/** Gold for a port: in its Market, and in its Shipyard. */
export interface Stake {
    readonly market: number;
    readonly yard: number;
}
/**
 * The cheapest way to win a port in one month: the Market asks for its Economy in gold for a percent of support, the Shipyard for its Industry, and neither takes more than so much a month. Undefined:
 * not in one month.
 */
export function stake_for(support: number, market: { readonly level: number; readonly left: number }, yard?: { readonly level: number; readonly left: number }): Stake | undefined {
    const stake = { market: 0, yard: 0 };
    let points = Math.max(0, CONTROLS - support);
    const places = [{ ...market, name: "market" as const }, ...(yard ? [{ ...yard, name: "yard" as const }] : [])].toSorted((a, b) => a.level - b.level);
    for (const { name, level, left } of places) {
        const a_point = level * (opt.dearer_ports ? SUPPORT_COSTS : 1), some = Math.min(points, Math.floor(left / a_point));
        stake[name] = some * a_point;
        points -= some;
    }
    return points > 0 ? undefined : stake;
}

/** Why he wants a port: what a title is worth to him, a point of trade fame for bigger ships (and how many points he needs), and the months in which it must pay back. */
export interface PortWorth {
    readonly title: number;
    readonly a_point: number;
    readonly points: number;
    readonly months: number;
}
/** How much he invests in the port where he is, to win it for his nation; undefined: it isn't worth it. `spent_here`: what he spends here in a month. `yard`: also in the Shipyard. */
export function gold_to_win_port(spent_here: number, { title: worth, a_point, points, months }: PortWorth, yard = false): Stake | undefined {
    const port = port_ptr(g.cur_port), economy = port_economy_ptr(g.cur_port), nation = port.flags & CONTROLLER, own = own_nation();
    if (nation === own) {
        return undefined;
    }
    const stake = stake_for(own_support(), { level: economy.commerce, left: MOST_IN_A_MONTH - economy.commerce_invest },
        yard ? { level: economy.industry, left: MOST_IN_A_MONTH - economy.industry_invest } : undefined);
    if (!stake) {
        return undefined;
    }
    const cost = stake.market + stake.yard, fame = fame_of_port(g.cur_port as PortId, economy.commerce, economy.industry);
    const now = mission(), missing = fame_for(title_now() + 1) - greatest_fame();
    // for the king who has asked for ports, or for fame; and everything is cheaper here afterwards
    const for_title = nation !== NATION_NONE || title_now() === HIGHEST ? 0
        : now?.kind === Job.allied_ports ? worth / 2 : missing > 0 ? worth * Math.min(1, fame / missing) : 0;
    const cheaper = spent_here * months * (REBATE * title_now() + (title_now() > 0 ? TAX / 2 : 0));
    // what he reckons for ships isn't so exact, so it has to bring twice its price
    return for_title + cheaper > cost || Math.min(fame, points) * a_point > 2 * cost ? stake : undefined;
}
