// Option `auto_sail_by_name`: Navigation > Auto Sail lists the ports by name, and a letter jumps. In the live game at sea. Without the option the list is compared with the original in the
// decomp repo (tools/port/tests/sea_destination.py).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { PERSONS, PORTS, SAVE_HEADER_SIZE, STATE_BASE } from "../src/game/gen/limits.ts";
import { plainText, setTextShown } from "../src/game/machine/text_trace.ts";
import { port_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, STREET, toSea, toStreet } from "./live-walk.ts";

const ENTER = 0x1C0D, F4 = 0x3E00, DOWN = 0x5000;
const [A, L, Q, U, CAPITAL_L] = [0x1E61, 0x266C, 0x1071, 0x1675, 0x264C];
const AT_SEA = STREET + 12_000;
/** The menu and the list take their time to open. */
const PAUSE = 1000;

/** A saved game at sea; the hero knows all ports, and person 120 is his first mate, with Celestial Navigation. */
const saves = ((): Uint8Array => {
    const file = gameAtSea(), at = (addr: number): number => SAVE_HEADER_SIZE + addr - STATE_BASE;
    const MATE = 120, person = PERSONS.base + MATE * PERSONS.size, FIRST_MATE = 3, CELESTIAL_NAVIGATION = 0x10;
    file[at(G.mate_roster)] = MATE;
    file[at(person + 0x24)] = 0; // in the hero's fleet
    file[at(person + 0x26)] = FIRST_MATE;
    file[at(person + 0x28)]! |= CELESTIAL_NAVIGATION;
    return file;
})();

afterEach(() => {
    setOption("auto_sail_by_name", false);
    setTextShown(undefined);
});

const port_name = (id: number): string => plainText(port_ptr(id).name);

interface Chosen {
    /** The first rows of the list, as they were written. */
    readonly rows: string[];
    /** The rows that the cursor is on after each key. */
    readonly cursor: string[];
    /** The port where the fleet sails then. */
    readonly to: string;
}

/** Opens Auto Sail at sea, presses these keys in the list, and Enter. */
function choose(option: boolean, keys: readonly number[]): Chosen {
    const player = toSea(toStreet(new Player()), STREET + 1000);
    const all = [F4, ENTER, ...keys, ENTER];
    all.forEach((key, i) => player.plan({ at: AT_SEA + PAUSE * i, input: { key } }));
    const names = new Set(Array.from({ length: PORTS.count }, (_, id) => port_name(id)));
    const rows: string[] = [], cursor: string[] = [];
    setTextShown(({ text }) => player.real >= AT_SEA + PAUSE && rows.length < 10 && names.has(text) && rows.push(text)); // in the list
    let to = "";
    player.onPublish = () => {
        if (cursor.length < keys.length && player.real > AT_SEA + PAUSE * (2.5 + cursor.length)) { // half way to the next key
            cursor.push(port_name(g.list_result(g.list_windows(g.list_type).first_row + g.menu_cursor)));
        }
        if (player.real > AT_SEA + PAUSE * (all.length + 1)) {
            const { dest_x, dest_y } = g.hero_fleet;
            to = Array.from({ length: PORTS.count }, (_, id) => id).filter((id) => port_ptr(id).x === dest_x && port_ptr(id).y === dest_y).map(port_name).join();
            throw new Enough();
        }
    };
    const { game } = liveGame(player, saves);
    setOption("auto_sail_by_name", option);
    assert.throws(() => game.start(), Enough);
    return { rows, cursor, to };
}

test("the ports in alphabetical order; a letter goes to the first one with it, again to the next, and around", () => {
    const { rows, cursor, to } = choose(true, [L, L, L, CAPITAL_L, L, L, L, Q, U, A, DOWN, L]);
    assert.deepEqual(rows, ["Abidjan", "Aden", "Alexandria", "Algiers", "Amboa", "Amsterdam", "Antwerp", "Argin", "Athens", "Azov"]);
    assert.deepEqual(cursor, ["Leveque", "Lisbon", "London", "Luanda", "Lubeck", "Lushun", "Leveque", "Quatar", "Quatar", "Abidjan", "Aden", "Leveque"], "nothing begins with U");
    assert.equal(to, "Leveque");
});

test("without the option the original's order, and letters do nothing", () => {
    const { rows, cursor, to } = choose(false, [L, Q, DOWN]);
    assert.deepEqual(rows.slice(0, 3), ["Lisbon", "Seville", "Istanbul"]);
    assert.deepEqual(cursor, ["Lisbon", "Lisbon", "Seville"]);
    assert.equal(to, "Seville");
});
