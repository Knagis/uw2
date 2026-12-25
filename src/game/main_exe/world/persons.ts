// New people and the hero's rivals at the end of a month (JohanLi's fleets.md and stats.md). Persons 0 to 5 are the six heroes; whoever isn't played
// is a rival with a fleet of his own.
import { G, g } from "../../gen/globals.ts";
import type { PersonId, PortId } from "../../gen/ids.ts";
import { ID_NONE, NATION_NONE, PERSONS } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { file_close, file_read, file_seek } from "../../kl/fileio/file.ts";
import { rand_n, uint_max, uint_min } from "../../kl/math.ts";
import { str_cmp } from "../../kl/str.ts";
import { idiv16, mul16, s16, s32, u16, u8 } from "../../x86/int.ts";
import { file_open_or_exit } from "../core/files.ts";
import { person_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";

/** The first person who isn't a hero. */
export const FIRST_OTHER: PersonId = 6;
/** person_t.nation_flags: this record is somebody. Otherwise a new person can be put there. */
export const EXISTS = 0x20;
/** person_t.nation_flags: never moves to another port. */
export const STAYS = 0x40;

const ABILITIES = ["leadership", "seamanship", "knowledge", "intuition", "courage", "swordplay", "charm", "luck"] as const;
const MOST = 100;

/** Adds to an ability or a level, up to 100. */
const grown = (value: u8, by: u16): u8 => u8(uint_min(u16(value + by), MOST));

// ------------------------------------------------------------ new people
const NAME_BYTES = 9;
const NAMES = 16; // first and last names for each nation in NAME.TBL
const MIXED_FACE = 0xC000; // person_t.portrait: put together from parts

/** Does somebody else have the same first and last name? */
function is_name_taken(person: Person, id: s16): boolean {
    for (let other = 0; other < PERSONS.count; other++) {
        const { family_name, given_name } = person_ptr(other);
        if (other !== id && str_cmp(u16(person.family_name), u16(family_name)) === 0 && str_cmp(u16(person.given_name), u16(given_name)) === 0) {
            return true;
        }
    }
    return false;
}

/**
 * Puts a new person into this record: a first and a last name of the nation that nobody else has together, random abilities, skills and face. `type`:
 * the character, 0 to 3; from 2 on he can become a pirate. Who had the record before only counts for the levels, which become a little higher.
 * @addr 0FC4:84DD
 */
export function sailor_generate_new(id: s16, nation: u8, type: u8): void {
    const person = person_ptr(u8(id));
    const fd = file_open_or_exit(G.str_name_tbl);
    /** Takes one of the nation's names. `from`: where its part begins among the 18 bytes of a first and a last name. */
    const draw_name = (to: u16, from: u8): void => {
        const name = u16(nation * NAMES + rand_n(NAMES));
        file_seek(fd, s32(u16(mul16(name, 2 * NAME_BYTES) + from)), 0);
        file_read(fd, to, NAME_BYTES);
    };
    do {
        draw_name(u16(person.given_name), 0);
        draw_name(u16(person.family_name), NAME_BYTES);
    } while (is_name_taken(person, id));
    file_close(fd);

    person.age = u8(rand_n(16) + 20);
    for (const ability of ABILITIES) {
        person[ability] = u8(rand_n(35) + 60);
    }
    const next_level = (before: u8): u8 => {
        const least = u16(rand_n(5) + 8);
        return u8(uint_min(uint_max(u16(rand_n(4) + before + 2), least), MOST));
    };
    person.sea_level = next_level(person.sea_level);
    person.battle_level = next_level(person.battle_level);
    person.battle_exp = person.sea_exp = 0;
    person.traits = u8((rand_n(16) << 4) + type);
    person.skills = u8(rand_n(16));
    person.nation_flags = nation | EXISTS;
    person.portrait = rand_n(0x3FFF) | MIXED_FACE;
}

const LAST_PORT: PortId = 96; // where somebody without a job can get to

/**
 * The month's end for everybody without a job: one in three goes to a port nearby (up to two places farther in the list of ports), and one in three
 * of the free records becomes a new person in Europe.
 * @addr 0FC4:8A24
 */
export function sailor_monthly_regenerate(): void {
    for (let id = FIRST_OTHER; id < PERSONS.count; id++) {
        const person = person_ptr(id);
        if ((person.nation_flags & EXISTS) === 0) {
            if (rand_n(3) === 0) {
                const type = u8(rand_n(3));
                sailor_generate_new(id, u8(rand_n(NATION_NONE)), type);
                person.port = u8(rand_n(42));
                person.fleet = ID_NONE;
            }
        } else if ((person.nation_flags & STAYS) === 0 && person.fleet === ID_NONE && person.port !== ID_NONE && rand_n(3) === 0) {
            const port = s16(person.port + rand_n(5) - 2);
            person.port = port < 0 ? 0 : port > LAST_PORT ? LAST_PORT : u8(port);
        }
    }
}

// ------------------------------------------------------------ rivals
/** Somebody has got `levels` higher levels, and his abilities grow. `battle`: 1 Battle Level, 0 Navigation Level. @addr 0FC4:8ACF */
export function rival_level_up_stats(id: PersonId, levels: s16, battle: s16): void {
    const person = person_ptr(id);
    for (let n = levels; n !== 0; n--) {
        person.leadership = grown(person.leadership, rand_n(3));
        for (const ability of battle !== 0 ? ["courage", "swordplay"] as const : ["seamanship", "knowledge", "intuition"] as const) {
            person[ability] = grown(person[ability], rand_n(5));
        }
    }
}

const PIRATE_LEADER: PersonId = 60; // Antonio Khan

/**
 * The rivals keep pace with the hero: whoever has a lower level than he gets a higher one, for Navigation, or makes up half of the difference, for
 * Battle. The leader of the pirates should be among them, but the game looks at the levels of person 6, a merchant of Portugal, and raises them,
 * while the leader of the pirates only gets better abilities. Option `rival_growth`.
 * @addr 0FC4:8B90
 */
export function time_rival_growth(): void {
    const { hero } = g;
    for (let n = 0; n <= FIRST_OTHER; n++) {
        const id = n === FIRST_OTHER ? PIRATE_LEADER : n;
        const rival = person_ptr(opt.rival_growth ? id : n);
        if (id === g.hero_id) {
            continue;
        }
        if (rival.sea_level < hero.sea_level) {
            const levels = s16(rand_n(2) - rival.sea_level + hero.sea_level + 1);
            rival.sea_level = u8(rival.sea_level + levels);
            rival_level_up_stats(id, levels, 0);
        }
        if (rival.battle_level < hero.battle_level) {
            const levels = s16(rand_n(2) + idiv16(hero.battle_level - rival.battle_level, 2) + 1);
            rival.battle_level = u8(rival.battle_level + levels);
            rival_level_up_stats(id, levels, 1);
        }
    }
}
