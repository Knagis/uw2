// The waitress of a Pub: for 10 gold she listens to the hero's stories, takes gifts, finds out about fleets, and knows something about his job and the port
// (port.md section 5, JohanLi's waitresses.md). How much she likes him is Waitress.affection.
//
// The game has some other rules for a heroine, but it has none: nobody is marked as a woman, not even Catalina (port.md section 5).
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId, ItemId, MarketRegionId, NationId, PortId, WaitressId } from "../../gen/ids.ts";
import {
    DISCOVERIES, FLEETS_PER_NATION, ID_NONE, INVENTORY_SIZE, ITEM_TREASURE_COUNT, MARKET_PLACES, NATION_NONE, NATIONS, PORT_SUPPLY_FIRST, REGION_PRICES, WAITRESSES,
} from "../../gen/limits.ts";
import { type Fleet, Waitress } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { text_put_space, text_puts } from "../../kl/text/console.ts";
import { call_handler } from "../../machine/far_call.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { idiv16, s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { bookkeeper_says } from "../core/crew.ts";
import { is_unmentioned } from "../core/hidden_ports.ts";
import { fill_list, find_in_inventory, items_by_name } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { discovery_ptr, fleet_ptr, item_ptr, person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, waitress_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { text_format_lat_long } from "../sea/position.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { CANCELLED } from "../ui/picker.ts";
import { ui_named_panel_open, ui_talk_message, ui_talk_ours, vendor_says } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { port_building_menu, ui_draw_parchment, with_menu } from "./building.ts";
import { ui_show_discovery } from "./discovery_card.ts";
import { has_gold, take_gold } from "./gold.ts";
import { item_draw_info } from "./items.ts";
import { Beaten } from "./job_terms.ts";
import { Job, job } from "./job.ts";
import { port_of_pirate } from "./pirate_offers.ts";
import { FIRST_REGION } from "./pub_rumors.ts";
import { with_discovery } from "./royal_discovery.ts";
import { next_stop } from "./royal_errands.ts";
import { wanted_captain } from "./royal_fleet.ts";
import { type Errand, royal } from "./royal_terms.ts";
import { fate_of, names_of } from "./wanted.ts";

const INFO_MENU = 13, MENU = 14, FLEETS_MENU = 44, PIRATES_MENU = 45; // in MENU.DAT
/** Her menus, and those of her questions, are where the one of the Pub is. */
const menu = (count: u8, items: u16): u8 => port_building_menu(60, 104, count, items);

export const FIRST_FACE = 97; // portrait of waitress 0
const NOBODY = 0; // in place of the address of a waitress

// ------------------------------------------------------------ who works here
const EASY = 0x01, CAN_BE_MET = 0x08, CHARACTER = 0x30, LANDLADY = 0x40; // waitress_t.flags
const WOMAN = 0x10; // person_t.nation_flags

const is_heroine = (): boolean => (g.hero.nation_flags & WOMAN) !== 0;

/** Who works in the Pub of this port: the landlady, if there is one, or the waitress. */
export function find_waitress(landlady: boolean): Waitress | undefined {
    for (let i = 0; i < WAITRESSES.count; i++) {
        const waitress = waitress_ptr(i);
        if (waitress.port === g.cur_port && (waitress.flags & CAN_BE_MET) !== 0 && ((waitress.flags & LANDLADY) !== 0) === landlady) {
            return waitress;
        }
    }
    return undefined;
}

/** Carlotta, if this is the Pub in Lisbon; else (and for a heroine) a Waitress at address 0. @addr 1E5F:9742 */
export function waitress_find_port_girl(): Waitress {
    return (is_heroine() ? undefined : find_waitress(true)) ?? new Waitress(NOBODY);
}

/**
 * The waitress of this Pub, or a Waitress at address 0 if there is none. A heroine could only talk to some of them, but the original looks at the waitress of
 * the Pub where the hero was before.
 * @addr 1E5F:9782
 */
export function tavern_pick_waitress(): Waitress {
    const waitress = find_waitress(false);
    return waitress && (!is_heroine() || (g.pub_attendant.flags & EASY) !== 0) ? waitress : new Waitress(NOBODY);
}

const waitress_number = (): WaitressId => u8(udiv16(u16(g.pub_attendant.p - WAITRESSES.base), WAITRESSES.size));

/** Opens her window; ui_talk_message writes what she says. */
function waitress_speaks(): void {
    ui_named_panel_open(u16(FIRST_FACE + waitress_number()), u16(g.pub_attendant.name));
}

/** She says something, until the player has read it. */
function says(id: u16, ...args: number[]): void {
    ui_talk_message(id, ...args);
    ui_wait_key_caret();
}

/** She welcomes a heroine when she comes in, and says if she has found out something. @addr 1E5F:97CF */
export function waitress_greet(): void {
    if (is_heroine()) {
        waitress_speaks();
        const { investigate_target, investigate_days } = g.pub_attendant;
        says(investigate_target !== ID_NONE && investigate_days === 0 ? 307 : 308);
        ui_window_close();
    }
}

// ------------------------------------------------------------ stories and gifts
const CHARMED = 0x40; // g.day_flags: today she likes him more already

/** What she likes, waitress_t.flags. */
const Likes = { accessories: 0, jewels: 1, stories: 2, everything: 3 } as const;
const what_she_likes = (): number => (g.pub_attendant.flags & CHARACTER) >> 4;

function likes_him_more(points: u8): void {
    const waitress = g.pub_attendant;
    waitress.affection = u8(uint_min(u16(waitress.affection + points), 100));
}

const DISCOVERY_KIND = 7, FOUND = 0x20, NOT_IN_THIS_GAME = 0x80; // discovery_t.flags
/** What she says about each kind: artifacts, monuments, animals, plants, ruins, monsters, wonders of nature. There is no kind 7. */
const REACTIONS: readonly u16[] = [314, 315, 316, 317, 318, 319, 320, 315];

/**
 * Tell Stories: the hero tells about one of his discoveries. She likes him more for that, once a day; if she likes stories, twice as much and every time.
 * @addr 1E5F:8B34
 */
export function waitress_cmd_tell_stories(): void {
    const likes_stories = what_she_likes() >= Likes.stories;
    const known: DiscoveryId[] = [];
    for (let id: DiscoveryId = 0; id < DISCOVERIES.count; id++) {
        if ((discovery_ptr(id).flags & (NOT_IN_THIS_GAME | FOUND)) === FOUND) {
            known.push(id);
        }
    }
    const count = fill_list(known);
    if (count === 0) {
        says(312);
        return;
    }
    const chosen = choose_from_list(List.discovery, count);
    if (chosen === undefined) {
        return;
    }
    const id = u8(chosen);
    ui_show_discovery(id);
    const { value, flags } = discovery_ptr(id);
    let points = u8(udiv16(value, 10) + 1);
    ui_talk_message(313);
    if (likes_stories) {
        points = u8(2 * points);
        text_puts(G.str_story_line);
        text_print_message(REACTIONS[flags & DISCOVERY_KIND]!);
        g.day_flags &= ~CHARMED;
    }
    ui_wait_key_caret();
    if ((g.day_flags & CHARMED) === 0) {
        likes_him_more(points);
        g.day_flags |= CHARMED;
    }
    gameEvent?.({ kind: "storyTold", port: g.cur_port, waitress: waitress_number(), discovery: id, affection: g.pub_attendant.affection });
}

const ITEM_KIND = 0x0F, ACCESSORY = 10, JEWEL = 11; // item_t.kind

/** Lists the items that one can give to a waitress; returns how many. @addr 0FC4:3382 */
export function item_list_gift_items(): u16 {
    const items: ItemId[] = [];
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const item = g.inventory(i);
        if (item !== ID_NONE && [ACCESSORY, JEWEL].includes(item_ptr(item).kind & ITEM_KIND)) {
            items.push(item);
        }
    }
    return fill_list(items);
}

/** The message in which she is happy about a gift of this kind, or 0 if it isn't what she likes. */
function delight(kind: u8): u16 {
    switch (what_she_likes()) {
        case Likes.accessories:
            return kind === ACCESSORY ? 322 : 0;
        case Likes.jewels:
            return kind === JEWEL ? 323 : 0;
        case Likes.everything:
            return 324;
        default:
            return 0;
    }
}

const HALF_IN_LOVE = 40, IN_LOVE = 80; // waitress_t.affection

/** Give Gift: she likes the hero more for it, by at most 10 points; twice as much if it's what she likes. It's gone afterwards. @addr 1E5F:8C60 */
export function waitress_cmd_give_gift(): void {
    const count = items_by_name(item_list_gift_items());
    if (count === 0) {
        waitress_speaks();
        says((g.pub_attendant.flags & EASY) !== 0 ? 330 : 331);
        ui_window_close();
        return;
    }
    let item: ItemId;
    do {
        const chosen = choose_from_list(List.item, count);
        if (chosen === undefined) {
            return;
        }
        ui_draw_parchment();
        item = u8(chosen);
        item_draw_info(item, 0);
    } while (!ui_yes_no());
    waitress_speaks();
    const { stat, kind } = item_ptr(item);
    ui_talk_message(321);
    text_puts(G.str_gift_space);
    let points = u8(uint_min(stat, 10));
    const message = delight(kind & ITEM_KIND);
    if (message !== 0) {
        text_print_message(message);
        points = u8(2 * points);
        if (g.pub_attendant.affection >= IN_LOVE) {
            ui_wait_key_caret();
            ui_talk_message(325);
        }
    }
    ui_wait_key_caret();
    likes_him_more(points);
    g.set_inventory(u16(find_in_inventory(item)), ID_NONE);
    gameEvent?.({ kind: "giftGiven", port: g.cur_port, waitress: waitress_number(), item, affection: g.pub_attendant.affection });
    ui_window_close();
}

// ------------------------------------------------------------ what she finds out about fleets
const NOT_ASKED = 0xFF; // waitress_t.investigate_days; not a table size
const NATION = 0x0F; // waitress_t.investigate_target; its high 4 bits are the kind of fleet
const menu_of_fleets = (nation: NationId): u16 => nation === NATION_NONE ? PIRATES_MENU : FLEETS_MENU;

/**
 * The hero asks about the fleets of one kind of a nation, and she says how many days it takes: the fewer, the more she likes him. What she was doing for him
 * before is forgotten, also if he presses Esc at the kind of fleet.
 * @addr 1E5F:8DDD
 */
export function waitress_cmd_investigation(): void {
    const waitress = g.pub_attendant;
    ui_talk_message(534);
    const nation = menu(NATIONS.count, G.nation_names);
    if (nation === CANCELLED) {
        return;
    }
    waitress.investigate_target = nation;
    ui_talk_message(535);
    with_menu(menu_of_fleets(nation), (kinds) => {
        const kind = menu(3, kinds);
        if (kind === CANCELLED) {
            waitress.investigate_target = ID_NONE;
            return;
        }
        waitress.investigate_target |= u8(kind << 4);
        const speed = 5 * (is_heroine() ? WOMAN + 1 : 1);
        waitress.investigate_days = u8(rand_n(3) + idiv16(110 - waitress.affection, speed));
        says(536, waitress.investigate_days);
    });
}

/** NPC orders, fleet_t.mission. Those from 10 on she doesn't know. */
const Mission = { lie_in_wait: 3, attack_merchants: 4, hunt: 5, guard_fleet: 8, guard_port: 9 } as const;

/** What a fleet is up to, after "Commodore Lopez's fleet is". */
export function tell_mission({ mission, target }: Fleet): void {
    if (mission < Mission.lie_in_wait) {
        text_print_message(542, port_ptr(target).name);
    } else if (mission === Mission.lie_in_wait) {
        text_print_message(550, port_ptr(target).name);
    } else if (mission === Mission.attack_merchants) {
        text_print_message(551);
    } else if (mission < Mission.guard_fleet) {
        text_print_message(543, person_ptr(target).family_name);
    } else if (mission === Mission.guard_fleet) {
        text_print_message(549, person_ptr(target).family_name);
    } else if (mission === Mission.guard_port) {
        text_print_message(548, port_ptr(target).name);
    }
}

/** She tells what she has found out: where each of the fleets is, what it's up to, and what it has on board. @addr 1E5F:8EB5 */
export function waitress_fleet_report(): void {
    const waitress = g.pub_attendant;
    const nation: NationId = waitress.investigate_target & NATION;
    const kind: u8 = waitress.investigate_target >> 4;
    with_menu(menu_of_fleets(nation), (kinds) => {
        says(538);
        const what = ds.rd16(kinds + 2 * kind);
        if (nation === NATION_NONE) {
            says(540, what);
        } else {
            says(539, what, g.nation_names(nation));
        }
    });
    const first = g.investigate_first(kind);
    for (let i: u8 = first; i < g.investigate_first(kind + 1); i++) {
        const fleet = fleet_ptr(u8(nation * FLEETS_PER_NATION + i));
        if ((fleet.flags & 1) === 0) {
            const number = i - first + 1;
            says(556, number, [G.str_first, G.str_second, G.str_third][number - 1] ?? G.str_fourth);
            continue;
        }
        const commodore = person_ptr(fleet.admiral);
        g.tavern_patron = commodore;
        ui_talk_message(541, commodore.family_name);
        text_puts(G.str_report_space);
        tell_mission(fleet);
        ui_wait_key_caret();
        if (fleet.cargo_goods !== ID_NONE) {
            says(544, g.goods_names(fleet.cargo_goods));
        }
        ui_talk_message(553);
        text_format_lat_long(s16(fleet.x), s16(fleet.y));
        ui_wait_key_caret();
    }
    waitress.investigate_target = ID_NONE;
    waitress.investigate_days = NOT_ASKED;
}

/** Investigation: she does that for a hero whom she likes, one order at a time. @addr 1E5F:90E7 */
export function waitress_favor_gate(): void {
    const { investigate_target, investigate_days, affection, flags } = g.pub_attendant;
    if (investigate_target !== ID_NONE) {
        if (investigate_days === 0) {
            waitress_fleet_report();
        } else {
            says(537);
        }
    } else if (is_heroine() || affection >= ((flags & EASY) !== 0 ? HALF_IN_LOVE : IN_LOVE)) {
        waitress_cmd_investigation();
    } else {
        says(533);
    }
}

/** A day is over: every waitress who is finding out something needs a day less. @addr 0FC4:96F6 */
export function waitress_daily_tick(): void {
    for (let i = 0; i < WAITRESSES.count; i++) {
        const waitress = waitress_ptr(i);
        if (waitress.investigate_days !== NOT_ASKED && waitress.investigate_days !== 0) {
            waitress.investigate_days--;
        }
    }
}

// ------------------------------------------------------------ Job Info and Port Info
const PORTS_SHE_KNOWS = 40; // whose specialties she has heard of: those in Europe and around the Mediterranean

/** Has she heard about it? It depends on the hero's Charm and on how much she likes him. */
const has_heard = (): boolean => rand_n(150) < g.hero.charm + g.pub_attendant.affection || is_heroine();

/** Transport: in what part of the world the port is. */
function tell_region_of(id: PortId): void {
    if (id === g.cur_port) {
        says(585);
    } else if (!has_heard()) {
        says(399);
    } else {
        ui_talk_message(401, port_ptr(id).name);
        text_put_space();
        text_print_message(402);
        if (opt.waitress_job_texts) {
            text_puts(G.str_space);
        }
        text_print_message(u16(FIRST_REGION + port_economy_ptr(id).price_zone));
        text_puts(G.str_job_port_end);
        ui_wait_key_caret();
    }
}

/** The first of these ports that is known for the goods and sells them now, of all or of one region. */
function port_known_for(goods: u16, first: PortId, end: PortId, region?: MarketRegionId): PortId | undefined {
    for (let port = first; port < end; port++) {
        const { specialty, specialty_need, commerce, price_zone } = port_economy_ptr(port);
        if (specialty === goods && 10 * specialty_need <= s16(commerce) && !is_unmentioned(port) && (region === undefined || price_zone === region)) {
            return port;
        }
    }
    return undefined;
}

/** The first region where the goods are sold, if the Economy of a port is high enough. */
function region_that_sells(goods: u16): MarketRegionId | undefined {
    for (let region: MarketRegionId = 0; region < REGION_PRICES.count; region++) {
        const prices = region_prices_ptr(region);
        for (let place = 0; place < MARKET_PLACES; place++) {
            if (prices.goods(place) === goods) {
                return region;
            }
        }
    }
    return undefined;
}

/**
 * Goods to buy: a port that is known for them, or else a region that sells them. Cinnamon, Nutmeg, Tobacco, Ivory and some others are only the specialty of ports farther away, so she never knows, not
 * even in such a port. Option `waitress_far_goods`: she thinks of her own port first; and if she knows nothing else, she names a port of her own region, or the region of any port.
 */
function tell_where_sold(goods: u16): void {
    const fixed = opt.waitress_far_goods, here = g.cur_port;
    if (!has_heard()) {
        says(399);
        return;
    }
    let port = (fixed ? port_known_for(goods, here, u8(here + 1)) : undefined) ?? port_known_for(goods, 0, PORTS_SHE_KNOWS);
    let region = region_that_sells(goods);
    if (fixed && port === undefined && region === undefined) {
        port = port_known_for(goods, PORTS_SHE_KNOWS, PORT_SUPPLY_FIRST, port_economy_ptr(here).price_zone);
        const anywhere = port_known_for(goods, PORTS_SHE_KNOWS, PORT_SUPPLY_FIRST);
        region = anywhere === undefined ? undefined : port_economy_ptr(anywhere).price_zone;
    }
    if (port !== undefined) {
        says(400, g.goods_names(goods), port_ptr(port).name);
    } else if (region !== undefined) {
        ui_talk_message(202, g.goods_names(goods));
        text_put_space();
        text_print_message(203);
        text_put_space();
        text_print_message(u16(FIRST_REGION + region));
        text_puts(G.str_job_goods_end);
        ui_wait_key_caret();
    } else {
        says(399);
    }
}

/** After "I believe it's around": the position of the port. */
function tell_position(id: PortId): void {
    const { x, y } = port_ptr(id);
    text_format_lat_long(s16(x), s16(y));
    ui_wait_key_caret();
}

/**
 * She knows about the treasure if the hero has found it, or has its map. She likes him more for the treasure, once a day. Her words stay in the window,
 * behind the menu.
 */
function admires_treasure(): boolean {
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        const item = g.inventory(i);
        if (item === u8(job.subject - ITEM_TREASURE_COUNT)) {
            ui_talk_message(1018, item_ptr(item).name);
            return true;
        }
        if (item === u8(job.subject)) {
            ui_talk_message(1019, item_ptr(item).name);
            if ((g.day_flags & CHARMED) === 0) {
                likes_him_more(10);
                g.day_flags |= CHARMED;
            }
            return true;
        }
    }
    return false;
}

/** Option `royal_missions`: the ruler's letter or treaty, unless the other ruler is next, about whom she says what she says in the original. */
function tell_of_errand(errand: Errand): boolean {
    const { kind, town } = errand, next = next_stop(errand);
    if (next === "home") {
        ui_talk_ours("job_info_home");
        ui_wait_key_caret();
    } else if (next === "town" && town !== undefined) {
        if (town === g.cur_port) {
            says(588);
            return true;
        }
        ui_talk_ours(kind === Job.royal_letter ? "job_info_letter" : "job_info_treaty", port_ptr(town).name);
        ui_wait_key_caret();
        ui_talk_message(594);
        tell_position(town);
    }
    return next !== "abroad";
}

/** The same: where the captain is whom the hero has to beat, or that this is done. False: he has no such mission. */
function tell_of_captain(): boolean {
    const captain = wanted_captain();
    if (!captain) {
        return false;
    }
    const fate = fate_of(captain), names = names_of(person_ptr(captain.commander));
    if (fate === Beaten.no) {
        const port = port_of_pirate(fleet_ptr(captain.fleet));
        ui_talk_ours("pirate_near", ...names, port_ptr(port).name);
        ui_wait_key_caret();
        ui_talk_message(594);
        tell_position(port);
    } else {
        if (fate === Beaten.by_others) {
            ui_talk_ours("royal_fleet_gone_pub", ...names);
        } else {
            ui_talk_ours("job_info_home");
        }
        ui_wait_key_caret();
    }
    return true;
}

/**
 * Job Info: what she knows about the hero's job. For a fleet or pirates that he has to defeat she takes an order as with Investigation, but for everybody
 * and in place of one that isn't finished.
 * @addr 1E5F:9148
 */
export function waitress_job_info(): void {
    const port = u8(job.target);
    switch (job.kind) {
        case Job.pirates:
        case Job.fleet:
            if (!tell_of_captain()) { // option `royal_missions`
                waitress_cmd_investigation();
            }
            break;
        case Job.allied_ports:
            says(586);
            break;
        case Job.discoveries:
            if (royal.mission) { // option `royal_missions`
                with_discovery(u8(royal.mission.about), (article, name) => ui_talk_ours("job_info_wanted", article, name));
                ui_wait_key_caret();
            } else {
                says(587);
            }
            break;
        case Job.treasure:
            if (!admires_treasure()) {
                says(job.target === ID_NONE ? 588 : 589);
            }
            break;
        case Job.debt:
            says(589);
            break;
        case Job.letter:
            // the original forgets the name of the port, and takes what is on the stack: always the address of an empty text
            ui_talk_message(590, opt.waitress_job_texts ? port_ptr(port).name : 0);
            text_put_space();
            text_print_message(594);
            tell_position(port);
            break;
        case Job.royal_letter:
        case Job.treaty:
            if (royal.errand && tell_of_errand(royal.errand)) { // option `royal_missions`
                break;
            }
            if (port === g.cur_port) {
                says(585);
                break;
            }
            ui_talk_message(s16(job.subject) < 4 ? 591 : 592, g.nation_names(job.subject));
            text_print_message(593, port_ptr(port).name);
            ui_wait_key_caret();
            ui_talk_message(594);
            tell_position(port);
            break;
        case Job.transport:
            tell_region_of(port);
            break;
        case Job.buy_goods:
        case Job.royal_trade:
            tell_where_sold(job.subject);
            break;
        default:
            ui_wait_key_caret();
    }
}

/** Port Info: something about the port that only a friend is told. @addr 1E5F:947C */
export function waitress_port_info(): void {
    says(g.pub_attendant.affection > IN_LOVE ? u16(642 + g.cur_port) : 403);
}

const NO_JOB_INFO = 1; // bit of g.menu_disabled_mask

/** Ask Info, until the player presses Esc in its menu. @addr 1E5F:94A0 */
export function waitress_cmd_ask_info(): void {
    ui_talk_message(398);
    with_menu(INFO_MENU, (items) => {
        let item: u8;
        do {
            if (g.snr_shared.section === 0 || g.snr_shared.subsection === 0) {
                g.menu_disabled_mask = NO_JOB_INFO;
            }
            item = menu(2, items);
            if (item !== CANCELLED) {
                call_handler(g.waitress_info_cmds(item));
            }
        } while (item !== CANCELLED);
    });
}

// ------------------------------------------------------------ her menu
const TIP = 10;
const GIVE_GIFT = 1; // item of the menu

/** Waitress: the hero pays her tip, and then she has time for him until the player presses Esc. @addr 1E5F:9512 */
export function tavern_cmd_waitress(): void {
    with_menu(MENU, (items) => {
        const first = is_heroine() ? 2 : 0; // she tells no stories and gives no gifts
        vendor_says(146, g.pub_attendant.name);
        if (!has_gold(TIP)) {
            bookkeeper_says(147);
            return;
        }
        take_gold(TIP);
        for (let item; (item = menu(u8(4 - first), u16(items + 2 * first))) !== CANCELLED; ) {
            const command = u8(item + first);
            if (command === GIVE_GIFT) { // opens her window later
                call_handler(g.waitress_cmds(command));
            } else {
                waitress_speaks();
                call_handler(g.waitress_cmds(command));
                ui_window_close();
            }
        }
    });
}
