// The Marco Polo Bank (port.md section 6). The hero has one account, in all ports; a debt is a negative balance. It is kept in hundreds and a
// remainder. At the end of the month he gets 3 % interest or pays 10 %.
import { g } from "../../gen/globals.ts";
import type { PortId } from "../../gen/ids.ts";
import { type Banked, gameEvent } from "../../machine/game_events.ts";
import { imul16, s16, s32, u32, u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { bookkeeper_says } from "../core/crew.ts";
import { fame_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ask_number } from "../ui/number_pad.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, vendor_says } from "../ui/talk.ts";
import { building_command, building_restore_screen, is_greeted, with_menu } from "./building.ts";

const MENU = 0; // in MENU.DAT
export const HEAD_OFFICE: PortId = 13; // Venice

const MOST_HUNDREDS = 10_000; // the account takes a million
const LEAST_GOLD = 1000; // with no more than this the hero can't deposit anything (option bank_small_deposit: 0)
const MOST_GOLD = 600_000_000;
const RICH = 1_000_000; // who has this much needs no loan

const Says = { balance: 103, empty: 104, interest: 117, debt: 149 } as const; // messages

/** What the hero has in his account. Negative: a debt. */
export const bank_balance = (): s32 => s32(imul16(100, g.bank_hundreds) + g.bank_remainder);

/** The remainder is never negative, so a debt of 950 is kept as -10 hundreds + 50, and one of 1000 as -11 hundreds + 100. */
export function set_bank_balance(balance: s32): void {
    g.bank_hundreds = s16(ldiv(balance, 100) - (balance < 0 ? 1 : 0));
    g.bank_remainder = u8(balance - imul16(100, g.bank_hundreds));
}

/** The account, and the debt. */
export const MOST_IN_ACCOUNT = 1_000_000;
const Percent = { interest: 3, debt: 10 } as const;

/** What the bank lends a hero with this title in all. */
const most_lent = (title: u8): s32 => s32(lmul(10_000, lmul(title, title)) + 1000);

/** The month's end: 3 % interest for the account, or 10 % more debt. Neither becomes more than a million. @addr 0FC4:784F */
export function bank_monthly_interest(): void {
    const before = bank_balance();
    const interest = ldiv(lmul(before, g.bank_hundreds < 0 ? Percent.debt : Percent.interest), 100);
    let balance = s32(before + interest);
    if (balance > MOST_IN_ACCOUNT) {
        balance = MOST_IN_ACCOUNT;
    } else if (balance < -MOST_IN_ACCOUNT) {
        balance = s32(-MOST_IN_ACCOUNT);
    }
    // a debt of 1000 is kept as -10 hundreds here, and not as in set_bank_balance
    g.bank_hundreds = s16(ldiv(balance < 0 ? balance - 99 : balance, 100));
    g.bank_remainder = u8(balance - imul16(100, g.bank_hundreds));
    if (balance !== before) {
        gameEvent?.({ kind: "interest", gold: s32(balance - before), balance });
    }
}

// ------------------------------------------------------------ option `too_much_debt` (decomp repo, docs/port/guild_credit.md)
/** With the option a debt can grow to this; g.bank_hundreds has room for a little more. */
const MOST_DEBT = 3_000_000;
/** Above this nobody deals with the hero any more, whatever his title is. */
const TOO_MUCH_FOR_ALL = 500_000;
/** So much is never too much: without a title the bank lends next to nothing, and a single Guild job that goes wrong can cost more. */
const NEVER_TOO_MUCH = 25_000;

/** The most that the hero can owe. Without the option a debt that is larger already stays, but doesn't grow. */
export const most_debt = (): s32 => opt.too_much_debt ? MOST_DEBT : s32(Math.max(s32(MOST_IN_ACCOUNT), -bank_balance()));

/** Option `too_much_debt`: does the hero owe more than twice what the bank would lend him in all, but at least 25,000, or more than 500,000? Then Guilds have no jobs for him, and palaces don't let him in. */
export function owes_too_much(): boolean {
    const { title } = fame_ptr(g.hero_id);
    return opt.too_much_debt && -bank_balance() > Math.min(Math.max(2 * most_lent(title), NEVER_TOO_MUCH), TOO_MUCH_FOR_ALL);
}

/** The month's end in the bank. A debt that the original would hold at a million grows with the option, and stays without it. */
export function bank_month_ends(): void {
    const before = bank_balance(), debt = s32(-before), grown = s32(debt + ldiv(lmul(debt, Percent.debt), 100));
    if (grown <= MOST_IN_ACCOUNT || (debt <= MOST_IN_ACCOUNT && !opt.too_much_debt)) {
        bank_monthly_interest();
        return;
    }
    const balance = s32(-Math.min(grown, most_debt()));
    if (balance !== before) {
        set_bank_balance(balance);
        gameEvent?.({ kind: "interest", gold: s32(balance - before), balance });
    }
}

// ------------------------------------------------------------ the menu
/** The hero brings `gold` to the bank, or takes it from there if it's negative. */
function move_gold(gold: s32, kind: Banked["kind"]): void {
    set_bank_balance(s32(bank_balance() + gold));
    g.gold = u32(g.gold - gold);
    gameEvent?.({ kind, port: g.cur_port, gold: s32(Math.abs(gold)), balance: bank_balance() });
}

/** Deposit. Who has 1,000 gold or less is told that he has none; option `bank_small_deposit`: only who has none. @addr 1E5F:B002 */
export function bank_cmd_deposit(): void {
    const balance = bank_balance();
    if (s32(g.gold) <= (opt.bank_small_deposit ? 0 : LEAST_GOLD)) {
        bookkeeper_says(100);
        return;
    }
    if (g.bank_hundreds >= MOST_HUNDREDS) {
        vendor_says(101);
        return;
    }
    if (g.bank_hundreds < 0) {
        vendor_says(102);
        return;
    }
    const room = imul16(MOST_HUNDREDS - g.bank_hundreds, 100) - g.bank_remainder;
    const most = s32(Math.min(room, s32(g.gold)));
    if (balance !== 0) {
        vendor_says(Says.balance, balance);
    } else {
        vendor_says(Says.empty);
    }
    dialog_vendor_say(105, most);
    const amount = ask_number(0, most);
    if (amount === undefined || amount === 0) {
        return;
    }
    vendor_says(106, amount);
    vendor_says(Says.balance, s32(balance + amount));
    move_gold(amount, "goldDeposited");
}

/** Withdraw. Who has more than 599,999,900 gold already gets none, and nobody gets more than he can carry: 600 million. @addr 1E5F:B173 */
export function bank_cmd_withdraw(): void {
    const balance = bank_balance();
    if (balance < 1) {
        vendor_says(Says.empty);
        return;
    }
    if (s32(g.gold) > MOST_GOLD - 100) {
        vendor_says(107);
        return;
    }
    vendor_says(Says.balance, balance);
    dialog_vendor_say(108, balance);
    const amount = ask_number(0, balance);
    if (amount === undefined || amount === 0) {
        return;
    }
    if (s32(g.gold + amount) > MOST_GOLD) {
        vendor_says(109);
        return;
    }
    vendor_says(110, amount);
    vendor_says(Says.balance, s32(balance - amount));
    move_gold(s32(-amount), "goldWithdrawn");
}

/** Borrow. The higher the hero's title, the more he gets: `10,000 * title * title + 1000`, less what he owes already. @addr 1E5F:B29F */
export function bank_cmd_borrow(): void {
    const { title } = fame_ptr(g.hero_id);
    const balance = bank_balance();
    if (balance > 0) {
        vendor_says(111);
        return;
    }
    if (s16(imul16(imul16(title, title), -100) - 10) >= g.bank_hundreds) {
        vendor_says(113);
        return;
    }
    if (s32(g.gold) >= RICH) {
        vendor_says(112); // and he gets it all the same
    }
    const most = s32(most_lent(title) + balance);
    vendor_says(114, most);
    dialog_vendor_say(115, most);
    const amount = ask_number(0, most);
    if (amount === undefined || amount === 0) {
        return;
    }
    vendor_says(116, amount);
    vendor_says(Says.interest);
    move_gold(s32(-amount), "goldBorrowed");
}

/** Repay. The last text needs two keys (option bank_repay_extra_key). @addr 1E5F:B409 */
export function bank_cmd_repay(): void {
    const balance = bank_balance();
    if (balance >= 0) {
        vendor_says(118);
        return;
    }
    const most = s32(Math.min(-balance, s32(g.gold)));
    vendor_says(Says.debt, s32(-balance));
    dialog_vendor_say(119, most);
    const amount = ask_number(0, most);
    if (amount === undefined || amount === 0) {
        return;
    }
    vendor_says(120);
    const left = s32(balance + amount);
    if (left < 0) {
        vendor_says(Says.debt, s32(-left));
        vendor_says(Says.interest);
    } else {
        vendor_says(382);
    }
    if (!opt.bank_repay_extra_key) {
        ui_wait_key_caret();
    }
    move_gold(amount, "debtRepaid");
}

/** The bank, from the greeting until the player presses Esc in its menu. @addr 1E5F:B556 */
export function bank_main(): void {
    if (is_greeted()) {
        if (g.cur_port === HEAD_OFFICE) {
            dialog_vendor_say(97);
        } else {
            dialog_vendor_say(98, port_ptr(g.cur_port).name); // the English text doesn't name the port
        }
    }
    let item: u8;
    do {
        item = with_menu(MENU, (items) => building_command(4, items, (i) => g.bank_cmds(i)));
        building_restore_screen();
    } while (item !== CANCELLED);
    vendor_says(164);
}
