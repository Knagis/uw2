// When storms, calms and fog begin (sea.md section 7).
import { g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { FLEET_SHIPS, ID_NONE } from "../../gen/limits.ts";
import { WorldPos } from "../../gen/types.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { in_the_words_of, mates, Post } from "../core/crew.ts";
import { text_print_message } from "../core/messages.ts";
import { person_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { is_ship } from "../port/ships.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_person_say } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { GATHERING, storm_howls, Weather, WEATHER } from "./sea_state.ts";
import { sea_missing_ship_check } from "./ships_lost.ts";
import { STRENGTH, wind_region_lookup } from "./wind.ts";

/** Their names for listeners. */
export const weather_name = (kind: u8): "storm" | "calm" | "fog" => kind === Weather.storm ? "storm" : kind === Weather.calm ? "calm" : "fog";

/** Bits of an area in the table of winds. */
const BAD_WEATHER_AREA = 0x80, DANGEROUS_AREA = 0x40;
/** Bits of an area in the table of currents: which kind of bad weather it has. */
const KIND = 0xC0, STORMY = 0x40, CALMS = 0x80, FOGGY = 0xC0;

/** MESSAGE.DAT: a storm, a calm or fog may come; each of them also in rough words (+ 1), and from somebody who doesn't know what it is (+ 2). */
const Warning = { storm: 340, calm: 344, fog: 348 } as const;
const EXPERIENCED = 70; // person_t.knowledge

const NOBODY = -1;

/**
 * The mate who looks at the sky: the first mate or the chief navigator, whoever has more intuition; or NOBODY. Option `mate_jobs`: only the chief navigator. @addr 0FC4:990F
 */
export function sea_weather_observer(): PersonId | -1 {
    const last_with = (post: u8): PersonId | -1 => mates().findLast((mate) => person_ptr(mate).post === post) ?? NOBODY;
    const [first_mate, navigator] = [last_with(Post.first_mate), last_with(Post.chief_navigator)];
    if (first_mate === NOBODY || opt.mate_jobs || (navigator !== NOBODY && person_ptr(first_mate).intuition <= person_ptr(navigator).intuition)) {
        return navigator;
    }
    return first_mate;
}

/**
 * Bad weather is gathering; it comes in four hours. If sea_weather_observer notices it, which depends on his intuition, he says `message`, or that
 * something is wrong with the weather if he doesn't know enough. @addr 0FC4:999B
 */
export function sea_weather_begin(message: u16, kind: s16): void {
    const observer = sea_weather_observer();
    g.weather = u8((g.weather & ~WEATHER) | kind | GATHERING);
    gameEvent?.({ kind: "weatherBegan", weather: weather_name(u8(kind)) });
    if (observer === NOBODY) {
        return;
    }
    const { intuition, knowledge } = person_ptr(observer);
    if (rand_n(100) > intuition || g.cur_port !== ID_NONE) {
        return;
    }
    mouse_hide();
    ui_person_say(observer);
    text_print_message(in_the_words_of(observer, knowledge < EXPERIENCED ? u16(message + 2) : message));
    ui_wait_key_caret();
    ui_window_close();
    mouse_show();
}

/** Maybe a storm, rarely in strong winds and never while a Balm works. @addr 0FC4:9A18 */
export function sea_storm_start(): void {
    if (s16(rand_n(7) + 3) >= (g.wind & STRENGTH) && g.balm_days === 0) {
        sea_weather_begin(Warning.storm, Weather.storm);
        storm_howls();
    }
}

/** Maybe a calm, the rarer the stronger the wind is. @addr 0FC4:9A50 */
export function sea_calm_start(): void {
    if (rand_n(6) >= (g.wind & STRENGTH)) {
        sea_weather_begin(Warning.calm, Weather.calm);
    }
}

/** Maybe fog: one time in ten, and the rarer the stronger the wind is. @addr 0FC4:9A6E */
export function sea_fog_start(): void {
    if (rand_n(10) === 0 && rand_n(6) >= (g.wind & STRENGTH)) {
        sea_weather_begin(Warning.fog, Weather.fog);
    }
}

/** The luck of the hero, or of his first mate or chief navigator if that's better. Option `mate_jobs`: only the chief navigator's counts beside his own. */
function best_luck(): u8 {
    let best = g.hero.luck;
    for (const mate of mates()) {
        const { post, luck } = person_ptr(mate);
        if (((post === Post.first_mate && !opt.mate_jobs) || post === Post.chief_navigator) && luck > best) {
            best = luck;
        }
    }
    return best;
}

/** The average of the ships' figureheads, 0 to 10: they protect from bad weather. */
function average_figurehead(): u16 {
    let [sum, ships]: [u16, u16] = [0, 0];
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_ship(ship_slot_ptr(slot))) {
            sum = u16(sum + supply_ptr(slot).figurehead);
            ships++;
        }
    }
    return udiv16(sum, ships);
}

/**
 * Every four hours at sea, in some areas of the world: may bad weather begin? It can if the dice are above the best luck and above the average
 * figurehead. In some of these areas a ship can get lost then, too.
 * @addr 0FC4:9A98
 */
export function sea_weather_update(): void {
    const [wind, current] = withBuffer(2, (p) => {
        wind_region_lookup(p, u16(p + 1), new WorldPos(g.hero_fleet.p));
        return [ds.rd8(p), ds.rd8(p + 1)] as const;
    });
    if ((wind & BAD_WEATHER_AREA) === 0) {
        return;
    }
    if (rand_n(155) <= best_luck() + 50 || rand_n(11) <= average_figurehead()) {
        return;
    }
    if (wind & DANGEROUS_AREA) {
        sea_missing_ship_check();
    }
    switch (current & KIND) {
        case STORMY:
            sea_storm_start();
            break;
        case CALMS:
            sea_calm_start();
            break;
        case FOGGY:
            sea_fog_start();
            break;
    }
}
