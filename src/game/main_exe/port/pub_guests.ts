// The guests of the Pub: the hero buys them a drink, listens to them, and hires mates (port.md section 5). The Lodge uses some of this, too.
// Two jobs end here: somebody has the map of the treasure that the hero looks for, and somebody else owes gold to the bank.
import { G, g } from "../../gen/globals.ts";
import type { FleetId, PersonId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEETS, FLEETS_PER_NATION, ID_NONE, ITEM_TREASURE_COUNT, MATES_MOST, PERSONS, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { text_put_space } from "../../kl/text/console.ts";
import { call_handler } from "../../machine/far_call.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { ds } from "../../machine/mem.ts";
import { speakers } from "../../machine/speakers.ts";
import { idiv16, imul16, s16, s32, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";
import { lmul } from "../../x86/longmath.ts";
import { first_mate_says, Post } from "../core/crew.ts";
import { mentioned_from } from "../core/hidden_ports.ts";
import { find_in_inventory } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { discovery_ptr, fame_ptr, fleet_ptr, item_ptr, person_ptr, port_economy_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { CANCELLED } from "../ui/picker.ts";
import { ui_clear_talk_top, ui_clear_window_text, ui_person_say, ui_protagonist_window_open, ui_talk_random_face } from "../ui/talk.ts";
import { ui_window_close } from "../ui/window.ts";
import { building_restore_screen, port_building_menu, with_menu } from "./building.ts";
import { meet_debtor } from "./debts.ts";
import { gold_spend, has_gold, take_gold } from "./gold.ts";
import { Job, job } from "./job.ts";
import { ui_refresh_panels } from "./side_panels.ts";

const KINDS_OF_FLEETS = 11, GUEST_MENU = 12; // in MENU.DAT

/** Someone says this in the window that is open, until the player has read it. */
function says(id: u16, ...args: number[]): void {
    text_print_message(id, ...args);
    ui_wait_key_caret();
}
/** The same in place of what he said before, in the lower talk window. */
export function goes_on(id: u16, ...args: number[]): void {
    ui_clear_window_text();
    says(id, ...args);
}

// ------------------------------------------------------------ who is here
const IN_USE = 0x20; // person_t.nation_flags
const IN_PORT = 0x10; // fleet_t.flags

/**
 * Lists everybody who is in the current port, as person IDs: the hero's mates, people without work, and those of fleets in the harbor. Returns
 * how many.
 * @addr 0FC4:3061
 */
export function port_collect_present_sailors(): u16 {
    const { x, y } = port_ptr(g.cur_port);
    const is_here = (id: PersonId): boolean => {
        const person = person_ptr(id);
        if (id === g.hero_id || (person.nation_flags & IN_USE) === 0) {
            return false;
        }
        if (person.port === g.cur_port || person.fleet === g.hero.fleet) {
            return true;
        }
        if (person.fleet >= FLEETS.count) {
            return false;
        }
        const fleet = fleet_ptr(person.fleet);
        return (fleet.flags & IN_PORT) !== 0 && fleet.x === x && fleet.y === y;
    };
    let n: u16 = 0;
    for (let id: PersonId = 0; id < PERSONS.count; id++) {
        if (is_here(id)) {
            g.set_list_result(n++, id);
        }
    }
    return n;
}

export const IN_THE_PUB = 0x10; // person_t.traits: looks for work in the Pub, else in the Lodge

/**
 * Lists those of them who are in the Pub; returns how many. If all are in the Lodge, the first entry is 0xFF, and it returns how many those are.
 * @addr 0FC4:30EC
 */
export function tavern_collect_patrons(): u16 {
    const in_port = port_collect_present_sailors();
    let guests: u16 = 0;
    for (let i = 0; i < in_port; i++) {
        const id = g.list_result(i);
        if ((person_ptr(u8(id)).traits & IN_THE_PUB) !== 0) {
            g.set_list_result(guests++, id);
        }
    }
    if (guests === 0) {
        g.set_list_result(0, ID_NONE);
        return in_port;
    }
    return guests;
}

/** The kind of a fleet as an entry of the menus 2 and 11, "Fleet", "Merchant Fleet", "Battle Fleet": from its number in its nation. */
export function kind_of_fleet(fleet: FleetId): number {
    const number = urem16(fleet, FLEETS_PER_NATION);
    return number === 0 ? 0 : udiv16(number, 5) + 1;
}

/** Opens the conversation. Returns 0 if it ends here already, because he sails with the hero, else 1. @addr 1E5F:81D7 */
export function tavern_patron_intro(): s16 {
    const guest = g.tavern_patron;
    const { fleet, post, given_name } = guest;
    g.pub_patron_hostile = 0;
    if (fleet === g.hero.fleet) {
        says(u16(134 + rand_n(3)));
        return 0;
    }
    if (fleet >= FLEET_PIRATE_FIRST && fleet < FLEETS.count) {
        says(u16(859 + rand_n(2)));
        g.pub_patron_hostile = 1;
        return 1;
    }
    says(41);
    if (fleet === ID_NONE) {
        goes_on(43);
        return 1;
    }
    with_menu(KINDS_OF_FLEETS, (kinds) => {
        const nation = g.nation_names(udiv16(fleet, FLEETS_PER_NATION));
        const kind = ds.rd16(kinds + 2 * kind_of_fleet(fleet));
        ui_clear_window_text();
        text_print_message(42);
        text_put_space();
        if (post === Post.commodore) {
            says(137, given_name, kind, nation);
        } else {
            says(138, given_name, g.post_names(post), kind, nation);
        }
    });
    return 1;
}

// ------------------------------------------------------------ jobs that end here
const MAP_PRICE = 1000;
const MAP_KNOWN = 0x20, DUG_UP = 0x10; // discovery_t.flags: the hero knows where to look for it, and has found it

/** The guest sells the map of the treasure that the hero looks for. When he has dug it up, the map is gone, and the guest has another one: option `treasure_map_once`. @addr 1E5F:833A */
export function tavern_patron_sell_treasure_map(): void {
    const map = u8(job.subject - ITEM_TREASURE_COUNT);
    const is_dug_up = (discovery_ptr(item_ptr(map).stat).flags & DUG_UP) !== 0;
    if (find_in_inventory(map) !== -1 || (opt.treasure_map_once && is_dug_up)) {
        says(879);
        return;
    }
    says(604, item_ptr(u8(job.subject)).name);
    ui_clear_window_text();
    text_print_message(605);
    if (!ui_yes_no()) {
        return;
    }
    if (!has_gold(MAP_PRICE)) {
        goes_on(607);
        return;
    }
    goes_on(606);
    const place = find_in_inventory(ID_NONE);
    if (place === -1) {
        goes_on(880);
        return;
    }
    g.set_inventory(u16(place), map);
    discovery_ptr(item_ptr(map).stat).flags |= MAP_KNOWN;
    take_gold(MAP_PRICE);
    gameEvent?.({ kind: "itemBought", port: g.cur_port, item: map, price: MAP_PRICE });
    ui_refresh_panels();
}

const NEAR_PORTS = 42; // the first ports of the table, in Europe and around the Mediterranean

/**
 * The hero collects a debt for the bank: he speaks in the upper window, the debtor in the lower one. The debtor pays, or he runs away to another port
 * in the same half of the world; a lucky hero is safe from that. Returns 0 if he ran away, else 1. The gold may go over 600,000,000 here.
 * @addr 1E5F:8431
 */
export function tavern_patron_debtor(): s16 {
    const debtor = g.tavern_patron;
    const speaker = speakers.current;
    const debtor_says = (id: u16, ...args: number[]): void => gfxContext.during(speaker ? { speaker } : {}, () => {
        ui_clear_window_text();
        text_print_message(id, ...args);
    });
    const hero_says = (id: u16): void => {
        ui_clear_talk_top();
        says(id);
    };

    ui_protagonist_window_open(g.hero_id);
    says(608, debtor.given_name, debtor.family_name);
    if (rand_n(100) > g.hero.luck && rand_n(3) === 0) {
        debtor_says(610);
        ui_wait_key_caret();
        hero_says(613);
        ui_window_close();
        debtor.port = debtor.port >= NEAR_PORTS ? u8(NEAR_PORTS + rand_n(PORT_SUPPLY_FIRST - NEAR_PORTS)) : u8(rand_n(NEAR_PORTS));
        gameEvent?.({ kind: "debtorMet", port: g.cur_port, debtor: g.tavern_patron_id, gold: 0 });
        return 0;
    }
    debtor_says(609, s16(5 * job.debt));
    ui_wait_key_caret();
    hero_says(614);
    ui_window_close();
    const gold = lmul(job.debt, 50_000);
    g.gold = u32(g.gold + gold);
    job.subject = 0;
    gameEvent?.({ kind: "debtorMet", port: g.cur_port, debtor: g.tavern_patron_id, gold });
    ui_refresh_panels();
    return 1;
}

const ANOTHER_GUEST: s16 = -1;

/**
 * If this is the person for the hero's job, nothing else is talked about. Returns what the command returns then, or ANOTHER_GUEST. Before the Bank has said who the debtor is, that's whoever has the number
 * from an earlier job, and he pays: option `debtor_named_first`.
 */
function about_job(): s16 {
    if (job.chapter === 0 || g.tavern_patron_id !== u8(job.target)) {
        return ANOTHER_GUEST;
    }
    if (job.kind === Job.treasure) {
        ui_person_say(g.tavern_patron_id);
        tavern_patron_sell_treasure_map();
        ui_window_close();
        return 1;
    }
    const is_anybody = opt.debtor_named_first && job.is_debtor_unknown;
    return job.kind === Job.debt && job.subject !== 0 && !is_anybody ? meet_debtor() ?? tavern_patron_debtor() : ANOTHER_GUEST;
}

// ------------------------------------------------------------ the menu for a guest
const CHARACTER = 3, WARMS_UP = 0x40; // person_t.traits
const [HAS_A_TALENT, TRUSTS_HIM] = [76, 31] as const; // from then on he tells what he's good at

/** Leadership to Charm, as in g.ability_names. Luck isn't one. */
const abilities = (p: Person): readonly u8[] => [p.leadership, p.seamanship, p.knowledge, p.intuition, p.courage, p.swordplay, p.charm];

/** The number of the greatest of these values; of several equal ones the first. */
function greatest(values: readonly u8[]): u8 {
    let best: u8 = 0;
    for (let i: u8 = 1; i < values.length; i++) {
        best = values[i]! > values[best]! ? i : best;
    }
    return best;
}

/**
 * Treat: the guest gets a drink and likes the hero more, even more if they have the same character. Then he may tell what his talent is. Returns 0 if
 * he has run away, else 1.
 * @addr 1E5F:8526
 */
export function tavern_patron_treat(): s16 {
    const guest = g.tavern_patron;
    const price = g.liquor_prices(port_economy_ptr(g.cur_port).liquor);
    if (!has_gold(s32(price))) {
        goes_on(76);
        return 1;
    }
    gold_spend(price);
    const done = job.subject !== 0 ? about_job() : ANOTHER_GUEST;
    if (done !== ANOTHER_GUEST) {
        return done;
    }
    const kindred = ((g.hero.traits ^ guest.traits) & CHARACTER) === 0;
    goes_on(g.pub_patron_hostile ? 861 : kindred ? 44 : 45);
    guest.loyalty = u8(uint_min(100, u16(guest.loyalty + (guest.traits & WARMS_UP ? 12 : 6) * (kindred ? 3 : 1))));
    const talents = abilities(guest).slice(0, 5); // Swordplay and Charm don't count
    const talent = greatest(talents);
    if (guest.loyalty >= TRUSTS_HIM && talents[talent]! >= HAS_A_TALENT) {
        ui_clear_window_text();
        text_print_message(46);
        text_put_space();
        says(139, g.ability_names(talent));
    }
    return 1;
}

/**
 * Gossip: who is in a port nearby. Returns 0 if the guest has run away, else 1. Option `hidden_ports_unmentioned`: in place of a port that the hero's story hides, the next
 * one below it.
 * @addr 1E5F:8693
 */
export function tavern_patron_gossip(): s16 {
    const done = about_job();
    if (done !== ANOTHER_GUEST) {
        return done;
    }
    const highest = uint_min(PORT_SUPPLY_FIRST - 1, u16(rand_n(8) + g.cur_port));
    const port = mentioned_from(u8(highest - uint_min(rand_n(4), highest)), false);
    let id: PersonId = 0;
    while (id < PERSONS.count && !(person_ptr(id).port === port && (person_ptr(id).nation_flags & IN_USE) !== 0)) {
        id++;
    }
    if (port === g.cur_port) {
        goes_on(47, g.liquor_names(port_economy_ptr(port).liquor));
    } else if (id < PERSONS.count) {
        goes_on(570, person_ptr(id).family_name, port_ptr(port).name);
    } else {
        goes_on(571, port_ptr(port).name);
    }
    return 1;
}

/**
 * Would he work for the hero at all? Otherwise he says why not. `check_loyalty`: 0 in the Lodge, where it doesn't matter. Returns 1 for yes.
 * @addr 1E5F:87B3
 */
export function tavern_hire_check(check_loyalty: s16): s16 {
    const refuses = (id: u16): s16 => {
        goes_on(id);
        return 0;
    };
    if (g.tavern_patron.post !== Post.none) {
        return refuses(49);
    }
    if (free_place_for_mate() === -1) {
        return refuses(140);
    }
    if (check_loyalty !== 0 && g.tavern_patron.loyalty < TRUSTS_HIM) {
        return refuses(141);
    }
    return 1;
}

/** The first free place in the list of mates, or -1. */
function free_place_for_mate(): s16 {
    for (let i = 0; i < MATES_MOST; i++) {
        if (g.mate_roster(i) === ID_NONE) {
            return i;
        }
    }
    return -1;
}

/**
 * He names his wages, between 10 and 200 gold a month, and the hero takes him or not. `worth`: his levels and his greatest ability multiplied. Returns 0
 * if he is a mate now, else 1.
 * @addr 1E5F:881E
 */
export function tavern_hire_offer_wage(worth: u16): s16 {
    const tens = u8(uint_min(20, u16(rand_n(3) + idiv16(s16(worth), 400) + 1)));
    ui_clear_window_text();
    text_print_message(142, tens * 10);
    if (!ui_yes_no()) {
        goes_on(143);
        return 1;
    }
    goes_on(144);
    const mate = g.tavern_patron;
    mate.port = ID_NONE;
    mate.fleet = g.hero.fleet;
    mate.post = Post.navigator;
    mate.loyalty = u8(uint_min(100, u16(mate.loyalty + 10)));
    const place = free_place_for_mate();
    if (place === -1) { // tavern_hire_check has looked
        return 1;
    }
    g.set_mate_roster(u16(place), g.tavern_patron_id);
    g.set_mate_wages(u16(place), tens);
    gameEvent?.({ kind: "mateHired", port: g.cur_port, mate: g.tavern_patron_id, wage: tens * 10 });
    return 0;
}

/**
 * The hero asks the guest to join his crew. He only sails with somebody who is better than himself in what he can do best, with some luck and
 * 10 % for each title. In the original these 10 % get out of hand for a high title and high levels: from 32,768 on the product counts as negative, and
 * nobody good wants to sail with such a hero (option hire_high_rank). For `check_loyalty` see tavern_hire_check. Returns 0 if he is a mate now or has
 * run away, else 1.
 * @addr 1E5F:88FE
 */
export function tavern_patron_hire(check_loyalty: s16): s16 {
    const done = about_job();
    if (done !== ANOTHER_GUEST) {
        return done;
    }
    ui_protagonist_window_open(g.hero_id);
    says(48);
    ui_window_close();
    if (tavern_hire_check(check_loyalty) === 0) {
        return 1;
    }
    const talent = greatest(abilities(g.tavern_patron));
    const worth_of = (p: Person): s16 => s16(imul16(p.sea_level + p.battle_level, abilities(p)[talent]!));
    const [worth, own] = [u16(worth_of(g.tavern_patron)), worth_of(g.hero)];
    const with_title = imul16(own, fame_ptr(g.hero_id).title);
    const limit = u16(own + idiv16(opt.hire_high_rank ? with_title : s16(with_title), 10));
    if (u16(rand_n(20) + worth) < limit) {
        return tavern_hire_offer_wage(worth);
    }
    goes_on(145);
    return 1;
}

/** Hire, in the menu for a guest. @addr 1E5F:8A17 */
export function tavern_patron_cmd_hire(): s16 {
    return tavern_patron_hire(1);
}

/** Treat, Gossip and Hire, until the player presses Esc or the guest isn't there any more. @addr 1E5F:8A1F */
export function tavern_patron_menu(): void {
    if (tavern_patron_intro() === 0) {
        return;
    }
    with_menu(GUEST_MENU, (items) => {
        let item: u8;
        do {
            item = port_building_menu(60, 104, 3, items); // the fourth text is "Duel": the game doesn't have that
        } while (item !== CANCELLED && call_handler<s16>(g.pub_patron_cmds(item)) !== 0);
    });
}

// ------------------------------------------------------------ Meet
const CROWDED = 50; // g.pub_enthusiasm

/**
 * Lists the guests whom the hero can talk to; returns how many. If there are none, somebody says so: when the mood is good a guest, who claims that there
 * is a navigator in the Lodge, even if that isn't true.
 * @addr 1E5F:8A83
 */
export function tavern_meet_list(): u16 {
    const count = tavern_collect_patrons();
    if (count !== 0 && g.list_result(0) !== ID_NONE) {
        return count;
    }
    if (g.pub_enthusiasm >= CROWDED) {
        ui_talk_random_face();
        says(38);
        ui_window_close();
    } else {
        first_mate_says(39);
    }
    return 0;
}

/** The player chooses one of them; ID_NONE for Esc. @addr 1E5F:8AC7 */
export function tavern_meet_list_window(count: u16): PersonId {
    building_restore_screen();
    return u8(choose_from_list(List.person, count) ?? ID_NONE);
}

/** Meet: one guest after another. @addr 1E5F:8AF2 */
export function tavern_cmd_meet(): void {
    for (let count; (count = tavern_meet_list()) !== 0; ) {
        const guest = tavern_meet_list_window(count);
        if (guest === ID_NONE) {
            return;
        }
        g.tavern_patron = person_ptr(guest);
        ui_person_say(guest);
        g.tavern_patron_id = guest;
        tavern_patron_menu();
        ui_window_close();
    }
}
