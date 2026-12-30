// The two ways to give the hero's fleet a destination: key 5 chooses a place in the view, Navigation > Auto Sail a port (JohanLi's at-sea.md). From then on
// the fleet steers by itself, see sea_autosail_heading.
import { g, G } from "../../gen/globals.ts";
import type { PortId } from "../../gen/ids.ts";
import { ID_NONE, PORTS } from "../../gen/limits.ts";
import { WorldPos } from "../../gen/types.ts";
import { Key } from "../../kl/input/kbd.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, imul16, irem16, s16, u16, u8 } from "../../x86/int.ts";
import { crew_find_by_post, crew_say_first_mate_first, Post } from "../core/crew.ts";
import { fill_list } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { discovery_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { input_wait_release } from "../ui/input.ts";
import { choose_from_list, List, with_initials } from "../ui/list.ts";
import { ui_map_cursor } from "../ui/map_cursor.ts";
import { set_pointer, ui_yes_no } from "../ui/menu.ts";
import { own_keys } from "../ui/shortcuts.ts";
import { ui_person_say } from "../ui/talk.ts";
import { ui_draw_label_box, ui_window_close } from "../ui/window.ts";
import { destination, forget_route, Order, set_place } from "../world/fleets.ts";
import { sea_find_sea_near_dest } from "../world/local_route.ts";
import { seen_village_at } from "./ashore.ts";
import { set_course } from "./course.ts";
import { port_find_at_position, TILE, VIEW_LEFT, VIEW_TILES, VIEW_TOP } from "./nearby.ts";
import { pilot, plan_voyage } from "./pilot.ts";
import { SeaState } from "./sea_state.ts";
import { days_of_supplies } from "./supplies.ts";

const WHEEL = 0x2840; // g.mouse_picture: a steering wheel
const OVER_PICTURE = 0x300; // g.text_draw_op: only the letters, without a background
const SCREEN_COLUMNS = 80;
const FIVE = 0x35; // the key that opens the choice; see sea_keys.ts

/** The fleet weighs anchor and steers for its destination by itself. */
function set_off(): void {
    g.sea_state = u8((g.sea_state & ~SeaState.anchored) | SeaState.to_destination);
}

/** Option `port_destination_tiles`: the port that has this tile of the world among its 2 x 2, whether the hero knows it or not, as port_find_at_position for its upper left one. -1: none. */
function port_covering(x: u16, y: u16): PortId | -1 {
    for (let id: PortId = 0; id < PORTS.count; id++) {
        const port = port_ptr(id);
        if (u16(x - port.x) < 2 && u16(y - port.y) < 2) {
            return id;
        }
    }
    return -1;
}

/**
 * The player chooses a place in the view, and the fleet sails there; meanwhile it lies at anchor. For a port it's the water beside it, the first of 12 places
 * that the fleet can reach; if it can't reach any, the last of them, which may be on land. Returns false for Esc. Option `more_shortcuts`: 5, which has opened this, takes the place like Enter; not
 * the one where the fleet is, or holding the key would be enough. A port counts only if its upper left tile is chosen; with option `port_destination_tiles` any of its four. Option
 * `village_destination`: a village that the hero has seen is like a port, on any of its four tiles.
 * @addr 2DFF:36BB
 */
export function sea_set_destination(): boolean {
    const fleet = g.hero_fleet;
    g.sea_state |= SeaState.anchored;
    mouse_hide();
    set_pointer(WHEEL);
    const asks = (g.sea_state & SeaState.to_destination) === 0; // not while it sails to another one
    if (asks) {
        ui_draw_label_box(21, 200, 30, 32);
        g.text_draw_op = OVER_PICTURE;
        text_printf(G.str_set_destination);
        g.text_draw_op = 0;
        g.text_right = SCREEN_COLUMNS;
    }
    input_wait_release();
    const here = s16(imul16(s16(fleet.y - g.view_y), VIEW_TILES) - g.view_x + fleet.x);
    const tile = own_keys.during((key) => (opt.more_shortcuts && key === FIVE ? { key: g.menu_cursor === here ? 0 : Key.enter } : undefined),
        () => ui_map_cursor(VIEW_LEFT, VIEW_TOP, VIEW_TILES, here, TILE, TILE, VIEW_TILES));
    if (asks) {
        ui_window_close();
    }
    mouse_show();
    if (tile === -1) {
        return false;
    }
    withBuffer(WorldPos.size, (p) => {
        const place = new WorldPos(p);
        place.x = u16(irem16(tile, VIEW_TILES) + g.view_x);
        place.y = u16(idiv16(tile, VIEW_TILES) + g.view_y);
        set_place(destination(fleet), place);
        const port = opt.port_destination_tiles ? port_covering(place.x, place.y) : port_find_at_position(place.x, place.y);
        const village = port === -1 && opt.village_destination ? seen_village_at(place.x, place.y) : ID_NONE;
        const upper_left = port !== -1 ? port_ptr(port) : village !== ID_NONE ? discovery_ptr(village) : undefined;
        if (upper_left) {
            set_place(destination(fleet), upper_left); // without the options the chosen tile itself
            sea_find_sea_near_dest(place, fleet);
            set_place(destination(fleet), place);
        }
    });
    forget_route(fleet, true);
    set_off();
    return true;
}

const KNOWN = 0x10; // port_t.flags

/** A port's name in capital letters. */
function capital_name(port: PortId): string {
    let name = "";
    for (let at = port_ptr(port).name, c = ds.rd8(at); c !== 0; c = ds.rd8(++at)) {
        name += String.fromCharCode(c >= 0x61 && c <= 0x7A ? c & ~0x20 : c);
    }
    return name;
}

/** Option `auto_sail_by_name`: the ports in alphabetical order. */
const by_name = (ports: readonly PortId[]): PortId[] =>
    ports.map((id) => ({ id, name: capital_name(id) })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)).map(({ id }) => id);

/** Lists the ports that the hero knows, as port IDs; returns how many. Option `auto_sail_by_name`: in alphabetical order. @addr 0FC4:32CE */
export function port_list_discovered(): u16 {
    const ids: PortId[] = [...Array(PORTS.count).keys()];
    const known = ids.filter((id) => (port_ptr(id).flags & KNOWN) !== 0);
    return fill_list(opt.auto_sail_by_name ? by_name(known) : known);
}

/** Option `auto_sail_by_name`: the first letter of a port's name. */
const initial = (port: s16): u8 => u8(capital_name(u8(port)).charCodeAt(0) || 0);

const IS_ROUGH = 0x08; // person_t.traits
const NEEDS_NAVIGATOR = { roughly: 855, politely: 856 } as const; // messages

/**
 * Option `navigator_routes`: the navigator plans the way to this port and says how long he thinks it takes, and the first mate whether there is food and water enough for that. Returns false if there is
 * no way, or if the player doesn't want to sail then.
 */
function navigator_plans(port: PortId): boolean {
    const navigator = pilot(), voyage = plan_voyage(navigator, port), { name } = port_ptr(port);
    ui_person_say(navigator);
    if (!voyage) {
        text_print_ours("sail_no_way", name);
    } else if (voyage.days_said === 1) {
        text_print_ours("sail_one_day", name);
    } else {
        text_print_ours("sail_days", name, voyage.days_said);
    }
    ui_wait_key_caret();
    ui_window_close();
    if (!voyage) {
        return false;
    }
    const first_mate = crew_find_by_post(Post.first_mate);
    if (first_mate !== ID_NONE && days_of_supplies() < voyage.days_said) {
        ui_person_say(first_mate);
        text_print_ours("sail_supplies");
        const sails = ui_yes_no() !== 0;
        ui_window_close();
        if (!sails) {
            return false;
        }
    }
    set_course(port, voyage.way);
    return true;
}

/**
 * Navigation > Auto Sail: the first mate takes the fleet to one of the ports that the hero knows, over navigation points where he has been. For this the
 * mate needs Celestial Navigation; if he hasn't got it, somebody says so. Returns false then, and for Esc. Option `mate_jobs`: the chief navigator does this. Option
 * `navigator_routes`: the better he is, the better the way, see navigator_plans.
 * @addr 2DFF:37D3
 */
export function cmd_nav_delegate(): boolean {
    if (pilot() === ID_NONE) {
        const speaker = crew_say_first_mate_first();
        const is_rough = speaker !== ID_NONE && (person_ptr(speaker).traits & IS_ROUGH) !== 0;
        if (opt.mate_jobs) {
            text_print_ours("auto_sail_needs_navigator");
        } else {
            text_print_message(is_rough ? NEEDS_NAVIGATOR.roughly : NEEDS_NAVIGATOR.politely);
        }
        ui_wait_key_caret();
        ui_window_close();
        return false;
    }
    const choose = (): s16 | undefined => choose_from_list(List.port, port_list_discovered());
    const port = opt.auto_sail_by_name ? with_initials(initial, choose) : choose();
    if (port === undefined) {
        return false;
    }
    if (opt.navigator_routes && !navigator_plans(u8(port))) {
        return false;
    }
    const fleet = g.hero_fleet;
    set_place(destination(fleet), port_ptr(u8(port)));
    forget_route(fleet);
    fleet.mission = Order.go_home;
    set_off();
    return true;
}
