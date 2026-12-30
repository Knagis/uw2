// What people in the Guild, in the market and in the palace say about a job or a mission, where the words depend on numbers: "1 month", "2 months". The texts are in
// MESSAGE.DAT and not with those of the stories; the shared story calls for them with operation D9 (core.md section 5). The numbers are in its variables (port/job.ts).
import { G, g } from "../../gen/globals.ts";
import { text_puts } from "../../kl/text/console.ts";
import { call_far } from "../../machine/far_call.ts";
import { withBuffer } from "../../machine/stack.ts";
import { type s16, u16, u8 } from "../../x86/int.ts";
import { COLONY_RECORD_SIZE, file_close_colony, file_open_colony, file_read_colony } from "../core/colony.ts";
import { text_print_message } from "../core/messages.ts";
import { fame_ptr, item_ptr } from "../core/tables.ts";
import { text_discovery_no_article } from "../port/collector.ts";
import { job } from "../port/job.ts";
import { ruler_ships } from "../port/ruler_ships.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { Panel, snr_panel_draw_portrait, snr_panel_open } from "./panels.ts";

/** The nine messages, in the order of g.snr_d9_formatters. */
const Kind = {
    bring_goods: 0, find_treasure: 1, treasure_found: 2, treasure_not_found: 3, new_title: 4, beat_pirates: 5, pirates_left: 6, great_discovery: 7, small_discovery: 8,
} as const;

/** Endings of "month", "pirate", "day": g.plural_endings(MORE) is "s". */
const MORE = 0, ONE = 1;
const ending = (n: s16): u16 => g.plural_endings(n > 1 ? MORE : ONE);

/** Whoever serves the hero here; his name is the first line. */
function vendor_panel(name: u16): void {
    snr_panel_open(Panel.building);
    text_puts(name);
}

/** The ruler who has given the hero his mission. */
export function ruler_panel(): void {
    snr_panel_open(Panel.upper);
    snr_panel_draw_portrait(job.ruler_face);
}

function about_treasure(message: u16): void {
    ruler_panel();
    text_print_message(message, item_ptr(u8(job.subject)).name);
}

/** "You discovered the Sphinx?!" */
function about_discovery(message: u16, article: u16, no_article: u16): void {
    ruler_panel();
    withBuffer(COLONY_RECORD_SIZE, (record) => { // begins with the name
        file_open_colony();
        file_read_colony(u8(job.discovery), record);
        file_close_colony();
        text_print_message(message, text_discovery_no_article(job.discovery) === 0 ? article : no_article, record);
    });
}

/** So many pirates, and how long the hero has for them. Here 0 isn't "0 pirate" but "0 pirates". */
function offer_for_pirates(): void {
    const { amount, months } = job;
    const of = (n: s16): u16 => g.plural_endings(n === 1 ? ONE : MORE);
    snr_panel_open(Panel.building);
    text_print_message(957, amount, g.word_pirate, of(amount), months, g.word_month, of(months));
}

/** Says one of these messages (see Kind), and waits for a key if no question follows. @addr 1E5F:5E0E */
export function snr_guild_message(kind: s16): void {
    const { amount, months, days_left } = job;
    switch (kind) {
        case Kind.bring_goods:
            vendor_panel(G.str_head_trader);
            text_print_message(941, amount, g.goods_names(job.subject), months, g.word_month, ending(months));
            ui_wait_key_caret();
            break;
        case Kind.find_treasure:
            about_treasure(942);
            ui_wait_key_caret();
            break;
        case Kind.treasure_found:
            about_treasure(943);
            ui_wait_key_caret();
            break;
        case Kind.treasure_not_found:
            about_treasure(944);
            break;
        case Kind.new_title:
            ruler_panel();
            ruler_ships.count();
            text_print_message(945, g.title_names(fame_ptr(g.hero_id).title), g.hero.family_name);
            ui_wait_key_caret();
            break;
        case Kind.beat_pirates:
            vendor_panel(G.str_old_guild_worker);
            text_print_message(946);
            ui_wait_key_caret();
            offer_for_pirates();
            break;
        case Kind.pirates_left:
            vendor_panel(G.str_old_guild_worker);
            if (days_left === 0) {
                text_print_message(948, amount, g.word_pirate, ending(amount));
            } else {
                text_print_message(949, days_left, g.word_day, ending(days_left), amount, g.word_pirate, ending(amount));
            }
            break;
        case Kind.great_discovery:
            about_discovery(950, G.str_discovered_article, G.str_discovered_no_article);
            ui_wait_key_caret();
            break;
        case Kind.small_discovery:
            about_discovery(955, G.str_known_article, G.str_known_no_article);
            ui_wait_key_caret();
            break;
    }
}

/** @addr 1E5F:6076 */
export function snr_guild_message_0(): void {
    snr_guild_message(Kind.bring_goods);
}
/** @addr 1E5F:607D */
export function snr_guild_message_1(): void {
    snr_guild_message(Kind.find_treasure);
}
/** @addr 1E5F:6085 */
export function snr_guild_message_2(): void {
    snr_guild_message(Kind.treasure_found);
}
/** @addr 1E5F:608D */
export function snr_guild_message_3(): void {
    snr_guild_message(Kind.treasure_not_found);
}
/** @addr 1E5F:6095 */
export function snr_guild_message_4(): void {
    snr_guild_message(Kind.new_title);
}
/** @addr 1E5F:609D */
export function snr_guild_message_5(): void {
    snr_guild_message(Kind.beat_pirates);
}
/** @addr 1E5F:60A5 */
export function snr_guild_message_6(): void {
    snr_guild_message(Kind.pirates_left);
}
/** @addr 1E5F:60AD */
export function snr_guild_message_7(): void {
    snr_guild_message(Kind.great_discovery);
}
/** @addr 1E5F:60B5 */
export function snr_guild_message_8(): void {
    snr_guild_message(Kind.small_discovery);
}

/** Operation D9 with table 0. @addr 1E5F:60BD */
export function snr_d9_formatter_a(kind: u8): void {
    call_far(g.snr_d9_formatters(kind));
}
/** The same with table 1. No script uses it. @addr 1E5F:60E0 */
export function snr_d9_formatter_b(kind: u8): void {
    call_far(g.snr_d9_formatters(kind));
}
