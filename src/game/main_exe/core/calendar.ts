// Calendar (core.md section 2).
import { g } from "../../gen/globals.ts";
import { type s16, type u16, u8, urem16 } from "../../x86/int.ts";
import { opt } from "../options.ts";

/**
 * Is it a leap year? The original gets this wrong twice: it tests the year before, and only accepts century years that
 * are NOT divisible by 400. So February always has 28 days during the game (1522-1553). Option `leap_year` fixes it.
 * @addr 0FC4:5E9D
 */
export function calendar_is_leap_year(): u16 {
    if (opt.leap_year) {
        const year = g.date.year + 1501;
        return divides(4, year) && (!divides(100, year) || divides(400, year)) ? 1 : 0;
    }
    const year = g.date.year + 1500;
    return divides(4, year) && divides(100, year) && !divides(400, year) ? 1 : 0;
}

/** g.date gets a month, day and tick from here on when the player loads a game: not a real date. */
export const LOADED: u8 = 0xF0; // not a table size

/**
 * Has the player loaded a saved game just now? Everything that runs day by day asks this and then returns, so that the main loop can go
 * on with the loaded game.
 * @addr 0FC4:B3CE
 */
export function time_abort_check(): s16 {
    return g.month >= LOADED || g.day >= LOADED || g.time_tick >= LOADED ? 1 : 0;
}

const divides = (d: u16, year: u16): boolean => urem16(year, d) === 0;

const FEBRUARY = 1;

/** Days of the running month. @addr 0FC4:5ED5 */
export function calendar_days_in_month(): u8 {
    const days = g.days_per_month(g.date.month);
    return g.date.month === FEBRUARY && calendar_is_leap_year() ? u8(days + 1) : days;
}

/** The running date becomes the one at which the new or loaded game goes on. */
export function use_resume_date(): void {
    const { year, month, day, tick } = g.resume_date;
    Object.assign(g.date, { year, month, day, tick });
}

/** Takes over the date of a game that was loaded while playing. Returns 0 if the game is to end (g.exit_code). @addr 0FC4:6021 */
export function calendar_restore_saved_date(): u16 {
    if (time_abort_check()) {
        use_resume_date();
    }
    return g.exit_code === 0 ? 1 : 0;
}
