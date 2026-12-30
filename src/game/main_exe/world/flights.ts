// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): a pirate who sees war fleets that are stronger than he is gives up what he does and sails away from them, best towards his port. Whom he has hunted he has
// lost. Some time after they are out of his sight he goes on. Whether he gets away is a matter of speed and wind.
//
// Meanwhile he is out to rob merchants for the DOS game (Order.attack_merchants), or sails home.
import type { FleetId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST } from "../../gen/limits.ts";
import { CELL } from "../../gen/sea_cells.ts";
import type { Fleet } from "../../gen/types.ts";
import { CHASE } from "../../shared/rules.ts";
import { type u16, u8 } from "../../x86/int.ts";
import { fleet_ptr, port_ptr } from "../core/tables.ts";
import { fleet_strength } from "../port/royal_fleet.ts";
import { fleet_careers } from "./fleet_careers.ts";
import { destination, is_at_sea, is_livelier, is_war_fleet, Order, type Place, tiles_apart } from "./fleets.ts";
import { cruise_to, go_home } from "./orders.ts";
import { cell_at, cells_around, short_way, water_in, whole_sea } from "./sea_ways.ts";

/** Is this war fleet by itself stronger than that one? */
export const is_stronger = (war_fleet: FleetId, pirate: FleetId): boolean => fleet_strength(war_fleet) > fleet_strength(pirate);

/** The war fleets that this pirate sees, if they are stronger than he is, all together: the nearest first. */
function feared_ones(id: FleetId, fleet: Fleet): Fleet[] {
    const near: [far: u16, strength: u16, fleet: Fleet][] = [];
    for (let other: FleetId = 0; other < FLEET_PIRATE_FIRST; other++) {
        const one = fleet_ptr(other), far = tiles_apart(one, fleet);
        if (far <= CHASE.sees && is_war_fleet(other) && is_livelier(other) && is_at_sea(one) && one.mission !== Order.lie_in_wait) {
            near.push([far, fleet_strength(other), one]);
        }
    }
    const are_stronger = near.length > 0 && near.reduce((sum, [, strength]) => sum + strength, 0) > fleet_strength(id);
    return are_stronger ? near.toSorted(([a], [b]) => a - b).map(([, , one]) => one) : [];
}

/** So many cells he sails before he looks for another place, the same in tiles, the longest way there, and so many places he looks at. */
const FAR: u16 = 6, FAR_TILES: u16 = 18, WAY: u16 = 12, TRIES = 4;
/** Some water that isn't nearer to `enemy` than it is to him, as near to his port as possible. Undefined: there is none. */
function refuge(fleet: Fleet, enemy: Place, home: Place): Place | undefined {
    const here = cell_at(fleet), sea = whole_sea();
    const all = cells_around(here, FAR).filter((cell) => sea.is_open(cell)).map((cell) => [cell, water_in(cell)] as const).filter(([, place]) => tiles_apart(place, enemy) >= tiles_apart(place, fleet));
    const some = all.toSorted(([, a], [, b]) => tiles_apart(a, home) - tiles_apart(b, home)).slice(0, TRIES);
    return some.find(([cell]) => short_way(here, [cell], WAY) !== undefined)?.[1];
}

/** So many steps of the time after he has last seen them he goes on with what he did. */
const CALM: u8 = 36;
/**
 * He looks around, `passed` steps of the time after he has done it last. True: he is fleeing. `goes_on`: he isn't any more, and needs his orders again; `loses_prey`: he gives up whom he hunts.
 */
export function flees(id: FleetId, fleet: Fleet, passed: u8, { goes_on, loses_prey }: { readonly goes_on: () => void; readonly loses_prey: () => void }): boolean {
    const { flees: left } = fleet_careers.of(id), [enemy] = feared_ones(id, fleet), to = destination(fleet);
    if (!enemy) {
        if (left > passed) {
            fleet_careers.change(id, { flees: u8(left - passed) });
        } else if (left > 0) {
            fleet_careers.change(id, { flees: 0 });
            goes_on();
        }
        return left > 0;
    }
    if (left > 0 && tiles_apart(to, enemy) > tiles_apart(to, fleet) && tiles_apart(to, fleet) > CELL) {
        fleet_careers.change(id, { flees: CALM });
        return true;
    }
    const home = port_ptr(fleet.home_port), is_at_home = tiles_apart(home, fleet) <= FAR_TILES && tiles_apart(home, enemy) >= tiles_apart(home, fleet);
    const place = is_at_home ? home : refuge(fleet, enemy, home);
    if (!place) {
        return false;
    }
    loses_prey();
    fleet_careers.change(id, { flees: CALM });
    if (is_at_home) {
        go_home(fleet);
    } else {
        cruise_to(fleet, place);
    }
    return true;
}
