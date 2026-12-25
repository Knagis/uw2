// The Marco Polo Bank: one account in all ports, 3 % interest a month up to a million, 10 % for a debt. The hero must be inside (Hands.enter).
import { g } from "../../src/game/gen/globals.ts";
import { bank_balance } from "../../src/game/main_exe/port/bank.ts";
import type { Script } from "./game.ts";
import { type Hands, MenuOf } from "./hands.ts";

const Command = { deposit: 0, withdraw: 1, borrow: 2, repay: 3 } as const;

function* bank(h: Hands, command: number, gold: number): Script<number> {
    const before = g.gold;
    yield* h.choose(MenuOf.bank, command);
    if (h.sees_number) {
        yield* h.enter_number(Math.min(gold, g.numpad_max));
    }
    yield* h.back_to(MenuOf.bank);
    return Math.abs(g.gold - before);
}

/** Each returns how much gold it was: as much as was asked for, or as the bank allows. Who has 1,000 gold or less can't deposit anything. */
export const deposit = (h: Hands, gold: number): Script<number> => bank(h, Command.deposit, gold);
export const withdraw = (h: Hands, gold: number): Script<number> => bank(h, Command.withdraw, gold);
export const borrow = (h: Hands, gold: number): Script<number> => bank(h, Command.borrow, gold);
export const repay = (h: Hands, gold: number): Script<number> => bank(h, Command.repay, gold);
/** What the hero has in his account; a debt is negative. */
export const balance = (): number => bank_balance();
