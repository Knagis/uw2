// What storms, calms and fog do to the fleet, and how they end (sea.md section 7). How they begin: weather.ts.
import { g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, MATES_MOST } from "../../gen/limits.ts";
import { WorldPos } from "../../gen/types.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n, uint_max, uint_min } from "../../kl/math.ts";
import { pal_fade_to_black } from "../../kl/pal/fade.ts";
import { snd_sfx_silence } from "../../kl/snd/effects.ts";
import { text_put_space } from "../../kl/text/console.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { crew_say_first_mate_first, first_mate_says, first_mate_says_his_way, in_the_words_of } from "../core/crew.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { Ending } from "../core/ending.ts";
import { sailing_level } from "../core/mate_jobs.ts";
import { text_print_message } from "../core/messages.ts";
import { person_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { fleet_recalc_strength, is_ship, ship_remove } from "../port/ships.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_window_close } from "../ui/window.ts";
import { show_event_picture } from "./notes.ts";
import { GATHERING, SeaState, STAYS_TODAY, Weather, WEATHER, weather_now } from "./sea_state.ts";
import { sea_draw_tiles } from "./sea_tiles.ts";
import { fleet_ship_lost_captain, is_nobody_special, report_ship_lost } from "./ships_lost.ts";
import { sea_draw_side_panel } from "./side_panels.ts";
import { weather_name } from "./weather.ts";
import { STRENGTH, wind_region_lookup } from "./wind.ts";

/** MESSAGE.DAT, from 1000 on MESSAGE2.DAT. Most of them also in rough words (+ 1). */
const Message = { it_is_here: 350, ship_wrecked: 358, storm_ends: 360, calm_ends: 362, fog_ends: 364, captain_rescued: 809, hero_sinks: 1031 } as const;

const STORM_PICTURE = 58; // in GRAPH.DAT
const STURDY = 0x40; // ship_t.flags
const BAD_WEATHER_AREA = 0x80; // g.wind: as in the table of winds

/** The bad weather is over, and a mate says so in these words. */
function ends(say: () => void): void {
    gameEvent?.({ kind: "weatherEnded", weather: weather_name(weather_now()) });
    snd_sfx_silence();
    g.weather &= ~WEATHER;
    mouse_hide();
    say();
    mouse_show();
}

/**
 * The storm damages the ship in this place: durability, power, tacking, and what can be repaired. An experienced captain and a good seaman keeps it
 * small; on a ship that isn't sturdy it's five times as much.
 */
function damage_ship(slot: ShipSlotId): void {
    const place = ship_slot_ptr(slot);
    const ship = ship_ptr(place.ship);
    const { captain } = supply_ptr(slot), { seamanship } = person_ptr(captain), sea_level = sailing_level(captain);
    const usual = uint_min(10, u16(idiv16(s16(100 - seamanship), s16(udiv16(sea_level, 5) + 3)) + 1));
    const damage = s16((usual + rand_n(2)) * (ship.flags & STURDY ? 1 : 5));
    const half = idiv16(damage, 2);
    place.durability = u8(place.durability - uint_min(place.durability, u16(damage)));
    place.power = u8(place.power - uint_min(place.power, u16(half)));
    place.turn = u8(place.turn - uint_min(place.turn, u16(half)));
    place.max_durability = u8(uint_max(ship_type_ptr(ship.type).durability >> 2, u16(place.max_durability - 1)));
    place.durability = u8(uint_min(place.max_durability, place.durability));
}

/** The ship in this place sinks. Its captain drowns, unless he is from a story. */
function ship_sinks(slot: ShipSlotId): void {
    const [supply, { name }] = [supply_ptr(slot), ship_ptr(ship_slot_ptr(slot).ship)];
    const { captain } = supply;
    const drowns = is_nobody_special(captain);
    const say_it = (): void => text_print_message(in_the_words_of(crew_say_first_mate_first(), Message.ship_wrecked), name);

    report_ship_lost(slot, "storm", drowns);
    mouse_hide();
    if (drowns) {
        fleet_ship_lost_captain(slot, supply);
        say_it();
    } else {
        let place: u8 = 0;
        while (place < MATES_MOST && g.mate_roster(place) !== captain) {
            place++;
        }
        if (place < MATES_MOST) {
            g.set_mate_roster(place, ID_NONE); // so that he doesn't say it himself
        }
        say_it();
        text_put_space();
        text_print_message(Message.captain_rescued, person_ptr(captain).given_name);
        g.set_mate_roster(place, captain);
        ship_remove(slot);
    }
    ui_wait_key_caret();
    ui_window_close();
    mouse_show();
}

/**
 * Four hours of storm: every ship is damaged, and those without any durability left sink; with the hero's own the game ends. Nothing happens to the
 * ships while a party is ashore. The wind is as strong as can be. The storm ends one time in eight, or when the fleet leaves the area.
 * @addr 0FC4:9BD0
 */
export function sea_storm_effect(): void {
    if ((g.sea_state & SeaState.ashore) === 0) {
        for (let slot = 0; slot < FLEET_SHIPS; slot++) {
            const place = ship_slot_ptr(slot);
            if (!is_ship(place)) {
                continue;
            }
            damage_ship(slot);
            if (place.durability > 0) {
                continue;
            }
            if (supply_ptr(slot).captain === g.hero_id) {
                mouse_hide();
                first_mate_says(Message.hero_sinks);
                mouse_show();
                pal_fade_to_black();
                g.exit_code = Ending.storm;
                return;
            }
            ship_sinks(slot);
        }
        fleet_recalc_strength(g.hero_fleet);
    }
    g.wind |= STRENGTH;
    if ((g.weather & STAYS_TODAY) === 0 && (rand_n(8) === 0 || (g.wind & BAD_WEATHER_AREA) === 0)) {
        ends(() => first_mate_says_his_way(Message.storm_ends));
    }
    sea_draw_side_panel();
}

/** Four hours without wind. It ends one time in 20, but not because the fleet leaves the area. @addr 0FC4:9EAB */
export function sea_calm_effect(): void {
    const usual_wind = withBuffer(2, (p) => {
        wind_region_lookup(p, u16(p + 1), new WorldPos(g.hero_fleet.p));
        return ds.rd8(p);
    });
    if ((g.weather & STAYS_TODAY) === 0 && rand_n(20) === 0 && (usual_wind & STRENGTH) !== 0) {
        ends(() => first_mate_says_his_way(Message.calm_ends));
    }
    g.wind &= ~STRENGTH;
}

/** Four hours of fog. It ends one time in 30, or when the fleet leaves the area. @addr 0FC4:9F28 */
export function sea_fog_effect(): void {
    if ((g.weather & STAYS_TODAY) === 0 && (rand_n(30) === 0 || (g.wind & BAD_WEATHER_AREA) === 0)) {
        ends(() => first_mate_says(Message.fog_ends));
    }
}

/**
 * What bad weather does every four hours. The first time a mate says what it is, and it doesn't end on that day.
 * @addr 0FC4:9F79
 */
export function sea_weather_apply(): void {
    if (g.weather & GATHERING) {
        mouse_hide();
        if (weather_now() === Weather.storm) {
            show_event_picture(STORM_PICTURE);
        }
        first_mate_says_his_way(u16(Message.it_is_here + 2 * weather_now()));
        sea_draw_tiles();
        mouse_show();
        g.weather = (g.weather & ~GATHERING) | STAYS_TODAY;
    }
    switch (weather_now()) {
        case Weather.storm:
            sea_storm_effect();
            break;
        case Weather.calm:
            sea_calm_effect();
            break;
        case Weather.fog:
            sea_fog_effect();
            break;
    }
    pal_select_time_of_day();
}
