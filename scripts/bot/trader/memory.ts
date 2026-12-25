// What the trader remembers of the ports where he has been: price levels, Economy, who owns them, whether guards kept him at the Harbor, and what he has sold and bought there this month. Of all others he
// knows only what the guide says, and reckons with ordinary prices.
import { g } from "../../../src/game/gen/globals.ts";
import type { GoodsId, PortId } from "../../../src/game/gen/ids.ts";
import { port_economy_ptr, port_ptr } from "../../../src/game/main_exe/core/tables.ts";
import { opt } from "../../../src/game/main_exe/options.ts";
import { CONTROLLER, own_nation, own_support } from "../../../src/game/main_exe/port/controller.ts";
import { level_paid } from "../../../src/game/main_exe/port/market_month.ts";
import { type Guide, MARKETS } from "./guide.ts";
import { CATEGORIES, drifted, NORMAL, ROW, Row } from "./prices.ts";

/** Months since the game's first year, for how far prices have gone back. */
export const month_now = (): number => g.date.year * 12 + g.date.month;

export interface Seen {
    /** The price levels when he left the Market. */
    levels: number[];
    /** With option `market_two_levels`: those for what it buys. Market Rate shows both, as prices. */
    levels_paid?: number[];
    /** In which month that was. */
    month: number;
    economy: number;
    industry: number;
    nation: number;
    /** How many percent support his own nation. */
    support: number;
    /** The day of the last visit, see day_now. */
    day: number;
    /** Guards kept him at the Harbor then: how many days that took. */
    held_up: number;
    /** When he looked for a mate here last. */
    asked?: number;
    /** What the Market has paid him in this month, for each category, and how many of its goods it has sold to him. */
    deals?: { readonly month: number; readonly paid: number[]; readonly bought: Map<GoodsId, number> };
}

export class Memory {
    readonly #guide: Guide;
    #seen = new Map<PortId, Seen>();

    public constructor(guide: Guide) {
        this.#guide = guide;
    }

    /** What he remembers of a port; undefined: he hasn't been there. */
    public of(port: PortId): Seen | undefined {
        return this.#seen.get(port);
    }

    /** Looks around in the port where he is. `in_market`: also at the prices. */
    public look(day: number, held_up?: number, in_market = true): Seen {
        const port = g.cur_port as PortId, { commerce, industry } = port_economy_ptr(port), before = this.#seen.get(port);
        const now = (level: (i: number) => number): number[] => Array.from({ length: CATEGORIES }, (_, i) => level(i));
        const own = opt.market_two_levels ? { levels_paid: now((i) => level_paid(port_economy_ptr(port), i)) } : {};
        const levels = in_market ? { levels: now((i) => port_economy_ptr(port).price_index(i)), ...own, month: month_now() }
            : { levels: before?.levels ?? Array.from({ length: CATEGORIES }, () => NORMAL), month: before?.month ?? month_now() };
        const seen: Seen = {
            ...before, ...levels, economy: commerce, industry, nation: port_ptr(port).flags & CONTROLLER, support: own_support(), day,
            held_up: held_up ?? before?.held_up ?? 0,
        };
        this.#seen.set(port, seen);
        return seen;
    }

    public economy(port: PortId): number {
        return this.#seen.get(port)?.economy ?? this.#guide.ports[port]!.economy;
    }
    public industry(port: PortId): number {
        return this.#seen.get(port)?.industry ?? this.#guide.ports[port]!.industry;
    }
    /** How many percent of a port support the hero's nation. */
    public support(port: PortId): number {
        return this.#seen.get(port)?.support ?? this.#guide.ports[port]!.support[own_nation()] ?? 0;
    }
    public nation(port: PortId): number {
        return this.#seen.get(port)?.nation ?? this.#guide.ports[port]!.nation;
    }

    /** He has sold something here for so much gold, or bought so many of the Market's goods. */
    #deals(port: PortId): NonNullable<Seen["deals"]> {
        const seen = this.#seen.get(port) ?? this.look(0), month = month_now();
        if (seen.deals?.month !== month) {
            seen.deals = { month, paid: Array.from({ length: CATEGORIES }, () => 0), bought: new Map() };
        }
        return seen.deals;
    }
    public has_sold(port: PortId, goods: GoodsId, gold: number): void {
        this.#deals(port).paid[this.#guide.categories[goods]!]! += gold;
    }
    public has_bought(port: PortId, goods: GoodsId, amount: number): void {
        const { bought } = this.#deals(port);
        bought.set(goods, (bought.get(goods) ?? 0) + amount);
    }

    /** What he expects of each Market now, see `Row`: the levels that he saw go back to the ordinary ones with the months, and each month its purse and its stock are full again. */
    public markets(): Float64Array {
        const all = new Float64Array(MARKETS * ROW), month = month_now();
        for (let port = 0; port < MARKETS; port++) {
            const row = all.subarray(port * ROW, (port + 1) * ROW).fill(NORMAL, 0, Row.paid), seen = this.#seen.get(port as PortId);
            if (!seen) {
                continue;
            }
            const { levels, levels_paid = levels, month: then, deals } = seen;
            for (let i = 0; i < CATEGORIES; i++) {
                row[Row.asks + i] = drifted(levels[i]!, month - then);
                row[Row.pays + i] = drifted(levels_paid[i]!, month - then);
            }
            if (deals?.month === month) {
                row.set(deals.paid, Row.paid);
                row[Row.paid_in_all] = deals.paid.reduce((sum, gold) => sum + gold, 0);
                for (const [n, { goods }] of this.#guide.ports[port]!.wares.entries()) {
                    row[Row.bought + n] = deals.bought.get(goods) ?? 0;
                }
            }
        }
        return all;
    }

    /** For going back to a saved game. */
    public save(): Map<PortId, Seen> {
        return structuredClone(this.#seen);
    }
    public restore(saved: Map<PortId, Seen>): void {
        this.#seen = structuredClone(saved);
    }
}
