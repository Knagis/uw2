// Nights at sea: rats, scurvy, and what happens when nobody is left (sea.md section 6). Food and water: supplies.ts.
import { g } from "../../gen/globals.ts";
import { FLEET_SHIPS } from "../../gen/limits.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { pal_fade_to_black } from "../../kl/pal/fade.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, s16, u16, udiv16 } from "../../x86/int.ts";
import { first_mate_says } from "../core/crew.ts";
import { Ending } from "../core/ending.ts";
import { care_of } from "../core/mate_jobs.ts";
import { text_print_message } from "../core/messages.ts";
import { ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { is_ship } from "../port/ships.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { show_event_picture } from "./notes.ts";

const RATS = 0x10, SCURVY = 0x20; // g.weather
const CAT = 0x40; // g.fleet_item_flags

const Message = { rats: 473, scurvy: 474, no_crew: 442, no_ship: 577 } as const; // MESSAGE.DAT
const Picture = { rats: 57, scurvy: 59 } as const; // in GRAPH.DAT

/** A mate tells the hero what has come on board, with a picture above. */
function mate_shows(picture: s16, message: u16): void {
    mouse_hide();
    show_event_picture(picture);
    first_mate_says(message);
    mouse_show();
}

/**
 * After 30 days at sea rats can come, the rarer the better the hero sails and the luckier he is. Never with a cat on board. Option `mate_jobs`: or his first mate.
 * @addr 0FC4:92C8
 */
export function sea_rats_check(): void {
    if ((g.weather & RATS) !== 0 || (g.fleet_item_flags & CAT) !== 0 || g.days_at_sea <= 30) { // not a table size
        return;
    }
    const [luck, sea_level] = [care_of(g.hero_id, (person) => person.luck), care_of(g.hero_id, (person) => person.sea_level)];
    if (rand_n(u16(udiv16(sea_level, 5) + 2)) === 0 && rand_n(105) > luck) {
        mate_shows(Picture.rats, Message.rats);
        g.weather |= RATS;
        gameEvent?.({ kind: "ratsCame" });
    }
}

/** The rats eat a barrel of food on each ship. @addr 0FC4:934A */
export function sea_rats_food_loss(): void {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_ship(ship_slot_ptr(slot))) {
            const supply = supply_ptr(slot);
            supply.food = u16(supply.food - uint_min(10, supply.food));
        }
    }
}

/** A night with rats, or the first one. @addr 0FC4:9395 */
export function sea_rats_daily(): void {
    if ((g.weather & RATS) === 0) {
        sea_rats_check();
    }
    if (g.weather & RATS) {
        sea_rats_food_loss();
    }
}

/** After 60 days at sea scurvy can come, the rarer the luckier the hero is, or with option `mate_jobs` his first mate. @addr 0FC4:93AC */
export function sea_scurvy_check(): void {
    if ((g.weather & SCURVY) !== 0 || g.days_at_sea <= 60) { // not a table size
        return;
    }
    if (rand_n(105) > care_of(g.hero_id, (person) => person.luck)) {
        mate_shows(Picture.scurvy, Message.scurvy);
        g.weather |= SCURVY;
        gameEvent?.({ kind: "scurvyCame" });
    }
}

/** Sailors die on every ship, up to 21: the more its captain knows, the fewer. Option `mate_jobs`: or on the hero's own his first mate. @addr 0FC4:940F */
export function sea_scurvy_crew_loss(): void {
    let lost = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const ship = ship_slot_ptr(slot);
        if (is_ship(ship)) {
            const knowledge = care_of(supply_ptr(slot).captain, (person) => person.knowledge);
            const die = uint_min(u16(idiv16(s16(100 - knowledge), 5) + rand_n(2)), ship.sailors);
            ship.sailors = u16(ship.sailors - die);
            lost += die;
        }
    }
    if (lost > 0) {
        gameEvent?.({ kind: "sailorsLost", sailors: u16(lost) });
    }
}

/** A night with scurvy, or the first one. @addr 0FC4:947F */
export function sea_scurvy_daily(): void {
    if ((g.weather & SCURVY) === 0) {
        sea_scurvy_check();
    }
    if (g.weather & SCURVY) {
        sea_scurvy_crew_loss();
    }
}

/** Without any sailor or any ship the game is over. @addr 0FC4:9496 */
export function sea_crew_check_game_over(): void {
    let [sailors, ships]: [u16, u16] = [0, 0];
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const ship = ship_slot_ptr(slot);
        if (is_ship(ship)) {
            sailors = u16(sailors + ship.sailors);
            ships++;
        }
    }
    if (sailors !== 0 || g.exit_code !== 0) { // where no ship is, no sailor is either
        return;
    }
    mouse_hide();
    ui_window_open(18, 128, 34, 96, 0);
    text_print_message(ships === 0 ? Message.no_ship : Message.no_crew);
    ui_wait_key_caret();
    ui_window_close();
    mouse_show();
    pal_fade_to_black();
    g.exit_code = Ending.crew_lost;
}
