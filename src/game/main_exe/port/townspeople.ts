// What the people in the streets say when the hero bumps into them (JohanLi's townspeople.md).
import { G, g } from "../../gen/globals.ts";
import { ID_NONE, PORT_SUPPLY_FIRST, SHIP_TEMPLATE_FIRST } from "../../gen/limits.ts";
import { kbd_flush } from "../../kl/input/kbd.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { text_puts } from "../../kl/text/console.ts";
import { u16, u8, urem16 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { port_economy_ptr, port_ptr, ship_ptr, used_ships_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";

/** What town_find_townsperson_near calls them. */
const WOMAN_AT_MARKET = 1, MAN_AT_PUB = 2, WOMAN_AT_SHIPYARD = 3, MAN_AT_LODGE = 4, WAVING_MAN = 5, DOG = 6, GUARD = 7, OLD_MAN = 8;

/** Indexes for g_townsperson_msg_bases. */
const Say = { supply_port: 0, old_man: 1, dog: 2, guard: 3, lodge: 4, pub: 5, shipyard: 6, market: 7, waving_man: 8 } as const;

const FIRST_YEAR = 21; // 1522
/** Ports from this one on are far from Europe. */
const FAR_PORT_FIRST = 42; // not a table size

/** "Only fleets that have a first mate with the skill of 'Celestial Navigation' can use the 'Auto Sail' command." With option `mate_jobs` that's wrong. */
const AUTO_SAIL = 1267;

/** Number of message n of this kind. */
const message = (kind: u16, n: u16): u16 => u16(g.townsperson_msg_bases(kind) + n);

/** One of ten pieces of advice: another one every day. In Europe there are ten others after the first year. */
function advice(kind: u16): void {
    const later = g.date.year !== FIRST_YEAR && g.cur_port < FAR_PORT_FIRST ? 30 : 0;
    const id = message(kind, u16(urem16(g.day, 10) + later));
    if (opt.mate_jobs && id === AUTO_SAIL) {
        text_print_ours("hint_auto_sail");
    } else {
        text_print_message(id);
    }
}

/** The first of the five used ships, or that there is none. */
function used_ship(): void {
    const stock = used_ships_ptr(0);
    for (let i = 0; i < 5; i++) {
        if (stock.types(i) !== ID_NONE) {
            text_print_message(message(Say.shipyard, 0), ship_ptr(u8(stock.types(i) + SHIP_TEMPLATE_FIRST)).name);
            return;
        }
    }
    text_print_message(message(Say.shipyard, 1));
}

/** What the port is known for. */
function specialty(): void {
    const goods = port_economy_ptr(g.cur_port).specialty;
    text_print_message(message(Say.old_man, 0));
    if (goods === ID_NONE) {
        text_puts(G.str_old_man_none);
        text_print_message(message(Say.old_man, 2));
        return;
    }
    const plural = g.plural_goods(0) === goods || g.plural_goods(1) === goods;
    text_puts(G.str_old_man_goods);
    text_print_message(message(Say.old_man, 1), g.goods_names(goods), plural ? G.str_are : G.str_is);
}

function say(who: u16): void {
    switch (who) {
        case WOMAN_AT_MARKET:
            text_print_message(message(Say.market, g.cur_port));
            break;
        case MAN_AT_PUB:
            advice(Say.pub);
            break;
        case WOMAN_AT_SHIPYARD:
            used_ship();
            break;
        case MAN_AT_LODGE:
            advice(Say.lodge);
            break;
        case WAVING_MAN:
            if (g.cur_port < PORT_SUPPLY_FIRST) {
                advice(Say.waving_man);
            } else {
                text_print_message(message(Say.supply_port, 0), port_ptr(g.cur_port).name);
            }
            break;
        case DOG:
            text_print_message(message(Say.dog, urem16(g.cur_port, 3)));
            break;
        case GUARD:
            text_print_message(message(Say.guard, 0), g.nation_names(g.hero.nation_flags & 15));
            break;
        case OLD_MAN:
            specialty();
            break;
    }
}

/** Someone speaks, in a window, until the player presses a key. `who`: the number from town_find_townsperson_near. @addr 0000:6200 */
export function port_townsperson_lines(who: u16): void {
    mouse_hide();
    ui_window_open(16, 160, 36, 128, 0);
    say(who);
    kbd_flush();
    mouse_show();
    ui_wait_key_caret();
    mouse_hide();
    ui_window_close();
    mouse_show();
}
