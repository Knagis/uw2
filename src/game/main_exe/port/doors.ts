// Doors in a town: opening hours, and the visit to a building (port.md section 2.2).
import { g } from "../../gen/globals.ts";
import type { NationId } from "../../gen/ids.ts";
import { ID_NONE, NATION_NONE } from "../../gen/limits.ts";
import type { Fame } from "../../gen/types.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n } from "../../kl/math.ts";
import { snd_play_music } from "../../kl/snd/music.ts";
import { call_handler } from "../../machine/far_call.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { mul16, s16, s32, u16, u32, u8, udiv16 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { first_mate_says } from "../core/crew.ts";
import { text_print_message } from "../core/messages.ts";
import { fame_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { STORY_HERE } from "../story/script.ts";
import { snr_match_protagonist_route, snr_match_shared_route, snr_run_protagonist, snr_run_shared } from "../story/stories.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ARROW_POINTER, set_pointer } from "../ui/menu.ts";
import { dialog_vendor_say, ui_person_say } from "../ui/talk.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { building_context, building_draw_screen } from "./building.ts";
import { CONTROLLER } from "./controller.ts";
import { Job, job } from "./job.ts";
import { is_waited_for, tell_of_own_job } from "./job_talks.ts";
import { job_terms } from "./job_terms.ts";
import { port_play_music } from "./music.ts";
import { guild_helps_with_errand, is_errand_waited_for } from "./royal_errands.ts";
import { royal } from "./royal_terms.ts";
import { Building, town_building_at_player } from "./town.ts";
import { town_redraw } from "./town_draw.ts";

const CLOSED = 765; // message: "It's closed..."
const CAREFUL = 838; // "Commodore, be careful. This is a %s port."

const PUB_MUSIC = 0x13, PALACE_MUSIC = 0x12;

/** Friendship from which on a nation lets the hero into its buildings, and how much it grows when he has paid for his crimes. */
const TOLERATED = 80, PUNISHED = 20;

/** Is it open at this time of the day, in steps of 20 minutes? */
export function is_open(building: s16, tick: u8): boolean {
    const between = (from: number, to: number): boolean => from <= tick && tick < to;
    switch (building) {
        case Building.market:
        case Building.shipyard:
        case Building.palace:
        case Building.guild:
        case Building.bank:
            return between(12, 60); // 4:00 to 20:00
        case Building.pub:
            return !between(12, 24); // not from 4:00 to 8:00
        case Building.item_shop:
            return between(24, 60) || between(6, 9); // 8:00 to 20:00, and secretly from 2:00 to 3:00
        case Building.church:
            return tick >= 12;
        case Building.fortune:
            return tick >= 48; // from 16:00, not a table size
        default: // Harbor, Lodge, residence
            return true;
    }
}

/** "It's closed...", until the player presses a key. @addr 0FC4:B5C3 */
export function town_building_closed(): void {
    mouse_hide();
    ui_window_open(28, 48, 20, 48, 0);
    text_print_message(CLOSED);
    ui_wait_key_caret();
    ui_window_close();
    mouse_show();
}

/**
 * Men of the nation that owns the port want to seize the hero at a door. A good swordsman gets away. Else they take three quarters of his
 * gold, and after that the nation likes him a little better. Either way he doesn't get in.
 * @addr 0FC4:B5F7
 */
export function town_entry_refused(nation: NationId, fame: Fame): void {
    first_mate_says(839);
    dialog_vendor_say(840, g.hero.family_name);
    ui_wait_key_caret();
    const { swordplay, battle_level } = person_ptr(g.hero_id);
    const skill = u16(swordplay + udiv16(mul16(battle_level, swordplay), 100));
    ui_person_say(g.hero_id);
    const escaped = rand_n(150) <= skill;
    let lost: s32 = 0;
    if (escaped) {
        text_print_message(842);
        ui_wait_key_caret();
        ui_window_close();
        first_mate_says(843);
    } else {
        text_print_message(841);
        ui_wait_key_caret();
        dialog_vendor_say(845);
        ui_wait_key_caret();
        lost = ldiv(lmul(g.gold, 3), 4);
        g.gold = u32(g.gold - lost);
        fame.set_nation_fame(nation, u8(fame.nation_fame(nation) + PUNISHED)); // it was below TOLERATED
        ui_window_close();
    }
    gameEvent?.({ kind: "chasedAtDoor", port: g.cur_port, nation, escaped, gold: lost });
}

/** Is the hero on a job or a mission, and does somebody behind this door want to hear about it? */
function is_job_heard_here(building: u8): boolean {
    const terms = job_terms.now, has_script = snr_match_shared_route(g.cur_port, building) !== 0;
    return terms ? is_waited_for(terms, building) : is_errand_waited_for(building) || (has_script && job.chapter !== 0);
}

/** The shared story: jobs and missions. A job or a mission of the port's own (job_talks.ts, royal_errands.ts) takes its place. False: the hero leaves again. */
function tell_shared_story(building: u8): boolean {
    const terms = job_terms.now, has_script = snr_match_shared_route(g.cur_port, building) !== 0;
    if (terms) {
        if (is_waited_for(terms, building)) {
            tell_of_own_job(terms);
        }
    } else if (is_errand_waited_for(building)) {
        guild_helps_with_errand();
    } else if (has_script && !(building === Building.market && royal.mission?.kind === Job.royal_trade)) { // for the ruler's goods the script closes the Market of the capital; not for those of `royal_missions`
        return snr_run_shared() !== 0;
    }
    return true;
}

/** The hero's own story. False: he leaves again. */
const tell_own_story = (building: u8): boolean => snr_match_protagonist_route(g.cur_port, building) === 0 || snr_run_protagonist() !== 0;

/** Where the hero's own story stands: its part, and its flags. */
function own_story_place(): string {
    const { section, subsection } = g.snr_hero;
    return [section, subsection, ...[0, 1, 2, 3].map((i: u16) => g.snr_hero_flags(i))].join();
}

/**
 * The shared story and the hero's own may have something to tell here. False: that was all, and the hero leaves again. If the shared one has told something important, his own has to wait. Option
 * `own_story_first`: his own goes first, and if it has gone on, the job has to wait. If it only says what it always says here, the job is told, too: else it could never end in this building.
 */
function tell_stories(building: u8): boolean {
    let own_lets_in: boolean | undefined;
    if (opt.own_story_first && is_job_heard_here(building)) {
        const before = own_story_place();
        own_lets_in = tell_own_story(building);
        if (own_story_place() !== before) {
            return own_lets_in;
        }
    }
    const goes_in = tell_shared_story(building);
    if (g.snr_shared_vars(STORY_HERE) !== 0) {
        return goes_in;
    }
    return (own_lets_in ?? tell_own_story(building)) && goes_in;
}

/** Buildings that let everybody in, even an enemy of the nation. */
const FOR_EVERYBODY: readonly s16[] = [Building.palace, Building.residence, Building.harbor, Building.church];

/**
 * In a port of a nation that can't stand the hero, the first mate warns him; sometimes men are waiting for him, and then he doesn't get in.
 * Returns whether he does.
 */
function gets_in(building: s16): boolean {
    const fame = fame_ptr(g.hero_id);
    const nation = port_ptr(g.cur_port).flags & CONTROLLER;
    if (FOR_EVERYBODY.includes(building) || nation === NATION_NONE || fame.nation_fame(nation) >= TOLERATED) {
        return true;
    }
    if (rand_n(3) === 0 && rand_n(100) > fame.nation_fame(nation) + 20) {
        town_entry_refused(nation, fame);
        return false;
    }
    first_mate_says(CAREFUL, g.nation_adjectives(nation));
    return true;
}

/** What happens inside, from the door to the door. Returns whether the hero is in the street again afterwards; else he has set sail. */
function visit(building: s16): boolean {
    building_draw_screen(building);
    if (building === Building.pub) {
        snd_play_music(PUB_MUSIC);
    } else if (building === Building.palace) {
        snd_play_music(PALACE_MUSIC);
    }
    g.town_player_y = s16(g.town_player_y + 1); // where he will come out
    mouse_hide();
    const goes_in = tell_stories(u8(building));
    mouse_show();
    mouse_hide();
    if (!goes_in && building !== Building.lodge) {
        return true;
    }
    if (gets_in(building)) {
        gameEvent?.({ kind: "buildingEntered", port: g.cur_port, building });
        call_handler(g.building_handlers(u16(building)));
    }
    return g.cur_port !== ID_NONE;
}

/**
 * If the hero stands on a door: is it open, and then everything that happens inside. Returns how many steps of 20 minutes it took; 0 if
 * there is no door or it's closed. If he has set sail, g.cur_port is ID_NONE afterwards, and the town isn't drawn again.
 * @addr 0FC4:B6F0
 */
export function town_enter_building(): u8 {
    const building = town_building_at_player();
    if (building === -1) {
        return 0;
    }
    set_pointer(ARROW_POINTER);
    if (!is_open(building, g.time_tick)) {
        town_building_closed();
        return 0;
    }
    const ticks = u8(rand_n(3) + 2);
    if (gfxContext.during(building_context(building), () => visit(building))) {
        port_play_music();
        town_redraw();
    }
    mouse_show();
    return ticks;
}
