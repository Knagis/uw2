// Winds and currents (sea.md section 3). The world is divided into 30 x 15 areas of 72 x 72 tiles; WINDCUR.DAT has one byte for each.
import { g } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { WorldPos } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { snd_sfx_silence } from "../../kl/snd/effects.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, s16, u16, u8 } from "../../x86/int.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { sea_weather_apply } from "./bad_weather.ts";
import { sea_recalc_fleet_loads } from "./supplies.ts";
import { Weather, WEATHER, weather_now } from "./sea_state.ts";
import { sea_weather_update } from "./weather.ts";

const AREA = 72; // tiles
const AREAS_PER_ROW = 30;

/** A wind or a current is one byte: how strong, where it goes to (eighths of a circle, clockwise from north), and other bits. */
export const STRENGTH = 0x07;
const DIRECTION = 0x38;

/** Writes the usual wind and the current at a place in the world to the bytes at `wind` and `current`. @addr 1E5F:4BE2 */
export function wind_region_lookup(wind: u16, current: u16, pos: WorldPos): void {
    const area = u16(u16(idiv16(s16(pos.y), AREA) * AREAS_PER_ROW) + idiv16(s16(pos.x), AREA));
    ds.wr8(wind, ram.rd8(u16(g.wind_table_ptr >>> 16), u16(g.wind_table_ptr) + area));
    ds.wr8(current, ram.rd8(u16(g.current_table_ptr >>> 16), u16(g.current_table_ptr) + area));
}

/**
 * New wind for the hero's fleet, every four hours. It is the usual one of the area, but every other time stronger by 1, and 2 times out
 * of 15 from the direction next to it. In bad weather the wind stays. At sea the weather may change too, and where bad weather has just ended, the
 * next can begin at once. In port it becomes ordinary.
 * @addr 0FC4:A042
 */
export function wind_reroll(): void {
    const [usual, current] = withBuffer(2, (p) => {
        wind_region_lookup(p, u16(p + 1), new WorldPos(g.hero_fleet.p));
        return [ds.rd8(p), ds.rd8(p + 1)] as const;
    });
    if (weather_now() === Weather.ordinary) {
        const strength = uint_min(STRENGTH, u16(rand_n(2) + (usual & STRENGTH)));
        const side = s16(rand_n(3) - 1);
        const turn = rand_n(5) === 4 ? side : 0;
        g.wind = u8(((s16(turn * 8) + (usual & ~STRENGTH)) & DIRECTION) + strength);
    } else {
        g.wind = (g.wind & (DIRECTION | STRENGTH)) | (usual & ~(DIRECTION | STRENGTH));
    }
    g.current = current;
    sea_recalc_fleet_loads();

    if (g.cur_port !== ID_NONE) {
        snd_sfx_silence();
        g.weather &= ~WEATHER;
        return;
    }
    if (weather_now() !== Weather.ordinary) {
        pal_select_time_of_day();
        g.pal_state = 1;
        sea_weather_apply();
    }
    if (weather_now() === Weather.ordinary) { // also when it has just ended
        sea_weather_update();
    }
}
