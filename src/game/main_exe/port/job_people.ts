// Option `job_person_exists`: Collect Debt and the search for the ruler's treasure draw somebody among the people who look for work in the ports (persons 79 to 119). Whoever has lost his fleet to the hero and
// has no face of his own doesn't exist any more, but his record still has a port, so he can be drawn, and nobody ever meets him.
import type { PersonId, PortId } from "../../gen/ids.ts";
import { PERSONS } from "../../gen/limits.ts";
import { u8 } from "../../x86/int.ts";
import { person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { EXISTS } from "../world/persons.ts";

/** Persons from this one on look for work in the ports, unless they command a fleet or sail with the hero. */
export const LOOKING_FOR_WORK_FIRST = 79;
/** Ports 0 to 41 are in Europe, Africa and the Middle East, as far as the Mediterranean; the others overseas. */
export const EUROPEAN_PORTS = 42;
/** Nobody asks for somebody in the ports after this one. */
const LAST_PORT: PortId = 96;

export const does_exist = (person: PersonId): boolean => (person_ptr(person).nation_flags & EXISTS) !== 0;

/** Is anybody left for whom a story can look in these ports? If not, it must take whoever it gets, or it would draw for ever. */
function is_anybody_left(is_overseas: boolean): boolean {
    for (let id: PersonId = LOOKING_FOR_WORK_FIRST; id < PERSONS.count; id++) {
        const { port } = person_ptr(id);
        if (does_exist(id) && port <= LAST_PORT && port >= EUROPEAN_PORTS === is_overseas) {
            return true;
        }
    }
    return false;
}

/** With the option: a job can't be about this person, because the record is nobody at the moment. */
export function is_gone(person: PersonId): boolean {
    return opt.job_person_exists && !does_exist(person) && is_anybody_left(u8(person_ptr(person).port) >= EUROPEAN_PORTS);
}
