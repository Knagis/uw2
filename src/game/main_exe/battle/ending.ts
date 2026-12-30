// How a battle ends (battle.md section 9): its last picture with the news, fame, what the hero gets or loses, what becomes of the fleets that were beaten, and the last word of the
// enemy's commander. g.battle_outcome says how it ended, see Outcome. After a defeat only the picture is shown; then the game is over (core/ending.ts).
import { G, g } from "../../gen/globals.ts";
import type { FleetId, PersonId } from "../../gen/ids.ts";
import { BATTLE_SIDES, FLEET_PIRATE_FIRST, FLEET_SHIPS, FLEETS, ID_NONE, NATION_NONE, PERSONS } from "../../gen/limits.ts";
import type { BattleSide, Person } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { snd_play_music, snd_set_music_repeat } from "../../kl/snd/music.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, mul16, type s16, u16, u8 } from "../../x86/int.ts";
import { crew_say_first_mate_first, Post } from "../core/crew.ts";
import { Ending } from "../core/ending.ts";
import { journal_add_entry, LogKind } from "../core/journal.ts";
import { text_print_message } from "../core/messages.ts";
import { locals } from "../core/resume.ts";
import { fame_ptr, fleet_ptr, person_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { is_greeted } from "../port/building.ts";
import { CATALINA, MOST_FAME } from "../port/collector.ts";
import { beaten_debtor_pays, owes_debt } from "../port/debts.ts";
import { hunts_after_battle, somebody_loses_fleet } from "../port/hunts.ts";
import { fleet_recalc_strength, is_ship, ship_remove } from "../port/ships.ts";
import { is_nobody_special, report_ship_lost } from "../sea/ships_lost.ts";
import { Panel, snr_draw_window_face, snr_panel_open, snr_panels_close_all } from "../story/panels.ts";
import { snr_dispatch_protagonist, snr_dispatch_shared } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { has_won } from "../world/better_ships.ts";
import { FleetFlag, is_merchant, nation_of, Order } from "../world/fleets.ts";
import { go_home } from "../world/orders.ts";
import { pirate_has_met_hero } from "../world/pirates_at_sea.ts";
import { battle_unhook_shimmer_fade_out } from "./box.ts";
import { battle_diplomatic_class, battle_friendship_update, Privateer } from "./friendship.ts";
import { merchants_given_up } from "./given_up.ts";
import { head_start } from "./head_start.ts";
import { captain_learns, LOYAL, sailor_dismiss } from "./officers.ts";
import { battle_victory_loot } from "./spoils.ts";
import { battle_hero_slot_index, is_good_outcome, is_heros, Outcome, ships_of } from "./units.ts";

// ------------------------------------------------------------ the last picture
/** GRAPH.DAT */
const Picture = { victory: 53, somebody_left: 54, nightfall: 55, defeat: 56 } as const;
const Music = { after_victory: 17, defeat: 20, victory: 21 } as const;
/** MESSAGE.DAT */
const Say = {
    nightfall: 563, hero_left: 564, enemy_left: 565, surrendered: 566, ship_missing: 791, pirate: 830, navy: 831, merchant: 832, victory: 833, defeat: 1017,
} as const;
/** The last words of somebody who has fled: so many messages further. */
const HE_HAS_FLED = 4;

/** @addr 0FC4:0816 */
export function battle_draw_ending_picture(picture: s16): void {
    pic_draw_graph_record(120, 32, picture);
}

/** A window below the picture, for a sentence. @addr 0FC4:082C */
export function battle_ending_window_small(): void {
    ui_window_open(10, 176, 30, 96, 0);
}

/** A larger one, for a longer text. @addr 0FC4:0863 */
export function battle_ending_window_large(): void {
    ui_window_open(7, 176, 38, 144, 0);
}

/** Writes a text into the window, and closes it when the player has read it. */
function tell(message: u16, ...args: number[]): void {
    text_print_message(message, ...args);
    ui_wait_key_caret();
    ui_window_close();
}

function show_news(picture: s16, message: u16): void {
    battle_draw_ending_picture(picture);
    battle_ending_window_small();
    tell(message);
}

/** "Jul", 5, 1522: as messages have the date. */
const today = (): readonly [month: u16, day: u16, year: u16] => [g.month_abbrev_ptrs(g.date.month), u16(g.date.day + 1), u16(g.date.year + 1501)];

/** Somebody has this panel of the two for talking, and says something. The caller writes the text. @addr 0FC4:084E */
export function battle_talk_opponent(pos: u8, person: Person): void {
    snr_panel_open(pos);
    snr_draw_window_face(person);
}

// ------------------------------------------------------------ what each ending means for the hero
const WON = 0, SUNSET = 1, FLED = 2; // LogKind.battle: how it ended
/** Piracy fame: the part that the hero gets in any case. */
const FAME_FOR_ALL = 200;

/** Piracy fame for a battle that the hero has won, or from which the enemy has fled: more for a strong commander, for a pirate, and for an enemy of the hero's country. */
function win_fame(enemy: Person, factor: u16): void {
    let times: u16;
    if ((g.hero.nation_flags & 0x0F) === NATION_NONE) {
        times = 3;
    } else {
        const how = battle_diplomatic_class();
        times = how === Privateer.unloved ? 2 : how === Privateer.blockade ? 3 : how === Privateer.enemy ? 4 : 1;
    }
    const level = enemy.battle_level;
    const won = u16(mul16(u16(mul16(uint_min(level, 30), uint_min(level, 15))), u16(factor * times)) + FAME_FOR_ALL);
    const fame = fame_ptr(g.hero_id);
    fame.piracy = uint_min(MOST_FAME, u16(fame.piracy + won));
}

function victory(enemy: Person): void {
    snd_play_music(Music.victory);
    snd_set_music_repeat(0);
    battle_draw_ending_picture(Picture.victory);
    battle_ending_window_large();
    tell(Say.victory, g.hero.given_name, g.hero.family_name, g.nation_adjectives(nation_of(enemy.fleet)), ...today());
    snd_play_music(Music.after_victory);
    win_fame(enemy, 3);
    battle_victory_loot();
}

/** While the flagship fled or gave up, captains who aren't loyal enough have sailed away with their ships. */
function lose_disloyal_captains(): void {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const captain = person_ptr(supply_ptr(slot).captain);
        if (is_ship(ship_slot_ptr(slot)) && captain.p !== g.hero.p && captain.loyalty < LOYAL) {
            crew_say_first_mate_first();
            tell(Say.ship_missing, captain.family_name);
            sailor_dismiss(slot);
        }
    }
}

/** The hero has left the battle or has given up. A fleet to which he has given up has done what it wanted, and sails home. Option `flee_head_start`: then nobody attacks him for a day. */
function escaped(enemy: Person): void {
    const fleet = fleet_ptr(enemy.fleet);
    const has_surrendered = g.battle_outcome === Outcome.surrendered;
    if (has_surrendered && (fleet.flags & FleetFlag.story) === 0 && fleet.mission !== Order.hunt_for_good) {
        go_home(fleet);
    }
    head_start.begins(enemy.fleet);
    has_won(enemy.fleet);
    journal_add_entry(LogKind.battle, enemy.fleet, FLED, 0, 0);
    show_news(Picture.somebody_left, has_surrendered ? Say.surrendered : Say.hero_left);
    lose_disloyal_captains();
}

function defeat(): void {
    snd_play_music(Music.defeat);
    battle_draw_ending_picture(Picture.defeat);
    battle_ending_window_large();
    tell(Say.defeat, ...today(), g.hero.given_name, g.hero.family_name, g.hero_id === CATALINA ? G.str_her : G.str_his);
    battle_unhook_shimmer_fade_out();
    g.exit_code = Ending.defeated;
}

/** A merchant who has given up before the first turn, "whatever you want". He keeps everything, and can be attacked again at once. */
const has_given_up = (): boolean => g.battle_outcome === Outcome.enemy_left && locals.battle_base === -1;

/**
 * The last picture of the battle and what it means: fame and spoils after a victory, captains who leave when the hero has fled, the end of the game after a defeat. `opponent`: who
 * commanded the enemy's fleet. A battle that a story has cancelled has no picture. Option `merchant_gives_up_fame`: a merchant who gives up without a battle brings fame only once a month. @addr 0FC4:0885
 */
export function battle_show_ending(opponent: PersonId): void {
    const enemy = person_ptr(opponent);
    switch (g.battle_outcome) {
        case Outcome.victory:
        case Outcome.duel_won:
        case Outcome.none: // never happens
            journal_add_entry(LogKind.battle, enemy.fleet, WON, 0, 0);
            victory(enemy);
            break;
        case Outcome.enemy_left:
            journal_add_entry(LogKind.battle, enemy.fleet, WON, 0, 0);
            show_news(Picture.somebody_left, Say.enemy_left);
            if (!opt.merchant_gives_up_fame || !has_given_up() || merchants_given_up.gives_up(enemy.fleet)) {
                win_fame(enemy, 1);
            }
            break;
        case Outcome.nightfall:
            journal_add_entry(LogKind.battle, enemy.fleet, SUNSET, 0, 0);
            show_news(Picture.nightfall, Say.nightfall);
            break;
        case Outcome.hero_left:
        case Outcome.surrendered:
            escaped(enemy);
            break;
        case Outcome.defeat:
        case Outcome.duel_lost:
            defeat();
            break;
        default: // cancelled
    }
}

// ------------------------------------------------------------ afterwards
const EXISTS = 0x20; // person_t.nation_flags
const PORTS_TO_WAIT_IN = 42; // from port 0 on

/**
 * This commander has no fleet any more. He can be met in a port now; if he has a face put together from parts, he doesn't exist any more, and somebody else can take his place. The
 * fleet gets another commander and other ships some day. @addr 0FC4:00C2
 */
export function fleet_captain_loses_fleet(commander: PersonId): void {
    const person = person_ptr(commander);
    const fleet = fleet_ptr(person.fleet);
    gameEvent?.({ kind: "commanderBeaten", commander, fleet: person.fleet });
    fleet.power = 0;
    fleet.flags &= ~FleetFlag.active & 0xFF;
    fleet.admiral = ID_NONE;
    person.post = Post.none;
    person.fleet = ID_NONE;
    person.port = u8(rand_n(PORTS_TO_WAIT_IN));
    if (is_nobody_special(commander)) {
        person.nation_flags &= ~EXISTS & 0xFF;
    }
    for (let i = 0; i < FLEET_SHIPS; i++) {
        fleet.ships(i).status = 0;
    }
}

/**
 * Has this fleet lost its commander: its flagship has sunk or has no crew, or he is gone himself? After a duel that the hero has won, all of them count as beaten, also those who helped
 * him or the enemy; with option `duel_beats_all` only `opponent`, with whom he has fought.
 */
function is_beaten({ flagship, commander }: BattleSide, opponent: PersonId): boolean {
    const { slot, captain } = flagship;
    const lost_duel = g.battle_outcome === Outcome.duel_won && (!opt.duel_beats_all || commander === opponent);
    return lost_duel || !is_ship(slot) || (captain.nation_flags & EXISTS) === 0 || slot.sailors === 0 || slot.durability === 0;
}

/** The shots that are left go back to the supplies of the hero's ships. */
function put_shots_back(): void {
    for (let i = 0; i < BATTLE_SIDES; i++) {
        const side = g.battle_sides(i);
        if (is_heros(side)) {
            for (const unit of ships_of(side)) {
                supply_ptr(battle_hero_slot_index(unit)).shot = unit.shots;
            }
            return;
        }
    }
}

/** The hero's ships that have sunk are gone. After a good end the captains of the others get experience: each a fifth of `base`. */
function count_ships(base: s16): void {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const { captain } = supply_ptr(slot);
        if (captain >= PERSONS.count) {
            continue;
        }
        if (!is_ship(ship_slot_ptr(slot))) {
            report_ship_lost(slot, "sunk", false);
            ship_remove(slot);
        } else if (is_good_outcome()) {
            captain_learns(person_ptr(captain), u16(idiv16(base, 5)));
        }
    }
}

const AFTER_BATTLE = 0xA2; // for the stories: instead of a port
const STORY_ENEMY = 60; // story variable: whom the hero fights against, set by battle_start

/** The last part of Catalina's story ends the game after a battle whose enemy has lost his fleet, once she has fought against one of the pirates, whom it counts with this flag. */
const FINALE = { section: 7, part: 7, has_met_pirate: 0x04 } as const;

/** Option `catalina_ending_pirates`: before this battle she may have met the pirates, but only a battle against one of them ends her story. */
function forget_pirates_met(fleet: FleetId): void {
    const is_finale = g.hero_id === CATALINA && g.snr_hero.section === FINALE.section && g.snr_hero.subsection === FINALE.part;
    if (is_finale && (fleet <= FLEET_PIRATE_FIRST || fleet >= FLEETS.count)) {
        g.set_snr_hero_flags(0, u8(g.snr_hero_flags(0) & ~FINALE.has_met_pirate));
    }
}

/** The enemy's commander says something, and the hero sails on. */
function last_words(opponent: PersonId, fleet: FleetId): void {
    battle_talk_opponent(Panel.upper, person_ptr(opponent));
    const words = nation_of(fleet) === NATION_NONE ? Say.pirate : is_merchant(fleet) ? Say.merchant : Say.navy;
    text_print_message(g.battle_outcome === Outcome.enemy_left ? words + HE_HAS_FLED : words);
    ui_wait_key_caret();
    snr_panels_close_all();
}

/**
 * Everything that happens after a battle, until the hero is at sea again. `exp_base`: the durability of all the enemy's ships at the beginning, from battle_setup_field; -1 if there
 * was no battle. `opponent`: who commands the fleet that the hero has fought against. After a defeat it ends with the picture, and g.exit_code says that the game is over. Option
 * `guild_jobs`: a debtor who has lost his fleet pays, and the Guild will hear of the pirate whom it wants. Option `royal_missions`: the same for the ruler's captain.
 * @addr 0FC4:0E00
 */
export function battle_end_sequence(exp_base: s16, opponent: PersonId): void {
    put_shots_back();
    if (g.battle_outcome !== Outcome.defeat && g.battle_outcome !== Outcome.duel_lost) {
        count_ships(exp_base);
    }
    battle_show_ending(opponent);
    if (g.exit_code !== 0) {
        return;
    }
    battle_friendship_update();
    const { fleet } = person_ptr(opponent); // before he loses it
    const beaten: PersonId[] = [];
    for (let i = 0; i < BATTLE_SIDES; i++) {
        const side = g.battle_sides(i);
        g.battle_cur_unit = side.flagship;
        if (side.flagship.p === 0) {
            continue;
        }
        fleet_recalc_strength(side.fleet);
        if (!is_heros(side) && is_beaten(side, opponent)) {
            const { admiral } = side.fleet;
            beaten.push(admiral);
            somebody_loses_fleet(admiral, true);
            fleet_captain_loses_fleet(admiral);
        }
    }

    snr_dispatch_shared(AFTER_BATTLE, u8(g.snr_shared_vars(STORY_ENEMY)));
    if (opt.catalina_ending_pirates) {
        forget_pirates_met(fleet);
    }
    snr_dispatch_protagonist(AFTER_BATTLE, u8(g.snr_hero_vars(STORY_ENEMY)));
    const has_won: readonly u8[] = [Outcome.enemy_left, Outcome.victory, Outcome.duel_won];
    if (is_greeted() && has_won.includes(g.battle_outcome)) {
        last_words(opponent, fleet);
    }
    pirate_has_met_hero(fleet);
    const debtor = beaten.find(owes_debt);
    if (debtor !== undefined) {
        beaten_debtor_pays(debtor);
    }
    hunts_after_battle(beaten);
}
