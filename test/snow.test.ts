// Option `detailed_land`: where snow lies and when (decomp repo, docs/port/snow.md, "Checks"), and that the picture is all that changes.
import assert from "node:assert/strict";
import { afterEach, before, beforeEach, test } from "node:test";
import { climate_of_port, days_when, load_world, type World } from "../scripts/snow-map.ts";
import { PORT_POINTS } from "../scripts/climate/points.ts";
import { HEIGHT, WIDTH } from "../scripts/world.ts";
import { g } from "../src/game/gen/globals.ts";
import { PORT_SUPPLY_FIRST, PORTS } from "../src/game/gen/limits.ts";
import { plainText } from "../src/game/machine/text_trace.ts";
import { port_ptr } from "../src/game/main_exe/core/tables.ts";
import { kind_of } from "../src/game/main_exe/sea/land_pictures.ts";
import { type Climate, season_on, Snow, snow_in } from "../src/game/main_exe/sea/snow.ts";
import type { u8 } from "../src/game/x86/int.ts";

/** Tiles. The climate changes quickly at the coasts of Greenland. */
const LONGEST_LINE = 10;
const JANUARY = 0, APRIL = 3, JULY = 6, OCTOBER = 9;
const on = (climate: Climate, month: number, day: number): Snow => snow_in(climate, season_on(month as u8, (day - 1) as u8));

let world: World;
before(() => {
    world = load_world();
});

/** The tile of the world at this latitude and longitude, as the game counts them. */
const tile_at = (latitude: number, longitude: number): number => Math.round(640 - latitude * 57 / 8) * WIDTH + Math.round(longitude * 6 + 2 * WIDTH - 0x7BD) % WIDTH;
/** What lies on most of the land at most three tiles from this place; mountains don't count. */
function around(latitude: number, longitude: number, month: number, day: number): Snow {
    const middle = tile_at(latitude, longitude), counts = [0, 0, 0, 0];
    for (let row = -3; row <= 3; row++) {
        for (let column = -3; column <= 3; column++) {
            const at = middle + row * WIDTH + column, kind = kind_of(world.tiles[at] as u8);
            if (kind !== undefined && kind !== "mountain") {
                counts[on(world.climates[at]!, month, day)]!++;
            }
        }
    }
    assert.ok(Math.max(...counts) > 0, `there is land at ${latitude}, ${longitude}`);
    return counts.indexOf(Math.max(...counts)) as Snow;
}

const names = (): string[] => Array.from({ length: PORTS.count }, (_, port) => plainText(port_ptr(port as u8).name));
const port_named = (name: string): number => {
    const port = names().indexOf(name);
    assert.ok(port >= 0, name);
    return port;
};

test("the list of climates has every port where the game has it", () => {
    PORT_POINTS.forEach(({ latitude, longitude, name }, port) => {
        const { x, y } = port_ptr(port as u8), east = (x + 0x7BD) % WIDTH;
        assert.ok(Math.abs((640 - y) * 8 / 57 - latitude) < 0.1 && Math.abs((east > 1080 ? east - WIDTH : east) / 6 - longitude) < 0.1, `${port} ${name}`);
    });
});

/** The days of a year on which there is snow around a port, and on which it covers everything. */
const winter_of = (name: string): { any: number; full: number } => {
    const climate = climate_of_port(world, port_named(name));
    return {
        any: days_when((month, day) => on(climate, month, day + 1) !== Snow.none).days,
        full: days_when((month, day) => on(climate, month, day + 1) >= Snow.full).days,
    };
};

test("light snow for two to eight weeks at the northern Mediterranean, never full snow", () => {
    for (const name of ["Naples", "Athens", "Candia", "Istanbul", "Venice", "Ragusa", "Pisa", "Salonika"]) {
        const { any, full } = winter_of(name);
        assert.ok(any >= 14 && any <= 56, `${name}: ${any} days`);
        assert.equal(full, 0, name);
    }
});

test("snow lies long in the north", () => {
    const north: readonly (readonly [name: string, any: readonly [number, number], full: readonly [number, number]])[] = [
        ["Stockholm", [120, 160], [85, 120]], ["Riga", [115, 155], [85, 120]], ["Bergen", [110, 150], [70, 110]], ["Hekla", [170, 215], [130, 170]],
        ["Oslo", [120, 170], [90, 130]], ["Copenhagen", [45, 85], [0, 0]], ["Hamburg", [35, 75], [0, 0]],
    ];
    for (const [name, any, full] of north) {
        const winter = winter_of(name);
        assert.ok(winter.any >= any[0] && winter.any <= any[1] && winter.full >= full[0] && winter.full <= full[1], `${name}: ${winter.any}, ${winter.full} days`);
    }
});

test("only these ports with a Market ever have snow", () => {
    const all = names().slice(0, PORT_SUPPLY_FIRST).filter((name) => winter_of(name).any > 0);
    assert.deepEqual(all, [
        "Istanbul", "Pisa", "Naples", "Venice", "Ragusa", "Candia", "Athens", "Salonika", "Kaffa", "Azov", "Trebizond", "Copenhagen", "Hamburg", "Oslo", "Stockholm", "Lubeck", "Danzig", "Riga",
        "Bergen", "Changan",
    ]);
});

test("known places on known days", () => {
    const places: readonly (readonly [string, number, number, number, number, Snow])[] = [
        ["mouth of the Saint Lawrence", 46, -71, JANUARY, 20, Snow.full],
        ["mouth of the Saint Lawrence", 46, -71, JULY, 20, Snow.none],
        ["Newfoundland", 45, -61, JANUARY, 20, Snow.full],
        ["Iceland", 62.5, -21, JANUARY, 20, Snow.full],
        ["Iceland", 62.5, -21, JULY, 20, Snow.none],
        ["London", 53.1, 0.2, JANUARY, 20, Snow.none],
        ["Brittany", 48.5, -4, JANUARY, 20, Snow.none],
        ["Castile", 41, -5, JANUARY, 20, Snow.none],
        ["Berlin", 53, 13, JANUARY, 20, Snow.light],
        ["Moscow", 56, 37, JANUARY, 20, Snow.full],
        ["Moscow", 56, 37, OCTOBER, 1, Snow.none],
        ["Korea's north", 40, 126, JANUARY, 20, Snow.full],
        ["Kyushu", 32.5, 131, JANUARY, 20, Snow.none],
        ["Florida", 23, -86, JANUARY, 20, Snow.none],
        ["Kamchatka", 56, 160, APRIL, 1, Snow.full],
        ["Strait of Magellan", -56, -79, JULY, 20, Snow.light],
        ["Strait of Magellan", -56, -79, JANUARY, 20, Snow.none],
        ["Falkland Islands", -54.8, -67.5, JANUARY, 20, Snow.none],
        ["inside of Greenland", 68, -45, JULY, 20, Snow.ice],
        ["north of Greenland", 84, -45, JULY, 20, Snow.ice],
        ["Greenland's west coast", 56, -48.5, JULY, 20, Snow.none],
        ["Greenland's west coast", 56, -48.5, JANUARY, 20, Snow.full],
    ];
    for (const [name, latitude, longitude, month, day, snow] of places) {
        assert.equal(around(latitude, longitude, month, day), snow, `${name}, ${day}.${month + 1}.`);
    }
});

/** The latitude of a row, and the longitude of a column from -180 to 180. */
const latitude_of = (y: number): number => (640 - y) * 8 / 57;
const longitude_of = (x: number): number => ((x + 0x7BD + WIDTH / 2) % WIDTH - WIDTH / 2) / 6;

test("in July the north is green but for the ice and its edge, in January the south", () => {
    for (let at = 0; at < WIDTH * HEIGHT; at++) {
        const kind = kind_of(world.tiles[at] as u8), [x, y] = [at % WIDTH, Math.floor(at / WIDTH)], [north, east] = [latitude_of(y), longitude_of(x)];
        if (kind === undefined) {
            continue;
        }
        const is_arctic = (north > 75 && east > -130 && east < 20) || (north > 50 && east > -75 && east < -15); // Greenland and the islands around it
        const snow = north > 0 ? on(world.climates[at]!, JULY, 20) : on(world.climates[at]!, JANUARY, 20);
        assert.ok(snow === Snow.none || is_arctic, `snow in summer at ${north.toFixed(1)}, ${east.toFixed(1)}`);
    }
});

test("nothing shows where the game's own ice begins: the land below its row is frozen, too", () => {
    const EDGE = 24, ICE = 0x51;
    for (let x = 0; x < WIDTH; x++) {
        for (let y = EDGE; y < EDGE + 12; y++) {
            const at = y * WIDTH + x;
            if (world.tiles[(EDGE - 1) * WIDTH + x] === ICE && kind_of(world.tiles[at] as u8) !== undefined) {
                assert.equal(on(world.climates[at]!, JULY, 20), Snow.ice, `${latitude_of(y).toFixed(1)}, ${longitude_of(x).toFixed(1)}`);
            }
        }
    }
});

test("the edge of the ice has bays: it is nowhere a straight line for long", () => {
    const is_ice = (at: number): boolean => on(world.climates[at]!, JULY, 20) === Snow.ice, is_forest = (at: number): boolean => kind_of(world.tiles[at] as u8) === "land";
    let longest = 0;
    for (const [along, across, lines, places] of [[1, WIDTH, HEIGHT - 1, WIDTH], [WIDTH, 1, WIDTH - 1, HEIGHT]] as const) {
        for (let line = 0; line < lines; line++) {
            for (let i = 0, run = 0; i < places; i++) {
                const at = line * across + i * along;
                run = is_forest(at) && is_forest(at + across) && is_ice(at) !== is_ice(at + across) ? run + 1 : 0;
                longest = Math.max(longest, run);
            }
        }
    }
    assert.ok(longest > 0 && longest <= LONGEST_LINE, `${longest} tiles in a line`);
});
