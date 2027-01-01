// Draws the whole world on some days as the option `detailed_land` shows it, one pixel for each tile, and lists the ports that ever get snow (decomp repo, docs/port/snow.md, deserts.md,
// grass.md).
//   node scripts/snow-map.ts <folder> [month-day ...]    writes snow-map-01-20.png, ... there; without days: the 20th of January, April, July and October
//   node scripts/snow-map.ts --ports                     only the list
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { g } from "../src/game/gen/globals.ts";
import { PORTS } from "../src/game/gen/limits.ts";
import type { s16, u16, u8 } from "../src/game/x86/int.ts";
import { plainText } from "../src/game/machine/text_trace.ts";
import { port_ptr } from "../src/game/main_exe/core/tables.ts";
import { ground_at, Land } from "../src/game/main_exe/sea/land_kinds.ts";
import { kind_of } from "../src/game/main_exe/sea/land_pictures.ts";
import { type Climate, on_mountain, season_on, Snow, snow_in, window_climates } from "../src/game/main_exe/sea/snow.ts";
import { onlyArguments } from "./arguments.ts";
import { for_each_tile, HEIGHT, WIDTH } from "./world.ts";

/** Every tile of the world with its number and its climate, as the game has them when the fleet is near. All ports are known. */
export interface World {
    readonly tiles: Uint8Array;
    readonly climates: readonly Climate[];
}
export function load_world(): World {
    const tiles = new Uint8Array(WIDTH * HEIGHT), climates: Climate[] = [];
    let around: readonly Climate[] = [];
    for_each_tile((at, tile, in_window) => {
        tiles[at] = tile;
        climates[at] = kind_of(tile) === "mountain" ? on_mountain(around[in_window]!) : around[in_window]!;
    }, () => {
        around = window_climates();
    });
    return { tiles, climates };
}

const COLOURS = {
    sea: [0, 65, 211], ice: [170, 225, 255], port: [230, 0, 0], mountain: [110, 95, 60], bare_mountain: [165, 120, 75], light: [140, 200, 165], light_mountain: [170, 160, 140],
    full: [255, 255, 255], full_mountain: [205, 205, 215], frozen: [120, 190, 255], river: [40, 110, 235],
} as const;
/** Without snow, by the kind of land. */
const LAND_COLOURS = { [Land.forest]: [0, 110, 70], [Land.sand]: [243, 178, 97], [Land.steppe]: [215, 200, 105], [Land.dry]: [160, 175, 50], [Land.meadow]: [80, 190, 80] } as const;

function colour(tile: number, land: Land, snow: Snow): readonly number[] {
    if (tile < 0x34) {
        return COLOURS.sea; // with the coasts
    }
    const kind = kind_of(tile as u8), is_sand = land === Land.sand;
    if (kind === undefined || kind === "port") {
        return tile === 0x51 ? COLOURS.ice : tile >= 0x74 ? COLOURS.port : LAND_COLOURS[Land.sand];
    }
    if (is_sand && kind !== "mountain" && kind !== "river") {
        return LAND_COLOURS[land];
    }
    if (kind === "river") {
        return snow >= Snow.full ? COLOURS.frozen : COLOURS.river;
    }
    const mountain = kind === "mountain";
    switch (snow) {
        case Snow.none:
            return is_sand ? COLOURS.bare_mountain : mountain ? COLOURS.mountain : LAND_COLOURS[land];
        case Snow.light:
            return mountain ? COLOURS.light_mountain : COLOURS.light;
        case Snow.full:
            return mountain ? COLOURS.full_mountain : COLOURS.full;
        default:
            return mountain ? COLOURS.full_mountain : COLOURS.ice;
    }
}

/** The map begins at 120 degrees west, so that no land but Alaska's end is cut. */
const LEFT_EDGE = 1440;

export function draw_world({ tiles, climates }: World, month: number, day: number): Uint8Array {
    const season = season_on((month - 1) as u8, (day - 1) as u8), rgb = new Uint8Array(3 * WIDTH * HEIGHT);
    for (let y = 0; y < HEIGHT; y++) {
        for (let x = 0; x < WIDTH; x++) {
            const at = y * WIDTH + (x + LEFT_EDGE) % WIDTH;
            rgb.set(colour(tiles[at]!, ground_at((at % WIDTH) as s16, y as s16).kind, snow_in(climates[at]!, season)), 3 * (y * WIDTH + x));
        }
    }
    return rgb;
}

/** The most colours that a PNG can have in a list of its own. */
const LISTED = 256;

/** The colours of a picture and the number of each pixel's colour among them. Undefined: there are too many for a list. */
function listed(rgb: Uint8Array): { readonly colours: readonly number[]; readonly numbers: Uint8Array } | undefined {
    const known = new Map<number, number>(), numbers = new Uint8Array(rgb.length / 3);
    for (let i = 0; i < numbers.length; i++) {
        const colour = rgb[3 * i]! << 16 | rgb[3 * i + 1]! << 8 | rgb[3 * i + 2]!;
        let number = known.get(colour);
        if (number === undefined) {
            if (known.size === LISTED) {
                return undefined;
            }
            known.set(colour, number = known.size);
        }
        numbers[i] = number;
    }
    return { colours: [...known.keys()], numbers };
}

/** A PNG without losses. With few colours it has a list of them and only as many bits for a pixel as that needs, which makes it a third to a half smaller. */
export function png(width: number, height: number, rgb: Uint8Array): Buffer {
    const list = listed(rgb), colours = list?.colours.length ?? 0;
    const bits = colours <= 2 ? 1 : colours <= 4 ? 2 : colours <= 16 ? 4 : 8;
    const line = list ? Math.ceil(width * bits / 8) : 3 * width, rows = Buffer.alloc((line + 1) * height);
    for (let y = 0; y < height; y++) {
        const at = (line + 1) * y + 1; // the byte before says that the row is as it is
        if (!list) {
            rows.set(rgb.subarray(3 * width * y, 3 * width * (y + 1)), at);
            continue;
        }
        for (let x = 0; x < width; x++) {
            rows[at + (x * bits >> 3)]! |= list.numbers[width * y + x]! << 8 - bits - (x * bits & 7);
        }
    }
    const chunk = (type: string, data: Uint8Array): Buffer => {
        const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
        size.writeUInt32BE(data.length);
        sum.writeUInt32BE(crc32(body));
        return Buffer.concat([size, body, sum]);
    };
    const head = Buffer.alloc(13);
    head.writeUInt32BE(width, 0);
    head.writeUInt32BE(height, 4);
    head.set(list ? [bits, 3] : [8, 2], 8); // numbers of the list, or 8 bits each for red, green and blue
    const palette = list ? [chunk("PLTE", Uint8Array.from(list.colours.flatMap((colour) => [colour >> 16, colour >> 8 & 0xFF, colour & 0xFF])))] : [];
    return Buffer.concat([Buffer.from("\x89PNG\r\n\x1A\n", "latin1"), chunk("IHDR", head), ...palette, chunk("IDAT", deflateSync(rows, { level: 9, memLevel: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "December 1 to February 3", for the days of a year on which this is true. */
export function days_when(is_true: (month: u8, day: u8) => boolean): { readonly days: number; readonly text: string } {
    const all = MONTHS.flatMap((name, month) => Array.from({ length: g.days_per_month(month as u16) }, (_, day) => ({ text: `${name} ${day + 1}`, on: is_true(month as u8, day as u8) })));
    const days = all.filter(({ on }) => on).length;
    const first = all.find(({ on }, i) => on && !all.at(i - 1)!.on), last = all.find(({ on }, i) => on && !all[(i + 1) % all.length]!.on);
    return { days, text: days === 0 ? "never" : first && last ? `${first.text} to ${last.text}` : "always" };
}

/** How it is around a port: the usual climate of the forest and coast at most 3 tiles away, mountains left out. */
export function climate_of_port({ tiles, climates }: World, port: number): Climate {
    const { x, y } = port_ptr(port as u8), near: Climate[] = [];
    for (let row = y - 3; row <= y + 4; row++) {
        for (let column = x - 3; column <= x + 4; column++) {
            const at = row * WIDTH + (column + WIDTH) % WIDTH;
            if (tiles[at]! > 0 && (tiles[at]! < 0x34 || tiles[at]! > 0x3F)) {
                near.push(climates[at]!);
            }
        }
    }
    const mean = (of: (one: Climate) => number): number => Math.round(near.reduce((sum, one) => sum + of(one), 0) / near.length);
    return { january: mean((one) => one.january) as Climate["january"], july: mean((one) => one.july) as Climate["july"] };
}

if (import.meta.main) {
    onlyArguments(["--ports"], Infinity);
    const world = load_world();
    const [folder, ...days] = process.argv.slice(2);
    if (folder === "--ports") {
        for (let port = 0; port < PORTS.count; port++) {
            const climate = climate_of_port(world, port);
            const any = days_when((month, day) => snow_in(climate, season_on(month, day)) !== Snow.none), full = days_when((month, day) => snow_in(climate, season_on(month, day)) >= Snow.full);
            if (any.days > 0) {
                const degrees = (n: number): string => (n / 16).toFixed(1).padStart(6);
                console.log(`${plainText(port_ptr(port as u8).name).padEnd(16)}${degrees(climate.january)}${degrees(climate.july)}  snow ${any.text} (${any.days} days); full ${full.text}`);
            }
        }
    } else {
        for (const date of days.length > 0 ? days : ["01-20", "04-20", "07-20", "10-20"]) {
            const [month, day] = date.split("-").map(Number) as [number, number];
            writeFileSync(resolve(folder ?? ".", `snow-map-${date}.png`), png(WIDTH, HEIGHT, draw_world(world, month, day)));
        }
    }
}
