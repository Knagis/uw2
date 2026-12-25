// The menu of the fourth command button, F4: Navigation (info_options.md section 1). In a port only its last item is of any use.
import { G, g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { text_puts } from "../../kl/text/console.ts";
import { withBuffer } from "../../machine/stack.ts";
import { u16 } from "../../x86/int.ts";
import { go_on_with_battle } from "../battle/start.ts";
import { options_menu } from "../core/options_menu.ts";
import { menu_load } from "../core/messages.ts";
import type { ResumePoint } from "../core/resume.ts";
import { cmd_redraw_map_fadein, ui_menu_place_at_tabs } from "../port/panel_menus.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { shore_go_ashore } from "./ashore.ts";
import { cmd_nav_delegate } from "./destination.ts";
import { sea_view_fleet_window } from "./fleet_window.ts";
import { cmd_order_negotiate, sea_cmd_battle } from "./meetings.ts";
import { sea_cmd_port_call } from "./port_call.ts";
import { SeaState } from "./sea_state.ts";

const NAVIGATION_MENU = 29, AT_ANCHOR_MENU = 46; // MENU.DAT: they differ in one item, Anchor or Sail
const Item = { auto_sail: 0, anchor: 1, port_call: 2, go_ashore: 3, view: 4, gossip: 5, battle: 6, options: 7 } as const;
const ITEMS = 8;
/** Grey while some of the crew are ashore; and in a port. */
const STEERING_ITEMS = 0x07, SEA_ITEMS = 0x7F;

/** Does what an item before Options says. Only at sea. Returns whether the menu is over then. */
function command_at_sea(item: number): boolean {
    switch (item) {
        case Item.auto_sail:
            cmd_nav_delegate();
            return true;
        case Item.anchor:
            cmd_nav_stop_go();
            return true;
        case Item.port_call:
            sea_cmd_port_call();
            return true;
        case Item.go_ashore:
            shore_go_ashore();
            return true;
        case Item.view:
            sea_view_fleet_window();
            return false;
        case Item.gossip:
            return !cmd_order_negotiate();
        default:
            sea_cmd_battle();
            return true;
    }
}

/** Navigation > Anchor or Sail: the fleet stops here, and if it had a destination, that is forgotten; or it goes on. @addr 1E5F:2A71 */
export function cmd_nav_stop_go(): void {
    ui_window_open(16, 160, 36, 72, 1);
    if (g.sea_state & SeaState.anchored) {
        text_puts(G.str_lift_anchor);
        g.sea_state &= ~SeaState.anchored;
    } else {
        text_puts(G.str_drop_anchor);
        g.sea_state = (g.sea_state | SeaState.anchored) & ~SeaState.to_destination;
    }
    ui_wait_key_caret();
    ui_window_close();
}

/**
 * The button Navigation (F4). It comes back after View and Options, unless a game was loaded or this one ends, and after Gossip if that says so. `from`: go on with the battle of a snapshot that has begun here.
 * @addr 1E5F:2ABC
 */
export function sea_menu_navigation(from?: ResumePoint): void {
    withBuffer(2 * ITEMS + 0x100, (items) => {
        if (from) {
            go_on_with_battle();
            return;
        }
        menu_load(g.sea_state & SeaState.anchored ? AT_ANCHOR_MENU : NAVIGATION_MENU, items, u16(items + 2 * ITEMS));
        let done = false;
        while (g.exit_code === 0 && !done) {
            if (g.sea_state & SeaState.ashore) {
                g.menu_disabled_mask |= STEERING_ITEMS;
            }
            if (g.cur_port !== ID_NONE) {
                g.menu_disabled_mask |= SEA_ITEMS;
            }
            const item = ui_menu_place_at_tabs(176, ITEMS, items);
            if (item === Item.options) {
                done = options_menu() !== 0;
            } else if (item >= 0) {
                done = command_at_sea(item);
            } else {
                done = true;
            }
        }
    });
    cmd_redraw_map_fadein();
}
