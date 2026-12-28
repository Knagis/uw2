// Ten strange things that can happen at sea, each at its own place on the map (sea.md section 8). Where they are: lookout.ts.
import { G, g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { CARGO_PLACES, FLEET_SHIPS, ID_NONE } from "../../gen/limits.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { uint_min } from "../../kl/math.ts";
import { snd_sfx_note, snd_sfx_set_voice, snd_sfx_silence } from "../../kl/snd/effects.ts";
import { text_puts } from "../../kl/text/console.ts";
import { timer_wait } from "../../kl/timer/timer.ts";
import { call_far } from "../../machine/far_call.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { s16, u16, u8 } from "../../x86/int.ts";
import { person_list_hero_and_crew, Post } from "../core/crew.ts";
import { text_print_message } from "../core/messages.ts";
import { person_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { fleet_count_active_ships, fleet_recalc_strength, is_ship, SHIP } from "../port/ships.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { CrewLoss, sea_fleet_lose_crew_pct } from "./crew_loss.ts";
import { storm_howls, Weather, weather_now } from "./sea_state.ts";
import { report_ship_lost } from "./ships_lost.ts";
import { sea_draw_side_panel } from "./side_panels.ts";
import { sea_recalc_fleet_loads } from "./supplies.ts";

/** The kinds of events, as in MONSTER.DAT. There is no place with a dragon. */
export const SeaEvent = {
    sirens: 0, kraken: 1, vanishing_ship: 2, manta_ray: 3, st_elmos_fire: 4, phoenix: 5, tornado: 6, dragon: 7, whales: 8, ghost_ship: 9,
} as const;

const STORIES = 510; // MESSAGE.DAT: two messages for each event

/** The last ship of the fleet that isn't the hero's own, or undefined. */
function last_ship(): ShipSlotId | undefined {
    for (let slot = FLEET_SHIPS - 1; slot >= 0; slot--) {
        if (is_ship(ship_slot_ptr(slot)) && supply_ptr(slot).captain !== g.hero_id) {
            return slot;
        }
    }
    return undefined;
}

/** Every ship loses a quarter of its crew. Like all of these functions: returns 1 if it happened. @addr 2DFF:3118 */
export function sea_event_sirens(): s16 {
    sea_fleet_lose_crew_pct(25, CrewLoss.nothing);
    return 1;
}

/** The hero and his mates lose courage. @addr 2DFF:3125 */
export function sea_event_kraken(): s16 {
    const people = person_list_hero_and_crew();
    for (let i = 0; i < people; i++) {
        const person = person_ptr(u8(g.list_result(i)));
        person.courage = u8(person.courage - uint_min(person.courage, 10));
    }
    return 1;
}

/**
 * The last ship is gone with its crew and cargo, but its captain is still there, as an ordinary mate. The record of the ship stays in use for good (option `trade_in_record`).
 * @addr 2DFF:3178
 */
export function sea_event_vanishing_ship(): s16 {
    const slot = last_ship();
    if (slot === undefined) {
        return 0;
    }
    report_ship_lost(slot, "vanished", false);
    const supply = supply_ptr(slot);
    ship_slot_ptr(slot).status &= ~SHIP;
    if (opt.trade_in_record) {
        ship_ptr(ship_slot_ptr(slot).ship).type = ID_NONE;
    }
    person_ptr(supply.captain).post = Post.navigator;
    supply.captain = ID_NONE;
    return 1;
}

/** Nothing but the story. @addr 2DFF:31DC */
export function sea_event_manta_ray(): s16 {
    return 1;
}

/** All crews feel better. @addr 2DFF:31E0 */
export function sea_event_st_elmos_fire(): s16 {
    const ships = fleet_count_active_ships();
    for (let i = 0; i < ships; i++) {
        const supply = supply_ptr(u8(g.list_result(i)));
        supply.morale = u8(supply.morale + uint_min(10, u16(100 - supply.morale)));
    }
    return 1;
}

/** The last ship loses half of its power. @addr 2DFF:3238 */
export function sea_event_phoenix(): s16 {
    const slot = last_ship();
    if (slot === undefined) {
        return 0;
    }
    ship_slot_ptr(slot).power >>= 1;
    return 1;
}

/** All goods are lost; water, food, lumber and shot stay. @addr 2DFF:3289 */
export function sea_event_tornado(): s16 {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_ship(ship_slot_ptr(slot))) {
            const supply = supply_ptr(slot);
            for (let i = 0; i < CARGO_PLACES; i++) {
                supply.set_cargo_goods(i, ID_NONE);
                supply.set_cargo_qty(i, 0);
            }
            sea_recalc_fleet_loads();
        }
    }
    return 1;
}

/** All crews feel worse. @addr 2DFF:32ED */
export function sea_event_dragon(): s16 {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_ship(ship_slot_ptr(slot))) {
            const supply = supply_ptr(slot);
            supply.morale = u8(supply.morale - uint_min(10, supply.morale));
        }
    }
    return 1;
}

/** The last ship loses half of its durability. @addr 2DFF:333D */
export function sea_event_whales(): s16 {
    const slot = last_ship();
    if (slot === undefined) {
        return 0;
    }
    ship_slot_ptr(slot).durability >>= 1;
    fleet_recalc_strength(g.hero_fleet);
    return 1;
}

/** The hero has less luck from now on. @addr 2DFF:3397 */
export function sea_event_ghost_ship(): s16 {
    g.hero.luck = u8(g.hero.luck - uint_min(g.hero.luck, 30));
    return 1;
}

/** The window without a face for what is seen at sea. @addr 2DFF:3034 */
export function sea_lookout_window(): void {
    ui_window_open(16, 160, 36, 128, 0);
}

/** It says this until the player has read it. */
function lookout_says(say: () => void): void {
    sea_lookout_window();
    say();
    ui_wait_key_caret();
    ui_window_close();
}

/** A scream for half a second. */
function scream(): void {
    snd_sfx_set_voice(g.fmvoice_scream);
    snd_sfx_note(48);
    timer_wait(30);
    snd_sfx_silence();
}

/**
 * Something strange happens (see SeaEvent), and its story is told. Nothing is said if there is no ship to which it could happen. Afterwards a storm
 * has no sound any more: option `storm_sound_lost`.
 * @addr 2DFF:33B3
 */
export function sea_event_dispatch(type: u8): void {
    mouse_hide();
    if (call_far<s16>(g.sea_event_handlers(type)) !== 0) {
        gameEvent?.({ kind: "metAtSea", what: type });
        const [left, right] = [g.text_left, g.text_right];
        scream();
        timer_wait(20);
        scream();
        lookout_says(() => text_puts(G.str_look_at_sea));
        for (let part = 0; part < 2; part++) {
            lookout_says(() => text_print_message(u16(STORIES + 2 * type + part)));
        }
        [g.text_left, g.text_right] = [left, right];
        sea_draw_side_panel();
        snd_sfx_silence();
        if (opt.storm_sound_lost && weather_now() === Weather.storm) {
            storm_howls();
        }
    }
    mouse_show();
}
