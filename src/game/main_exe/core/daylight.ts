// The palettes of the town and the sea for the time of day and the weather.
import { g, G } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { PALETTE_SIZE, pal_set_target } from "../../kl/pal/fade.ts";
import { u16, type u8, udiv16 } from "../../x86/int.ts";

/** Palettes from G.pal_night on. */
const NIGHT = 0, DAWN = 1, DUSK = 3, OVERCAST = 4;
export const DAY = 2;
export type Light = "night" | "dawn" | "day" | "dusk" | "overcast";
/** What these palettes are for. */
const LIGHTS: readonly Light[] = ["night", "dawn", "day", "dusk", "overcast"];
/** g.weather, low 4 bits. */
const STORM = 1, FOG = 3;

/** Ticks at which the light changes, and the palette from then on. */
const CHANGES: ReadonlyMap<u8, u8> = new Map([[12, DAWN], [24, DAY], [48, DUSK], [60, NIGHT]]);

/** One of them, for the pal_ functions. */
export const palette = (slot: u16): u16 => u16(G.pal_night + slot * PALETTE_SIZE);

/** 0 night, 1 dawn, 2 day or 3 dusk: changes every 12 ticks (4 hours). @addr 0FC4:9760 */
export function pal_slot_for_hour(): u8 {
    return g.time_palette_index(udiv16(g.time_tick, 12));
}

/** The palette for this hour, and at sea for this weather. */
function slot_now(): u8 {
    const weather = g.cur_port === ID_NONE ? g.weather & 15 : 0;
    return g.pal_invert !== 0 ? DAY : weather === STORM ? NIGHT : weather === FOG ? OVERCAST : pal_slot_for_hour();
}

/** The light that this hour and this weather have. */
export const light_now = (): Light => LIGHTS[slot_now()]!;

/**
 * Sets the fade target for the time of day. At sea a storm makes it night and fog overcast. With g.pal_invert it's always day.
 * @addr 0FC4:9774
 */
export function pal_select_time_of_day(): void {
    pal_set_target(palette(slot_now()));
}

/**
 * At the ticks when the light changes (12, 24, 48 and 60), sets the new fade target and returns 1. Otherwise, and always with
 * g.pal_invert, returns 0. The weather doesn't count here.
 * @addr 0FC4:97BA
 */
export function pal_time_of_day_update(): u16 {
    const slot = CHANGES.get(g.time_tick);
    if (g.pal_invert !== 0 || slot === undefined) {
        return 0;
    }
    pal_set_target(palette(slot));
    return 1;
}
