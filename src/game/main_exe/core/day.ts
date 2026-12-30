// How a day passes (core.md section 2): 72 steps of 20 minutes.
import { g, G } from "../../gen/globals.ts";
import type { FleetId } from "../../gen/ids.ts";
import { FLEETS, ID_NONE } from "../../gen/limits.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { pal_fade_step_to_target, pal_fade_to_target, pal_set_target, PALETTE_SIZE } from "../../kl/pal/fade.ts";
import { timer_get, timer_set } from "../../kl/timer/timer.ts";
import { host } from "../../machine/host.ts";
import { u16, u8, urem16 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { job_runs_out } from "../port/job_talks.ts";
import { port_action } from "../port/walk.ts";
import { town_redraw } from "../port/town_draw.ts";
import { fleet_ai_tick } from "../sea/computer_fleets.ts";
import { fleet_courses } from "../sea/fleet_courses.ts";
import { sea_lookout_tick } from "../sea/lookout.ts";
import { SeaState, sky_now } from "../sea/sea_state.ts";
import { sea_player_move } from "../sea/sailing.ts";
import { sea_input_tick } from "../sea/sea_keys.ts";
import { sea_view_redraw } from "../sea/sea_view.ts";
import { wind_reroll } from "../sea/wind.ts";
import { snr_match_protagonist_route, snr_run_protagonist } from "../story/stories.ts";
import { fleet_ai_daily } from "../world/fleet_day.ts";
import { time_abort_check } from "./calendar.ts";
import { pal_slot_for_hour, pal_time_of_day_update } from "./daylight.ts";
import { calendar_midnight } from "./midnight.ts";
import { locals, resumable, type ResumePoint } from "./resume.ts";
import { fleet_ptr } from "./tables.ts";
import { menu_memory } from "../ui/menu_memory.ts";
import { sea_wheel_position } from "../sea/wheel_position.ts";

const TICKS_PER_DAY = 72;
/** The wind changes every 4 hours. */
const WIND_TICKS = 12;

/** The hero's story can have something to tell on a certain day of a voyage: for that, this takes the place of a port, and the day that of the building. */
const DAY_AT_SEA = 0xA0;

const SLEPT = 0x80; // g.day_flags: the hero has gone to bed in the Lodge
const WEATHER = 0x0F; // g.weather: storm, calm or fog; 0 = ordinary weather

/** g.pal_state: what happens to the colours with the next step of time. */
const Light = { steady: 0, fading: 1, changes_at_once: 2 } as const;

const NIGHT = 0;

/** The colours of the night, of dawn, ... With g.pal_invert they stay as they are. */
function set_light(slot: u8): void {
    if (g.pal_invert === 0) {
        pal_set_target(u16(G.pal_night + slot * PALETTE_SIZE));
    }
}

/** The colours follow the time of day, at sea a little with every step. */
function change_light(): void {
    switch (g.pal_state) {
        case Light.steady:
            if ((g.weather & WEATHER) === 0) {
                g.pal_state = u8(pal_time_of_day_update());
            }
            break;
        case Light.fading:
            g.pal_state = u8(pal_fade_step_to_target());
            break;
        case Light.changes_at_once:
            g.pal_state = Light.steady;
            pal_fade_to_target();
            break;
    }
}

/**
 * At sea 20 minutes: the player's turn, then everybody sails, the others first. It takes a sixtieth of a second at least.
 * In a port as long as the hero does something that takes time, which may be until midnight.
 * @addr 0FC4:B207
 */
export function game_tick(from?: ResumePoint): void {
    if (from === "battle") {
        tick_at_sea(from);
        return;
    }
    if (from !== "town") {
        change_light();
        if (g.cur_port === ID_NONE) {
            job_runs_out();
            tick_at_sea();
            return;
        }
        set_light(pal_slot_for_hour());
        pal_fade_to_target();
        job_runs_out();
    }
    const ticks = port_action(from);
    g.time_tick = u8(g.time_tick + ticks);
    if (time_abort_check()) {
        return;
    }
    if (g.cur_port !== ID_NONE) {
        town_redraw();
    }
    if (g.day_flags & SLEPT) {
        g.time_tick = TICKS_PER_DAY;
    } else {
        set_light(g.time_tick < TICKS_PER_DAY ? pal_slot_for_hour() : NIGHT);
    }
    g.pal_state = Light.fading;
}

/** `from`: a battle that has begun in the player's turn, or in the one of a fleet that has attacked him. */
function tick_at_sea(from?: ResumePoint): void {
    const is_attacked = from && locals.attacking_fleet !== ID_NONE;
    if (!is_attacked) {
        locals.attacking_fleet = ID_NONE;
        sea_input_tick(from);
        if (time_abort_check()) {
            return;
        }
        timer_set(1);
    }
    fleet_ai_tick(is_attacked ? from : undefined);
    if (g.exit_code !== 0) {
        return;
    }
    sea_player_move();
    g.time_tick = u8(g.time_tick + 1);
    while (timer_get() !== 0) {
        // the device lets time pass inside the read
    }
}

/**
 * One day, from g.day_start_tick to midnight. The wind changes every four hours; on a day that doesn't start at midnight with every step.
 * Each step is also the turn of one of the 70 fleets. At sea the view is drawn after each step. Ends early when the game ends or another one was loaded.
 * @addr 0FC4:B2EF
 */
export function calendar_day_loop(from?: ResumePoint): void {
    if (!from && g.cur_port === ID_NONE && snr_match_protagonist_route(DAY_AT_SEA, g.days_at_sea) !== 0) {
        mouse_hide();
        snr_run_protagonist();
        mouse_show();
        pal_fade_to_target();
    }
    for (let tick = from === "battle" ? locals.tick : from ? g.time_tick : g.day_start_tick; g.exit_code === 0; ) {
        if (!from || from === "sea") {
            locals.tick = g.time_tick = tick;
            if (tick >= TICKS_PER_DAY) {
                break;
            }
            if (g.cur_port === ID_NONE) {
                menu_memory.forget();
                host.sailing((g.sea_state & SeaState.ashore) === 0); // for the page's Speed at sea: also when a kept game goes on here, and after a duel or a menu at sea
                host.sky(sky_now());
                resumable?.("sea");
            }
            if ((g.day_start_tick !== 0 && !opt.wind_reroll_every_tick) || urem16(tick, WIND_TICKS) === 0) {
                wind_reroll();
            }
        }
        game_tick(from);
        from = undefined;
        if (time_abort_check()) {
            return;
        }
        for (; tick < g.time_tick; tick = u8(tick + 1)) {
            fleet_turn(tick);
        }
        if (g.exit_code === 0 && g.cur_port === ID_NONE) {
            sea_view_redraw();
            sea_lookout_tick();
            sea_wheel_position();
        }
    }
    if (g.exit_code === 0) {
        calendar_midnight();
        for (let fleet = 0; fleet < g.day_start_tick; fleet++) { // the next day begins later, and these would miss their turn
            fleet_turn(fleet);
        }
    }
}

/** What a fleet does with its day. Option `livelier_seas`: in each step the captains also go on with the plans for their courses. */
function fleet_turn(fleet: FleetId): void {
    if (fleet < FLEETS.count) {
        g.fleet_skip = fleet;
        fleet_ai_daily(fleet_ptr(fleet));
    }
    if (opt.livelier_seas) {
        fleet_courses.passes();
    }
}
