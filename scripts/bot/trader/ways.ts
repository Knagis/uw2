// What a guide with a map says about the way from each port to each other one: how long it is, how much of it is far from any port, and which waters it crosses, with their winds, storms and calms. The
// ways are made once from the map of the world and kept as a file.
//   node scripts/bot/trader/ways.ts        writes scripts/bot/start/ways.json.gz
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { PortId } from "../../../src/game/gen/ids.ts";
import { PORTS } from "../../../src/game/gen/limits.ts";
import { onlyArguments } from "../../arguments.ts";
import { gameFile } from "../../../test/dos-state.ts";
import { play, type Script } from "../game.ts";
import { Hands } from "../hands.ts";
import { FAR, HEIGHT, START, way_to_port, WIDTH } from "../world.ts";

const WAYS = resolve(import.meta.dirname, "../start/ways.json.gz");

/** So many steps from the nearest port on the sea is open: about two days for a slow ship. */
const NEAR = 40;
/** The wind is the same in 72 x 72 tiles; the game's table has 30 of them in a row. Battles are remembered by them, too. */
const WATERS = 72, IN_A_ROW = 30;
/** The headings: north first, then clockwise. */
const STEPS = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;
/** WINDCUR.DAT: the winds of summer, those of winter, the currents. Strength in the lowest three bits, direction in the next three; bit 7 of a wind: something can come up there; in the current what it is. */
const WINTER = 450, CURRENTS = 900, ANOMALY = 0x80, STORM = 0x40, CALM = 0x80, KIND = 0xC0, STRENGTH = 7;

export const waters_at = (x: number, y: number): number => Math.floor(y / WATERS) * IN_A_ROW + Math.floor(x / WATERS);

export interface Way {
    /** Steps by sea. */
    readonly steps: number;
    /** How many of them are far from any port. */
    readonly open: number;
    /** The waters that it crosses, see waters_at, in which direction (0 north, then clockwise to 7), and how many steps. */
    readonly parts: readonly { readonly waters: number; readonly heading: number; readonly steps: number }[];
}

/** For each pair of ports, from the lower number to the higher one: [steps, open, parts]; a part is [waters x 8 + heading, steps]. Null: there is no way. */
type File = readonly ((readonly [number, number, readonly (readonly [number, number])[]]) | null)[];
const index_of = (a: PortId, b: PortId): number => (a < b ? a * PORTS.count + b : b * PORTS.count + a);

function make_ways(): File {
    const ports = Array.from({ length: PORTS.count }, (_, id) => id as PortId);
    const nearest = new Uint16Array(WIDTH * HEIGHT).fill(FAR);
    /** Where a fleet can lie beside each port. */
    const beside = ports.map((port) => {
        const way = way_to_port(port), places: number[] = [];
        for (let i = 0; i < nearest.length; i++) {
            nearest[i] = Math.min(nearest[i]!, way[i]!);
            if (way[i] === 0) {
                places.push(i);
            }
        }
        return places;
    });
    const all: ([number, number, [number, number][]] | null)[] = Array.from({ length: PORTS.count * PORTS.count }, () => null);
    for (const to of ports) {
        const way = way_to_port(to);
        for (const from of ports.slice(0, to)) {
            let at = -1, left = FAR;
            for (const place of beside[from]!) {
                if (way[place]! < left) {
                    [at, left] = [place, way[place]!];
                }
            }
            if (left === FAR) {
                continue;
            }
            const steps = left, parts = new Map<number, number>();
            let open = 0;
            while (left > 0) {
                const x = at % WIDTH, y = Math.floor(at / WIDTH);
                open += nearest[at]! > NEAR ? 1 : 0;
                // of the next places the one that is nearest to a port: along the coast if that isn't longer
                let next = -1, towards = 0;
                for (const [heading, [dx, dy]] of STEPS.entries()) {
                    const there = (y + dy) * WIDTH + (x + dx + WIDTH) % WIDTH;
                    if (way[there] === left - 1 && (next < 0 || nearest[there]! < nearest[next]!)) {
                        [next, towards] = [there, heading];
                    }
                }
                const part = waters_at(x, y) * STEPS.length + towards;
                parts.set(part, (parts.get(part) ?? 0) + 1);
                at = next;
                left--;
            }
            all[index_of(from, to)] = [steps, open, [...parts]];
        }
    }
    return all;
}

let file: File | undefined;
const NOWHERE: Way = { steps: 0, open: 0, parts: [] };

/** The way between two ports; undefined: there is none. */
export function way_between(a: PortId, b: PortId): Way | undefined {
    if (a === b) {
        return NOWHERE;
    }
    file ??= JSON.parse(gunzipSync(readFileSync(WAYS)).toString()) as File;
    const way = file[index_of(a, b)];
    if (!way) {
        return undefined;
    }
    const back = a < b ? 0 : STEPS.length / 2;
    return { steps: way[0], open: way[1], parts: way[2].map(([part, steps]) => ({ waters: Math.floor(part / STEPS.length), heading: (part + back) % STEPS.length, steps })) };
}

/** How strong something blows or flows in each of the waters, 0 to 7, and where to: a heading. */
export interface Flow {
    readonly strength: Uint8Array;
    readonly heading: Uint8Array;
}
const flow_from = (from: number): Flow => {
    const bytes = gameFile("WINDCUR.DAT").slice(from, from + WINTER);
    return { strength: bytes.map((byte) => byte & STRENGTH), heading: bytes.map((byte) => (byte >> 3) & STRENGTH) };
};
/** The usual wind, in summer from April to September; it's often one stronger. */
export const winds = (is_summer: boolean): Flow => flow_from(is_summer ? 0 : WINTER);
export const currents = (): Flow => flow_from(CURRENTS);
/** 1 for waters where one of these comes up. */
function waters_with(kinds: readonly number[]): Uint8Array {
    const from_file = gameFile("WINDCUR.DAT");
    return Uint8Array.from({ length: WINTER }, (_, waters) => ((from_file[waters]! & ANOMALY) !== 0 && kinds.includes(from_file[CURRENTS + waters]! & KIND) ? 1 : 0));
}
/** 1 for waters where storms or calms come up. */
export const rough_waters = (): Uint8Array => waters_with([STORM, CALM]);
export const stormy_waters = (): Uint8Array => waters_with([STORM]);

if (import.meta.main) {
    onlyArguments([]);
    const h = new Hands(function* () {});
    play(readFileSync(START), (function* (): Script {
        yield* h.load(); // the tables of the ports are there only in a game
        const packed = gzipSync(JSON.stringify(make_ways()), { level: 9 });
        writeFileSync(WAYS, packed);
        console.log(`${WAYS}: ${packed.length} bytes`);
    })());
}
