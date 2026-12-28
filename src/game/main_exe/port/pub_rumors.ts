// What the guests of the Pub tell when the hero has bought them drinks: who he is, who is looking for him, where one can trade (port.md section 5).
import { G, g } from "../../gen/globals.ts";
import type { GoodsId, NationId, PortId } from "../../gen/ids.ts";
import { CARGO_PLACES, FLEET_SHIPS, FLEETS_PER_NATION, ID_NONE, ITEM_TREASURE_COUNT, NATION_NONE, NATIONS, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { text_put_space, text_puts } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { ds } from "../../machine/mem.ts";
import { imul16, irem16, s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { is_unmentioned } from "../core/hidden_ports.ts";
import { find_in_inventory } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { fame_ptr, fleet_ptr, nation_ptr, person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { text_format_lat_long } from "../sea/position.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_clear_window_text, ui_talk_random_face } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { FleetFlag } from "../world/fleets.ts";
import { with_menu } from "./building.ts";
import { own_nation } from "./controller.ts";
import { port_near } from "./debt_offers.ts";
import { is_debt_paid, is_own_debt, is_talk_of } from "./debts.ts";
import { guest_tells_of_pirate } from "./pirates.ts";
import { Job, job, Mission } from "./job.ts";
import { guest_tells_of_captain } from "./royal_fleet.ts";
import { goes_on, kind_of_fleet } from "./pub_guests.ts";
import { tell_mission } from "./waitress.ts";

const PROFESSIONS = 10, KINDS_OF_FLEETS = 11; // in MENU.DAT

/** Message with the name of market region 0, Iberia; the others follow. */
export const FIRST_REGION = 385;

// ------------------------------------------------------------ ports and goods
const KNOWN = 0x10; // port_t.flags

/** "By the way, have you been to Algiers?": where that is and what it's known for. @addr 1E5F:7B95 */
export function tavern_tip_unknown_port(id: PortId): void {
    const port = port_ptr(id);
    const { specialty } = port_economy_ptr(id);
    ui_clear_window_text();
    text_print_message(37);
    text_put_space();
    text_print_message(130, port.name);
    text_format_lat_long(s16(port.x), s16(port.y));
    ui_wait_key_caret();
    if (specialty === ID_NONE) {
        goes_on(742);
    } else {
        goes_on(131, g.goods_names(specialty));
    }
}

/**
 * Tells about a port that the hero doesn't know, with a number at most 4 away from that of the current one. In ten tries there may be none. Option `hidden_ports_unmentioned`:
 * not about one that the hero's story hides.
 * @addr 1E5F:7C19
 */
export function tavern_rumor_nearby_port(): void {
    for (let tries = 0; tries < 10; tries++) {
        const away = rand_n(5);
        const port = s16(rand_n(2) === 0 ? g.cur_port - away : g.cur_port + away);
        if (port >= 0 && port < PORT_SUPPLY_FIRST && (port_ptr(u8(port)).flags & KNOWN) === 0 && !is_unmentioned(u16(port))) {
            tavern_tip_unknown_port(u8(port));
            return;
        }
    }
}

const REGIONS_KNOWN = 8; // Nobody in the Pub has heard of prices in the others

/** Where these goods sell best. Each region may be forgotten, so it isn't always true. @addr 1E5F:7C97 */
export function tavern_best_region_for_good(goods: GoodsId): void {
    let [best, where] = [0, 0];
    for (let region = 0; region < REGIONS_KNOWN; region++) {
        const price = s16(region_prices_ptr(region).sell_base(goods));
        if (price > best && rand_n(8) !== 0) {
            [best, where] = [price, region];
        }
    }
    ui_clear_window_text();
    text_print_message(846, g.goods_names(goods));
    text_puts(G.str_rumor_goods_line);
    text_print_message(u16(FIRST_REGION + where));
    text_puts(G.str_rumor_goods_end);
    ui_wait_key_caret();
}

/** Where something sells well that is on board of one of the hero's ships. If there is nothing, or it isn't found in 50 tries: about a port. @addr 1E5F:7D2C */
export function tavern_rumor_goods(): void {
    for (let tries = 0; tries < 50; tries++) { // not a table size
        const supply = supply_ptr(u8(rand_n(FLEET_SHIPS)));
        const goods = supply.cargo_goods(rand_n(CARGO_PLACES));
        if (goods !== ID_NONE) {
            tavern_best_region_for_good(goods);
            return;
        }
    }
    tavern_rumor_nearby_port();
}

// ------------------------------------------------------------ people
/** The port where he is, or ID_NONE. With a debt of the option `guild_jobs` also the port where his fleet lies. */
function port_of({ port, fleet: id }: Person): PortId {
    if (port !== ID_NONE || !is_own_debt()) {
        return port;
    }
    const fleet = fleet_ptr(id);
    return fleet.flags & FleetFlag.in_port ? port_near(fleet) : ID_NONE;
}

/** Where a fleet is heading and where it is now. In the original only the waitress knows that. */
function tells_where_fleet_is({ fleet: id, family_name }: Person): void {
    const fleet = fleet_ptr(id);
    ui_clear_window_text();
    text_print_message(541, family_name);
    text_puts(G.str_report_space);
    tell_mission(fleet);
    ui_wait_key_caret();
    ui_clear_window_text();
    text_print_message(553);
    text_format_lat_long(s16(fleet.x), s16(fleet.y));
    ui_wait_key_caret();
}

/**
 * The hero looks for a debtor, or for somebody who knows about a treasure: in every third port a guest has seen him. Returns 1 if this guest told
 * where he is. Who has the treasure or its map isn't told any more. For a debt of the option `guild_jobs` also in every port of the part of the world where he is, with the place of his fleet if he has
 * one, and not after he has paid; for a pirate of that option in every port, as for the captain of a mission of the option `royal_missions`.
 * @addr 1E5F:7D89
 */
export function tavern_treat_informant(): s16 {
    const { kind, target, subject } = job;
    if (kind === Job.pirates) {
        return guest_tells_of_pirate();
    }
    if (kind === Job.fleet) {
        return guest_tells_of_captain();
    }
    const seeks_treasure = kind === Job.treasure && target !== ID_NONE;
    if (seeks_treasure && [u8(subject - ITEM_TREASURE_COUNT), u8(subject)].some((item) => find_in_inventory(item) !== -1)) {
        return 0;
    }
    if (opt.debtor_named_first && job.is_debtor_unknown) {
        return 0;
    }
    const person = person_ptr(u8(target)), is_known_here = irem16(g.cur_port, 3) === irem16(target, 3) || is_talk_of(person);
    if (!(seeks_treasure || kind === Job.debt) || !is_known_here || is_debt_paid()) {
        return 0;
    }
    const port_id = port_of(person);
    if (port_id !== ID_NONE) {
        const port = port_ptr(port_id);
        goes_on(599, person.given_name, person.family_name, port.name);
        ui_clear_window_text();
        text_print_message(600, port.name);
        text_format_lat_long(s16(port.x), s16(port.y));
        ui_wait_key_caret();
        return 1;
    }
    with_menu(KINDS_OF_FLEETS, (kinds) => {
        const { fleet } = person;
        const nation = g.nation_names(udiv16(fleet, FLEETS_PER_NATION));
        goes_on(602, person.given_name, person.family_name, nation, ds.rd16(kinds + 2 * kind_of_fleet(fleet)));
        if (is_own_debt()) {
            tells_where_fleet_is(person);
        } else {
            goes_on(603);
        }
    });
    return 1;
}

/** The ruler of the hero's nation is looking for him. @addr 1E5F:7EDB */
export function tavern_royal_invitation(): void {
    goes_on(u16(410 + own_nation()));
}

const [WELL_KNOWN, FAMOUS] = [1000, 5000] as const; // fame

const HUNTS_HERO = [3, 7]; // nation_t.policy

/** A nation that is after the hero, or ID_NONE if the guest knows of none: he thinks of each with a chance of 2 in 3. */
function nation_after_hero(): NationId {
    for (let nation: NationId = 0; nation < NATIONS.count; nation++) {
        if (rand_n(3) !== 0 && HUNTS_HERO.includes(nation_ptr(nation).policy)) {
            return nation;
        }
    }
    return ID_NONE;
}

/**
 * Port or goods? The more the guests got to drink for their standards, the more likely it's goods. In a poor port the range gets negative when they got
 * very much, and the original takes that for some 60,000: it's always a port then (option treat_rumor_wrap).
 */
function tells_about_port(strength: u16): boolean {
    const range = s16(1300 - imul16(12, strength));
    return rand_n(u16(opt.treat_rumor_wrap ? Math.max(range, 0) : range)) > g.cur_port_economy.commerce;
}

/** What the guest tells after his thanks. */
function tell_rumor(strength: u16): void {
    if (job.chapter !== 0) {
        if (tavern_treat_informant() !== 0) {
            return;
        }
    } else {
        const { mission } = job;
        if ((mission & (Mission.waits | Mission.invited)) !== 0 && (mission & Mission.offered) === 0) {
            tavern_royal_invitation();
            job.mission = mission | Mission.invited;
            return;
        }
    }
    const hunter = rand_n(200) < g.hero.luck ? nation_after_hero() : ID_NONE;
    if (hunter !== ID_NONE) {
        ui_clear_window_text();
        text_print_message(37);
        text_put_space();
        if (hunter === NATION_NONE) {
            text_printf(G.str_pirates_after_you);
        } else {
            text_print_message(40, g.nation_names(hunter));
        }
        ui_wait_key_caret();
    } else if (tells_about_port(strength)) {
        tavern_rumor_nearby_port();
    } else {
        tavern_rumor_goods();
    }
}

/**
 * A guest thanks the hero, more politely if he is famous, and tells him something. `strength`: how much the guests got to drink, see
 * tavern_cmd_treat.
 * @addr 1E5F:7F0A
 */
export function tavern_treat_rumor(strength: u16): void {
    with_menu(PROFESSIONS, (professions) => {
        const { trade, piracy, adventure } = fame_ptr(g.hero_id);
        const fame = Math.max(trade, piracy, adventure);
        const profession: u8 = fame === trade ? 0 : fame === piracy ? 1 : 2;
        const { given_name, family_name } = g.hero;
        ui_talk_random_face();
        if (fame < WELL_KNOWN) {
            text_print_message(36);
        } else if (fame < FAMOUS) {
            text_print_message(132, ds.rd16(professions + 2 * profession), given_name, family_name);
        } else {
            text_print_message(133, given_name, family_name);
        }
        ui_wait_key_caret();
        tell_rumor(strength);
        ui_window_close();
    });
}
