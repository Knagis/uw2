// The view at sea: 24 x 24 tiles of the world around the hero's fleet, with all fleets that are there (sea.md section 1 and 9). The tiles come from the
// window, a piece of 3 x 3 blocks of the map that is built anew when the fleet comes into another block.
import { G, g } from "../../gen/globals.ts";
import type { FleetId, ShipSlotId } from "../../gen/ids.ts";
import { FLEET_SHIPS, FLEETS } from "../../gen/limits.ts";
import { type Fleet, type Ship, WorldPos } from "../../gen/types.ts";
import { gfx_put_sprite_masked } from "../../kl/gfx/sprite.ts";
import { gfx_tilemap_invalidate, gfx_tilemap_invalidate_cell, MAP_WIDTH, util_nop, util_nop_2, VIEW_TILES } from "../../kl/gfx/tile.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { timer_get, timer_set } from "../../kl/timer/timer.ts";
import { type DrawContext, gfxContext } from "../../machine/gfx_trace.ts";
import { host } from "../../machine/host.ts";
import { sceneShown } from "../../machine/scene_trace.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, irem16, s16, u16, u8 } from "../../x86/int.ts";
import { navigator_knows } from "../core/crew.ts";
import { fleet_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { heading_at } from "../ui/compass.ts";
import { input_poll, pointer_position } from "../ui/input.ts";
import { set_pointer } from "../ui/menu.ts";
import { npc_resolve_target } from "../world/fleet_day.ts";
import { FleetFlag, goes_by_course, position, RouteFlag, waypoint } from "../world/fleets.ts";
import { gets_off_land } from "./fleet_courses.ts";
import { PART_WIDTH, sea_block_blocked, sea_in_loaded_window } from "../world/local_route.ts";
import { nav_mark_nodes } from "./chart.ts";
import { sea_draw_day, sea_draw_year, sea_panel_draw_month } from "./date_panel.ts";
import { SHIP_PICTURE_BYTES, SHIP_PICTURES, type SeaPlace, sea_place, sea_scene, type ShownFleet } from "./sea_scene.ts";
import { Weather, weather_now } from "./sea_state.ts";
import { sea_draw_tiles } from "./sea_tiles.ts";
import { diagonal_ship, shown_directions } from "./ship_directions.ts";
import { sea_draw_dials, sea_draw_side_panel } from "./side_panels.ts";
import { BLOCK, PART_COLUMNS, PART_ROWS, worldmap_build_window } from "./world_map.ts";

// ------------------------------------------------------------ the window
const WINDOW_BLOCKS = 3;
const CHART_COLUMNS = 90;

/**
 * A new window is loaded: the computer's fleets in it look at what is land there. One whose waypoint is on land looks for its way again. One that is on land itself
 * works out where it sails to; the original doesn't use that, but such a fleet may turn home then. Option `livelier_seas`: it goes to the nearest water.
 * @addr 0000:67D8
 */
export function npc_reset_routes_on_area_shift(): void {
    const on_land = ({ x, y }: { readonly x: u16; readonly y: u16 }): boolean => sea_block_blocked(s16(x), s16(y)) !== 0;
    for (g.fleet_skip = 0; g.fleet_skip < FLEETS.count; g.fleet_skip++) {
        const fleet = fleet_ptr(g.fleet_skip);
        if (goes_by_course(fleet) && (fleet.flags & (FleetFlag.active | FleetFlag.in_port)) === FleetFlag.active && sea_in_loaded_window(position(fleet)) && on_land(fleet)) {
            gets_off_land(fleet);
        }
        const is_active = (fleet.flags & FleetFlag.active) !== 0 && (fleet.flags & FleetFlag.arrived) === 0;
        if (!is_active || fleet.p === g.hero_fleet.p || !sea_in_loaded_window(position(fleet))) {
            continue;
        }
        if (on_land(fleet)) {
            withBuffer(WorldPos.size, (p) => npc_resolve_target(new WorldPos(p), fleet));
        }
        if (sea_in_loaded_window(waypoint(fleet)) && on_land(waypoint(fleet))) {
            fleet.route.slot = 0;
            fleet.route.flags = (fleet.route.flags & 0x01) | RouteFlag.needs_route;
        }
    }
}

const CARTOGRAPHY = 0x08; // person_t.skills

/**
 * The 3 x 3 cells around the fleet are on the chart from now on. Option `charting_needs_cartography`: only if the hero or his chief navigator knows Cartography; else the chart stays as it is,
 * and just the navigation points there are marked, so that Auto Sail finds its way as without the option.
 */
function chart_around(x: s16, y: s16): void {
    const left = s16(idiv16(x, BLOCK) + CHART_COLUMNS - 1);
    const top = s16(idiv16(y, BLOCK) - 1);
    if (opt.charting_needs_cartography && !navigator_knows(CARTOGRAPHY)) {
        nav_mark_nodes((column, row) => {
            const [right, down] = [irem16(s16(column - left + 2 * CHART_COLUMNS), CHART_COLUMNS), s16(row - top)];
            return right < WINDOW_BLOCKS && down >= 0 && down < WINDOW_BLOCKS;
        });
        return;
    }
    for (let i = 0; i < WINDOW_BLOCKS; i++) {
        const row = u16(top + i);
        if (row >= PART_ROWS) { // also above the first one
            continue;
        }
        for (let k = 0; k < WINDOW_BLOCKS; k++) {
            const column = irem16(s16(left + k), CHART_COLUMNS);
            const [byte, bit] = [u16(column >> 3), 0x80 >> (column & 7)];
            const known = g.explored_grid(row, byte);
            if ((known & bit) === 0) {
                g.chart_cells_known = u16(g.chart_cells_known + 1);
                g.chart_cells_unreported = u16(g.chart_cells_unreported + 1);
            }
            g.set_explored_grid(row, byte, u8(known | bit));
        }
    }
}

/** Moves the window so that the fleet is in its middle block, as far as the edges of this part of the world allow. Where it begins is known only here. */
function follow_fleet(): void {
    const [x, y] = [s16(g.hero_fleet.x), s16(g.hero_fleet.y)];
    const first = (place: s16, blocks: s16): s16 => {
        const block = s16(irem16(idiv16(place, BLOCK), blocks) - 1);
        return Math.min(Math.max(block, 0), blocks - WINDOW_BLOCKS) as s16;
    };
    const [column, row] = [first(x, PART_COLUMNS), first(y, PART_ROWS)];
    const block = u16(u16(row * PART_COLUMNS) + column);
    g.window_x = u16(column * BLOCK);
    g.window_y = u16(row * BLOCK);
    if (g.window_block !== block) {
        g.window_block = block;
        worldmap_build_window(block);
        npc_reset_routes_on_area_shift();
        chart_around(x, y);
    }
}

/** Where the view begins in the window. */
const view_index = (): u16 =>
    u16(s16(irem16(s16(g.view_x), PART_WIDTH) - g.window_x) + u16(s16(g.view_y - g.window_y) * MAP_WIDTH));

// ------------------------------------------------------------ drawing
/** What is known about everything that is drawn in the view at sea. */
export interface SeaContext extends DrawContext, SeaPlace {
    readonly scene: "sea";
    /** If a fleet is drawn: its number. */
    readonly fleet?: FleetId;
}

/** Everything that `draw` draws belongs to the view at sea. */
function at_sea(draw: () => void): void {
    const context: SeaContext = { scene: "sea", ...sea_place() };
    gfxContext.during(context, draw);
}

/** Draws the tiles of the view that have changed. Fleets are drawn on top of them. */
export function draw_sea(): void {
    at_sea(sea_draw_tiles);
}

/** The first picture of other fleets, and how many there are of each pose. */
const OTHERS = 16, STEPS = 2;
/** ship_t.flags: it has sails. */
const SAILS = 0x10;

/** The picture of this ship, for a fleet with this heading. The two pictures of a pose take turns. */
function picture_of(ship: Ship, heading: u8, step: number): number {
    const with_sails = ship.flags & SAILS ? 4 * STEPS : 0;
    return with_sails + STEPS * g.heading_pose(heading & 7) + (step & 1);
}

/** The hero is on one of the ships in his fleet, and that one is shown. */
function hero_picture(heading: u8, step: number): number {
    let slot: ShipSlotId = 0;
    while (slot < FLEET_SHIPS && supply_ptr(slot).captain !== g.hero_id) {
        slot++;
    }
    return picture_of(ship_ptr(ship_slot_ptr(slot).ship), heading, step);
}

/** The picture of this fleet, and with option `ship_directions` where its ship points. */
function look_of(fleet: Fleet, step: number): Pick<ShownFleet, "picture" | "direction"> {
    const direction = opt.ship_directions ? shown_directions.of(fleet) : undefined, heading = u8(direction ?? fleet.heading);
    const picture = fleet.p === g.hero_fleet.p ? hero_picture(heading, step) : OTHERS + picture_of(ship_ptr(fleet.ships(0).ship), heading, step);
    return { picture, ...(direction !== undefined && { direction }) };
}

const in_view = (place: s16): boolean => 0 <= place && place < VIEW_TILES - 1;

/** The fleets that can be seen now, in the order in which they are drawn: from top to bottom. In a storm and in fog that's only the hero's. */
function fleets_in_view(): ShownFleet[] {
    const place = (fleet: Fleet): { readonly x: s16; readonly y: s16 } => ({ x: s16(fleet.x - g.view_x), y: s16(fleet.y - g.view_y) });
    const weather = weather_now();
    if (weather !== Weather.ordinary && weather !== Weather.calm) {
        return [{ id: hero_fleet_id(), ...place(g.hero_fleet), ...look_of(g.hero_fleet, g.time_tick) }];
    }
    const shown: ShownFleet[] = [];
    for (let id = 0; id < FLEETS.count; id++) {
        const fleet = fleet_ptr(id);
        const at = place(fleet);
        const is_there = (fleet.flags & (FleetFlag.active | FleetFlag.in_port)) === FleetFlag.active;
        if (is_there && in_view(at.x) && in_view(at.y) && !sea_block_blocked(s16(fleet.x), s16(fleet.y))) {
            shown.push({ id, ...at, ...look_of(fleet, id + g.time_tick) });
        }
    }
    return shown.sort((a, b) => a.y - b.y);
}

const hero_fleet_id = (): FleetId => u8(idiv16(s16(g.hero_fleet.p - fleet_ptr(0).p), FLEETS.size));

function draw_fleet({ id, x, y, picture, direction = 0 }: ShownFleet): void {
    const sprite = u16(SHIP_PICTURES + picture * SHIP_PICTURE_BYTES);
    const ours = direction & 1 ? diagonal_ship(picture < OTHERS, (picture & 4 * STEPS) !== 0, direction, picture & 1) : undefined;
    gfxContext.during({ fleet: id }, () => gfx_put_sprite_masked(u16((x + 6) * 2), s16(s16(y * 16) + 8), u16(g.map_tiles >>> 16), sprite, ours));
    gfx_tilemap_invalidate_cell(u16(u16(y * VIEW_TILES) + x));
}

/**
 * The fleets as sea_view_redraw has drawn them last, with their pictures and places, and where the view was then; undefined after sea_view_build. The time of the game goes on after the drawing,
 * so the next pictures may differ.
 * @unsaved only for drawing them again (sea_draw_fleets_again), which works it out anew when the view differs, then perhaps with the other picture of a step
 */
let last_fleets: { readonly fleets: ShownFleet[]; readonly view_x: u16; readonly view_y: u16 } | undefined;

/**
 * Draws the fleets again as the last tick has shown them, after the view has been drawn without them (port/panel_menus.ts, draw_sprites_again). Nothing in the game changes: no step, no random
 * numbers, and the pictures are those that were on the screen.
 */
export function sea_draw_fleets_again(): void {
    mouse_hide();
    const last = last_fleets;
    const is_same = last !== undefined && last.view_x === g.view_x && last.view_y === g.view_y;
    const fleets = is_same ? last.fleets : fleets_in_view();
    at_sea(() => fleets.forEach(draw_fleet));
    mouse_show();
    sceneShown?.(sea_scene(host.irq0, fleets));
}

/**
 * Draws the view from the beginning, and the left panel. Fleets come with the next sea_view_redraw.
 * @addr 0000:685A
 */
export function sea_view_build(): void {
    follow_fleet();
    g.map_view_index = view_index();
    gfx_tilemap_invalidate();
    last_fleets = undefined;
    shown_directions.clear();
    draw_sea();
    sceneShown?.(sea_scene(host.irq0, []));
    sea_draw_side_panel();
}

// ------------------------------------------------------------ after every tick
/** Where the mouse pointer is like the number pad: the view, in nine squares of this size. */
const VIEW_LEFT = 96, VIEW_TOP = 8;
export const VIEW_SIZE = 384;
export const SQUARE_SHIFT = 7; // 128 pixels
/** Pictures of the pointer in g_frame_gfx: an arrow for each square, the middle one (a circle) for elsewhere. */
const FIRST_POINTER = 0x2960, POINTER_BYTES = 0x90, ELSEWHERE: u16 = 0x2B10;

/** The place of the mouse pointer in the view, in pixels; undefined: it's somewhere else. */
export function pointer_in_view(): { readonly x: s16; readonly y: s16 } | undefined {
    const [pointer_x, pointer_y] = pointer_position();
    const [x, y] = [s16(pointer_x - VIEW_LEFT), s16(pointer_y - VIEW_TOP)];
    return x < 0 || x >= VIEW_SIZE || y < 0 || y >= VIEW_SIZE ? undefined : { x, y };
}

/** The squares of the headings, from north clockwise, as choose_pointer counts them. */
const SQUARES: readonly number[] = [1, 2, -1, -4, -5, -6, -3, 0];

/** The pointer is an arrow that shows where a click would lead the fleet. Option `compass_reach`: on the wheel, too. */
function choose_pointer(): void {
    const at = pointer_in_view(), heading = at || !opt.compass_reach ? undefined : heading_at(...pointer_position()); // the original looks only once
    const square = at ? (at.x >> SQUARE_SHIFT) - 3 * (at.y >> SQUARE_SHIFT) : heading === undefined ? undefined : SQUARES[heading]!;
    const picture = square === undefined ? ELSEWHERE : u16(s16(square * POINTER_BYTES) + FIRST_POINTER);
    if (g.mouse_picture !== picture) {
        set_pointer(picture);
    }
}

/** Sail Delay: waits so many sixtieths of a second, or until the player does something. */
function sail_delay(): void {
    if (g.sea_speed !== 0) {
        timer_set(g.sea_speed);
        while (timer_get() !== 0 && input_poll() === 0) {
            // the device lets time pass inside the read
        }
    }
}

/**
 * Draws what has changed after a tick at sea: the view with all fleets, the date, the panel on the right. The speed is that of the last tick in which the fleet has
 * sailed.
 * @addr 0000:6A22
 */
export function sea_view_redraw(): void {
    follow_fleet();
    util_nop();
    g.map_view_phase ^= 1;
    g.map_view_index = view_index();
    sail_delay();
    mouse_hide();
    draw_sea();
    const fleets = fleets_in_view();
    at_sea(() => fleets.forEach(draw_fleet));
    last_fleets = { fleets, view_x: g.view_x, view_y: g.view_y };
    sea_draw_year();
    sea_panel_draw_month();
    sea_draw_day();
    sea_draw_dials();
    text_set_pos(69, 208);
    text_printf(G.fmt_sea_speed, (g.fleet_speed + 1) >> 1);
    choose_pointer();
    mouse_show();
    util_nop_2(g.map_view_phase);
    sceneShown?.(sea_scene(host.irq0, fleets));
}
