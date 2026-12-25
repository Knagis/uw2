// What is set for a run of the trader.
import type { PortId } from "../../../src/game/gen/ids.ts";
import type { OptionId } from "../../../src/game/main_exe/options.ts";
import { DEFAULT_SIZES, type MarketSizes } from "../../../src/game/main_exe/port/market_month.ts";

/** How large the purses and the stocks of the Markets are, as MarketSizes; only the most for goods of one category is a part of the purse, 1 for all of it. */
export interface Limits extends Omit<MarketSizes, "purse_one_kind"> {
    one_kind: number;
}
const { purse_one_kind, ...others } = DEFAULT_SIZES;
/** Those of the game. */
export const USUAL_LIMITS: Readonly<Limits> = { ...others, one_kind: purse_one_kind / others.purse };
/** For the game; what isn't named is as in USUAL_LIMITS. */
export function sizes_of(limits: Partial<Limits>): MarketSizes {
    const { one_kind, ...sizes } = { ...USUAL_LIMITS, ...limits };
    return { ...sizes, purse_one_kind: sizes.purse * one_kind };
}

export interface Settings {
    /** Where the random numbers begin; Ali's Luck is drawn from it, too. The same seeds make different rules comparable. */
    readonly seed: number;
    /** The run ends after so many months ... */
    readonly months: number;
    /** ... or when he has so much gold, on him and in the bank. 200 ingots are 2,000,000. */
    readonly goal: number | undefined;
    /** The options of the game that are on. */
    readonly options: readonly OptionId[];
    /** How large the purses and stocks of the Markets are, with the options `market_purse` and `market_stock`; what isn't named is as in USUAL_LIMITS. */
    readonly limits: Partial<Limits>;
    /**
     * How much he likes simple routes. 0: he only looks at the profit. 1: a day on a long leg beyond the third counts one and a half days, one far from any port two, one among storms and calms three, and
     * each battle that he has met on the way three days more. In between and above in proportion.
     */
    readonly simplicity: number;
    /** Pairs of ports between which he neither sails nor carries goods, and loops of three and more that he doesn't close. */
    readonly forbidden: readonly (readonly PortId[])[];
    /** Invests in Markets when goods that would appear pay it back. */
    readonly invests: boolean;
    /** Asks the king for titles: never, when they pay, or always, as soon as he has gold for it. */
    readonly titles: "never" | "when_they_pay" | "always";
    /** A stand-in for the jobs of the Guild, which he doesn't take: so much trade fame at the end of each month, for no gold and no time. */
    readonly jobs: number;
    /** Pays Ali's debts in Istanbul, 500 trade fame each, when the fame is worth it. No: like a hero who has none. */
    readonly debts: boolean;
    /** Something that costs money has to bring it back in so many months: a ship, an investment, a title. */
    readonly payback: number;
    /** Doesn't draw: a third faster, but other random numbers (How.blind in game.ts). */
    readonly blind: boolean;
}

export const DEFAULTS: Settings = { seed: 1, months: 24, goal: undefined, options: [], limits: {}, simplicity: 1, forbidden: [], invests: true, titles: "when_they_pay", jobs: 0, debts: true, payback: 4, blind: false };
