// How long a fleet needs on its way in the usual winds and the currents, for the courses of Auto Sail (pilot.ts) and of the computer's fleets (fleet_courses.ts). The game has one usual wind for each area of
// 72 x 72 tiles, for April to September and October to March, and a current that never changes.
import { g } from "../../gen/globals.ts";
import { CELL, CELL_COLUMNS, CELL_ROWS } from "../../gen/sea_cells.ts";
import type { Fleet } from "../../gen/types.ts";
import { int_abs, int_sign } from "../../kl/math.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, imul16, mul16, s16, u16, u32, u8, udiv16 } from "../../x86/int.ts";
import { type Cell, heading_to, type SeaWay, steps_to } from "../world/sea_ways.ts";
import { speeds_of_fleet } from "./fleet_speed.ts";
import { sea_fleet_speed } from "./sailing.ts";
import { direction_of, strength_of, TILE_PARTS } from "./steps.ts";

/** A step from cell to cell is counted in sixteenths of a tick. */
export const PARTS_OF_A_TICK = 16;
/** Cells, and areas in a row; see wind_region_lookup. */
export const WIND_AREA = 24, WIND_AREAS = 30;
const ALL_AREAS = 450, HEADINGS = 8;
const STRONGEST = 7;

/** Twice the speed of a fleet in this direction, in the wind and the current of an area (as in g.wind and g.current): the wind has its usual strength every other time, else it's stronger by 1. */
export type TwoSpeeds = (heading: u8, wind: u8, current: u8) => s16;

/** Of the hero's fleet as it is now. */
export function hero_speeds(): TwoSpeeds {
    const known = new Map<number, u16>();
    const in_wind = (heading: u8, wind: u8): u16 => {
        const key = (wind & 0x3F) << 3 | heading;
        let speeds = known.get(key);
        if (speeds === undefined) {
            const [to, strength] = [direction_of(wind), strength_of(wind)];
            const with_wind = (strong: s16): u8 => sea_fleet_speed(heading, to, s16(Math.min(strong, STRONGEST)), 0, 0);
            speeds = u16(with_wind(strength) + with_wind(s16(strength + 1)));
            known.set(key, speeds);
        }
        return speeds;
    };
    return (heading, wind, current) => {
        const drift = direction_of(current), [dx, dy] = [g.heading_dx(heading), g.heading_dy(heading)];
        const along = s16(dx * g.heading_dx(drift) + dy * g.heading_dy(drift)); // on a diagonal course both count, half each
        return s16(in_wind(heading, wind) + imul16(s16(along * strength_of(current)), dx !== 0 && dy !== 0 ? 1 : 2));
    };
}
/** Of one of the computer's fleets as it is now, see fleet_calc_speed. */
export function speeds_of(fleet: Fleet): TwoSpeeds {
    const speed = speeds_of_fleet(fleet);
    return (heading, wind, current) => {
        const strength = strength_of(wind), in_wind = (strong: u8): u8 => speed(heading, direction_of(wind), strong, direction_of(current), strength_of(current));
        return s16(in_wind(strength) + in_wind(u8(Math.min(strength + 1, STRONGEST))));
    };
}

/** How long a fleet needs for a step from cell to cell in this half of the year. */
export class Winds {
    readonly #two_speeds: TwoSpeeds | undefined;
    readonly #winds = areas(g.wind_table_ptr);
    readonly #currents = areas(g.current_table_ptr);
    /** For each area and heading, 0: not reckoned yet. */
    readonly #steps: Uint16Array;

    /** From a fleet's speeds, or what `all_steps` has given. */
    public constructor(source: TwoSpeeds | Uint16Array) {
        const is_known = source instanceof Uint16Array;
        this.#steps = is_known ? source : new Uint16Array(ALL_AREAS * HEADINGS);
        this.#two_speeds = is_known ? undefined : source;
    }
    #step(area: number, heading: u8): u16 {
        const at = area * HEADINGS + heading;
        if (this.#steps[at] === 0 && this.#two_speeds) {
            const speeds = Math.max(this.#two_speeds(heading, this.#winds[area]! as u8, this.#currents[area]! as u8), 2);
            this.#steps[at] = idiv16(2 * CELL * TILE_PARTS * PARTS_OF_A_TICK, speeds);
        }
        return this.#steps[at]! as u16;
    }
    public step(cell: Cell, heading: u8): u16 {
        return this.#step(wind_areas()[cell]!, heading);
    }
    /** For each area 8 numbers: `step` in all directions. */
    public all_steps(): Uint16Array {
        const alike = new Map<number, number>(); // the first area with this wind and current
        for (let area = 0; area < ALL_AREAS; area++) {
            const kind = this.#winds[area]! << 8 | this.#currents[area]!, first = alike.get(kind);
            if (first === undefined) {
                alike.set(kind, area);
                for (let heading: u8 = 0; heading < HEADINGS; heading++) {
                    this.#step(area, heading);
                }
            } else {
                this.#steps.copyWithin(area * HEADINGS, first * HEADINGS, (first + 1) * HEADINGS);
            }
        }
        return this.#steps;
    }
    /** For all of this way, in the units of `step`. */
    public all(from: Cell, way: SeaWay): u32 {
        let [all, here]: [u32, Cell] = [0, from];
        for (const next of way) {
            all = u32(all + this.step(here, heading_to(here, next)));
            here = next;
        }
        return all;
    }
    /** As far as from one cell to another, in the winds that are there where it begins. */
    public straight(from: Cell, to: Cell): u32 {
        const [dx, dy] = steps_to(from, to), [across, down] = [int_abs(dx), int_abs(dy)];
        const aside = g.heading_from_sign(u16(imul16(int_sign(dy) + 1, 3) + int_sign(dx) + 1)) as u8;
        const ahead = across > down ? (dx > 0 ? 2 : 6) : dy > 0 ? 4 : 0;
        const slant = Math.min(across, down);
        return u32((slant > 0 ? mul16(slant, this.step(from, aside)) : 0) + (across !== down ? mul16(int_abs(s16(across - down)), this.step(from, ahead)) : 0));
    }
}
/** A table of WINDCUR.DAT, one byte for each area. */
const areas = (table: u32): Uint8Array => ram.readCopy((u16(table >>> 16) << 4) + u16(table), ALL_AREAS);

/** The area of each cell. @unsaved it never changes */
let areas_of_cells: Uint16Array | undefined;
export function wind_areas(): Uint16Array {
    if (!areas_of_cells) {
        areas_of_cells = new Uint16Array(mul16(CELL_COLUMNS, CELL_ROWS));
        for (let row = 0; row < CELL_ROWS; row++) {
            const first = mul16(udiv16(row, WIND_AREA), WIND_AREAS), begin = mul16(row, CELL_COLUMNS);
            for (let area = 0; area < WIND_AREAS; area++) {
                areas_of_cells.fill(first + area, begin + area * WIND_AREA, begin + (area + 1) * WIND_AREA);
            }
        }
    }
    return areas_of_cells;
}
