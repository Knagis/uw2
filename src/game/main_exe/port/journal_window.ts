// Info > Journal: what has happened to the hero. The last 48 events are kept in a memory block of their own, 8 words each: the date, the kind of
// the event and four numbers (info_options.md section 3).
import { G, g } from "../../gen/globals.ts";
import { DISCOVERIES, FLEET_PIRATE_FIRST, FLEETS_PER_NATION, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { Key } from "../../kl/input/kbd.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { int_sign } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { text_puts, text_set_pos, text_set_x } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { ds, ram } from "../../machine/mem.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { plainText } from "../../machine/text_trace.ts";
import { idiv16, s16, s32, shl16, u16, u8, udiv16, urem16 } from "../../x86/int.ts";
import { ENTRIES, LogKind } from "../core/journal.ts";
import { menu_load, text_print_message, with_message } from "../core/messages.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { item_ptr, nation_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_no_caret } from "../ui/input.ts";
import { ui_page_buttons } from "../ui/page_buttons.ts";
import { CANCELLED } from "../ui/picker.ts";
import type { OwnMeaning } from "../ui/shortcuts.ts";
import { with_wheel_meaning } from "../ui/wheel.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { with_discovery } from "./royal_discovery.ts";

const NO_ENTRY = 0xFFFF;
const ENTRIES_PER_PAGE = 4;

/** LogKind.job_goods, in place of the port: the job is to buy goods. */
const BUY = 0x217;

/** One event in the journal. `a` to `d`: its four numbers. */
interface Entry {
    readonly kind: u16;
    readonly a: u16;
    readonly b: u16;
    readonly c: u16;
    readonly d: u16;
}

/** The date of an event and what it was. Undefined: there are no more. */
function read_entry(n: u16): { date: u16; entry: Entry } | undefined {
    const seg = mem_get_seg(g.log_buffer_handle);
    const word = (i: number): u16 => ram.rd16(seg, shl16(n, 4) + 2 * i);
    const date = word(0);
    return date === NO_ENTRY ? undefined : { date, entry: { kind: word(1), a: word(2), b: word(3), c: word(4), d: word(5) } };
}

/** The word for one, or for several. */
const plural = (n: u16, one: u16, several: u16): u16 => (n === 1 ? one : several);
const port_name = (port: u16): u16 => u16(port_ptr(u8(port)).name);

/** "Our fleet had a battle with a Spanish Merchant ship, ..." */
function print_battle({ a: fleet, b: result }: Entry): void {
    const SHIPS = 52, RESULTS = 53; // entries in MENU.DAT
    withBuffer(2 * 2 * 16 + 2 * 0x100, (ships) => {
        const results = u16(ships + 32);
        menu_load(SHIPS, ships, u16(ships + 64));
        menu_load(RESULTS, results, u16(ships + 64 + 0x100));
        const number = urem16(fleet, FLEETS_PER_NATION); // in its nation
        const ship = fleet >= FLEET_PIRATE_FIRST || number === 0 ? 0 : number < 5 ? 1 : 2; // any, merchant, warship
        text_print_message(837, g.nation_adjectives(udiv16(fleet, FLEETS_PER_NATION)), ds.rd16(ships + 2 * ship), ds.rd16(results + shl16(result, 1)));
    });
}

const RULER_LOOKS_FOR_YOU = 410; // MESSAGE.DAT, + nation: "Did you know that King Manuel of Portugal is looking for you?"

/** Option `journal_jobs`: the name of a ruler, from what is said when he is looking for the hero, after a space. */
function print_ruler(nation: u16): void {
    with_message(u16(nation + RULER_LOOKS_FOR_YOU), (text) => {
        let said = "";
        for (let at = text; ds.rd8(at) !== 0; at++) {
            said += String.fromCharCode(ds.rd8(at));
        }
        const [that, end] = [said.indexOf(" that "), said.indexOf(" is looking")];
        const has_name = that >= 0 && end > that;
        if (has_name) {
            ds.wr8(text + end, 0);
        }
        text_puts(u16(text + (has_name ? that + " that".length : 0)));
    });
}

const LETTER = 25, TREATY = 26; // not table sizes: what the ruler wanted
/** Option `royal_missions`: a letter or a treaty for which the hero has to see the Guild of a town, too. False: an entry as the original's. */
function print_errand({ a: what, b: nation, c: town, d: is_over }: Entry): boolean {
    if (!opt.royal_missions || town === 0 || town > PORT_SUPPLY_FIRST) {
        return false;
    }
    const name = port_name(u16(town - 1)), capital = port_name(nation_ptr(u8(nation)).capital_port);
    if (what === LETTER) {
        if (is_over) {
            text_print_ours("journal_letter_done", capital);
        } else {
            text_print_ours("journal_letter", name, capital);
        }
    } else if (is_over) {
        text_print_ours("journal_treaty_done", name);
    } else {
        text_print_ours("journal_treaty", g.nation_names(nation), name);
    }
    return true;
}

/** What the ruler wanted, or how it ended. */
function print_order(entry: Entry): void {
    const { a: what, b, c, d } = entry;
    if ((what === LETTER || what === TREATY) && print_errand(entry)) {
        return;
    }
    switch (what) {
        case 19: // refused
        case 20: // done
            text_print_message(u16(what + 1105));
            break;
        case 24: // buy goods
            text_print_message(1116, c, g.goods_names(b));
            break;
        case 25: // a letter; the ruler's name was meant to be a message, but in the English version it's a question with the name in it
            text_print_message(1117);
            if (opt.journal_jobs) {
                print_ruler(b);
            } else {
                text_print_message(u16(b + RULER_LOOKS_FOR_YOU));
            }
            text_puts(G.str_journal_period);
            break;
        case 26: // a treaty
            text_print_message(1118, g.nation_names(b));
            break;
        case 27: // allied ports
            text_print_message(1119, b);
            break;
        case 28: // discoveries; option `royal_missions`: a certain one
            if (opt.royal_missions && b > 0 && b <= DISCOVERIES.count) {
                with_discovery(u8(b - 1), (article, name) => text_print_ours("journal_discovery", article, name));
            } else {
                text_print_message(1120);
            }
            break;
        case 29: // a treasure
            text_print_message(1121, item_ptr(u8(b)).name);
            break;
        case 30: // pirates, or the fleet of a nation; option `royal_missions`: that of a certain captain
            if (opt.royal_missions && d !== 0 && person_ptr(u8(c)).portrait === d) {
                text_print_ours("journal_fleet", person_ptr(u8(c)).given_name, person_ptr(u8(c)).family_name);
                break;
            }
            text_print_message(b === 6 ? 1122 : 1123, g.nation_names(urem16(b, 7)));
            break;
    }
}

/** Writes what happened. Nothing for kinds that the game doesn't know. */
function print_entry(entry: Entry): void {
    const { a, b, c, d } = entry;
    switch (entry.kind) {
        case LogKind.arrived:
            text_print_message(366, a, plural(a, G.str_sailed_day, G.str_sailed_days), port_name(b));
            break;
        case LogKind.departed:
            text_print_message(367, a, plural(a, G.str_journal_day, G.str_journal_days), port_name(b));
            break;
        case LogKind.battle:
            print_battle(entry);
            break;
        case LogKind.port_found:
            text_print_message(381, port_name(a));
            break;
        case LogKind.goods_bought: // the lower word of the price counts with its sign
            text_print_message(384, d, plural(d, G.str_lot, G.str_lots), g.goods_names(a), s32((b << 16) + s16(c)));
            break;
        case LogKind.job_letter:
            text_print_message(1108, port_name(a), b, plural(b, G.str_letter_month, G.str_letter_months));
            break;
        case LogKind.job_pirates:
            if (d !== 0 && person_ptr(u8(c)).portrait === d) {
                const { given_name, family_name } = person_ptr(u8(c));
                text_print_ours("journal_pirate", given_name, family_name, a, plural(a, G.str_pirates_month, G.str_pirates_months));
                break;
            }
            text_print_message(1109, b, plural(b, G.str_pirate, G.str_pirates), a, plural(a, G.str_pirates_month, G.str_pirates_months));
            break;
        case LogKind.job_debt:
            text_print_message(1110, person_ptr(u8(a)).given_name, person_ptr(u8(b)).family_name, c, plural(c, G.str_debt_month, G.str_debt_months));
            break;
        case LogKind.job_goods:
            if (a === BUY) {
                text_print_message(1107, d, g.goods_names(b), c, plural(c, G.str_buy_month, G.str_buy_months));
            } else {
                text_print_message(1106, d, g.goods_names(b), port_name(a), c, plural(c, G.str_transport_month, G.str_transport_months));
            }
            break;
        case LogKind.job_over:
            text_print_message(u16(a + 1092), g.job_names(b));
            break;
        case LogKind.order:
            print_order(entry);
            break;
    }
}

/** Writes the date of an event: one number, (year * 12 + month) * 31 + day. Option `date_dmy`: day, month, year. */
function print_date(date: u16): void {
    const months = udiv16(date, 31);
    const [month, day, year] = [u16(urem16(months, 12) + 1), u16(urem16(date, 31) + 1), u16(udiv16(months, 12) + 1501)];
    if (opt.date_dmy) {
        text_print_ours("journal_date", day, month, year);
    } else {
        text_printf(G.fmt_journal_date, month, day, year);
    }
}

const LEFT = 17, RIGHT = 32, BUTTONS_Y = 328;

/** Previous or Next Page, and the page where it leads. */
interface Button {
    readonly text: u16;
    readonly page: s16;
}
/** turn_page: the player closes the journal. */
const CLOSE: s16 = -1;

/** Writes the buttons below the page and lets the player choose. Returns the page that he wants to see, or CLOSE. Option `mouse_wheel`: down is Next Page, up Previous Page. */
function turn_page(page: s16, last: s16): s16 {
    text_set_pos(LEFT, BUTTONS_Y);
    const buttons: Button[] = [];
    if (page !== 0) {
        text_puts(G.str_previous_page);
        buttons.push({ text: G.str_previous_page, page: s16(page - 1) });
    }
    text_set_x(RIGHT);
    if (page !== last) {
        text_puts(G.str_next_page);
        buttons.push({ text: G.str_next_page, page: s16(page + 1) });
    }
    if (buttons.length === 0) {
        ui_wait_key_no_caret();
        return CLOSE;
    }
    mouse_show();
    const x_col = page === 0 ? RIGHT : LEFT;
    const count = u8(buttons.length);
    const choose = (): u8 => ui_page_buttons(x_col, BUTTONS_Y, 13, 2, count, count, 16);
    const turned = (down: boolean): OwnMeaning | undefined => {
        const item = buttons.findIndex((button) => button.page > page === down);
        return item < 0 ? undefined : { item: s16(item), key: Key.enter };
    };
    const choice = itemLabels.during({ names: buttons.map(({ text }) => plainText(text)) }, () => (opt.mouse_wheel ? with_wheel_meaning(turned, choose) : choose()));
    mouse_hide();
    return choice === CANCELLED ? CLOSE : buttons[choice]!.page;
}

/** Shows the journal, four entries on a page, the last page first. @addr 0FC4:E43A */
export function journal_show(): void {
    ui_window_open(15, 32, 42, 320, 0);
    g.text_left = 28;
    g.text_right = u16(g.text_right - 1);
    let count: u16 = 0;
    while (count < ENTRIES && read_entry(count)) {
        count++;
    }
    const last = idiv16(s16(count - int_sign(s16(count))), ENTRIES_PER_PAGE);
    g.text_line_height = 16;
    for (let page = last; page !== CLOSE; ) {
        for (let i = 0; i < ENTRIES_PER_PAGE; i++) {
            const found = read_entry(u16(shl16(page, 2) + i));
            if (!found) {
                break;
            }
            text_set_pos(LEFT, s16(shl16(i, 6) + 40));
            print_date(found.date);
            print_entry(found.entry);
        }
        page = turn_page(page, last);
        if (page !== CLOSE) {
            gfx_fill_rect(16, 40, 40, 304, 7);
        }
    }
    g.text_line_height = 18;
    ui_window_close();
}
