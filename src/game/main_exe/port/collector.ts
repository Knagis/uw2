// A collector in a Residence (port.md section 6): he buys what the hero has discovered, if they have a contract, and tells rumours about villages.
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId, HeroId } from "../../gen/ids.ts";
import { DISCOVERIES, DISCOVERIES_RANDOM } from "../../gen/limits.ts";
import type { Discovery } from "../../gen/types.ts";
import { int_abs, rand_n, uint_min } from "../../kl/math.ts";
import { call_handler } from "../../machine/far_call.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, irem16, s16, s32, shl16, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";
import { lmul } from "../../x86/longmath.ts";
import { COLONY_RECORD_SIZE, file_close_colony, file_open_colony, file_read_colony } from "../core/colony.ts";
import { Ended } from "../core/job_journal.ts";
import { fill_list } from "../core/lists.ts";
import { discovery_ptr, fame_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, ui_talk_message } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { building_restore_screen, is_greeted, port_building_menu, with_menu } from "./building.ts";
import { receive_gold } from "./gold.ts";
import { halve_fame, sells_what_ruler_wants, still_signs } from "./halved_fame.ts";
import { Job } from "./job.ts";
import { end_job } from "./job_steps.ts";
import { has_contract, pays_parts, person_appears, person_says, sign_contract } from "./residence.ts";
import { tells_of_wanted_discovery } from "./royal_discovery.ts";
import { royal } from "./royal_terms.ts";

const MENU = 24, DIRECTIONS_MENU = 48; // in MENU.DAT
/** Bits of g.menu_disabled_mask. */
const GREY = { contract: 1, discovery_and_rumor: 6 } as const;
export const CATALINA: HeroId = 1;

/** discovery_t.flags: it isn't in this game, its village has been seen from the sea, it has been found, it has been sold. */
export const MISSING = 0x80, SIGHTED = 0x40, FOUND = 0x20, SOLD = 0x10;

export const MOST_FAME = 50_000;

/** Contract: the hero sells his discoveries to this collector from now on, and to nobody else. Option `halved_fame`: see still_signs. @addr 2DFF:000C */
export function collector_cmd_contract(): void {
    g.text_paging = 1; // the text is too long for the window
    ui_talk_message(481);
    g.text_paging = 0;
    if (ui_yes_no() !== 0 && still_signs(g.residence_noble)) {
        sign_contract(g.residence_noble);
        person_says(483);
    } else {
        person_says(482);
    }
}

// ------------------------------------------------------------ Discovery
/** 1 if the name of this discovery is written without "the". @addr 1E5F:5DF0 */
export function text_discovery_no_article(discovery: s16): s16 {
    for (let i = 0; i < 19; i++) {
        if (g.discoveries_no_article(i) === u16(discovery)) {
            return 1;
        }
    }
    return 0;
}

const BEST = 100; // discovery_t.value

/** The collector pays. Its value counts for 250 gold a point, or 1000 for the best ones; less if he is stingy. */
function price_of({ value }: Discovery): s32 {
    return lmul(lmul(pays_parts() * (value === BEST ? 4 : 1), value), 50);
}

/** The adventure fame for it. */
export const fame_for_discovery = ({ value }: Discovery): u16 => u16((value === BEST ? 15 : 8) * value);

/** What the collector says about a discovery, the more excited the higher its value: "Great, you discovered the Sphinx!" */
function praise(discovery: DiscoveryId, degree: u8): void {
    withBuffer(COLONY_RECORD_SIZE, (record) => { // begins with the name
        file_open_colony();
        file_read_colony(discovery, record);
        file_close_colony();
        const without = text_discovery_no_article(discovery) !== 0;
        const article = degree === 0 ? (without ? G.str_no_article_start : G.str_article_start) : without ? G.str_no_article : G.str_article;
        person_says(u16(486 + degree), article, record);
    });
}

/**
 * Discovery: the hero sells one of those that he hasn't told anybody about. He gets gold and adventure fame. Option `royal_missions`: if it's the one that his ruler has asked him for, a mate warns him; it
 * brings no fame, and the mission is over as if he had given it up.
 * @addr 2DFF:006A
 */
export function collector_cmd_discovery(): void {
    const news: s16[] = [];
    for (let i = 0; i < DISCOVERIES.count; i++) {
        if ((discovery_ptr(i).flags & (MISSING | FOUND | SOLD)) === FOUND) {
            news.push(i);
        }
    }
    const count = fill_list(news);
    if (count === 0) {
        person_says(484);
        person_says(1078);
        return;
    }
    ui_talk_message(485);
    const chosen = choose_from_list(List.discovery, count);
    if (chosen === undefined) {
        return;
    }
    const id = u8(chosen), is_wanted = royal.mission?.kind === Job.discoveries && royal.mission.about === id;
    if (is_wanted && !sells_what_ruler_wants()) {
        return;
    }
    const discovery = discovery_ptr(id);
    const { value } = discovery;
    const gold = price_of(discovery);
    const degree = u8(udiv16(value, 25));
    praise(id, degree);
    person_says(u16(1081 + degree), gold);
    receive_gold(gold);
    const fame = fame_ptr(g.hero_id);
    const points = is_wanted ? 0 : uint_min(u16(MOST_FAME - fame.adventure), fame_for_discovery(discovery));
    fame.adventure = u16(fame.adventure + points);
    discovery.flags = u8(discovery.flags | SOLD);
    gameEvent?.({ kind: "discoverySold", port: g.cur_port, discovery: id, gold, fame: points });
    if (is_wanted) {
        halve_fame();
        end_job(Ended.turned_down);
    }
}

// ------------------------------------------------------------ Rumor
/** Rumours are about the first ones in the table of discoveries, though a game's are drawn from all of them (option rumor_villages: those). */
const VILLAGES = 50;

/** The world is 2160 tiles around, 6 for a degree; Greenwich and the equator on its map. */
const World = { width: 2160, half: 1080, greenwich: 1981, equator: 640 } as const;
/** Items of the menu DIRECTIONS_MENU: "@E", "@W", "@N", "@S". */
const East = 0, West = 1, North = 2, South = 3;

/** A place in degrees: how far from the equator and from Greenwich, and in which direction. */
export interface Place {
    readonly latitude: s16;
    readonly north: boolean;
    readonly longitude: s16;
    readonly east: boolean;
}

/** Where a discovery is, rounded down to steps of 5 degrees, and then `more` steps further. */
export function place_of({ x, y }: Discovery, more?: () => u16): Place {
    const to_east = irem16(s16(x + World.greenwich), World.width);
    const east = to_east <= World.half;
    const to_north = s16(World.equator - y);
    const fives_up = idiv16(idiv16(s16(shl16(int_abs(to_north), 3)), 57), 5);
    const fives_across = idiv16(idiv16(east ? to_east : s16(World.width - to_east), 6), 5);
    const longitude = s16(5 * (fives_across + (more?.() ?? 0)));
    const latitude = s16(5 * (fives_up + (more?.() ?? 0)));
    return { latitude, north: to_north >= 0, longitude, east };
}

/**
 * A wrong position that the collector gives for a village. It's between 80 degrees in the north and 50 in the south, but the original always says south, because it compares the
 * random number with 50 in place of 10 (option false_rumor_south).
 */
function any_place(): Place {
    const across = s16(rand_n(72));
    const longitude = s16(5 * int_abs(s16(across - 36)));
    const up = s16(rand_n(27));
    const latitude = s16(5 * int_abs(s16(up - 10)));
    return { latitude, north: up >= (opt.false_rumor_south ? 10 : 50), longitude, east: across < 36 }; // not a table size
}

/**
 * Option rumor_fake_kept: what the collector said last, in the hero's story state where the DOS game never looks (snr_state_t.spare), as one number. Bits 0-9: the month
 * (months since 1501, modulo 1023, plus 1; 0 = nothing kept), 10-16: the village, 17-21: the latitude and 22-27: the longitude in steps of 5 degrees, 28: north, 29: east.
 */
const Kept = { village: 10, latitude: 17, longitude: 22, north: 1 << 28, east: 1 << 29 } as const;
const FIVES = 5; // all places that he says are in steps of 5 degrees

/** The month of the running date, counted from January 1501, plus 1: 1 to 1023, so that it fits into ten bits also after 1585 and is never 0. */
const this_month = (): u32 => u32(urem16(u16(g.date.year * 12 + g.date.month), 1023) + 1);

/**
 * Option rumor_fake_kept: in the month in which he said something about this village, he says it again, right or wrong; so asking again and again doesn't show which is
 * true. Another month or another village (the last one has been seen): `place`, which he keeps.
 */
function kept_rumor(village: DiscoveryId, place: Place): Place {
    const kept = g.snr_hero.spare;
    if ((kept & 0x3FF) === this_month() && ((kept >>> Kept.village) & 0x7F) === village) {
        return {
            latitude: s16(FIVES * ((kept >>> Kept.latitude) & 0x1F)),
            north: (kept & Kept.north) !== 0,
            longitude: s16(FIVES * ((kept >>> Kept.longitude) & 0x3F)),
            east: (kept & Kept.east) !== 0,
        };
    }
    g.snr_hero.spare = u32(this_month() | (village << Kept.village) | (udiv16(place.latitude, FIVES) << Kept.latitude) | (udiv16(place.longitude, FIVES) << Kept.longitude)
        | (place.north ? Kept.north : 0) | (place.east ? Kept.east : 0));
    return place;
}

/**
 * Rumor: where there is a village that nobody has seen yet, the first one of the discoveries 0 to 49 (option `rumor_villages`: of all that a game can have). For an unlucky hero
 * it's often wrong: if random(80) > Luck. Option `rumor_fake_kept`: in the same month he says the same again about the same village. Option `royal_missions`: before that, what he knows about the
 * discovery that the ruler wants.
 * @addr 2DFF:025A
 */
export function collector_cmd_rumor(): void {
    tells_of_wanted_discovery();
    with_menu(DIRECTIONS_MENU, (items) => {
        const villages = opt.rumor_villages ? DISCOVERIES_RANDOM : VILLAGES;
        let village: DiscoveryId = 0;
        while (village < villages && (discovery_ptr(village).flags & (MISSING | SIGHTED)) !== 0) {
            village++;
        }
        if (village === villages) {
            person_says(491);
            return;
        }
        const said = rand_n(80) > g.hero.luck ? any_place() : place_of(discovery_ptr(village));
        const { latitude, north, longitude, east } = opt.rumor_fake_kept ? kept_rumor(village, said) : said;
        const direction = (item: number): u16 => ds.rd16(items + 2 * item);
        person_says(383);
        person_says(492, latitude, direction(north ? North : South), longitude, direction(east ? East : West));
    });
}

// ------------------------------------------------------------ the menu
function greet(): void {
    if (!has_contract()) {
        dialog_vendor_say(477);
    } else {
        dialog_vendor_say(478, g.hero_id === CATALINA ? G.str_collector_ms : G.str_collector_sir, g.hero.family_name);
    }
}

/** A collector, from the greeting until the player presses Esc in his menu. @addr 2DFF:03BA */
export function collector_main(): void {
    if (is_greeted()) {
        greet();
    }
    with_menu(MENU, (items) => {
        let item: u8;
        do {
            g.menu_disabled_mask = has_contract() ? GREY.contract : GREY.discovery_and_rumor;
            item = port_building_menu(60, 104, 3, items);
            if (item !== CANCELLED) {
                person_appears();
                call_handler(g.collector_cmds(item));
                ui_window_close();
            }
            building_restore_screen();
        } while (item !== CANCELLED);
    });
}
