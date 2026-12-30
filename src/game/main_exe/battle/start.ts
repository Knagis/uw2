// A battle from the moment when two fleets meet until the hero is at sea again (battle.md section 1). battle_start is called in three places: Navigation > Battle and Gossip (sea/meetings.ts), and when a
// fleet of the computer attacks (world/fleet_battle.ts). A game can go on from the menu of each turn of the hero's flagship (core/resume.ts): then the one of these three calls go_on_with_battle.
import { g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { BATTLE_SIDES, ID_NONE, NATION_NONE } from "../../gen/limits.ts";
import { Person } from "../../gen/types.ts";
import { pal_fade_to_black } from "../../kl/pal/fade.ts";
import { snd_play_music } from "../../kl/snd/music.ts";
import { timer_wait } from "../../kl/timer/timer.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { host } from "../../machine/host.ts";
import { hurry } from "../../machine/pace.ts";
import { type s16, u16, u8 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";
import { locals, type ResumePoint } from "../core/resume.ts";
import { fleet_ptr, person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { is_greeted } from "../port/building.ts";
import { commanders_nation } from "../port/controller.ts";
import { sea_enter } from "../sea/enter.ts";
import { fleet_list_nearby } from "../sea/nearby.ts";
import { sea_load_fleet_sprites } from "../sea/side_panels.ts";
import { sea_recalc_fleet_loads } from "../sea/supplies.ts";
import { snr_match_protagonist_route, snr_match_shared_route, snr_run_protagonist, snr_run_shared } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ARROW_POINTER, set_pointer } from "../ui/menu.ts";
import { ui_window_close } from "../ui/window.ts";
import { escort_beside } from "../world/escorts.ts";
import { FleetKind, kind_of } from "../world/fleets.ts";
import { battle_ai_ship_turn } from "./ai_turn.ts";
import { battle_fade_in_hook_shimmer, battle_load_hdat, battle_unhook_shimmer_fade_out, note_window } from "./box.ts";
import { battle_mate_withdrawal, battle_opening_dialog } from "./encounter.ts";
import { battle_end_sequence } from "./ending.ts";
import { battle_draw_all_ships, battle_draw_field, battle_draw_flagship_panel, battle_redraw_full } from "./map_view.ts";
import { battle_player_turn_menu } from "./player_turn.ts";
import { battle_setup_field } from "./setup.ts";
import { ATTACKER, battle_unit_active, DEFENDER, enemy_commander, HELPER, is_heros, Outcome } from "./units.ts";
import { wheel_position_hide } from "../sea/wheel_position.ts";

// ------------------------------------------------------------ who helps
/** A variable of the caller that a function can write to: C's `person_id_t *`. */
type PersonVar = [PersonId];

const NEAR = 2; // tiles
const HELPS_DEFENDER = 779, HELPS_ATTACKER = 780; // messages

/**
 * Other fleets near the hero join the battle: the first one that isn't a merchant and belongs to the nation of the defender helps him, and the first of the attacker's nation him; if both are of the same nation, the
 * second one. Of an allied nation nobody comes, and if the hero is a pirate nobody at all. The nation is that of the fleet's number, for the hero the one for which he has begun, also after Defect: option
 * `defector_helpers`. Option `livelier_seas`: the escort beside a merchant helps him, too, if it's a tile farther away. `helps_attacker`, `helps_defender`: ID_NONE = nobody does yet.
 * @addr 0FC4:108A
 */
export function battle_add_supporting_fleets(attacker: PersonId, defender: PersonId, helps_attacker: PersonVar, helps_defender: PersonVar): void {
    const count = fleet_list_nearby(NEAR);
    const [attackers, defenders] = [commanders_nation(attacker), commanders_nation(defender)];
    if ((g.hero.nation_flags & 0x0F) === NATION_NONE) {
        return;
    }
    const join = (side: PersonVar, commander: PersonId, message: u16): void => {
        side[0] = commander;
        note_window();
        const { given_name, family_name } = person_ptr(commander);
        text_print_message(message, given_name, family_name);
        ui_wait_key_caret();
        ui_window_close();
    };
    for (let i = 0; i < count; i++) {
        const commander = u8(g.list_result(u16(i)));
        if (commander === attacker || commander === defender || kind_of(person_ptr(commander).fleet) < FleetKind.convoy) {
            continue;
        }
        if (helps_defender[0] === ID_NONE && commanders_nation(commander) === defenders) {
            join(helps_defender, commander, HELPS_DEFENDER);
        } else if (helps_attacker[0] === ID_NONE && commanders_nation(commander) === attackers) {
            join(helps_attacker, commander, HELPS_ATTACKER);
        }
    }
    for (const [side, fighter, message] of [[helps_defender, defender, HELPS_DEFENDER], [helps_attacker, attacker, HELPS_ATTACKER]] as const) {
        const escort = escort_beside(person_ptr(fighter).fleet);
        if (escort !== undefined && side[0] === ID_NONE) {
            join(side, fleet_ptr(escort).admiral, message);
        }
    }
}

// ------------------------------------------------------------ before the first turn
const MUSIC = 16;
const BEFORE_BATTLE = 0xA1; // for the stories: instead of a port
const STORY_ENEMY = 60; // story variable: whom the hero fights against
const EVEN = 100; // g.duel_balance: both have as many points
const NOBODY = new Person(0);

/** One of the stories has cancelled the battle. */
const is_cancelled = (): boolean => g.battle_outcome === Outcome.cancelled;

/** Lets both stories tell what they have to about this enemy. Returns whether the shared one had anything. If one of them says so, there is no battle, see is_cancelled. */
function stories_before(): s16 {
    if (snr_match_protagonist_route(BEFORE_BATTLE, u8(g.snr_hero_vars(STORY_ENEMY))) !== 0 && snr_run_protagonist() === 0) {
        g.battle_outcome = Outcome.cancelled;
        return 0;
    }
    const shared = snr_match_shared_route(BEFORE_BATTLE, u8(g.snr_shared_vars(STORY_ENEMY)));
    if (shared !== 0 && snr_run_shared() === 0) {
        g.battle_outcome = Outcome.cancelled;
    }
    return shared;
}

/**
 * Everything before the first turn: the board and its picture, then the stories, what both commanders say, and captains who leave the hero. Returns the base of the experience after the battle; or -1 if it doesn't
 * come to one, and g.battle_outcome says why. @addr 0000:FA99
 */
export function battle_before_story_hooks(attacker: PersonId, defender: PersonId, helps_attacker: PersonId, helps_defender: PersonId): s16 {
    pal_fade_to_black();
    snd_play_music(MUSIC);
    set_pointer(ARROW_POINTER);
    const base = battle_setup_field(attacker, defender, helps_attacker, helps_defender);
    gameEvent?.({
        kind: "battleBegan", attacker, defender, helps_attacker, helps_defender,
        ships: [g.battle_sides(ATTACKER).ships, g.battle_sides(DEFENDER).ships, g.battle_sides(ATTACKER + HELPER).ships, g.battle_sides(DEFENDER + HELPER).ships],
    });
    battle_redraw_full();
    battle_draw_field();
    battle_fade_in_hook_shimmer();

    const shared = stories_before();
    if (is_cancelled() || (is_greeted() && battle_opening_dialog(shared) !== 0)) {
        return -1;
    }
    battle_mate_withdrawal();
    battle_draw_all_ships();
    g.duel_balance = EVEN;
    g.duel_last_opponent = NOBODY;
    return base;
}

// ------------------------------------------------------------ the turns
const NIGHT = 63; // g.time_tick: 21:00
const ROUNDS = 10; // in a turn
const AFTER_EACH_SHIP = 8; // timer units

/** How fast the game runs with the option `quick_battles` while the computer plays. */
const QUICK = 4;

/**
 * The turn of g.battle_cur_unit, if it still takes part, then that of the next one in its chain is next. Returns 0 when the battle is over. If there is no ship, because the side has none left for this round,
 * nothing happens. @addr 0000:FB58
 */
export function battle_fleet_ship_turn(): s16 {
    if (g.exit_code !== 0 || g.battle_outcome !== Outcome.none) {
        return 0;
    }
    const unit = g.battle_cur_unit;
    if (unit.p === 0) {
        return 1;
    }
    const side = g.battle_cur_side, is_player = is_heros(side) && side.flagship.p === unit.p;
    const turn = (): s16 => {
        const goes_on = battle_unit_active(unit) === 0 ? 1 : is_player ? battle_player_turn_menu() : battle_ai_ship_turn();
        g.battle_cur_side.cur = g.battle_cur_unit.next;
        battle_draw_flagship_panel();
        timer_wait(AFTER_EACH_SHIP);
        return goes_on;
    };
    return opt.quick_battles && !is_player ? hurry(QUICK, turn) : turn();
}

/** The other sides have their turns after g.battle_cur_side. False: there are none, the round is over. */
function next_side(): boolean {
    g.battle_cur_side = g.battle_cur_side.at(1);
    return g.battle_cur_side.p < g.battle_sides(BATTLE_SIDES).p;
}

/** All fleets begin with their flagships again. */
function begin_turn(): void {
    locals.battle_turns++;
    locals.battle_round = 0;
    g.battle_cur_side = g.battle_sides(0);
    do {
        g.battle_cur_side.cur = g.battle_cur_side.flagship;
    } while (next_side());
}

/** One ship of each side has its turn. False: the battle is over. `from`: the one of g.battle_cur_side has begun already. */
function round(from?: ResumePoint): boolean {
    if (!from) {
        g.battle_cur_side = g.battle_sides(0);
        g.battle_cur_unit = g.battle_cur_side.cur;
    }
    while (battle_fleet_ship_turn() !== 0) {
        if (!next_side()) {
            return true;
        }
        g.battle_cur_unit = g.battle_cur_side.cur;
    }
    return false;
}

/**
 * Turn after turn until the battle is over: each takes 20 minutes and has ten rounds, and in each round one ship of every fleet has its turn, the flagships first. At nine in the evening it's too dark.
 * `from`: go on from a snapshot, in the turn of the hero's flagship. @addr 0000:FBD8
 */
export function battle_turn_loop(from?: ResumePoint): void {
    while (from || g.time_tick < NIGHT) {
        if (!from) {
            begin_turn();
        }
        for (; locals.battle_round < ROUNDS; locals.battle_round++) {
            if (!round(from)) {
                return;
            }
            from = undefined;
        }
        g.time_tick = u8(g.time_tick + 1);
    }
    g.battle_outcome = Outcome.nightfall;
}

/** @addr 0000:FC3A */
export function battle_run(from?: ResumePoint): void {
    battle_turn_loop(from);
}

// ------------------------------------------------------------ the whole battle
/** @addr 0FC4:00BC */
export function battle_reload_sea_buffer(): void {
    sea_load_fleet_sprites(); // sea_enter does that too
}

/** The battle is over: what becomes of everybody, and the sea again, unless the game is over. */
function after_battle(): void {
    gameEvent?.({ kind: "battleEnded", attacker: g.battle_sides(ATTACKER).commander, defender: g.battle_sides(DEFENDER).commander, outcome: g.battle_outcome, turns: locals.battle_turns });
    battle_end_sequence(locals.battle_base, enemy_commander());
    battle_unhook_shimmer_fade_out();
    if (g.exit_code === 0) {
        battle_reload_sea_buffer();
        sea_recalc_fleet_loads();
        sea_enter();
    }
}

/**
 * A battle between the hero and another commander, from its first picture to the sea afterwards; one of both is the attacker. `helps_...`: who helps them, or ID_NONE; then it can be a fleet near them. If the hero has
 * lost, g.exit_code says that the game is over. @addr 0FC4:11A8
 */
export function battle_start(attacker: PersonId, defender: PersonId, helps_attacker: PersonId, helps_defender: PersonId): void {
    host.sailing(false); // for the page's Speed at sea, until the next step of the time at sea after it
    const opponent = attacker === g.hero_id ? defender : attacker;
    wheel_position_hide();
    g.set_snr_shared_vars(STORY_ENEMY, opponent);
    g.set_snr_hero_vars(STORY_ENEMY, opponent);
    battle_load_hdat();
    g.battle_outcome = Outcome.none;
    const helpers: readonly [PersonVar, PersonVar] = [[helps_attacker], [helps_defender]];
    battle_add_supporting_fleets(attacker, defender, ...helpers);
    locals.battle_turns = 0;
    locals.battle_base = battle_before_story_hooks(attacker, defender, helpers[0][0], helpers[1][0]);
    if (g.battle_outcome === Outcome.none) {
        battle_run();
    }
    after_battle();
}

/** Goes on with the battle of a snapshot, as if battle_start had been called: the hero's flagship has its turn. */
export function go_on_with_battle(): void {
    battle_run("battle");
    after_battle();
}
