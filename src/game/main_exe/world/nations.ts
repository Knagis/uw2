// The six nations and the pirates at the end of a month: how powerful they are, whom they are out to get, what their fleets do next month, how they
// get on with each other, and what the hero's friends among the rulers have for him (JohanLi's friendship.md).
import { g } from "../../gen/globals.ts";
import type { NationId, PortId } from "../../gen/ids.ts";
import { ID_NONE, NATION_NONE, NATIONS, PORT_ECONOMY } from "../../gen/limits.ts";
import type { Nation, Port } from "../../gen/types.ts";
import { int_abs, rand_n, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, imul16, mul16, s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { is_unmentioned } from "../core/hidden_ports.ts";
import { fame_ptr, nation_ptr, port_economy_ptr, port_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { CONTROLLER, own_nation } from "../port/controller.ts";
import { Aid } from "../port/palace.ts";
import { ruler_ships } from "../port/ruler_ships.ts";

const PIRATES: NationId = NATION_NONE;
const PLAYER: NationId = 7; // nation_t.enemy: the hero himself

// ------------------------------------------------------------ power
const REGIONS = 8; // parts of the world, port_economy_t.region
const DEVELOPED = 300; // Industry that a nation needs in a part of the world to profit from the Economy there
const COUNTS_TWICE = 8; // port_t.flags

/**
 * How powerful the nations are (the Profit in the Guild's report): the Economy of all their ports, divided by a number for each part of the world,
 * Europe by 4, others by 1. Parts of the world where a nation has little Industry don't count. The pirates are as powerful as the average of the
 * nations.
 * @addr 0FC4:79A6
 */
export function time_national_power(): void {
    const [industry, economy] = [new Uint16Array(NATIONS.count * REGIONS), new Uint16Array(NATIONS.count * REGIONS)];
    for (let id = 0; id < PORT_ECONOMY.count; id++) {
        const [port, at] = [port_ptr(id), port_economy_ptr(id)];
        const place = (port.flags & CONTROLLER) * REGIONS + at.region;
        industry[place] = u16(industry[place]! + at.industry);
        economy[place] = u16(economy[place]! + at.commerce + (port.flags & COUNTS_TWICE ? at.commerce : 0));
    }

    let sum: s32 = 0;
    for (let nation = 0; nation < PIRATES; nation++) {
        const is_developed = (region: u8): boolean => industry[nation * REGIONS + region]! >= DEVELOPED;
        const profit = (region: u8): u16 => udiv16(economy[nation * REGIONS + region]!, g.region_income_div(region));
        let power = profit(0); // Europe always counts
        for (let region: u8 = 4; region < REGIONS && is_developed(region); region++) { // the far ones only as long as there is no gap
            power = u16(power + profit(region));
        }
        for (const region of [1, 2] as const) {
            if (is_developed(region)) {
                power = u16(power + profit(region));
            }
        }
        if ((is_developed(2) || is_developed(4)) && is_developed(3)) {
            power = u16(power + profit(3));
        }
        nation_ptr(nation).power = power;
        sum = s32(sum + s16(power));
    }
    nation_ptr(PIRATES).power = u16(ldiv(sum, PIRATES));
}

// ------------------------------------------------------------ plans
const BEST_FRIEND = 200; // fame_t.nation_fame; 100 means that a nation doesn't care

/** Does this nation want to get the hero himself? Never with a friendship of 100 or more, surely with one below 100 - `range`, and in between sometimes. */
function is_after_hero(nation: NationId, range: u16): boolean {
    const hatred = int_abs(s16(BEST_FRIEND - fame_ptr(g.hero_id).nation_fame(nation)));
    return u16(rand_n(range) + 100) < u16(hatred);
}

/**
 * Whom each nation is out to get next month: the one that is weak and that it doesn't like, or the hero. The pirates look for somebody who is
 * powerful and whom they don't like, but the original keeps only 16 bits of the numbers that it compares, so the most powerful ones seldom win.
 * Option `pirates_target`.
 * @addr 0FC4:7B3F
 */
export function nation_monthly_pick_target(): void {
    for (let id = 0; id < PIRATES; id++) {
        const nation = nation_ptr(id);
        let [target, least]: [NationId, u16] = [PIRATES, 0xFFFF];
        for (let other = 0; other < NATIONS.count; other++) {
            if (other === id) {
                continue;
            }
            const value = u16(ldiv(imul16(nation.friendship(other), s16(nation_ptr(other).power)), 100));
            if (value < least) {
                [target, least] = [other, value];
            }
        }
        const after_hero = is_after_hero(id, u16(180 - nation.aggressiveness));
        nation.enemy = after_hero && (g.hero.nation_flags & CONTROLLER) !== id ? PLAYER : target;
    }

    const pirates = nation_ptr(PIRATES);
    let [target, most]: [NationId, number] = [0, 0];
    for (let other = 0; other < PIRATES; other++) {
        const profit = mul16(s16(100 - pirates.friendship(other)), nation_ptr(other).power);
        const value = opt.pirates_target ? s32(imul16(100 - pirates.friendship(other), s16(nation_ptr(other).power))) : u16(profit);
        if (value > most) {
            [target, most] = [other, value];
        }
    }
    pirates.enemy = is_after_hero(PIRATES, 50) ? PLAYER : target;
}

/** nation_t.policy. 0 to 2 in months without an enemy. For the pirates only the last two. */
export const Policy = {
    invest: 0, invest_at_home: 1, trade: 2, hunt_hero: 3, attack_stronger: 4, attack_weaker: 5, hunt_pirates: 6, pirates_hunt_hero: 7, pirates_hunt_others: 8,
} as const;

/**
 * The nation attacks its enemy: the merchants of a stronger one, the convoys of a weaker one. If that is the hero, his nation suffers and never he
 * himself, and of the pirates only the first six fleets are hunted, because the policies for these two are overwritten at once. Option `hunt_hero`.
 * @addr 0FC4:7C73
 */
export function nation_set_policy_vs_target(nation: Nation, target: Nation): void {
    if (opt.hunt_hero && nation.enemy >= PIRATES) {
        nation.policy = nation.enemy === PLAYER ? Policy.hunt_hero : Policy.hunt_pirates;
        return;
    }
    nation.policy = s16(target.power) > s16(nation.power) ? Policy.attack_stronger : Policy.attack_weaker;
}

/** The nation's fleets invest or trade this month. @addr 0FC4:7CA5 */
export function nation_set_policy_random(nation: Nation): void {
    nation.policy = u8(rand_n(3));
}

/** Does a nation attack its enemy next month? More likely if it's aggressive, and if the enemy is weaker. The pirates always do. @addr 0FC4:7CBB */
export function time_choose_policy(): void {
    for (let id = 0; id < PIRATES; id++) {
        const nation = nation_ptr(id);
        const target = nation_ptr(nation.enemy === PLAYER ? own_nation() : nation.enemy);
        if (rand_n(s16(target.power) < s16(nation.power) ? 90 : 120) < nation.aggressiveness) {
            nation_set_policy_vs_target(nation, target);
        } else {
            nation_set_policy_random(nation);
        }
    }
    const pirates = nation_ptr(PIRATES);
    pirates.policy = pirates.enemy === PLAYER ? Policy.pirates_hunt_hero : Policy.pirates_hunt_others;
}

// ------------------------------------------------------------ where the merchants go
/** Can the merchants of nation `id` go to this port? For each policy there is one of these (the original's table g_merchant_dest_tests). 1 = yes. */
type PortTest = (id: NationId, port: PortId, nation: Nation, p: Port) => s16;

const controller_of = (p: Port): NationId => p.flags & CONTROLLER;

/** It belongs to this nation and isn't its capital. */
const is_colony_of = (owner: NationId, port: PortId, p: Port): s16 => controller_of(p) === owner && nation_ptr(owner).capital_port !== port ? 1 : 0;

/** The port belongs to nobody. @addr 0FC4:7D3F */
export function country_port_is_unowned(_id: NationId, _port: PortId, _nation: Nation, p: Port): s16 {
    return controller_of(p) === NATION_NONE ? 1 : 0;
}

/** It belongs to the nation, but isn't its capital. @addr 0FC4:7D59 */
export function country_port_is_own_noncap(id: NationId, port: PortId, nation: Nation, p: Port): s16 {
    return controller_of(p) === id && nation.capital_port !== port ? 1 : 0;
}

/** It is one of the ports from Cairo to Calicut. @addr 0FC4:7D7F */
export function country_port_is_75_to_92(_id: NationId, port: PortId, _nation: Nation, _p: Port): s16 {
    return port >= 75 && port <= 92 ? 1 : 0; // not a table size
}

/** It belongs to the hero's nation, but isn't its capital. Only with the option `hunt_hero`. @addr 0FC4:7D94 */
export function country_port_is_hero_noncap(_id: NationId, port: PortId, _nation: Nation, p: Port): s16 {
    return is_colony_of(g.hero.nation_flags & CONTROLLER, port, p);
}

/** It belongs to the nation's enemy, but isn't its capital. @addr 0FC4:7DCA */
export function country_port_matches_target(_id: NationId, port: PortId, nation: Nation, p: Port): s16 {
    return is_colony_of(nation.enemy === PLAYER ? own_nation() : nation.enemy, port, p);
}

const PORT_TESTS: readonly PortTest[] = [
    country_port_is_unowned, country_port_is_own_noncap, country_port_is_75_to_92, country_port_is_hero_noncap, country_port_matches_target,
    country_port_matches_target, country_port_is_unowned,
];
/** For each policy: which one's ports come into question if there are none of its own. For trade there always are. */
const INSTEAD: readonly u8[] = [
    Policy.invest_at_home, Policy.trade, Policy.trade, Policy.invest, Policy.invest, Policy.invest, Policy.invest_at_home,
];

/**
 * Option `livelier_seas`: all ports where the nation's policy sends merchants this month and `is_right` is true, in the order in which they are asked; if there are none, those of the policy that comes in its place.
 * Undefined: none at all.
 */
export function ports_for_merchants(id: NationId, is_right: (port: PortId) => boolean): PortId[] | undefined {
    const nation = nation_ptr(id), asked: u8[] = [];
    for (let policy = nation.policy; !asked.includes(policy); policy = INSTEAD[policy]!) {
        const ports = Array.from({ length: PORT_ECONOMY.count }, (_, port) => u8(port)).filter((port) => is_right(port) && PORT_TESTS[policy]!(id, port, nation, port_ptr(port)) !== 0);
        if (ports.length > 0) {
            return ports;
        }
        asked.push(policy);
    }
    return undefined;
}

/**
 * The port that the merchants of a nation go to next month. The ports are asked in turn, and each that is right has a chance of 1 in 5. Option `hidden_ports_unmentioned`: a
 * port that the hero's story hides is never right, so no chance is drawn for it.
 * @addr 0FC4:7E11
 */
export function nation_monthly_merchant_dest(): void {
    for (let id = 0; id < PIRATES; id++) {
        const nation = nation_ptr(id);
        let policy = nation.policy;
        let chosen: PortId = ID_NONE;
        let are_there_any = false;
        while (chosen === ID_NONE) {
            for (let port: PortId = 0; port < PORT_ECONOMY.count && chosen === ID_NONE; port++) {
                if (!is_unmentioned(port) && PORT_TESTS[policy]!(id, port, nation, port_ptr(port)) !== 0) {
                    are_there_any = true;
                    chosen = rand_n(5) === 0 ? port : ID_NONE;
                }
            }
            if (!are_there_any) {
                policy = INSTEAD[policy]!;
            }
        }
        nation.target_port = chosen;
    }
}

/** The nations' plans for the next month. @addr 0FC4:7EF2 */
export function nation_monthly_strategy(): void {
    nation_monthly_pick_target();
    time_choose_policy();
    nation_monthly_merchant_dest();
}

// ------------------------------------------------------------ with each other
/** nation_t.diplomacy: alliance and blockade, set by the stories only, and below them what the month's end makes of it. */
const ALLIED = 0x20, BLOCKADE = 0x10, MONTHLY = 0x0F;

/** What becomes of two nations this month. The other numbers mean nothing to anybody. */
const Status = { calm: 0, friendlier: 1, tense: 2, hostile: 3, conquest: 4, drawn_hostile: 7, drawn_tense: 8, drawn_tense_weaker: 9, drawn_tense_equal: 10 } as const;

/** How powerful nation i is beside j: 0 = more than twice as much, 1 = less than half, 2 = more, 3 = less or the same. */
function compare_power(i: Nation, j: Nation): u8 {
    const [own, other] = [s16(i.power), s16(j.power)];
    if (idiv16(own, 2) > other) {
        return 0;
    }
    if (idiv16(other, 2) > own) {
        return 1;
    }
    return own > other ? 2 : 3;
}

/**
 * How nation i gets on with nation j this month: looked up with their friendship, their power, and whether they are allied or have a blockade; partly
 * drawn. With a friendship of 111 or more, which takes many years, the game looks behind the end of its table and finds the ships of the merchants.
 * @addr 0FC4:7EFF
 */
export function time_diplomacy_lookup(i: NationId, j: NationId): void {
    const nation = nation_ptr(i);
    const friendship = nation.friendship(j);
    const ties = nation.diplomacy(j) & ALLIED ? 0 : nation.diplomacy(j) & BLOCKADE ? 1 : 2;
    const row = u16(u16(4 * udiv16(friendship + 9, 40)) + compare_power(nation, nation_ptr(j)));
    let status = g.relation_status_table(u16(u16(3 * row) + ties));
    switch (status) {
        case Status.drawn_hostile:
            status = rand_n(100) < friendship ? Status.hostile : Status.calm;
            break;
        case Status.drawn_tense:
            status = rand_n(100) > friendship ? Status.tense : Status.calm;
            break;
        case Status.drawn_tense_weaker:
            status = u16(rand_n(20) + 30) > friendship ? Status.tense : Status.calm;
            break;
        case Status.drawn_tense_equal:
            status = u16(rand_n(10) + 30) > friendship ? Status.tense : Status.calm;
            break;
    }
    nation.set_diplomacy(j, (nation.diplomacy(j) & ~MONTHLY & 0xFF) | status);
}

/**
 * Nation i takes a port from nation j: the last one in the list of ports that isn't its capital. Only with the option `port_seizure`; then the nation
 * that has lost it keeps only what is left of the support there, because otherwise it could get the port back at midnight.
 * @addr 0FC4:8006
 */
export function nation_seize_port(i: NationId, j: NationId): void {
    for (let n = 1; n <= PORT_ECONOMY.count; n++) {
        const id: PortId = PORT_ECONOMY.count - n;
        const port = port_ptr(id);
        if (controller_of(port) !== j || nation_ptr(j).capital_port === id) {
            continue;
        }
        port.flags = u8(port.flags & ~CONTROLLER) | i;
        const support = u8(rand_n(10) + 80);
        const economy = port_economy_ptr(id);
        economy.set_support(i, support);
        nation_ptr(i).set_seized_port(i, id);
        if (opt.port_seizure) {
            economy.set_support(j, u8(uint_min(economy.support(j), u16(100 - support))));
        }
        gameEvent?.({ kind: "portChangedHands", port: id, from: j, to: i });
        return;
    }
}

/**
 * What follows from the status of nation i towards j. Friendlier: their friendship grows by 3 to 7, if they are neither allied nor have a blockade.
 * Conquest would mean that i may take a port from j, but the game compares the number together with the bit for the blockade, so that never happens.
 * Option `port_seizure`.
 * @addr 0FC4:8098
 */
export function time_diplomacy_capture(i: NationId, j: NationId): void {
    const [nation, other] = [nation_ptr(i), nation_ptr(j)];
    switch (opt.port_seizure ? nation.diplomacy(j) & MONTHLY : nation.diplomacy(j)) {
        case Status.friendlier:
            other.set_friendship(i, u8(other.friendship(i) + rand_n(5) + 3));
            nation.set_friendship(j, other.friendship(i));
            break;
        case Status.conquest: {
            const chance = other.power === 0 ? 50 : uint_min(u16(ldiv(imul16(10, s16(nation.power)), s16(other.power))), 50);
            if (rand_n(50) < chance) {
                nation_seize_port(i, j);
            }
            break;
        }
    }
}

/** All pairs of nations. @addr 0FC4:8123 */
export function nation_monthly_relations(): void {
    for (let i = 0; i < PIRATES; i++) {
        for (let j = 0; j < PIRATES; j++) {
            if (i === j) {
                nation_ptr(i).set_diplomacy(j, 0);
            } else {
                time_diplomacy_lookup(i, j);
                time_diplomacy_capture(i, j);
            }
        }
    }
}

// ------------------------------------------------------------ for the hero
const FRIEND = 130, ENEMY = 70; // fame_t.nation_fame
const AID_MOST = 100;

/**
 * What the rulers are ready to give the hero at Gold Aid and Ship Aid: each month more, if the nation likes him, depending on his title and the
 * nation's power. Who doesn't like him any more takes it back. Option `ruler_ships`: nobody hands out these ships then, but they are counted all the same. Those for his titles are gone if his own
 * nation doesn't like him any more, or if he serves none.
 * @addr 0FC4:892C
 */
export function nation_monthly_royal_aid(): void {
    const fame = fame_ptr(g.hero_id);
    for (let id = 0; id < PIRATES; id++) {
        const nation = nation_ptr(id);
        if (fame.nation_fame(id) >= FRIEND) {
            const worth = imul16(fame.title, s16(nation.power));
            const more = (which: u8, amount: s32): void => nation.set_aid(which, u8(uint_min(u8(nation.aid(which) + amount), AID_MOST)));
            more(Aid.gold, ldiv(worth, 3000));
            more(Aid.unused, ldiv(worth, 1000));
            const ships = u16(ldiv(worth, 4000));
            nation.set_aid(Aid.ship_type, u8(uint_min(ships, 7)));
            nation.set_aid(Aid.ships, u8(nation.aid(Aid.ships) + uint_min(ships, 10)));
        } else if (fame.nation_fame(id) < ENEMY) {
            nation.set_aid(Aid.gold, 0);
            nation.set_aid(Aid.unused, 0);
            nation.set_aid(Aid.ship_type, ID_NONE);
            nation.set_aid(Aid.ships, 0);
        }
    }
    const own = own_nation();
    if (own >= PIRATES || fame.nation_fame(own) < ENEMY) {
        ruler_ships.lose();
    }
}
