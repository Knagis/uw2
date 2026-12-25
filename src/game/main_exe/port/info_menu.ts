// The menu of the third command button, F3: Info (info_options.md section 1).
import { g } from "../../gen/globals.ts";
import type { DiscoveryId } from "../../gen/ids.ts";
import { DISCOVERIES, ID_NONE } from "../../gen/limits.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { u16, u8 } from "../../x86/int.ts";
import { fill_list, inventory_count_items } from "../core/lists.ts";
import { menu_load } from "../core/messages.ts";
import { discovery_ptr } from "../core/tables.ts";
import { chart_command, port_map_view } from "../sea/map_views.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { closing_key } from "../ui/shortcuts.ts";
import { ui_show_discovery } from "./discovery_card.ts";
import { fleet_hero_info_cmd, fleet_mate_info_cmd } from "./info_cards.ts";
import { item_cmd_menu } from "./items.ts";
import { journal_show } from "./journal_window.ts";
import { cmd_redraw_map_fadein, redraw_whole_view, ui_menu_place_at_tabs } from "./panel_menus.ts";

/** discovery_t.flags: doesn't exist in this game; sighted; found. */
const MISSING = 0x80, SIGHTED = 0x40, FOUND = 0x20;

/** What the hero has discovered. */
function known_discoveries(): DiscoveryId[] {
    const known: DiscoveryId[] = [];
    for (let i = 0; i < DISCOVERIES.count; i++) {
        if ((discovery_ptr(i).flags & (MISSING | SIGHTED | FOUND)) === (SIGHTED | FOUND)) {
            known.push(i);
        }
    }
    return known;
}

/** Info > Discovery: the list of them, and a card for each that the player chooses, until Esc. @addr 0FC4:D1BD */
export function cmd_info_discoveries(): void {
    const count = fill_list(known_discoveries());
    for (let chosen; (chosen = choose_from_list(List.discovery, count)) !== undefined; ) {
        ui_show_discovery(u8(chosen));
    }
}

/** @addr 0FC4:D839 */
export function cmd_info_discoveries_2(): void {
    cmd_info_discoveries();
}

const INFO_MENU = 28; // MENU.DAT
const Info = { mate: 0, hero: 1, items: 2, discoveries: 3, journal: 4, chart: 5, port_map: 6 } as const;
const ITEMS = 7;
const NOTHING_HAPPENED = 0xFFFF;

export const is_journal_empty = (): boolean => ram.rd16(mem_get_seg(g.log_buffer_handle), 0) === NOTHING_HAPPENED;

// With option `more_shortcuts` J and I close these two again
export const show_journal = (): void => closing_key.during("journal", journal_show);
export const show_items = (): void => closing_key.during("items", item_cmd_menu);

/** The items that can't be chosen now, as bits. */
function greyed(): u16 {
    const grey = (item: number, when: boolean): number => (when ? 1 << item : 0);
    return u16(grey(Info.items, inventory_count_items() === 0)
        | grey(Info.discoveries, known_discoveries().length === 0)
        | grey(Info.journal, is_journal_empty())
        | grey(Info.chart, g.chart_cells_known === 0)
        | grey(Info.port_map, g.cur_port === ID_NONE));
}

/**
 * The button Info (F3): mates, hero, items, discoveries, journal, chart and the map of the town. It comes back after each of them, only the port map
 * ends it. @addr 1E5F:293C
 */
export function panel_cmd_info(): void {
    withBuffer(2 * ITEMS + 0x100, (items) => {
        menu_load(INFO_MENU, items, u16(items + 2 * ITEMS));
        for (let more = true; more; ) {
            g.menu_disabled_mask |= greyed();
            switch (ui_menu_place_at_tabs(196, ITEMS, items)) {
                case Info.mate:
                    fleet_mate_info_cmd();
                    redraw_whole_view();
                    break;
                case Info.hero:
                    fleet_hero_info_cmd();
                    redraw_whole_view();
                    break;
                case Info.items:
                    show_items();
                    break;
                case Info.discoveries:
                    cmd_info_discoveries_2();
                    break;
                case Info.journal:
                    show_journal();
                    break;
                case Info.chart:
                    chart_command();
                    break;
                case Info.port_map:
                    port_map_view();
                    more = false;
                    break;
                default:
                    more = false;
            }
        }
    });
    cmd_redraw_map_fadein();
}
