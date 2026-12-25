// What state the fleet at sea is in, and the weather.
import { g } from "../../gen/globals.ts";
import { snd_sfx_note, snd_sfx_set_voice } from "../../kl/snd/effects.ts";
import type { Sky, SkyWeather } from "../../shared/input_ring.ts";
import { u8 } from "../../x86/int.ts";

/** Bits of g.sea_state. */
export const SeaState = {
    /** Some of the crew are ashore, so the fleet can't be steered. */
    ashore: 0x18,
    anchored: 0x20,
    /** The fleet sails to a destination by itself. */
    to_destination: 0x80,
} as const;

/**
 * g.weather. The lower four bits are the kind of weather. The others: rats and scurvy (illness.ts), and when bad weather has begun: first it is only GATHERING; what it does
 * comes four hours later, and it doesn't end on that day (STAYS_TODAY).
 */
export const WEATHER = 0x0F, GATHERING = 0x40, STAYS_TODAY = 0x80;
export const Weather = { ordinary: 0, storm: 1, calm: 2, fog: 3 } as const;
export const weather_now = (): u8 => g.weather & WEATHER;

/** By Weather. */
const SKIES: readonly SkyWeather[] = ["ordinary", "storm", "calm", "fog"];
/** For the page's clouds (host.sky). Weather that is only gathering isn't told: the mate at the lookout may not have noticed it, and it changes nothing yet. */
export const sky_now = (): Sky => ({
    wind: g.wind, weather: SKIES[g.weather & GATHERING ? Weather.ordinary : weather_now()]!, x: g.view_x, y: g.view_y, shipX: u8(g.hero_fleet.x - g.view_x), shipY: u8(g.hero_fleet.y - g.view_y),
});

/** The sound of a storm. It goes on until snd_sfx_silence. */
export function storm_howls(): void {
    snd_sfx_set_voice(g.fmvoice_storm);
    snd_sfx_note(48);
}
