// A cartographer in a Residence (port.md section 6): he pays for every area that the hero puts on his chart, teaches Cartography, and finds out where the
// place on a treasure map is.
import { G, g } from "../../gen/globals.ts";
import type { ItemId } from "../../gen/ids.ts";
import { INVENTORY_SIZE, ITEM_MAP_FIRST, ITEM_TREASURE_FIRST } from "../../gen/limits.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { text_put_space } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { call_handler } from "../../machine/far_call.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { s16, s32, u16, u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { fill_list, items_by_name } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { discovery_ptr, fame_ptr, item_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { CANCELLED } from "../ui/picker.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { dialog_vendor_say, ui_talk_message, ui_talk_ours } from "../ui/talk.ts";
import { ui_open_window, ui_window_close } from "../ui/window.ts";
import { building_restore_screen, is_greeted, port_building_menu, with_menu } from "./building.ts";
import { CATALINA, MOST_FAME, place_of } from "./collector.ts";
import { has_gold, receive_gold, take_gold } from "./gold.ts";
import { still_signs } from "./halved_fame.ts";
import { has_contract, learn, lesson_price, missing_ability, pays_parts, person_appears, person_asks, person_says, sign_contract, Skill } from "./residence.ts";
import { ui_refresh_panels } from "./side_panels.ts";

const MENU = 25, ABILITIES_MENU = 43; // in MENU.DAT
/** Bits of g.menu_disabled_mask, and the number of an item. */
const GREY = { contract: 1, learn_skills: 2, report: 4, locate: 8 } as const;
const REPORT = 2;

/**
 * Contract: the hero sells his charts to this cartographer from now on, and to nobody else. He must have learned Cartography. Option `charting_needs_cartography`: also what he has charted
 * before and not reported yet. Option `halved_fame`: see still_signs.
 * @addr 2DFF:0480
 */
export function cartographer_cmd_contract(): void {
    person_says(495);
    if ((g.hero.skills & Skill.cartography) === 0) {
        person_says(496);
        return;
    }
    person_says(497);
    if (!person_asks(447) || !still_signs(g.residence_noble)) {
        person_says(499);
        return;
    }
    sign_contract(g.residence_noble);
    person_says(500);
    if (!opt.charting_needs_cartography) {
        g.chart_cells_unreported = 0; // only what is charted from now on counts
    }
}

/** Learn Skills: Cartography, for somebody with 75 in Seamanship, Knowledge and Intuition. @addr 2DFF:0512 */
export function cartographer_cmd_learn_skills(): void {
    with_menu(ABILITIES_MENU, (names) => {
        person_says(501);
        const missing = missing_ability((place) => g.cartography_abilities(place), [75, 75, 75]);
        if (missing !== undefined) {
            person_says(502, ds.rd16(names + u16(2 * missing)));
            person_says(498);
            return;
        }
        const price = lesson_price();
        person_says(503, price);
        if (!has_gold(s32(price))) {
            person_says(504);
            return;
        }
        if (person_asks(505)) {
            learn(Skill.cartography, price);
            ui_refresh_panels();
        }
    });
}

// ------------------------------------------------------------ Report
const WORLD_KNOWN = 3300; // areas. The chart has 4050, but many are land
const CHART_ROWS = 45, CHART_BYTES = 12; // g.explored_grid
const ALL_AREAS = 0xFF, LAST_AREAS = 0xC0; // a byte of g.explored_grid, as complete_world_map writes it
const WORLD_MAP = 63; // picture in GRAPH.DAT

/** When nearly all of the world is known, the cartographer shows the map, and the hero gets to see the rest of it on his chart. */
function complete_world_map(): void {
    ui_open_window(21, 8, 32, 176, 1);
    pic_draw_graph_record(176, 16, WORLD_MAP);
    person_says(507);
    ui_window_close();
    for (let row = 0; row < CHART_ROWS; row++) {
        for (let i = 0; i < CHART_BYTES - 1; i++) {
            g.set_explored_grid(row, i, ALL_AREAS);
        }
        g.set_explored_grid(row, CHART_BYTES - 1, LAST_AREAS); // the world is 90 areas wide
    }
}

/** Has a cartographer completed the hero's chart (complete_world_map)? */
function chart_is_complete(): boolean {
    for (let row = 0; row < CHART_ROWS; row++) {
        for (let i = 0; i < CHART_BYTES - 1; i++) {
            if (g.explored_grid(row, i) !== ALL_AREAS) {
                return false;
            }
        }
        if ((g.explored_grid(row, CHART_BYTES - 1) & LAST_AREAS) !== LAST_AREAS) {
            return false;
        }
    }
    return true;
}

/**
 * Option `charted_share`: the cartographer says how much of the world the hero has charted, in whole percent of the areas that complete it; 100 only when the chart is complete,
 * also when he knows that many areas but has none to report, so that the chart can't be completed yet.
 */
function say_charted_share(): void {
    if (opt.charted_share) {
        const most = chart_is_complete() ? 100 : 99;
        ui_talk_ours("charted", uint_min(most, u16(ldiv(lmul(g.chart_cells_known, 100), WORLD_KNOWN))));
        ui_wait_key_caret();
    }
}

/**
 * Report: gold and adventure fame for every area that the hero has charted since the last time. Option `charted_share`: then how much of the world is charted.
 * @addr 2DFF:060A
 */
export function cartographer_cmd_report(): void {
    const areas = g.chart_cells_unreported;
    if (areas === 0) {
        person_says(506);
        say_charted_share();
        person_says(583);
        return;
    }
    const complete = g.chart_cells_known >= WORLD_KNOWN;
    if (complete) {
        complete_world_map();
    }
    person_says(508);
    const gold = lmul(lmul(pays_parts(), areas), 20);
    person_says(582, gold);
    say_charted_share();
    if (!complete) {
        person_says(509);
    }
    const fame = fame_ptr(g.hero_id);
    const points = uint_min(u16(MOST_FAME - fame.adventure), u16(5 * areas));
    fame.adventure = u16(fame.adventure + points);
    receive_gold(gold);
    g.chart_cells_unreported = 0;
    gameEvent?.({ kind: "chartsSold", port: g.cur_port, areas, gold, fame: points });
}

// ------------------------------------------------------------ Locate
const LOCATE_PRICE = 20_000;
/** The last one of the maps, which nobody can get. The menu counts it, Locate doesn't. */
const OLD_MAP: ItemId = ITEM_TREASURE_FIRST - 1;

/** The treasure maps that the hero carries, without the Old Map. */
function treasure_maps(): ItemId[] {
    const maps: ItemId[] = [];
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const item = g.inventory(i);
        if (item >= ITEM_MAP_FIRST && item < OLD_MAP) {
            maps.push(item);
        }
    }
    return maps;
}

/** Lists the treasure maps that the hero carries, as item IDs; returns how many. @addr 0FC4:33CB */
export function inventory_list_treasure_maps(): s16 {
    return s16(fill_list(treasure_maps()));
}

/** Which map? The player only has to choose if there are several. Undefined: Esc. */
function choose_map(): ItemId | undefined {
    const maps = treasure_maps();
    if (maps.length <= 1) {
        return maps[0] ?? 0xFF; // with nothing but the Old Map, something behind the table of items
    }
    person_says(335);
    ui_window_close();
    const chosen = choose_from_list(List.item, items_by_name(u16(inventory_list_treasure_maps())));
    person_appears();
    return chosen === undefined ? undefined : u8(chosen);
}

/**
 * Locate: for 20,000 gold the cartographer says where the place on a treasure map is, to about 5 degrees. The hero must have more than that (option `locate_price`:
 * that much). The map isn't used up. With nothing but the Old Map, which nobody can get, he would pay for the place of the first discovery.
 * @addr 2DFF:0769
 */
export function cartographer_cmd_locate(): void {
    person_says(785);
    if (!person_asks(1419)) {
        return;
    }
    if (!has_gold(opt.locate_price ? LOCATE_PRICE : LOCATE_PRICE + 1)) {
        person_says(239);
        return;
    }
    const map = choose_map();
    if (map === undefined) {
        person_says(1421);
        return;
    }
    take_gold(LOCATE_PRICE);
    const { latitude, north, longitude, east } = place_of(discovery_ptr(item_ptr(map).stat), () => rand_n(2));
    person_says(786);
    ui_talk_message(783);
    text_print_message(north ? 126 : 127, latitude);
    text_put_space();
    text_print_message(east ? 128 : 129, longitude);
    text_put_space();
    text_printf(G.str_locate_end);
    ui_wait_key_caret();
}

// ------------------------------------------------------------ the menu
/** Any treasure map counts here, also the Old Map. */
function has_map(): boolean {
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const item = g.inventory(i);
        if (item >= ITEM_MAP_FIRST && item <= OLD_MAP) {
            return true;
        }
    }
    return false;
}

/** A cartographer, from the greeting until the player presses Esc in his menu. The hero can report once in a visit. @addr 2DFF:0927 */
export function cartographer_main(): void {
    const can_locate = has_map();
    if (is_greeted()) {
        const address = g.hero_id === CATALINA ? G.str_cartographer_ms : G.str_cartographer_sir;
        dialog_vendor_say(has_contract() ? 494 : 493, address, g.hero.family_name); // the second one has no room for the name
    }
    with_menu(MENU, (items) => {
        let has_reported = false;
        let item: u8;
        do {
            g.menu_disabled_mask = (has_contract() ? GREY.contract : GREY.report) | (has_reported ? GREY.report : 0)
                | (g.hero.skills & Skill.cartography ? GREY.learn_skills : 0) | (can_locate ? 0 : GREY.locate);
            item = port_building_menu(60, 104, 4, items);
            if (item !== CANCELLED) {
                has_reported ||= item === REPORT;
                person_appears();
                call_handler(g.cartographer_cmds(item));
                ui_window_close();
            }
            building_restore_screen();
        } while (item !== CANCELLED);
    });
}
