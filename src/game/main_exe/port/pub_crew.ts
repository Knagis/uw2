// Sailors in the Pub: the hero recruits some, says who goes on which ship, and dismisses others (port.md section 5).
import { G, g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { FLEET_SHIPS } from "../../gen/limits.ts";
import { uint_min } from "../../kl/math.ts";
import { pal_fade_to_target, pal_set_target } from "../../kl/pal/fade.ts";
import { text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { imul16, mul16, s16, s32, u16, type u32, u8, udiv16 } from "../../x86/int.ts";
import { ldiv, uldiv } from "../../x86/longmath.ts";
import { crew_say_first_mate_first, first_mate_says } from "../core/crew.ts";
import { pal_select_time_of_day } from "../core/daylight.ts";
import { text_print_message } from "../core/messages.ts";
import { fame_ptr, person_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ask_number, starting_with } from "../ui/number_pad.ts";
import { pic_draw_ship } from "../ui/pictures.ts";
import { text_print_message_red } from "../ui/red_value.ts";
import { ui_clear_window_text, ui_person_say } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { ui_draw_parchment } from "./building.ts";
import { sailors_at_work } from "./crew_split.ts";
import { gold_add, gold_spend, has_gold } from "./gold.ts";
import { fleet_count_active_ships, helm_in_red, is_ship, lookouts_in_red } from "./ships.ts";

const FEWEST_GOLD = 10; // with less the first mate doesn't even try
const NOT_ENTHUSIASTIC = 30; // g.pub_enthusiasm: below it he warns that few will come
const MANY = 20; // sailors: up to here he says how many few are
const HEALTH_OF_RECRUITS = 60; // supply_t.morale

export const RECRUITED = 1; // g.day_flags: not twice on a day

/** What a sailor costs in this port, once. */
const price_per_sailor = (): u16 => u16(udiv16(g.cur_port_economy.commerce, 20) + 5);

/** The open window asks YES or NO. */
function asks(id: u16, ...args: number[]): boolean {
    text_print_message(id, ...args);
    return ui_yes_no() !== 0;
}

/**
 * Notes how many bunks are free on each ship of the fleet, as FLEET_SHIPS 16-bit numbers at `free`. Returns 1 if there is at least one.
 * @addr 1E5F:751D
 */
export function tavern_note_free_bunks(free: u16): s16 {
    let any: s16 = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const place = ship_slot_ptr(slot);
        const bunks = is_ship(place) ? u16(ship_ptr(place.ship).max_sailors - place.sailors) : 0;
        ds.wr16(free + 2 * slot, bunks);
        if (bunks !== 0) {
            any = 1;
        }
    }
    return any;
}

/**
 * Can the hero recruit sailors, and does he want to? The first mate says what is missing; if hardly anybody will come, he asks. Returns 1 for yes.
 * For `free` see tavern_note_free_bunks.
 * @addr 1E5F:757D
 */
export function tavern_recruit_prompts(free: u16): s16 {
    if (fleet_count_active_ships() === 0) {
        return 0;
    }
    if (tavern_note_free_bunks(free) === 0) {
        first_mate_says(29);
        return 0;
    }
    if (!has_gold(FEWEST_GOLD)) {
        first_mate_says(30);
        return 0;
    }
    if (g.pub_enthusiasm >= NOT_ENTHUSIASTIC) {
        return 1;
    }
    crew_say_first_mate_first();
    text_print_message(31);
    ui_wait_key_caret();
    ui_clear_window_text();
    const yes = asks(32);
    ui_window_close();
    return yes ? 1 : 0;
}

/**
 * How many sailors the hero can pay. The original keeps only 16 bits of it: with gold for 65,540 sailors it's 4 (option recruit_rich).
 */
function affordable(price: u16): u16 {
    const sailors = uldiv(g.gold, price);
    return opt.recruit_rich ? u16(Math.min(sailors, 0xFFFF)) : u16(sailors);
}

/**
 * The hero asks who wants to sail with him, and the player says how many he takes. He pays for them. Returns how many. How many want to depends
 * on the enthusiasm in the Pub, on the hero's title and on the Economy of the port. `free`: bunks, see tavern_note_free_bunks.
 * @addr 1E5F:7660
 */
export function tavern_recruit_crew_prompt(free: u16): u16 {
    const { title } = fame_ptr(g.hero_id);
    const enthusiasm = g.pub_enthusiasm;
    const willing = uint_min(u16((title + 1) * enthusiasm), u16(ldiv(mul16(enthusiasm, g.cur_port_economy.commerce), 500)));
    ui_person_say(g.hero_id);
    text_print_message(33, g.hero.given_name, g.title_names(title));
    ui_wait_key_caret();
    ui_window_close();
    crew_say_first_mate_first();
    if (willing === 0) {
        text_print_message(123);
        ui_wait_key_caret();
        ui_window_close();
        return 0;
    }
    if (s16(willing) >= MANY) {
        text_print_message(121, willing);
    } else {
        text_print_message(122, willing, willing === 1 ? G.str_recruit_man : G.str_recruit_men);
    }
    ui_wait_key_caret();
    ui_clear_window_text();
    const price = price_per_sailor();
    let bunks: u16 = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        bunks = u16(bunks + ds.rd16(free + 2 * slot));
    }
    const most = uint_min(uint_min(affordable(price), willing), bunks);
    text_print_message(1374, price, most);
    const sailors = ask_number(0, s32(s16(most)));
    ui_window_close();
    if (sailors === undefined) {
        return 0;
    }
    gold_spend(s16(price * sailors));
    return u16(sailors);
}

/**
 * Shows a ship on the parchment: its picture, its captain, and who does what on board. The colours become those of Ship Info, also for the
 * rest of the screen, until the hero leaves the Pub (option `pub_palette`: until the sailors are placed). Option `helm_shown_red`: too few at the helm in red;
 * `lookouts_shown_red`: more than 12 on lookout in red.
 * @addr 1E5F:77D6
 */
export function ui_draw_ship_crew_card(slot: ShipSlotId): void {
    const [supply, place] = [supply_ptr(slot), ship_slot_ptr(slot)];
    const ship = ship_ptr(place.ship);
    pal_set_target(G.info_palette);
    pal_fade_to_target();
    ui_draw_parchment();
    g.text_left = 34;
    g.text_right = 53;
    pic_draw_ship(16, 160, ship.type);
    text_set_pos(42, 144);
    text_printf(G.fmt_crew_card_name, ship.name);
    const { helm, lookout } = sailors_at_work(place.sailors, supply);
    const rows: readonly [message: u16, value: u16][] = [
        [1396, person_ptr(supply.captain).given_name], [1397, helm], [1398, lookout], [1399, u16(place.sailors - helm - lookout)],
        [1400, ship_type_ptr(ship.type).min_sailors],
    ];
    for (let row = 0; row < 5; row++) {
        text_set_pos(34, 162 + 16 * row);
        const [message, value] = rows[row]!;
        text_print_message_red([row === 1 ? helm_in_red(slot) : row === 2 && lookouts_in_red(value)], message, value);
    }
}

/**
 * The player chooses ships and says how many sailors each gets, until he presses Esc. `recruits`: so many have been recruited and paid for; who
 * is on no ship at the end gets his gold back and stays in the port. 0: Dismiss Crew, there are only fewer sailors afterwards. Option `pad_present_amount`: the number pad
 * begins with the sailors that the ship has.
 * @addr 1E5F:791E
 */
export function crew_assign_screen(recruits: u16): void {
    const price = price_per_sailor();
    const ships = fleet_count_active_ships();
    let waiting = recruits; // sailors who are on no ship
    for (;;) {
        const chosen = choose_from_list(List.ship_sailors, ships);
        if (chosen === undefined) {
            if (recruits === 0 || waiting === 0) {
                return;
            }
            crew_say_first_mate_first();
            const yes = asks(231, waiting, waiting === 1 ? G.str_unplaced_man : G.str_unplaced_men);
            ui_window_close();
            if (yes) {
                gold_add(s16(uint_min(recruits, waiting) * price));
                return;
            }
            continue;
        }
        const slot = u8(chosen);
        const place = ship_slot_ptr(slot);
        const ship = ship_ptr(place.ship);
        if (recruits !== 0) {
            ui_draw_ship_crew_card(slot);
        } else {
            crew_say_first_mate_first();
            text_print_message(857, ship.name, place.sailors);
        }
        const available = u16((recruits !== 0 ? waiting : 0) + place.sailors);
        const most = s32(s16(uint_min(available, ship.max_sailors)));
        const sailors = starting_with(opt.pad_present_amount ? s32(s16(place.sailors)) : undefined, () => ask_number(0, most));
        if (sailors === undefined) {
            ui_window_close(); // with recruits none is open, and the window stack begins 8 bytes lower from now on (port.md section 5)
            continue;
        }
        if (recruits === 0) {
            let yes = false;
            if (sailors !== place.sailors) {
                ui_clear_window_text();
                const fewer = u16(place.sailors - sailors);
                yes = asks(858, fewer, fewer === 1 ? G.str_discharged_man : G.str_discharged_men);
            }
            ui_window_close();
            if (!yes) {
                continue;
            }
        }
        place.sailors = u16(sailors);
        waiting = u16(available - sailors);
        if (recruits !== 0) {
            ui_draw_ship_crew_card(slot);
            ui_wait_key_caret();
        }
    }
}

/** All sailors in the fleet. */
function sailors_in_fleet(): u16 {
    let sailors: u16 = 0;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const place = ship_slot_ptr(slot);
        sailors = u16(sailors + (is_ship(place) ? place.sailors : 0));
    }
    return sailors;
}

/**
 * Recruit Crew. New sailors aren't in the best health, and a ship has the average of old and new ones afterwards. Option `pub_palette`: when they are placed, the Pub's colours
 * come back.
 * @addr 1E5F:7A9A
 */
export function tavern_cmd_recruit_crew(): void {
    withBuffer(2 * FLEET_SHIPS, (free) => {
        const [sailors, gold]: readonly [u16, u32] = [sailors_in_fleet(), g.gold];
        const recruits = tavern_recruit_prompts(free) !== 0 ? tavern_recruit_crew_prompt(free) : 0;
        if (recruits === 0) {
            return;
        }
        crew_assign_screen(recruits);
        if (opt.pub_palette) { // as the Pub does it when the hero leaves
            pal_select_time_of_day();
            pal_fade_to_target();
        }
        for (let slot = 0; slot < FLEET_SHIPS; slot++) {
            const place = ship_slot_ptr(slot);
            if (!is_ship(place)) {
                continue;
            }
            const [before, now] = [s16(ship_ptr(place.ship).max_sailors - ds.rd16(free + 2 * slot)), s16(place.sailors)];
            if (before < now) {
                const supply = supply_ptr(slot);
                supply.morale = u8(ldiv(s32(imul16(supply.morale, before) + imul16(now - before, HEALTH_OF_RECRUITS)), now));
            }
        }
        g.day_flags |= RECRUITED;
        const now = sailors_in_fleet();
        if (now > sailors) {
            gameEvent?.({ kind: "sailorsHired", port: g.cur_port, sailors: u16(now - sailors), gold: s32(gold - g.gold) });
        } else if (now < sailors) { // he can do that, too
            gameEvent?.({ kind: "sailorsDismissed", sailors: u16(sailors - now) });
        }
    });
}

/** Dismiss Crew. @addr 1E5F:7B49 */
export function tavern_cmd_dismiss_crew(): void {
    const sailors = sailors_in_fleet();
    crew_assign_screen(0);
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const place = ship_slot_ptr(slot);
        if (is_ship(place) && place.sailors === 0) {
            supply_ptr(slot).morale = 0;
        }
    }
    const fewer = u16(sailors - sailors_in_fleet());
    if (fewer !== 0) {
        gameEvent?.({ kind: "sailorsDismissed", sailors: fewer });
    }
}
