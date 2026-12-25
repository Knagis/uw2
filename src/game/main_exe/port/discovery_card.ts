// What is known about a discovery: for the hero himself (Info > Discovery) and in stories that people tell in the Pub.
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId } from "../../gen/ids.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { shl16, u16, udiv16 } from "../../x86/int.ts";
import { COLONY_RECORD_SIZE, COLONY_TEXT, file_close_colony, file_open_colony, file_read_colony } from "../core/colony.ts";
import { menu_load, text_print_message } from "../core/messages.ts";
import { discovery_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { kao_draw_discovery } from "../ui/portraits.ts";
import { ui_open_window, ui_window_close } from "../ui/window.ts";

/** MENU.DAT: D, C, B, A and the mark for the best, for the value of a discovery or an item. */
export const GRADES_MENU = 34;
export const GRADES = 5;

const COLONY_PICTURE = 25; // in the record in COLONY.DAT
const KIND = 7; // discovery_t.flags
const Message = { kind: 1383, value: 1384, more_text: 1418 } as const;
/** The text of this one is too long for COLONY.DAT, so a message goes on with it. */
const LONG_STORY = 28;

/** Shows g.shown_discovery until a key is pressed: picture, name, kind, value and description. @addr 2DFF:6D8D */
export function discovery_show_card(): void {
    withBuffer(2 * GRADES + 0x100 + COLONY_RECORD_SIZE + 1, (grades) => {
        const record = u16(grades + 2 * GRADES + 0x100);
        menu_load(GRADES_MENU, grades, u16(grades + 2 * GRADES));
        const discovery = discovery_ptr(g.shown_discovery);
        file_open_colony();
        file_read_colony(g.shown_discovery, record);
        file_close_colony();
        const picture = ds.rd8(record + COLONY_PICTURE);
        ui_open_window(15, 32, 38, 272, 0);
        kao_draw_discovery(17, 48, picture);
        text_puts(G.str_discovery_colors);
        text_set_pos(24, 48);
        text_printf(G.fmt_discovery_name, record);
        text_set_pos(24, 72);
        text_print_message(Message.kind, g.discovery_type_names(discovery.flags & KIND));
        text_set_pos(24, 88);
        text_print_message(Message.value, ds.rd16(grades + shl16(udiv16(discovery.value, 25), 1)));
        g.text_right = 50;
        g.text_line_height = 16;
        g.text_left = 17;
        text_set_pos(17, 112);
        text_printf(G.fmt_discovery_text, u16(record + COLONY_TEXT));
        if (picture === LONG_STORY) {
            text_print_message(Message.more_text);
        }
        ui_wait_key_caret();
        ui_window_close();
        g.text_line_height = 18;
    });
}

/**
 * Shows the card of a discovery. g.shown_discovery is also where a party waits ashore: after a card it's in the village of that one, unless option
 * `ashore_after_card` is on. @addr 2DFF:6EA7
 */
export function ui_show_discovery(discovery: DiscoveryId): void {
    const place = g.shown_discovery;
    g.shown_discovery = discovery;
    discovery_show_card();
    if (opt.ashore_after_card) {
        g.shown_discovery = place;
    }
}
