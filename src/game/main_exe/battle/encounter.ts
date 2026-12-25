// What is said before a battle (battle.md section 3): the hero attacks, or he is attacked and the player can still flee or give up; and captains who don't want to fight for the hero leave.
import { g } from "../../gen/globals.ts";
import type { FleetId } from "../../gen/ids.ts";
import { CARGO_PLACES, FLEET_PIRATE_FIRST, FLEET_SHIPS, ID_NONE, NATION_NONE } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { idiv16, imul16, s16, s32, shr16, u16, u32, type u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { crew_say_first_mate_first } from "../core/crew.ts";
import { sailing_level } from "../core/mate_jobs.ts";
import { text_print_message } from "../core/messages.ts";
import { fleet_ptr, person_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { with_menu } from "../port/building.ts";
import { is_ship } from "../port/ships.ts";
import { Panel, snr_draw_window_face, snr_panel_close_top, snr_panel_open, snr_panels_close_all } from "../story/panels.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_popup_menu, ui_yes_no } from "../ui/menu.ts";
import { ui_window_close } from "../ui/window.ts";
import { is_merchant, nation_of, Order } from "../world/fleets.ts";
import { battle_talk_opponent } from "./ending.ts";
import { HexBit } from "./hexes.ts";
import { LOYAL, sailor_dismiss } from "./officers.ts";
import { ATTACKER, battle_hero_slot_index, DEFENDER, heros_side, Outcome, ships_of } from "./units.ts";

/** MESSAGE.DAT */
const Say = {
    i_leave: 787, // and the next three, by the captain's character
    your_days_are_numbered: 810, your_luck_has_run_out: 811, stop_your_ship: 812, pirate_laughs: 813, navy_is_surprised: 814, merchant_gives_up: 815, merchant_refuses: 816,
    pirate_wants_all: 817, you_are_arrested: 818, sworn_enemy: 819, big_trouble: 820, no_match_for_us: 821, escaped: 822, nowhere_to_run: 824,
    navy_takes_its_share: 825, pirate_takes_goods: 826, pirate_gives_gold: 827, pirate_leaves_gold: 828, pirate_takes_gold: 829,
} as const;

/** @addr 0000:F6FD */
export function battle_talk_window(pos: u8, person: Person): void {
    battle_talk_opponent(pos, person); // the original has this function twice
}

/** This person says a message in the upper panel, until the player has read it. */
function enemy_says(enemy: Person, message: u16, ...args: number[]): void {
    battle_talk_window(Panel.upper, enemy);
    text_print_message(message, ...args);
    ui_wait_key_caret();
}

/** The number of somebody's fleet. Whoever belongs to the pirates counts as their first one, whatever fleet he has. */
const fleet_for_talking = ({ fleet, nation_flags }: Person): FleetId => ((nation_flags & 0x0F) === NATION_NONE ? FLEET_PIRATE_FIRST : fleet);

/** One and a half times this strength. */
const half_as_much_again = (strength: u16): u16 => shr16(u16(3 * strength), 1);

// ------------------------------------------------------------ the hero attacks
/** What the enemy answers. Returns 1 if he gives up and the player agrees: a merchant who is much weaker. */
function answer(enemy: Person, fleet: FleetId): s16 {
    if (nation_of(fleet) !== NATION_NONE && is_merchant(fleet)) {
        if (half_as_much_again(g.battle_enemy_strength) < g.battle_player_strength) {
            battle_talk_window(Panel.upper, enemy);
            text_print_message(Say.merchant_gives_up);
            const agrees = ui_yes_no();
            if (agrees !== 0) {
                g.battle_outcome = Outcome.enemy_left;
            }
            return agrees;
        }
        enemy_says(enemy, Say.merchant_refuses);
    } else {
        enemy_says(enemy, nation_of(fleet) === NATION_NONE ? Say.pirate_laughs : Say.navy_is_surprised);
    }
    return 0;
}

/**
 * The hero says that he attacks, and the enemy answers. A merchant who is much weaker gives up, "whatever you want"; but the hero gets nothing from him. `story`: not 0 if the shared story knows this enemy.
 * Returns 1 if there is no battle.
 * @addr 0000:F712
 */
export function battle_encounter_player_attacks(story: s16): s16 {
    const enemy = person_ptr(g.battle_sides(DEFENDER).commander);
    const fleet = fleet_for_talking(enemy);
    battle_talk_window(Panel.lower, g.hero);
    if (nation_of(fleet) === NATION_NONE) {
        text_print_message(story === 0 ? Say.your_luck_has_run_out : Say.your_days_are_numbered, enemy.given_name, enemy.family_name);
    } else {
        text_print_message(Say.stop_your_ship);
    }
    ui_wait_key_caret();
    const ends = answer(enemy, fleet);
    snr_panels_close_all();
    return ends;
}

// ------------------------------------------------------------ the hero is attacked
const MENU = 54; // MENU.DAT: Fight, Flee, Surrender
const Choice = { flee: 1, surrender: 2 } as const;

/** Tries to get away: the better a sailor the hero is, and the more luck he has, the more often it works. */
function flee(): boolean {
    crew_say_first_mate_first();
    const escapes = g.hero.luck + sailing_level(g.hero_id) > rand_n(150);
    text_print_message(escapes ? Say.escaped : Say.nowhere_to_run);
    if (escapes) {
        g.battle_outcome = Outcome.hero_left;
    }
    ui_wait_key_caret();
    ui_window_close();
    return escapes;
}

/** Pirates take all gold but 5,000 from a hero who is rich. If he has less than 10,000 they leave it to him, and if he is poor they give him some. */
function pirates_count_gold(): void {
    const gold = s32(g.gold);
    if (gold < 1_000) {
        text_print_message(Say.pirate_gives_gold);
        g.gold = u32(gold + 1_000);
    } else if (gold < 10_000) {
        text_print_message(Say.pirate_leaves_gold);
    } else {
        text_print_message(Say.pirate_takes_gold);
        g.gold = 5_000;
    }
}

/** Of all goods that the hero has on board, so many thirds are left to him. */
function keep_goods(thirds: u16): void {
    for (let i = 0; i < FLEET_SHIPS; i++) {
        if (!is_ship(ship_slot_ptr(i))) {
            continue;
        }
        const supply = supply_ptr(i);
        for (let place = 0; place < CARGO_PLACES; place++) {
            const left = u16(idiv16(s16(imul16(supply.cargo_qty(place), thirds)), 3));
            supply.set_cargo_qty(place, left);
            if (left === 0) {
                supply.set_cargo_goods(place, ID_NONE);
            }
        }
    }
}

/**
 * The hero gives up. Pirates take all goods, and gold as in pirates_count_gold. A war fleet says that it takes two thirds of gold and goods, but takes a third; with option `surrender_share` it does what it says.
 */
function surrender(enemy: Person, is_pirate: boolean): void {
    let thirds_left: u16 = 0;
    if (is_pirate) {
        enemy_says(enemy, Say.pirate_takes_goods);
        battle_talk_window(Panel.upper, enemy);
        pirates_count_gold();
    } else {
        thirds_left = opt.surrender_share ? 1 : 2;
        battle_talk_window(Panel.upper, enemy);
        text_print_message(Say.navy_takes_its_share);
        g.gold = u32(ldiv(lmul(g.gold, thirds_left), 3));
    }
    ui_wait_key_caret();
    keep_goods(thirds_left);
    g.battle_outcome = Outcome.surrendered;
}

const nation_name = (nation: number): u16 => g.nation_names(u16(nation));

/** Somebody attacks the hero and says why. A mate says what he thinks of it, and the player chooses: Fight, Flee or Surrender. Returns 1 if there is no battle. @addr 0000:F7FB */
export function battle_encounter_enemy_attacks(): s16 {
    const enemy = person_ptr(g.battle_sides(ATTACKER).commander);
    const fleet = fleet_for_talking(enemy);
    const is_pirate = nation_of(fleet) === NATION_NONE;
    if (is_pirate) {
        enemy_says(enemy, Say.pirate_wants_all);
    } else if (fleet_ptr(fleet).mission === Order.lie_in_wait) {
        enemy_says(enemy, Say.you_are_arrested, g.hero.family_name, nation_name(nation_of(enemy.fleet)));
    } else {
        enemy_says(enemy, Say.sworn_enemy, nation_name(g.hero.nation_flags & 0x0F));
    }

    crew_say_first_mate_first();
    text_print_message(half_as_much_again(g.battle_player_strength) < g.battle_enemy_strength ? Say.big_trouble : Say.no_match_for_us);
    const choice = with_menu(MENU, (items) => ui_popup_menu(3, items, 0));
    ui_window_close();
    let ends = false;
    if (choice === Choice.flee) {
        ends = flee();
    } else if (choice === Choice.surrender) {
        surrender(enemy, is_pirate);
        ends = true;
    }
    snr_panels_close_all();
    return ends ? 1 : 0;
}

// ------------------------------------------------------------
/** What both say before the battle. `story`: not 0 if the shared story knows this enemy. Returns 1 if there is no battle; then g.battle_outcome says how it ended. @addr 0000:FA7B */
export function battle_opening_dialog(story: s16): s16 {
    return g.battle_sides(ATTACKER).commander === g.hero_id ? battle_encounter_player_attacks(story) : battle_encounter_enemy_attacks();
}

const MUCH_STRONGER = 20;
const CHARACTER_SHIFT = 6; // person_t.traits: how somebody talks is in the two upper bits

/**
 * If the enemy is much stronger, the hero's captains who aren't loyal enough say so and leave with their ships. The strength of both sides and the experience after the battle stay what they were with them.
 * @addr 0000:F63E
 */
export function battle_mate_withdrawal(): void {
    if (u16(g.battle_player_strength + MUCH_STRONGER) > g.battle_enemy_strength) {
        return;
    }
    const side = heros_side();
    let before = side.flagship;
    for (const unit of ships_of(side)) {
        const { captain } = unit;
        if (unit.p === side.flagship.p || captain.loyalty >= LOYAL) {
            before = unit;
            continue;
        }
        snr_panel_open(Panel.lower);
        snr_draw_window_face(captain);
        text_print_message(u16(Say.i_leave + (captain.traits >> CHARACTER_SHIFT)), captain.family_name);
        ui_wait_key_caret();
        snr_panel_close_top();
        sailor_dismiss(battle_hero_slot_index(unit));
        before.next = unit.next;
        g.set_battle_map(unit.pos, g.battle_map(unit.pos) & HexBit.picture);
    }
}
