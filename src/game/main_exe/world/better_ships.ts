// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): the fleets of the nations and the pirates get better ships with time. In the original only a fleet that has lost its commander gets new ones. All types are among the
// templates of the computer's ships, so the DOS game knows them.
import type { FleetId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEET_SHIPS, SHIP_TEMPLATE_FIRST } from "../../gen/limits.ts";
import type { Fleet, ShipSlot } from "../../gen/types.ts";
import { BETTER_SHIP, SHIPS, type Track, WAYS_UP } from "../../shared/rules.ts";
import { u8 } from "../../x86/int.ts";
import { fleet_ptr, ship_ptr } from "../core/tables.ts";
import { fleet_recalc_strength, is_ship } from "../port/ships.ts";
import { fleet_careers } from "./fleet_careers.ts";
import { fleet_slot_from_template } from "./fleet_refill.ts";
import { FleetKind, is_free_pirate, is_livelier, is_war_fleet, kind_of, nation_of } from "./fleets.ts";

const step_of = (ship: ShipSlot, track: Track): u8 => SHIPS[ship_ptr(ship.ship).type]![track] ?? 1;
function ships_in(fleet: Fleet): ShipSlot[] {
    const all: ShipSlot[] = [];
    for (let i = 0; i < FLEET_SHIPS; i++) {
        all.push(fleet.ships(i));
    }
    return all.filter(is_ship);
}

/** Is the average step of its ships on the trade track at least `step`? */
export function are_ships_fit(fleet: Fleet, step: u8): boolean {
    const ships = ships_in(fleet);
    return ships.length > 0 && ships.reduce((sum, ship) => sum + step_of(ship, "trade"), 0) >= step * ships.length;
}

/** So many steps of the war track the ships of one fleet are on average above those of the other: 0 to 3, any part of a step counts as a whole one; 0: not at all. */
export function steps_above(one: Fleet, other: Fleet): u8 {
    const sum = (all: readonly ShipSlot[]): number => all.reduce((steps, ship) => steps + step_of(ship, "war"), 0), [ships, others] = [ships_in(one), ships_in(other)];
    const above = sum(ships) * others.length - sum(others) * ships.length, a_step = ships.length * others.length;
    return above <= 0 ? 0 : above < a_step ? 1 : above < 2 * a_step ? 2 : 3;
}

/** A merchant has traded, or a war fleet or a pirate has won a battle. */
export function has_success(id: FleetId): void {
    if (is_livelier(id) || is_free_pirate(id)) {
        fleet_careers.change(id, { successes: u8(Math.min(fleet_careers.of(id).successes + 1, 0xFF)) });
    }
}
/** This fleet has won a battle. For a merchant that's no success. */
export function has_won(id: FleetId): void {
    if (is_war_fleet(id) || id > FLEET_PIRATE_FIRST) {
        has_success(id);
    }
}

/** The first pirate of Algiers and Tunis; those before him are at home in the Caribbean. */
const FIRST_OF_AFRICA: FleetId = 65;
/** A ship for each one that the fleet has earned: by turns the weakest and the best of those that can still get better goes up a step. In a port, where it's repaired. */
export function gets_better_ships(id: FleetId): void {
    const is_pirate = id > FLEET_PIRATE_FIRST, is_warship = is_pirate || is_war_fleet(id), fleet = fleet_ptr(id), track = is_warship ? "war" : "trade";
    const needs = is_pirate ? BETTER_SHIP.pirate_wins : is_warship ? BETTER_SHIP.wins : BETTER_SHIP.trades;
    const ways = is_pirate ? WAYS_UP.pirates[id < FIRST_OF_AFRICA ? 0 : 1]! : WAYS_UP[!is_warship ? "merchants" : kind_of(id) < FleetKind.voyaging ? "convoys" : "voyaging"][nation_of(id)]!;
    for (let now = fleet_careers.of(id); now.successes >= needs; now = fleet_careers.of(id)) {
        const ships = ships_in(fleet).filter((ship) => step_of(ship, track) < BETTER_SHIP.last_step).toSorted((a, b) => step_of(a, track) - step_of(b, track));
        const ship = now.best_next ? ships.at(-1) : ships[0];
        fleet_careers.change(id, { successes: u8(now.successes - needs), best_next: ship ? !now.best_next : now.best_next });
        if (ship) {
            ship.ship = u8(SHIP_TEMPLATE_FIRST + ways[step_of(ship, track) - 1]!);
            fleet_slot_from_template(is_warship ? 1 : 0, ship);
        }
    }
    fleet_recalc_strength(fleet);
}
