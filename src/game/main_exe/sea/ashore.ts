// Navigation > Go Ashore (sea.md section 10): the player chooses one of the eight tiles beside the fleet. On open land there is a spring if the hero is lucky, or a treasure
// that he has the map of, and the ships can be repaired (repair.ts). In a village there is something to discover (village.ts).
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId } from "../../gen/ids.ts";
import { DISCOVERIES, ID_NONE, INVENTORY_SIZE, ITEM_TREASURE_COUNT } from "../../gen/limits.ts";
import type { Discovery } from "../../gen/types.ts";
import { MAP_WIDTH } from "../../kl/gfx/tile.ts";
import { rand_n } from "../../kl/math.ts";
import { pal_fade_to_target } from "../../kl/pal/fade.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, mul16, s16, s32, shl16, u16, u8 } from "../../x86/int.ts";
import { crew_say_first_mate_first, first_mate_says } from "../core/crew.ts";
import { menu_load, text_print_message } from "../core/messages.ts";
import { discovery_ptr, item_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { first_mate_asks } from "../port/questions.ts";
import { fleet_count_active_ships, ship_cargo_used } from "../port/ships.ts";
import { List, ListFlag, ui_list_window } from "../ui/list.ts";
import { set_hit_rect, ui_menu } from "../ui/menu.ts";
import { ask_number } from "../ui/number_pad.ts";
import { CANCELLED, ui_rect_selector } from "../ui/picker.ts";
import { ui_window_close } from "../ui/window.ts";
import { PLACES_BESIDE_PORT } from "../world/local_route.ts";
import { fleet_in_window, TILE, tile_in_window, VIEW_LEFT, VIEW_TILES, VIEW_TOP } from "./nearby.ts";
import { sea_cmd_port_call } from "./port_call.ts";
import { shore_repair } from "./repair.ts";
import { SeaState } from "./sea_state.ts";
import { sea_draw_side_panel } from "./side_panels.ts";
import { land_village, shore_cast_off } from "./village.ts";

const Message = { full: 422, how_much_water: 423, doubt: 424, no_water: 425, spring: 426, found: 431, land_at_village: 439, land_here: 440, cant_land: 441 } as const;

// ------------------------------------------------------------ water and treasures
/** The player chooses a ship for the water. Returns its place in the list, -1 for Esc. @addr 2DFF:6B83 */
export function ui_ship_list_water(): s16 {
    return ui_list_window(List.ship_water | ListFlag.close, fleet_count_active_ships());
}

/** There is a spring: the player loads water until Esc. It's counted in whole barrels: the rest in one that has been opened is lost, even if he loads none. @addr 2DFF:6B93 */
export function shore_load_water(): void {
    for (let row = ui_ship_list_water(); row >= 0; row = ui_ship_list_water()) {
        const slot = u8(g.list_result(u16(row)));
        const room = s16(ship_ptr(ship_slot_ptr(slot).ship).max_cargo - ship_cargo_used(slot));
        if (room === 0) {
            first_mate_says(Message.full);
            continue;
        }
        crew_say_first_mate_first();
        text_print_message(Message.how_much_water, room);
        const barrels = ask_number(0, s32(room));
        if (barrels === undefined) {
            ui_window_close();
            continue;
        }
        const supply = supply_ptr(slot);
        supply.water = u16(mul16(u16(idiv16(s16(supply.water), 10) + barrels), 10));
        if (barrels !== 0) {
            gameEvent?.({ kind: "waterLoaded", ship: slot, barrels: u16(barrels) });
        }
        ui_window_close();
        sea_draw_side_panel();
    }
}

/** Looks for water. Whether there is any was decided when the party landed, so looking again doesn't help. In the desert the mate asks if it's worth it. @addr 2DFF:6C54 */
export function shore_search(): void {
    if (g.land_not_desert === 0 && !first_mate_asks(Message.doubt)) {
        return;
    }
    if (g.land_water_found === 0) {
        first_mate_says(Message.no_water);
        return;
    }
    first_mate_says(Message.spring);
    shore_load_water();
}

/** Here is a treasure. The hero gets it in place of its map; without the map he gets nothing, but he can't lose that in the game. @addr 2DFF:6CC0 */
export function shore_treasure_found(place: Discovery): void {
    const treasure = place.item;
    first_mate_says(Message.found, G.str_treasure_the, item_ptr(treasure).name);
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        if (g.inventory(i) === u8(treasure - ITEM_TREASURE_COUNT)) {
            g.set_inventory(i, treasure);
            gameEvent?.({ kind: "treasureFound", item: treasure });
            return;
        }
    }
}

/** discovery_t.flags: no village here in this game; the hero has bought the map; the treasure is dug up. */
const NO_VILLAGE = 0x80, MAP_BOUGHT = 0x20, DUG_UP = 0x10, ALL_FLAGS = 0xF0;

/** Search, outside of villages: a treasure, if the hero has bought its map, else water. @addr 2DFF:6D21 */
export function shore_search_land(): void {
    if (g.shown_discovery !== ID_NONE) {
        const place = discovery_ptr(g.shown_discovery);
        if ((place.flags & ALL_FLAGS) === (NO_VILLAGE | MAP_BOUGHT)) {
            shore_treasure_found(place);
            place.flags |= DUG_UP;
            return;
        }
    }
    shore_search();
}

// ------------------------------------------------------------ the party ashore
const LAND_MENU = 36; // MENU.DAT
const Item = { sail: 0, repair: 1, search: 2, wait: 3 } as const, ITEMS = 4;
/** g.sea_state while the party waits: on open land, in the desert. */
const ON_LAND = 0x08, IN_DESERT = 0x10;

/** The menu on open land, until the party leaves or waits here. */
function open_land(items: u16): void {
    g.sea_state = u8(g.sea_state & ~SeaState.ashore);
    let stays = true;
    while (stays) {
        switch (ui_menu(64, 272, ITEMS, items, 0)) {
            case Item.sail:
                stays = shore_cast_off();
                break;
            case Item.repair:
                shore_repair();
                break;
            case Item.search:
                shore_search_land();
                break;
            case Item.wait:
                g.sea_state = u8(g.sea_state & ~SeaState.to_destination | SeaState.anchored | (g.land_not_desert === 0 ? IN_DESERT : ON_LAND));
                stays = false;
                break;
        }
    }
    pal_fade_to_target();
}

/**
 * The party goes ashore at g.shown_discovery or on open land, if the player says YES; one that waits there already isn't asked. Is there a spring? The chance in percent is the
 * hero's luck, and it is drawn each time, also for a village. @addr 2DFF:7465
 */
export function shore_land_menu(): void {
    withBuffer(2 * ITEMS + 0x100, (items) => {
        menu_load(LAND_MENU, items, u16(items + 2 * ITEMS));
        const is_village = g.shown_discovery !== ID_NONE && (discovery_ptr(g.shown_discovery).flags & NO_VILLAGE) === 0;
        if ((g.sea_state & SeaState.ashore) === 0) {
            if (!first_mate_asks(is_village ? Message.land_at_village : Message.land_here)) {
                g.shown_discovery = ID_NONE;
                return;
            }
            gameEvent?.({ kind: "landed", village: is_village ? g.shown_discovery : undefined });
        }
        const draw = rand_n(100);
        g.land_water_found = u16(mul16(g.hero.luck, g.land_not_desert)) > draw ? 1 : 0;
        if (is_village) {
            land_village();
        } else {
            open_land(items);
        }
    });
}

// ------------------------------------------------------------ choosing the place
/** The places, clockwise, two on each side: the first is above the left half of the fleet. */
const PLACES = ["above, left", "above, right", "right, upper", "right, lower", "below, right", "below, left", "left, lower", "left, upper"] as const;

/** Item `n` of a choice is the tile at this place of the screen. @addr 2DFF:757A */
export function ui_set_hit_rect16(n: s16, left: s16, top: s16): void {
    set_hit_rect(n, left, top, TILE, TILE);
}

/** Item `n` of the choice is the tile that is dx, dy away from this one in the view at sea. Its place on the screen goes to g.list_result(2n) and (2n + 1). @addr 2DFF:7599 */
export function shore_tile_set_hitbox(n: s16, column: s16, row: s16, dx: s16, dy: s16): void {
    const left = s16(shl16(dx + column, 4) + VIEW_LEFT);
    const top = s16(shl16(row + dy, 4) + VIEW_TOP);
    g.set_list_result(shl16(n, 1), left);
    g.set_list_result(u16(shl16(n, 1) + 1), top);
    ui_set_hit_rect16(n, left, top);
}

/** The discovery whose village, 2 x 2 tiles, covers this tile of the view at sea; ID_NONE: none does. The hero needn't have seen it. @addr 2DFF:7364 */
export function discovery_at(column: s16, row: s16): DiscoveryId {
    for (let id: DiscoveryId = 0; id < DISCOVERIES.count; id++) {
        const { x, y } = discovery_ptr(id);
        if (u16(column - x + g.view_x) < 2 && u16(g.view_y - y + row) < 2) {
            return id;
        }
    }
    return ID_NONE;
}

/** Tiles of the map: the party can land on land in three climates and in the desert. Later numbers are ports and then villages. */
const LAND: readonly u8[] = [0x41, 0x49, 0x51], DESERT = 0x59;
const FIRST_PORT = 0x74, FIRST_VILLAGE = 0x7C, AFTER_VILLAGES = 0x80;

/** What is this far from the upper left tile of the fleet. */
function tile_beside_fleet(dx: s16, dy: s16): u8 {
    const { column, row } = fleet_in_window();
    return tile_in_window(s16(column + dx), s16(row + dy));
}

/** The player chooses a place beside the fleet; one outside of the view isn't offered. Returns its distance from the upper left tile of the fleet; undefined: Esc. */
function choose_place(column: s16, row: s16): { readonly dx: s16; readonly dy: s16 } | undefined {
    const in_view = [row > 0, column < VIEW_TILES - 2, row < VIEW_TILES - 2, column > 0]; // above, right, below, left
    const names: string[] = [];
    let count: u16 = 0;
    for (let i = 0; i < PLACES.length; i++) {
        if (in_view[i >> 1]) {
            names.push(PLACES[i]!);
            shore_tile_set_hitbox(s16(count++), column, row, g.landing_dx(i), g.landing_dy(i));
        }
    }
    g.menu_count = s16(count);
    const n = itemLabels.during({ names }, ui_rect_selector);
    if (n === CANCELLED) {
        return undefined;
    }
    const tiles = (pixels: s16, from: number): s16 => idiv16(s16(pixels - from), TILE);
    return { dx: s16(tiles(g.list_result(2 * n), VIEW_LEFT) - column), dy: s16(tiles(g.list_result(2 * n + 1), VIEW_TOP) - row) };
}

// ------------------------------------------------------------ option `village_destination`
const VILLAGE_SEEN = 0x40; // discovery_t.flags
const PORT = 0x74, SUPPLY_PORT = 0x78; // tiles: the upper left ones

/** Option `village_destination`: the village that the hero has seen and that covers this tile of the world; ID_NONE: none. */
export function seen_village_at(x: u16, y: u16): DiscoveryId {
    for (let id: DiscoveryId = 0; id < DISCOVERIES.count; id++) {
        const place = discovery_ptr(id);
        if ((place.flags & (VILLAGE_SEEN | NO_VILLAGE)) === VILLAGE_SEEN && u16(x - place.x) < 2 && u16(y - place.y) < 2) {
            return id;
        }
    }
    return ID_NONE;
}

/** The village that the hero has seen on one of the 12 places beside the fleet where Port Call looks for a port; ID_NONE: none, or there is a port. */
function village_beside_fleet(): DiscoveryId {
    const { x, y } = g.hero_fleet;
    const { column, row } = fleet_in_window();
    const in_map = (at: s16): boolean => at >= 0 && at < MAP_WIDTH;
    let village: DiscoveryId = ID_NONE;
    for (let i = 0; i < PLACES_BESIDE_PORT; i++) {
        const [dx, dy] = [g.port_adjacent_offsets(u16(2 * i)), g.port_adjacent_offsets(u16(2 * i + 1))];
        if (in_map(s16(column + dx)) && in_map(s16(row + dy)) && [PORT, SUPPLY_PORT].includes(tile_in_window(s16(column + dx), s16(row + dy)))) {
            return ID_NONE;
        }
        const [at_x, at_y] = [u16(x + dx), u16(y + dy)];
        const found = seen_village_at(at_x, at_y);
        if (village === ID_NONE && found !== ID_NONE && discovery_ptr(found).x === at_x && discovery_ptr(found).y === at_y) {
            village = found;
        }
    }
    return village;
}

/**
 * Option `village_destination`: the fleet has come to its destination, and no port is beside it. If a village that the hero has seen is, where a port would be, the mate asks whether the
 * party should land there, as Go Ashore does. Returns false if there is none, or for NO; else the party has visited it or waits there, and the fleet lies at anchor.
 */
export function shore_land_at_destination(): boolean {
    const village = village_beside_fleet();
    if (village === ID_NONE || (g.sea_state & SeaState.ashore) !== 0) {
        return false;
    }
    g.shown_discovery = village;
    g.land_not_desert = 1;
    shore_land_menu();
    if (g.shown_discovery === ID_NONE) {
        return false;
    }
    g.sea_state |= SeaState.anchored;
    return true;
}

/**
 * Navigation > Go Ashore. The player chooses a place beside the fleet. The cursor begins at the number where the last menu had it; from the Navigation menu that is 3, to the
 * right. A port there is the same as Port Call. If a party is ashore already, its menu comes back at once. @addr 2DFF:75D3
 */
export function shore_go_ashore(): void {
    if ((g.sea_state & SeaState.ashore) === 0) {
        const { x, y } = g.hero_fleet;
        const [column, row] = [s16(x - g.view_x), s16(y - g.view_y)];
        const place = choose_place(column, row);
        if (!place) {
            return;
        }
        g.shown_discovery = discovery_at(s16(column + place.dx), s16(row + place.dy));
        const tile = tile_beside_fleet(place.dx, place.dy);
        g.land_not_desert = tile === DESERT ? 0 : 1;
        if (tile !== DESERT && !LAND.includes(tile)) {
            if (tile < FIRST_PORT) {
                first_mate_says(Message.cant_land);
                return;
            }
            if (tile < FIRST_VILLAGE) {
                sea_cmd_port_call();
                return;
            }
            if (tile >= AFTER_VILLAGES) {
                return;
            }
        }
    }
    shore_land_menu();
}
