// Battles between the computer's fleets, which nobody sees (JohanLi's fleet-objectives.md, "Battles between computer fleets").
import { g } from "../../gen/globals.ts";
import type { FleetId, PersonId } from "../../gen/ids.ts";
import { FLEET_SHIPS, FLEETS, ID_NONE, NATION_NONE } from "../../gen/limits.ts";
import type { Fleet } from "../../gen/types.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { BATTLES_COUNT_IN } from "../../shared/rules.ts";
import { idiv16, s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { go_on_with_battle, battle_start } from "../battle/start.ts";
import { Post } from "../core/crew.ts";
import { locals, type ResumePoint } from "../core/resume.ts";
import { fleet_ptr, nation_ptr, person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { somebody_loses_fleet } from "../port/hunts.ts";
import { fleet_recalc_strength, is_ship, SHIP } from "../port/ships.ts";
import { has_won } from "./better_ships.ts";
import { escort_beside } from "./escorts.ts";
import { fleet_careers } from "./fleet_careers.ts";
import { FleetFlag, id_of, is_free_pirate, is_merchant, Order, nation_of, position } from "./fleets.ts";
import { sea_in_loaded_window } from "./local_route.ts";
import { go_home, is_hero_noble } from "./orders.ts";
import { EXISTS } from "./persons.ts";
import { pirate_has_fought } from "./pirates_at_sea.ts";

const MIXED_FACE = 0xC000; // person_t.portrait: nobody special
const PORTS_IN_EUROPE = 42;

/**
 * A fleet has lost all its ships, and its commander looks for a job in a port somewhere in Europe. Those without a face of their own, and one in ten
 * of the others, are gone. Option `guild_jobs`: the hero gets nothing any more for the pirate whom the Guild wants. Option `royal_missions`: the ruler
 * names another captain.
 * @addr 0FC4:A790
 */
export function npc_fleet_defeated(fleet: Fleet): void {
    fleet.flags &= ~FleetFlag.active;
    const person = person_ptr(fleet.admiral);
    somebody_loses_fleet(fleet.admiral, false);
    person.post = Post.none;
    person.fleet = ID_NONE;
    if ((person.portrait & MIXED_FACE) === 0 && rand_n(10) !== 0) {
        person.port = u8(rand_n(PORTS_IN_EUROPE));
    } else {
        person.port = ID_NONE;
        person.nation_flags &= ~EXISTS;
    }
    fleet.admiral = ID_NONE;
}

/** Shots hit a fleet: from its last ship on, each takes as much as it can, and sinks. Returns how many. `on_sunk` is called for each. */
function take_damage(fleet: Fleet, damage: u16, on_sunk?: () => void): u8 {
    let sunk: u8 = 0;
    for (let i = FLEET_SHIPS - 1; i >= 0; i--) {
        const ship = fleet.ships(i);
        if (!is_ship(ship)) {
            continue;
        }
        if (ship.durability > damage) {
            ship.durability = u8(ship.durability - damage);
            break;
        }
        damage = u16(damage - ship.durability);
        ship.status &= ~SHIP;
        sunk++;
        on_sunk?.();
    }
    fleet_recalc_strength(fleet);
    return sunk;
}

/** Option `livelier_seas`: a merchant who has lost ships or was robbed by pirates isn't rich any more, whatever he still has. */
function is_robbed(id: FleetId): void {
    if (fleet_careers.of(id).is_rich) {
        fleet_careers.change(id, { is_rich: false });
    }
}

/** With each ship that sinks, a fifth of the goods and of the money changes hands, as much as the winner has room for. */
function loot(from: Fleet, to: Fleet): void {
    const goods = u16(idiv16(s16(from.cargo_qty), 5));
    from.cargo_qty = u16(from.cargo_qty - goods);
    to.cargo_qty = u16(to.cargo_qty + uint_min(u16(1000 - to.cargo_qty), goods));
    to.cargo_goods = from.cargo_goods;
    const money = udiv16(from.money, 5);
    from.money = u16(from.money - money);
    to.money = u16(to.money + uint_min(u16(60_000 - to.money), money));
}

/**
 * After a battle two nations like each other 2 or 3 less. The attacker's should be one of them, but it's that of the fleet that was in a port last;
 * and if the other fleet is gone, its commander's "nation" is 25, and what becomes less is the number of the port where the merchants of some nation
 * are going. Option `battle_nations`.
 */
function worsen_relations(attacker: u8, defender: u8): void {
    const less = (nation: u8, other: u8): void => {
        const loss = u16(rand_n(2) + 2);
        const friendship = nation_ptr(nation).friendship(other);
        nation_ptr(nation).set_friendship(other, u8(friendship - uint_min(friendship, loss)));
    };
    if (attacker < NATION_NONE) {
        less(attacker, defender);
        if (defender < NATION_NONE) {
            nation_ptr(defender).set_friendship(attacker, nation_ptr(attacker).friendship(defender));
        }
    } else if (defender < NATION_NONE) {
        less(defender, attacker);
    }
}

/**
 * The hero is attacked. Only if he has a title or a story wants it, and only in the loaded piece of the map. If this fleet is still there after the battle, it goes home with a chance of one in three, or attacks
 * again in its next turn; one that hunts for good, or for a story, always does. `from`: go on with the battle of a snapshot.
 */
export function attack_hero(fleet: Fleet, from?: ResumePoint): void {
    const is_story = (): boolean => (fleet.flags & FleetFlag.story) !== 0;
    if (from || is_story() || is_hero_noble()) {
        if (from) {
            go_on_with_battle();
        } else {
            mouse_hide();
            locals.attacking_fleet = u8(udiv16(fleet.p - FLEETS.base, FLEETS.size));
            battle_start(fleet.admiral, g.hero_id, ID_NONE, ID_NONE);
        }
        mouse_show();
        if ((fleet.flags & FleetFlag.active) === 0 || is_story() || fleet.mission === Order.hunt_for_good || rand_n(3) !== 0) {
            return;
        }
    }
    go_home(fleet);
}

const DAY = { from: 18, to: 54 } as const; // 6:00 to 18:00

/**
 * A fleet has met the one of this commander, and they fight, if it's between 6:00 and 18:00. Both lose a tenth of the other's strength. Out of the
 * hero's sight a good sailor can escape. Whatever happens, the attacker goes home then, unless it hunts for good.
 *
 * Out of his sight each fleet has its turn once a day, in the step with its own number, so in the original fleets 1 to 16 and from 53 on, among them all pirates, never fight there. With `livelier_seas` the time of the day
 * doesn't matter there.
 * @addr 0FC4:A7DE
 */
export function fleet_auto_battle(admiral: PersonId, fleet: Fleet): void {
    fights(admiral, fleet);
}

/**
 * The same; returns whether they have fought. With `livelier_seas` the escort beside a merchant fights in his place, the stronger one has won (see better_ships.ts), and a battle with pirates, or most of those
 * between nations, costs no friendship: there are many more of them than in the original. A pirate who has beaten a merchant gets a fifth of what he has, even if no ship has sunk.
 */
export function fights(admiral: PersonId, fleet: Fleet): boolean {
    const person = person_ptr(admiral);
    const escort = escort_beside(person.fleet);
    const other = fleet_ptr(escort ?? person.fleet);
    const defender = nation_of(person.fleet);
    const [damage, own_damage] = [udiv16(fleet.power, 10), udiv16(other.power, 10)];
    const is_seen = sea_in_loaded_window(position(fleet)) !== 0;
    if ((g.time_tick < DAY.from || g.time_tick >= DAY.to) && (is_seen || !opt.livelier_seas)) {
        return false;
    }
    const goes_home = fleet.mission !== Order.hunt_for_good;
    if (is_seen) {
        if (admiral === g.hero_id) {
            attack_hero(fleet);
            return false;
        }
    } else if (admiral === g.hero_id) {
        return false;
    } else if (u8(rand_n(150)) < person.seamanship) { // escaped
        if (goes_home) {
            go_home(fleet);
        }
        return false;
    }

    if (goes_home) {
        go_home(fleet);
    }
    if (other.flags & FleetFlag.story || (other.flags & FleetFlag.active) === 0 || other.flags & FleetFlag.in_port) {
        return false;
    }
    const attacker = fleet.admiral, defends = other.admiral;
    const sunk = take_damage(other, damage, () => loot(other, fleet));
    if (sunk > 0) {
        is_robbed(id_of(other));
    }
    if (damage !== own_damage) {
        has_won(id_of(damage > own_damage ? fleet : other));
    }
    const is_robbery = is_free_pirate(id_of(fleet)) && is_merchant(person.fleet) && damage > own_damage;
    if (is_robbery && (sunk === 0 || escort !== undefined)) { // in the original only ships that sink are worth something, and hardly any does
        loot(fleet_ptr(person.fleet), fleet);
        is_robbed(person.fleet);
    }
    const is_destroyed = (other.flags & FleetFlag.active) === 0;
    if (is_destroyed) {
        npc_fleet_defeated(other);
        go_home(fleet);
    }
    const own_sunk = take_damage(fleet, own_damage);
    const is_lost = (fleet.flags & FleetFlag.active) === 0;
    if (is_lost) {
        npc_fleet_defeated(fleet);
    } else {
        pirate_has_fought(id_of(fleet), fleet, { has_attacked: true, has_robbed: is_robbery, is_beaten: damage < own_damage });
    }
    if (!is_destroyed) {
        pirate_has_fought(id_of(other), other, { has_attacked: false, has_robbed: false, is_beaten: damage > own_damage });
    }
    if (opt.livelier_seas && (nation_of(g.fleet_skip) === NATION_NONE || defender === NATION_NONE || rand_n(BATTLES_COUNT_IN) !== 0)) {
        // nothing changes between two nations
    } else if (opt.battle_nations) {
        worsen_relations(nation_of(g.fleet_skip), defender);
    } else {
        worsen_relations(g.port_fleet_nation, nation_of(person.fleet));
    }
    gameEvent?.({ kind: "fleetsFought", attacker, defender: defends, attacker_lost: own_sunk, defender_lost: sunk, attacker_defeated: is_lost, defender_defeated: is_destroyed });
    return true;
}
