// The House of Fortune (port.md section 6): for 50 gold the fortune teller says what the game doesn't show anywhere else, e.g. how lucky the hero is.
import { g } from "../../gen/globals.ts";
import type { HeroId } from "../../gen/ids.ts";
import { NATION_NONE } from "../../gen/limits.ts";
import { call_handler } from "../../machine/far_call.ts";
import { s32, u16, u32, type u8, udiv16 } from "../../x86/int.ts";
import { fleet_count_mates } from "../core/crew.ts";
import { level_exp_threshold } from "../core/levels.ts";
import { fame_ptr, person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, vendor_says } from "../ui/talk.ts";
import { building_restore_screen, is_greeted, port_building_menu, with_menu } from "./building.ts";
import { own_nation } from "./controller.ts";
import { find_waitress } from "./waitress.ts";

const MENU = 17; // in MENU.DAT
const PRICE = 50;
const NO_LOVE = 4, NO_MATES = 8; // bits of g.menu_disabled_mask
const CATALINA: HeroId = 1;
const DUKE = 9; // fame_t.title: the highest

/** There are five answers for a number from 0 to 100, and the last is only for 100: their messages follow each other. */
const answer = (first: u16, percent: u8): u16 => u16(first + udiv16(percent, 25));

/** Life: how lucky the hero is. @addr 1E5F:F764 */
export function fortune_cmd_life(): void {
    vendor_says(answer(302, g.hero.luck));
}

/** How much experience is missing to the next level. */
const missing_exp = (level: u8, exp: u16): u16 => u16(level_exp_threshold(level) - exp);

/**
 * Career: what the hero still needs for the next levels and the next title. If he has enough fame, a king is going to send for him. For a Duke
 * the original reads the fame for the next title behind the end of the table, and wants 63,332 (option fortune_duke_rank).
 * @addr 1E5F:F783
 */
export function fortune_cmd_career(): void {
    const { hero } = g;
    vendor_says(545, missing_exp(hero.sea_level, hero.sea_exp));
    vendor_says(546, missing_exp(hero.battle_level, hero.battle_exp));
    const { trade, piracy, adventure, title } = fame_ptr(g.hero_id);
    if (own_nation() === NATION_NONE || (opt.fortune_duke_rank && title >= DUKE)) {
        return;
    }
    const fame = Math.max(trade, piracy, adventure);
    const needed = g.title_fame_thresholds(title);
    if (needed > fame) {
        vendor_says(547, needed - fame);
    } else {
        vendor_says(754);
    }
}

const LIKES_HIM = 50, IN_LOVE = 80; // waitress_t.affection

/** Love: what the waitress of this port thinks of the hero. @addr 1E5F:F83D */
export function fortune_cmd_love(): void {
    const waitress = find_waitress(false);
    if (!waitress) {
        vendor_says(329);
    } else if (waitress.affection >= IN_LOVE) {
        vendor_says(326, waitress.name);
    } else {
        vendor_says(waitress.affection >= LIKES_HIM ? 327 : 328);
    }
}

/** Mates: how lucky a mate is, and how loyal. @addr 1E5F:F8B8 */
export function fortune_cmd_mate(): void {
    vendor_says(792);
    const count = fleet_count_mates();
    const chosen = count === 0 ? undefined : choose_from_list(List.mate, count);
    if (chosen === undefined) {
        return;
    }
    const mate = person_ptr(chosen & 0xFF);
    vendor_says(answer(78, mate.luck));
    vendor_says(answer(793, mate.loyalty));
}

/** Names the price, and answers the question if the hero pays. Returns false if he can't. */
function asks_for_gold(item: u8): boolean {
    dialog_vendor_say(299);
    if (ui_yes_no()) {
        if (s32(g.gold) < PRICE) {
            vendor_says(300);
            return false;
        }
        g.gold = u32(g.gold - PRICE);
        vendor_says(301);
        call_handler(g.fortune_cmds(item));
    }
    return true;
}

/** The House of Fortune, from the greeting until the player presses Esc in its menu or can't pay. Each question costs 50 gold. @addr 1E5F:F92B */
export function fortune_main(): void {
    if (is_greeted()) {
        dialog_vendor_say(298);
    }
    with_menu(MENU, (items) => {
        let item: u8;
        do {
            if (fleet_count_mates() === 0) {
                g.menu_disabled_mask |= NO_MATES;
            }
            if (g.hero_id === CATALINA) {
                g.menu_disabled_mask |= NO_LOVE;
            }
            item = port_building_menu(60, 104, 4, items);
            if (item !== CANCELLED && !asks_for_gold(item)) {
                item = CANCELLED;
            }
            building_restore_screen();
        } while (item !== CANCELLED);
    });
}
