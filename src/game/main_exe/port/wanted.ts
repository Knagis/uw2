// Somebody with a fleet of his own whom the hero is to beat: the pirate whom the Guild wants (pirates.ts), or the captain whom his ruler wants beaten (royal_fleet.ts; decomp repo,
// docs/port/guild_pirates.md and royal_missions.md). He waits at sea near the port where he was seen, and everybody knows where that is.
import type { FleetId, PersonId } from "../../gen/ids.ts";
import type { Fleet, Person } from "../../gen/types.ts";
import { s16, type u16 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";
import { text_print_ours } from "../core/our_texts.ts";
import { fleet_ptr, person_ptr, port_ptr } from "../core/tables.ts";
import { text_format_lat_long } from "../sea/position.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_clear_window_text } from "../ui/talk.ts";
import { lie_in_wait } from "../world/orders.ts";
import { EXISTS } from "../world/persons.ts";
import { roads_of } from "../world/sea_distance.ts";
import { Beaten } from "./job_terms.ts";
import { port_of_pirate } from "./pirate_offers.ts";

/** Who he is: his record, his fleet, and his face together. */
export interface Hunted {
    readonly commander: PersonId;
    readonly fleet: FleetId;
    /** person_t.portrait. */
    readonly face: u16;
    /** What is known of him so far. */
    readonly beaten: Beaten;
}

/** What has become of him. If his record is somebody else's by now, or he has another fleet or none, it wasn't the hero who has taken it from him. */
export function fate_of({ commander, fleet, face, beaten }: Hunted): Beaten {
    const person = person_ptr(commander), is_still_he = (person.nation_flags & EXISTS) !== 0 && person.portrait === face && person.fleet === fleet;
    return beaten === Beaten.no && !is_still_he ? Beaten.by_others : beaten;
}

/** From now on he lies in wait near the port where he is. */
export function waits_for_hero(fleet: Fleet): void {
    const port = port_of_pirate(fleet);
    lie_in_wait(fleet, port, roads_of(port));
}

/** The names of somebody, for a text. */
export const names_of = ({ given_name, family_name }: Person): [number, number] => [given_name, family_name];

/** A guest in the Pub tells near which port he is, and where that is. */
export function guest_tells_where({ commander, fleet }: Hunted): void {
    const { name, x, y } = port_ptr(port_of_pirate(fleet_ptr(fleet)));
    text_print_ours("pirate_near", ...names_of(person_ptr(commander)), name);
    ui_wait_key_caret();
    ui_clear_window_text();
    text_print_message(600, name);
    text_format_lat_long(s16(x), s16(y));
    ui_wait_key_caret();
}
