// How fast the computer's fleets sail. The hero's fleet has a function of its own, sea_fleet_speed 2DFF:3A0B.
import type { Fleet } from "../../gen/types.ts";
import { g } from "../../gen/globals.ts";
import { FLEET_SHIPS } from "../../gen/limits.ts";
import { int_abs, uint_min } from "../../kl/math.ts";
import { idiv16, mul16, s16, u16, u8 } from "../../x86/int.ts";
import { person_ptr, ship_ptr, ship_type_ptr } from "../core/tables.ts";
import { is_ship } from "../port/ships.ts";

/** Bit of ship.flags. A ship without sails is rowed. */
export const HAS_SAILS = 0x10;
const KINDS_OF_SAILS = 8; // a row of g.wind_sail_table
const SLOWEST = 2, FASTEST = 40;
const BEFORE_SEAMANSHIP = 30;

/** What the wind does with a fleet. */
interface Driven {
    /** Of the slowest ship, at least SLOWEST. */
    readonly speed: u8;
    /** One of the ships has oars. */
    readonly is_rowed: boolean;
}
/** `to_wind`: how far the heading is from where the wind goes to, 0 to 7. */
function driven_by_wind(fleet: Fleet, to_wind: u8, wind_speed: s16): Driven {
    const { sea_level, seamanship } = person_ptr(fleet.admiral);
    const tacking = to_wind >= 3 && to_wind <= 5;
    let is_rowed = false;
    let speed: u8 = 255;
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const slot = fleet.ships(i);
        if (!is_ship(slot)) {
            continue;
        }
        const ship = ship_ptr(slot.ship);
        is_rowed ||= (ship.flags & HAS_SAILS) === 0;
        const sails = mul16(g.wind_sail_table(u16(to_wind * KINDS_OF_SAILS + ship_type_ptr(ship.type).sail_kind)), slot.power);
        const driven = u8(idiv16(s16(mul16(sails, wind_speed)), 150));
        const sailed = uint_min(BEFORE_SEAMANSHIP, u16(idiv16(s16(mul16(driven, sea_level)), 10) + driven));
        const steered = uint_min(FASTEST, u16(idiv16(mul16(sailed, seamanship), 75)));
        speed = Math.min(speed, tacking ? u8(idiv16(mul16(slot.turn, steered), 100)) : steered) as u8;
    }
    return { speed: Math.max(speed, SLOWEST) as u8, is_rowed };
}
/** The speed with the current, or 0 without wind and oars. */
function in_current({ speed, is_rowed }: Driven, wind_speed: s16, to_current: u8, current_speed: u16): u8 {
    if (to_current >= 3 && to_current <= 5) {
        speed = u8(speed - uint_min(u16(speed - 1), current_speed));
    } else if (to_current !== 2 && to_current !== 6) {
        speed = u8(speed + uint_min(u16(FASTEST - speed), current_speed));
    }
    return wind_speed === 0 && !is_rowed ? 0 : speed;
}

/**
 * The speed of a computer fleet in half knots: that of its slowest ship. Its commander counts as the captain of every ship; sailors and cargo don't
 * matter. 0 if there is no wind and no ship has oars, otherwise at least 2, and with a current from behind at most 40. `wind_dir`, `current_dir`:
 * where they go to, 0 north, then clockwise. View (sea_view_fleet_window) gives direction and speed of both the wrong way round.
 * A fleet without ships has speed 255 + the current, cut to 8 bits.
 * @addr 0FC4:ACFA
 */
export function fleet_calc_speed(wind_dir: s16, wind_speed: s16, fleet: Fleet, current_dir: s16, current_speed: u16): u8 {
    const to = (direction: s16): u8 => u8(int_abs(s16(direction - fleet.heading)));
    return in_current(driven_by_wind(fleet, to(wind_dir), wind_speed), wind_speed, to(current_dir), current_speed);
}

/** The same for this fleet as it is now, in any direction, for somebody who asks for many. */
export function speeds_of_fleet(fleet: Fleet): (heading: u8, wind_dir: u8, wind_speed: u8, current_dir: u8, current_speed: u8) => u8 {
    const known: Driven[] = [];
    return (heading, wind_dir, wind_speed, current_dir, current_speed) => {
        const to_wind = u8(int_abs(s16(wind_dir - heading))), driven = known[to_wind << 3 | wind_speed] ??= driven_by_wind(fleet, to_wind, wind_speed); // 0 to 7 both
        return in_current(driven, wind_speed, u8(int_abs(s16(current_dir - heading))), current_speed);
    };
}
