// The church, or the mosque (port.md section 6): the hero prays or gives gold, and that can make him luckier.
import { g } from "../../gen/globals.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { mul16, s32, u16, u32, u8 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { bookkeeper_says } from "../core/crew.ts";
import { person_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ask_number } from "../ui/number_pad.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, vendor_says } from "../ui/talk.ts";
import { building_command, building_restore_screen, is_greeted, port_is_mosque, with_menu } from "./building.ts";

const MENU = 7; // in MENU.DAT
const TURKEY = 2; // nation
const MOST_LUCK = 100;

const Says = { welcome: 91, pray: 92, how_much: 93, little: 94, generous: 95, goodbye: 96 } as const; // messages of the church
const MOSQUE = 712; // those of the mosque are this much further

/** The number of the message in this house. */
const here = (message: u16): u16 => u16(message + (g.church_is_mosque ? MOSQUE : 0));

function set_luck(luck: u16): void {
    g.hero.luck = u8(uint_min(MOST_LUCK, luck));
}

/** Pray. The first time in a visit the hero becomes luckier by one, or not. @addr 1E5F:EEB8 */
export function church_cmd_pray(): void {
    dialog_vendor_say(here(Says.pray));
    if (g.pray_guard) {
        set_luck(u16(rand_n(2) + g.hero.luck));
        g.pray_guard = 0;
    }
    ui_wait_key_caret();
}

/**
 * Donate. A tenth of his gold makes the hero luckier by one, all of it by ten; but it must also be 100 to 500 gold, and how much of that is
 * random. Nobody tells him whether it was enough.
 * @addr 1E5F:EF00
 */
export function church_cmd_donate(): void {
    dialog_vendor_say(here(Says.how_much));
    if (g.gold === 0) {
        bookkeeper_says(28);
        return;
    }
    const amount = ask_number(0, s32(g.gold));
    if (amount === undefined || amount === 0) {
        return;
    }
    const part = ldiv(g.gold, amount);
    let luckier = false;
    if (part > 10) {
        dialog_vendor_say(here(Says.little));
    } else {
        dialog_vendor_say(here(Says.generous));
        luckier = s32(mul16(rand_n(5) + 1, 100)) <= amount;
        if (luckier) {
            set_luck(u16(g.hero.luck - part + 11));
        }
    }
    g.gold = u32(g.gold - amount);
    gameEvent?.({ kind: "donated", port: g.cur_port, gold: amount, luckier });
    ui_wait_key_caret();
}

/** The menu, with greeting and farewell. @addr 1E5F:F04C */
export function church_menu(): void {
    with_menu(MENU, (items) => {
        if (is_greeted()) {
            dialog_vendor_say(here(Says.welcome));
        }
        let item: u8;
        do {
            item = building_command(2, items, (i) => g.church_cmds(i));
            building_restore_screen();
        } while (item !== CANCELLED);
    });
    vendor_says(here(Says.goodbye));
    building_restore_screen();
}

/** The church or mosque. A hero of Turkey is only let into a mosque, the others only into a church. @addr 1E5F:F0DF */
export function church_main(): void {
    g.pray_guard = 1;
    const mosque = port_is_mosque() !== 0;
    g.church_is_mosque = mosque ? 1 : 0;
    const is_turk = (person_ptr(g.hero_id).nation_flags & 0xF) === TURKEY;
    if (mosque === is_turk) {
        church_menu();
    } else {
        vendor_says(mosque ? 802 : 90);
    }
}
