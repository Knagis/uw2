// How the hero's fleet sails: its speed, and one step in every tick (sea.md section 4; JohanLi's at-sea.md).
import { g } from "../../gen/globals.ts";
import { FLEET_SHIPS, ID_NONE } from "../../gen/limits.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { int_abs, int_sign, uint_min } from "../../kl/math.ts";
import { idiv16, imul16, irem16, mul16, s16, s8, u16, u8, udiv16 } from "../../x86/int.ts";
import { ldiv, uldiv } from "../../x86/longmath.ts";
import { sailing_level } from "../core/mate_jobs.ts";
import { person_ptr, ship_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { fair_split } from "../port/crew_split.ts";
import { is_ship } from "../port/ships.ts";
import { destination, position } from "../world/fleets.ts";
import { PART_WIDTH, sea_block_blocked, WORLD_HEIGHT, WORLD_WIDTH } from "../world/local_route.ts";
import { nav_at_target } from "../world/navigation.ts";
import { shore_land_at_destination } from "./ashore.ts";
import { sea_set_destination } from "./destination.ts";
import { sea_cmd_port_call } from "./port_call.ts";
import { SeaState } from "./sea_state.ts";
import { nav_heading_toward, nav_rerun_local_search } from "./steering.ts";
import { type Advance, arrive_on_tile, direction_of, slide_along_coast, step_or_turn, STOPPED, strength_of, TILE_PARTS } from "./steps.ts";
import { BLOCK, PART_COLUMNS, PART_ROWS, worldmap_build_window, worldmap_load_part } from "./world_map.ts";

// ------------------------------------------------------------ how fast
const HAS_SAILS = 0x10; // ship_t.flags; a ship without them is rowed
const KINDS_OF_SAILS = 8; // a row of g.wind_sail_table
const ROWED_WIND = 3;
const SLOWEST = 2, FASTEST = 40;
const BEFORE_SEAMANSHIP = 30;

/**
 * The speed of the hero's fleet in half knots: that of its slowest ship, at least 2. 0 if there is no wind and no ship has oars; with oars it's as if the
 * wind had a strength of 3. What counts for a ship: wind and sails, Power, sailors and what they do (Navigation), cargo, its captain, and against the wind
 * Tacking. The original also passes the current, `_current_...`, which doesn't change the speed but carries the fleet along (sea_fleet_step).
 * @addr 2DFF:3A0B
 */
export function sea_fleet_speed(heading: s16, wind_dir: s16, wind_speed: s16, _current_speed: u16, _current_dir: u16): u8 {
    const to_wind = u8(int_abs(s16(wind_dir - heading)));
    const tacking = to_wind >= 3 && to_wind <= 5;
    let is_rowed = false;
    let speed: u8 = 200;
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const slot = g.hero_fleet.ships(i);
        if (!is_ship(slot)) {
            continue;
        }
        const supply = supply_ptr(i as u8);
        const ship = ship_ptr(slot.ship);
        const type = ship_type_ptr(ship.type);
        const has_oars = (ship.flags & HAS_SAILS) === 0;
        is_rowed ||= has_oars;
        const wind = u8(has_oars ? Math.max(wind_speed, ROWED_WIND) : wind_speed);
        const sails = mul16(g.wind_sail_table(u16(to_wind * KINDS_OF_SAILS + type.sail_kind)), slot.power);
        const driven = u8(idiv16(s16(mul16(sails, wind)), 150));
        const at_helm = fair_split(slot.sailors, supply)?.helm;
        const crew_share = uint_min(100, u16(ldiv(at_helm === undefined ? imul16(supply.helm, slot.sailors) : imul16(100, at_helm), type.min_sailors)));
        const handled = u8(idiv16(mul16(crew_share, driven), 100));
        const laden = u8(udiv16(u16(mul16(load_factor(supply.load, type.capacity), handled)), 100));
        const { seamanship } = person_ptr(supply.captain), sea_level = sailing_level(supply.captain);
        const sailed = uint_min(BEFORE_SEAMANSHIP, u16(idiv16(s16(mul16(sea_level, laden)), 10) + laden));
        const steered = uint_min(FASTEST, u16(idiv16(mul16(seamanship, sailed), 75)));
        speed = Math.min(speed, tacking ? u8(idiv16(mul16(slot.turn, steered), 100)) : steered) as u8;
    }
    return wind_speed === 0 && !is_rowed ? 0 : Math.max(speed, SLOWEST) as u8;
}

/**
 * What the cargo does to the speed of a ship, in percent: 150 up to 30 % of its capacity, 80 if it's full. From 328 units on the original's number doesn't
 * fit into 16 bits any more, and it's nearly always 150; also if the ship carries more than 1.8 times what it can. Option `cargo_speed_wrap`.
 */
function load_factor(load: u16, capacity: u16): u16 {
    if (opt.cargo_speed_wrap) {
        return Math.min(150, Math.max(0, 180 - uldiv(mul16(100, load), capacity))) as u16;
    }
    return uint_min(150, u16(idiv16(s16(imul16(-100, load)), s16(capacity)) + 180));
}

// ------------------------------------------------------------ one step
/** What became of a step: the sum of these. */
export const Step = {
    /** There is land, and the fleet is where it was. */
    blocked: 1,
    /** Over the edge of the loaded part of the world, into the next one. */
    other_part: 2,
    /** That was in the east or west. */
    beyond_sides: 4,
    /** That was in the south. */
    beyond_bottom: 8,
} as const;

/** A step of the hero's fleet in x or in y, `sub`: its sub_x or sub_y. */
function advance(sub: u8, step: s8, current_step: s8): Advance {
    const velocity = s8(step * g.fleet_speed + current_step * strength_of(g.current));
    const there = u8(sub + velocity);
    return { velocity, sub: there, tiles: s8(there) >= TILE_PARTS ? 1 : s8(there) < 0 ? -1 : 0 };
}

const LAST_COLUMN = PART_WIDTH - 1, LAST_ROW = WORLD_HEIGHT - 1;
const is_beside = (x: s16): boolean => x < 0 || x >= LAST_COLUMN;
const is_above_or_below = (y: s16): boolean => y < 0 || y >= LAST_ROW;

/**
 * One step of the hero's fleet with the speed g.fleet_speed, and with the current. A fleet is two tiles wide, so in the last column of a part of the world
 * it would be in two parts: from there it goes a tile further, whatever is there (no place where that happens has land there). In the north the world ends;
 * in the south it goes on in the north, but no fleet gets there. Returns what became of it, see Step.
 * @addr 2DFF:3C4A
 */
export function sea_fleet_step(heading: s16): u8 {
    const fleet = g.hero_fleet;
    const drift = direction_of(g.current);
    const across = advance(fleet.sub_x, g.heading_dx(u16(heading)), g.heading_dx(drift));
    const down = advance(fleet.sub_y, g.heading_dy(u16(heading)), g.heading_dy(drift));
    if (across.tiles === 0 && down.tiles === 0) {
        [fleet.sub_x, fleet.sub_y] = [across.sub, down.sub];
        return 0;
    }

    const [column, row] = [irem16(s16(fleet.x), PART_WIDTH), s16(fleet.y)];
    let [x, y] = [s16(column + across.tiles), s16(row + down.tiles)];
    let crosses = false;
    if (is_beside(x)) {
        [x, y] = [s16(x + int_sign(across.velocity)), row];
        crosses = true;
    }
    if (is_above_or_below(y)) {
        x = column;
        if (y < 0 || y >= WORLD_HEIGHT) {
            y = row;
        } else {
            y = s16(y + int_sign(down.velocity));
            crosses = true;
        }
    }
    if (!crosses && sea_block_blocked(x, y) !== 0) {
        if (sea_block_blocked(s16(fleet.x + int_sign(across.velocity)), s16(fleet.y + int_sign(down.velocity))) !== 0) {
            return Step.blocked;
        }
        slide_along_coast(fleet, across, down);
        return 0;
    }
    arrive_on_tile(fleet, x, y, across, down);
    return crosses ? ((Step.other_part | (is_beside(x) ? Step.beyond_sides : 0) | (is_above_or_below(y) ? Step.beyond_bottom : 0)) as u8) : 0;
}

// ------------------------------------------------------------ where to
const STEERED = 0xC0; // g.sea_state: to_destination, and a bit that nothing in the game sets

/**
 * Where the hero's fleet sails to in this tick: 8 = nowhere, because it's at anchor or stopped. With a destination it's the way there. When it has come there,
 * the game asks about Port Call, and if the hero stays at sea, the player can choose another destination. If there is no way, that's the end of it. Option `village_destination`:
 * without a port beside the fleet, a village beside it comes before the choice.
 * @addr 2DFF:3BD5
 */
export function sea_autosail_heading(): u8 {
    const fleet = g.hero_fleet;
    if ((g.sea_state & STEERED) === 0) {
        return g.sea_state & SeaState.anchored ? STOPPED : fleet.heading;
    }
    if (nav_at_target(destination(fleet), position(fleet)) !== 0) {
        mouse_hide();
        sea_cmd_port_call();
        mouse_show();
        g.sea_state &= ~SeaState.to_destination;
        if (g.cur_port !== ID_NONE) {
            return 0;
        }
        if (opt.village_destination && shore_land_at_destination()) {
            return STOPPED;
        }
        sea_set_destination();
    }
    const heading = nav_heading_toward(fleet);
    if (heading >= STOPPED) {
        g.sea_state &= ~SeaState.to_destination;
        return STOPPED;
    }
    fleet.heading = heading as u8;
    return fleet.heading;
}

// ------------------------------------------------------------ every tick
const VIEW = 24; // tiles
const CENTER = (VIEW >> 1) - 1;

/** The first of 3 blocks of the map, with the one that the fleet is in (`at`) in the middle if the part is large enough: `all` blocks. */
const first_block = (at: s16, all: s16): s16 => Math.min(Math.max(s16(at - 1), 0), all - 3) as s16;
const block_of = (n: u16): s16 => idiv16(s16(n), BLOCK);

/** Loads the part of the world map in which column `x` is. */
function load_part(x: u16): void {
    g.map_part = u8(idiv16(s16(x), PART_WIDTH));
    worldmap_load_part();
}

/**
 * The fleet has come into another part of the world map: loads it, and the piece around the fleet. If there is land, the fleet goes back to where it was.
 * `step`: how it came there, see Step.
 */
function enter_part(step: u8, from: { readonly x: u16; readonly y: u16 }): void {
    const fleet = g.hero_fleet;
    load_part(fleet.x);
    const column = first_block(irem16(block_of(fleet.x), PART_COLUMNS), PART_COLUMNS);
    const row = first_block(irem16(block_of(fleet.y), PART_ROWS), PART_ROWS);
    g.window_x = u16(imul16(column, BLOCK));
    g.window_y = u16(imul16(row, BLOCK));
    g.window_block = u16(imul16(row, PART_COLUMNS) + column);
    worldmap_build_window(g.window_block);
    if (sea_block_blocked(s16(fleet.x), s16(fleet.y)) !== 0) {
        [fleet.x, fleet.y] = [from.x, from.y];
        load_part(fleet.x);
    } else {
        if (step & Step.beyond_sides) {
            g.view_x = u16(imul16(block_of(fleet.x), BLOCK));
        }
        if (step & Step.beyond_bottom) {
            g.view_y = u16(imul16(block_of(fleet.y), BLOCK));
        }
    }
    g.window_block = 0xFFFF; // the view builds it again
    fleet.way_x = u16(irem16(s16(fleet.way_x + WORLD_WIDTH), WORLD_WIDTH));
}

/**
 * How the view moves in x or y, so that the fleet stays at most g.scroll_range tiles from its middle: -1, 0 or 1 tile. `off`: where the fleet is in the
 * view. `view`: where the view is in this part of the world; it stays between 0 and `last`.
 */
function follow_fleet(off: s16, view: s16, last: s16): s16 {
    if (off < CENTER - g.scroll_range) {
        return view > 0 ? -1 : 0;
    }
    return off > CENTER + g.scroll_range && view < last ? 1 : 0;
}

/** The hero's fleet sails in this direction, or to one side of it if there is land. */
function sail(heading: u8): void {
    const fleet = g.hero_fleet;
    const { wind, current } = g;
    g.fleet_speed = sea_fleet_speed(heading, direction_of(wind), strength_of(wind), strength_of(current), direction_of(current));
    const from = { x: fleet.x, y: fleet.y };
    let step: u8 = 0;
    const is_blocked = step_or_turn(heading, (to) => {
        step = sea_fleet_step(to);
        return (step & Step.blocked) !== 0;
    });
    if (is_blocked) {
        nav_rerun_local_search(fleet);
    } else if (step & Step.other_part) {
        enter_part(step, from);
    }
}

/**
 * Every tick: the hero's fleet sails a step, and the view follows. When it has come to its destination, a Port Call or the choice of another one belongs
 * to this.
 * @addr 2DFF:3E89
 */
export function sea_player_move(): void {
    const heading = sea_autosail_heading();
    if (g.cur_port !== ID_NONE) {
        return; // the Port Call has ended in the port
    }
    if (heading !== STOPPED) {
        sail(heading);
    }
    const fleet = g.hero_fleet;
    g.view_x = u16(g.view_x + follow_fleet(s16(fleet.x - g.view_x), irem16(s16(g.view_x), PART_WIDTH), PART_WIDTH - VIEW));
    g.view_y = u16(g.view_y + follow_fleet(s16(fleet.y - g.view_y), s16(g.view_y), WORLD_HEIGHT - VIEW));
}
