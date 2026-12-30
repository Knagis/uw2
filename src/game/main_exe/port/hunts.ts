// What the rest of the game has to tell those who want somebody beaten, the Guild (pirates.ts) and the hero's ruler (royal_fleet.ts): somebody has lost his fleet, a battle is over, a new day begins.
import type { PersonId } from "../../gen/ids.ts";
import type { Fleet } from "../../gen/types.ts";
import { fleet_ptr, person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { fleet_careers } from "../world/fleet_careers.ts";
import { Order } from "../world/fleets.ts";
import { go_home } from "../world/orders.ts";
import { Beaten } from "./job_terms.ts";
import { pirate_hunt_after_battle, pirate_loses_fleet, wanted_pirate } from "./pirates.ts";
import { captain_hunt_after_battle, captain_loses_fleet, wanted_captain } from "./royal_fleet.ts";
import { fate_of, waits_for_hero } from "./wanted.ts";

/** Somebody is about to lose his fleet, to the hero or to another one. */
export function somebody_loses_fleet(commander: PersonId, by_hero: boolean): void {
    pirate_loses_fleet(commander, by_hero);
    captain_loses_fleet(commander, by_hero);
    fleet_careers.ends(person_ptr(commander).fleet);
}

/** After a battle in which the hero has taken their fleets from these commanders. */
export function hunts_after_battle(beaten: readonly PersonId[]): void {
    pirate_hunt_after_battle(beaten);
    captain_hunt_after_battle(beaten);
}

/** Does the hero have to beat the commander of this fleet? */
const is_wanted = (fleet: Fleet): boolean => [wanted_pirate(), wanted_captain()].some((one) => one !== undefined && fate_of(one) === Beaten.no && fleet_ptr(one.fleet).p === fleet.p);

/**
 * The day of a fleet that no story commands and no hero. Whoever is wanted lies in wait near the port where he was seen, so that the hero can find him; if anything has sent him home, he turns round now.
 * With one of the two options, one who lies in wait and isn't wanted any more sails home, e.g. after the hero's exile: the game itself never gives this order but for a story.
 */
export function wanted_day(fleet: Fleet): void {
    const waits = fleet.mission === Order.lie_in_wait;
    if (is_wanted(fleet)) {
        if (!waits) {
            waits_for_hero(fleet);
        }
    } else if (waits && (opt.guild_jobs || opt.royal_missions)) {
        go_home(fleet);
    }
}
