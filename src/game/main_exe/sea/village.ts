// A party in a village (sea.md section 10): it looks for something to discover, makes friends, or takes the food of the people there.
import { G, g } from "../../gen/globals.ts";
import { FLEET_SHIPS, ID_NONE } from "../../gen/limits.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { pal_fade_to_target } from "../../kl/pal/fade.ts";
import { snd_sfx_note, snd_sfx_set_voice } from "../../kl/snd/effects.ts";
import { mem_fill } from "../../kl/str.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, mul16, s16, shr16, u16, u8 } from "../../x86/int.ts";
import { crew_say_first_mate_first, first_mate_says } from "../core/crew.ts";
import { menu_load, text_print_message } from "../core/messages.ts";
import { discovery_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { CARGO_ROWS, CargoRows, Kind as Cargo, ship_redistribute_leftover_2, with_cargo_rows } from "../port/cargo_dialog.ts";
import { fleet_draw_crew_list } from "../port/crew_table.ts";
import { discovery_show_card } from "../port/discovery_card.ts";
import { first_mate_asks } from "../port/questions.ts";
import { is_ship } from "../port/ships.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_menu } from "../ui/menu.ts";
import { ui_window_close } from "../ui/window.ts";
import { nav_mark_charted_nodes } from "./chart.ts";
import { CrewLoss, sea_fleet_lose_crew_pct } from "./crew_loss.ts";
import { show_event_picture } from "./notes.ts";
import { SeaState } from "./sea_state.ts";
import { sea_draw_side_panel } from "./side_panels.ts";

const Message = {
    cast_off: 417, no_food: 428, nothing_found: 429, attacked: 430, found: 431, found_before: 432,
    feast: 433, friends_now: 434, no_feast: 435, plunder: 436, plundered: 437, fought_back: 438, found_ruins: 1404,
} as const;

/** discovery_t.flags */
const KIND = 7, FOUND = 0x20;
const Kind = { artifact: 0, monument: 1, animal: 2, ruins: 4, monster: 5 } as const;

const FEAST = 20; // tenths of a barrel
const FRIENDLIER = 5;
const LEAST_CHARM = 50;

/** "Shall we cast off?" YES: the anchor is lifted. Returns true if the party stays. @addr 2DFF:6694 */
export function shore_cast_off(): boolean {
    const leaves = first_mate_asks(Message.cast_off);
    if (leaves) {
        g.sea_state = u8(g.sea_state & ~SeaState.anchored);
    }
    return !leaves;
}

/** Does any ship have food? @addr 2DFF:6EAF */
export function shore_fleet_has_food(): boolean {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (is_ship(ship_slot_ptr(slot)) && supply_ptr(slot).food !== 0) {
            return true;
        }
    }
    return false;
}

/** How much of every crew is lost in a fight ashore, in percent: at most half; none if the hero is a good swordsman with experience in battle. */
function lost_in_fight(): s16 {
    const { swordplay, battle_level } = g.hero;
    const half = shr16(swordplay, 1);
    const defence = uint_min(u16(idiv16(s16(mul16(half, battle_level)), 25) + half), 100);
    return s16((100 - defence) >> 1);
}

const CHEST = 64; // in GRAPH.DAT

/** Tells the player what was found, with a sound, and for an artifact with the picture of a chest. The window stays open. */
function announce(kind: u8): void {
    if (kind === Kind.artifact) {
        show_event_picture(CHEST);
    }
    if (kind !== Kind.monument) {
        snd_sfx_set_voice(g.fmvoice_discovery);
        snd_sfx_note(60);
    }
    crew_say_first_mate_first();
    if (kind === Kind.ruins) {
        text_print_message(Message.found_ruins);
        return;
    }
    const article = kind === Kind.monument ? G.str_monument_a : kind === Kind.artifact ? G.str_artifact_a : kind === Kind.animal ? G.str_animal_an : G.str_discovery_a;
    text_print_message(Message.found, article, g.discovery_type_names(kind));
}

/**
 * Search: the party finds what there is if the hero's luck, his intuition and the friendliness of the people are together more than the value of the discovery. A monster
 * costs sailors; after everything else some want to stay here, one time in 16. Only the low byte of the friendliness counts: after 52 feasts it begins at 0 again. Option
 * `search_shows_found`: a discovery that was found before is shown again.
 * @addr 2DFF:6FCD
 */
export function shore_village_search(): void {
    const place = discovery_ptr(g.shown_discovery);
    if (!shore_fleet_has_food()) {
        first_mate_says(Message.no_food);
        return;
    }
    if (place.flags & FOUND) {
        if (opt.search_shows_found) {
            discovery_show_card();
        } else {
            first_mate_says(Message.found_before);
        }
        return;
    }
    const { luck, intuition } = g.hero;
    if (u8(idiv16(3 * luck, 20) + idiv16(7 * intuition, 20) + g.village_friendliness) <= place.value) {
        first_mate_says(Message.nothing_found);
        return;
    }
    const kind = u8(place.flags & KIND);
    if (kind === Kind.monster) {
        crew_say_first_mate_first();
        text_print_message(Message.attacked, g.discovery_type_names(kind));
        sea_fleet_lose_crew_pct(lost_in_fight(), CrewLoss.how_many);
    } else {
        announce(kind);
        if (rand_n(16) === 7) {
            sea_fleet_lose_crew_pct(lost_in_fight(), CrewLoss.want_to_stay);
        }
    }
    place.flags |= FOUND;
    gameEvent?.({ kind: "discoveryFound", discovery: g.shown_discovery });
    ui_wait_key_caret();
    ui_window_close();
    discovery_show_card();
}

/** Takes two barrels of food from the first ship that has them. False: none has. */
function take_food_for_feast(): boolean {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const supply = supply_ptr(slot);
        if (is_ship(ship_slot_ptr(slot)) && s16(supply.food) >= FEAST) {
            supply.food = u16(supply.food - FEAST);
            return true;
        }
    }
    return false;
}

/** Entertain: after a feast the people are friendlier, until the party leaves the village. @addr 2DFF:71A4 */
export function shore_village_entertain(): void {
    if (!first_mate_asks(Message.feast)) {
        return;
    }
    if (!take_food_for_feast()) {
        first_mate_says(Message.no_feast);
        return;
    }
    sea_draw_side_panel();
    g.village_friendliness = u16(g.village_friendliness + FRIENDLIER);
    gameEvent?.({ kind: "villageEntertained", village: g.shown_discovery, friendliness: g.village_friendliness });
    first_mate_says(Message.friends_now, g.village_friendliness);
}

/** The player shares out so many barrels of food among his ships, or leaves them here. @addr 2DFF:7241 */
export function shore_add_food(barrels: u16): void {
    with_cargo_rows((amounts, kinds) => {
        mem_fill(CARGO_ROWS, ID_NONE, kinds);
        new CargoRows(kinds, amounts).set(0, Cargo.food, barrels);
        fleet_draw_crew_list();
        ship_redistribute_leftover_2(amounts, 1, kinds);
    });
}

/**
 * Plunder: 20 to 60 barrels of food. One time in four the people fight back. It costs luck, and charm: 2 points of each, but charm of 50 stays and 51 becomes 50. Less than 50
 * also loses 2, and 0 and 1 become 254 and 255: option `shore_plunder_charm`. @addr 2DFF:7276
 */
export function shore_village_plunder(): void {
    if (!first_mate_asks(Message.plunder)) {
        return;
    }
    const barrels = u16((rand_n(5) + 2) * 10);
    crew_say_first_mate_first();
    text_print_message(Message.plundered, barrels, G.str_plunder_barrels);
    const fought_back = rand_n(4) === 0;
    if (fought_back) {
        text_print_message(Message.fought_back);
        sea_fleet_lose_crew_pct(lost_in_fight(), CrewLoss.how_many);
    }
    ui_wait_key_caret();
    ui_window_close();
    const { hero } = g;
    if (!opt.shore_plunder_charm || hero.charm > LEAST_CHARM) {
        hero.charm = u8(hero.charm - uint_min(2, u16(hero.charm - LEAST_CHARM)));
    }
    hero.luck = u8(hero.luck - uint_min(2, hero.luck));
    g.village_friendliness = 0;
    gameEvent?.({ kind: "villagePlundered", village: g.shown_discovery, barrels, fought_back });
    shore_add_food(barrels);
    sea_draw_side_panel();
}

const VILLAGE_MENU = 35; // MENU.DAT
const Item = { search: 0, entertain: 1, plunder: 2, sail: 3, wait: 4 } as const, ITEMS = 5;

/** The menu in a village, until the party leaves or waits here. What the people think of it is forgotten each time. @addr 2DFF:73DD */
export function land_village(): void {
    nav_mark_charted_nodes();
    g.village_friendliness = 0;
    withBuffer(2 * ITEMS + 0x100, (items) => {
        menu_load(VILLAGE_MENU, items, u16(items + 2 * ITEMS));
        g.sea_state = u8(g.sea_state & ~SeaState.ashore);
        let stays = true;
        while (stays) {
            switch (ui_menu(64, 240, ITEMS, items, 0)) {
                case Item.search:
                    shore_village_search();
                    break;
                case Item.entertain:
                    shore_village_entertain();
                    break;
                case Item.plunder:
                    shore_village_plunder();
                    break;
                case Item.sail:
                    stays = shore_cast_off();
                    break;
                case Item.wait:
                    g.sea_state = u8(g.sea_state & ~SeaState.to_destination | SeaState.anchored | SeaState.ashore);
                    stays = false;
                    break;
            }
        }
    });
    pal_fade_to_target();
}
