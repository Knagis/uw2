// Midnight (core.md section 2).
import { g } from "../../gen/globals.ts";
import { u8 } from "../../x86/int.ts";
import { waitress_daily_tick } from "../port/waitress.ts";
import { sea_draw_side_panel } from "../sea/side_panels.ts";
import { sea_midnight_supplies } from "../sea/supplies.ts";
import { port_midnight_refresh } from "../world/ports.ts";

const SLEPT = 0x80; // g.day_flags: the hero has gone to bed in the Lodge
const MORNING = 24; // 8:00
const TODAY = 0x80; // g.weather: the bad weather has begun today and can't end yet

/** Only calls sea_midnight_supplies. @addr 0FC4:95D9 */
export function calendar_midnight_supplies(): void {
    sea_midnight_supplies();
}

/**
 * The end of a day, for the hero and for all ports. The next day begins at midnight, or at 8:00 if the hero sleeps in the Lodge. The days at sea also
 * count in a port; setting sail begins with 0 again. @addr 0FC4:971E
 */
export function calendar_midnight(): void {
    g.day_start_tick = g.day_flags & SLEPT ? MORNING : 0;
    g.weather &= ~TODAY;
    g.day_flags = 0;
    g.days_at_sea = u8(g.days_at_sea + 1);
    calendar_midnight_supplies();
    port_midnight_refresh();
    waitress_daily_tick();
    if (g.balm_days > 0) {
        g.balm_days--;
    }
    sea_draw_side_panel();
}
