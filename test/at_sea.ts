// A saved game for tests of the time at sea.
import { G } from "../src/game/gen/globals.ts";
import { DISCOVERIES, FAME, FLEETS, ID_NONE, PERSONS, PORTS, SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, SHIPS, STATE_BASE, SUPPLIES, type Table } from "../src/game/gen/limits.ts";

/** In the list at the start of the file: the size of a line, and where the port is in it. */
const LINE = 15, PORT = 12;
const line = (slot: number): number => 1 + slot * LINE;
const game = (slot: number): number => SAVE_HEADER_SIZE + slot * SAVE_SLOT_SIZE;

/** Writes these bytes into the saved state of the game. */
const write = (file: Uint8Array, slot: number, at: number, ...bytes: readonly number[]): void => file.set(bytes, game(slot) + at - STATE_BASE);

/** The fleet of pirates that can be there, too. */
export const PIRATES = 64;

const FLEET_AT = 0x24; // person_t

/** The hero, number 0 in his nation, commands a ship with 20 sailors, and water and food for months. Without a ship the game would be over at midnight. */
function give_ship(file: Uint8Array, slot: number): void {
    const FLEET_SHIPS_AT = 0x2B, NAME_SIZE = 0x11, CAPTAIN_AT = 0x1B;
    const LATIN_RIG = 2, SHIP = 0x10;
    write(file, slot, FLEETS.base + FLEET_SHIPS_AT, 20, 0, 60, 60, 60, 60, 0, 0, SHIP); // fleet_t.ships[0]
    write(file, slot, SUPPLIES.base, 0xE8, 3, 0xE8, 3); // supply_t: 100 barrels of each
    write(file, slot, SUPPLIES.base + CAPTAIN_AT, 0, 100);
    write(file, slot, SHIPS.base + NAME_SIZE, LATIN_RIG, 0, 0, 20, 0, 200, 0); // ship_t: type, flags, room for guns, sailors and cargo
}

/** The hero's ship in this saved game has room for so many sailors, and they are on it. */
export function withSailors(file: Uint8Array, slot: number, sailors: number): Uint8Array {
    const FLEET_SHIPS_AT = 0x2B, NAME_SIZE = 0x11, ROOM_AT = NAME_SIZE + 3;
    const changed = Uint8Array.from(file);
    write(changed, slot, FLEETS.base + FLEET_SHIPS_AT, sailors);
    write(changed, slot, SHIPS.base + ROOM_AT, sailors);
    return changed;
}

/** Fleet 64 at the same place, with these orders. The hero has a title, so he is worth attacking. */
function pirates(file: Uint8Array, slot: number, orders: number): void {
    const HUNTER = PIRATES, ACTIVE = 1, HAS_NO_WAY = 0x62, BARON = 3, TITLE_AT = 0x0D;
    const hero = game(slot) + FLEETS.base - STATE_BASE, place = [...file.subarray(hero, hero + 4)];
    write(file, slot, FLEETS.base + 0x29, ACTIVE);
    write(file, slot, FAME.base + TITLE_AT, BARON);
    const at = FLEETS.base + HUNTER * FLEETS.size;
    write(file, slot, at, ...place, ...place, ...place); // where it is, where it sails to, and its waypoint
    write(file, slot, at + 0x0C, 0, HAS_NO_WAY, 0, 0);
    write(file, slot, at + 0x1B, orders, 0); // the hero is person 0
    write(file, slot, at + 0x29, ACTIVE);
}

/** For every record of this table: its flags get these bits, too. */
function mark(file: Uint8Array, slot: number, table: Table, flags: number, bits: number): void {
    for (let i = 0; i < table.count; i++) {
        file[game(slot) + table.base + i * table.size + flags - STATE_BASE]! |= bits;
    }
}

/**
 * A KOUKAI2.DAT where the game of slot `from` is also in slot `to` (from 0 on), but there it was saved at sea. The hero has a ship and knows all ports and
 * villages, so nobody calls him when one comes in sight. `orders`: what pirates want at the same place (fleet_t.mission, see Order); those that hunt attack him at once, unless it's night.
 */
export function withGameAtSea(file: Uint8Array, from: number, to: number, orders?: number): Uint8Array {
    const changed = Uint8Array.from(file);
    changed.copyWithin(line(to), line(from), line(from + 1));
    changed.copyWithin(game(to), game(from), game(from + 1));
    changed[line(to) + PORT] = ID_NONE;
    changed[game(to) + G.cur_port - STATE_BASE] = ID_NONE;
    give_ship(changed, to);
    mark(changed, to, PORTS, 0x13, 0x10);
    mark(changed, to, DISCOVERIES, 6, 0x40);
    if (orders !== undefined) {
        pirates(changed, to, orders);
    }
    return changed;
}

/** The hero of this saved game isn't at sea but in this port, one step below the door of the Harbor or of another building. `doors`: ZA_DAT.DAT. */
export function withHeroAtHarbor(file: Uint8Array, slot: number, port: number, doors: Uint8Array, building = 3): Uint8Array {
    const changed = Uint8Array.from(file), SAVED_THERE = 0x82, LAST_VIEW = 72;
    const [x, y] = doors.subarray(24 * port + 2 * building) as unknown as [number, number];
    const [view_x, view_y] = [Math.min(Math.max(x - 12, 0), LAST_VIEW), Math.min(Math.max(y - 13, 0), LAST_VIEW)];
    changed[line(slot) + PORT] = port;
    write(changed, slot, G.cur_port, port, SAVED_THERE);
    write(changed, slot, G.town_view_x, view_x, 0, view_y, 0, x - view_x, 0, y + 1 - view_y, 0);
    write(changed, slot, SUPPLIES.base + 8, 25, 50); // somebody at the helm
    return changed;
}

const SKILLS_AT = 0x28, CELESTIAL_NAVIGATION = 0x10; // person_t.skills
/** The hero of this saved game, Joao, wears a Sextant and knows Celestial Navigation (option `wheel_position`). */
export function withSextant(file: Uint8Array, slot: number): Uint8Array {
    const SEXTANT = 21, SPARE_AT = 6;
    const changed = Uint8Array.from(file);
    write(changed, slot, G.inventory, SEXTANT);
    write(changed, slot, G.snr_shared + SPARE_AT, SEXTANT);
    write(changed, slot, PERSONS.base + SKILLS_AT, CELESTIAL_NAVIGATION);
    return changed;
}

/** The hero of this saved game has this chief navigator, who knows Celestial Navigation, and no other mates before him. */
export function withNavigator(file: Uint8Array, slot: number, person: number): Uint8Array {
    const POST_AT = 0x26, CHIEF_NAVIGATOR = 5;
    const changed = withMates(file, slot, person);
    write(changed, slot, PERSONS.base + person * PERSONS.size + POST_AT, CHIEF_NAVIGATOR);
    write(changed, slot, PERSONS.base + person * PERSONS.size + SKILLS_AT, CELESTIAL_NAVIGATION);
    return changed;
}

/** So many of these goods are on the first ship of this saved game, in the first of its places. */
export function withGoods(file: Uint8Array, slot: number, goods: number, amount: number): Uint8Array {
    const changed = Uint8Array.from(file), AMOUNT_AT = 0x0C, GOODS_AT = 0x16;
    write(changed, slot, SUPPLIES.base + GOODS_AT, goods);
    write(changed, slot, SUPPLIES.base + AMOUNT_AT, amount & 0xFF, amount >> 8);
    return changed;
}

/** The hero of this saved game has these people on his ship. They have duties there, so they can become captains of other ships. */
export function withMates(file: Uint8Array, slot: number, ...mates: readonly number[]): Uint8Array {
    const POST_AT = 0x26, BOOKKEEPER = 4;
    const changed = Uint8Array.from(file);
    mates.forEach((person, i) => {
        write(changed, slot, G.mate_roster + i, person);
        write(changed, slot, PERSONS.base + person * PERSONS.size + FLEET_AT, 0);
        write(changed, slot, PERSONS.base + person * PERSONS.size + POST_AT, BOOKKEEPER + i);
    });
    return changed;
}

/** A ship that the hero gets besides his own: so many sailors, and the shares of them at the helm and on lookout in percent. */
export interface MoreShip {
    readonly sailors: number;
    readonly helm?: number;
    readonly lookout?: number;
}

/**
 * The hero of this saved game has these ships besides his own, each without guns, commanded by one of these mates (persons, as many as ships), named "Ship 2", "Ship 3", ...
 */
export function withShips(file: Uint8Array, slot: number, ships: readonly MoreShip[], captains: readonly number[]): Uint8Array {
    const FLEET_SHIPS_AT = 0x2B, SLOT_SIZE = 9, SHIP = 0x10, NAME_SIZE = 0x11, LATIN_RIG = 2, POST_AT = 0x26, CAPTAIN = 2;
    const changed = Uint8Array.from(file);
    ships.forEach(({ sailors, helm = 0, lookout = 0 }, i) => {
        const n = i + 1, person = captains[i]!;
        write(changed, slot, FLEETS.base + FLEET_SHIPS_AT + n * SLOT_SIZE, sailors & 0xFF, sailors >> 8, 60, 60, 60, 60, 0, n, SHIP);
        write(changed, slot, SHIPS.base + n * SHIPS.size, ...[...`Ship ${n + 1}`].map((c) => c.charCodeAt(0)), 0);
        write(changed, slot, SHIPS.base + n * SHIPS.size + NAME_SIZE, LATIN_RIG, 0, 0, sailors & 0xFF, sailors >> 8, 200, 0);
        const supply = SUPPLIES.base + n * SUPPLIES.size;
        write(changed, slot, supply, 0xE8, 3, 0xE8, 3, 0, 0, 0, 0, lookout, helm);
        write(changed, slot, supply + 0x1B, person, 100);
        write(changed, slot, G.mate_roster + i, person);
        write(changed, slot, PERSONS.base + person * PERSONS.size + FLEET_AT, 0);
        write(changed, slot, PERSONS.base + person * PERSONS.size + POST_AT, CAPTAIN);
    });
    return changed;
}

/** The pirates of this saved game have these ships, all without guns: so many sailors, and so durable. */
export function piratesHave(file: Uint8Array, slot: number, ...ships: readonly (readonly [sailors: number, durability: number])[]): Uint8Array {
    const FLEET_SHIPS_AT = 0x2B, SLOT_SIZE = 9, SHIP = 0x10, TEMPLATE = 48; // a nao
    const changed = Uint8Array.from(file);
    for (let i = 0; i < 10; i++) {
        const [sailors, durability] = ships[i] ?? [0, 0];
        write(changed, slot, FLEETS.base + PIRATES * FLEETS.size + FLEET_SHIPS_AT + i * SLOT_SIZE, sailors, 0, durability, durability, 60, 60, 0, TEMPLATE, i < ships.length ? SHIP : 0);
    }
    return changed;
}

/** The pirates of this saved game are so many tiles west of the hero. */
export function piratesAway(file: Uint8Array, slot: number, tiles: number): Uint8Array {
    const changed = Uint8Array.from(file), at = FLEETS.base + PIRATES * FLEETS.size;
    const x = new DataView(changed.buffer).getUint16(game(slot) + at - STATE_BASE, true) - tiles;
    write(changed, slot, at, x & 0xFF, x >> 8);
    return changed;
}

/** The hero's fleet of this saved game at sea is at x, y, and the view around it, as sea_view_recentre would put it. */
export function withFleetAt(file: Uint8Array, slot: number, x: number, y: number): Uint8Array {
    const changed = Uint8Array.from(file), PART = 720, VIEW = 24, CENTRE = 11, HEIGHT = 1080;
    const part = Math.floor(x / PART) * PART;
    const view_x = Math.min(Math.max(x - CENTRE, part), part + PART - VIEW), view_y = Math.min(Math.max(y - CENTRE, 0), HEIGHT - VIEW);
    write(changed, slot, FLEETS.base, x & 0xFF, x >> 8, y & 0xFF, y >> 8);
    write(changed, slot, G.view_x, view_x & 0xFF, view_x >> 8, view_y & 0xFF, view_y >> 8);
    return changed;
}
