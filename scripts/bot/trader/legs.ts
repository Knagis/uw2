// How many days a fleet takes between all Markets: long ways lead through ports where it takes on water and food. And how unpleasant each is for a player who likes it simple.
import type { PortId } from "../../../src/game/gen/ids.ts";
import { PORTS } from "../../../src/game/gen/limits.ts";
import { MARKETS } from "./guide.ts";
import { currents, rough_waters, stormy_waters, type Way, way_between, winds } from "./ways.ts";

/** Longer than this he doesn't sail without a port, if there is one on the way. */
const DAYS_WITHOUT_PORT = 14;
/** Days that a call at a port costs. */
const CALL = 0.25;
/** Steps on the map of the world in a day, for each half knot: 72 times 20 minutes, 60 parts of a tile. */
const STEPS = 72 / 60;
/** Days that each leg takes besides: out of the harbor, around the last cape, to the pier. */
const COAST = 0.2;
/** Strengths of the wind, 0 to 7; and angles between the wind and the heading, 0: with it, 4: against it. */
export const WINDS = 8, ANGLES = 8;
/** How much of a current helps at each angle. */
const HELPS = [1, 0.7, 0, -0.7, -1, -0.7, 0, 0.7] as const;

/** Up to so many days a leg is short. */
const SHORT = 3;
/** How much longer a day seems that is unpleasant: each beyond the short ones, each far from any port, each in waters with storms and calms. */
const Unpleasant = { long: 0.5, open: 1, rough: 2 } as const;
/**
 * A way through waters with storms seems `any` days longer, and `day` more for each day there, also to somebody who doesn't care for simple routes: a storm drives him around in them for much longer than the chart
 * says. The same if only the way back leads there, because he has to come home: to Caracas the trade wind takes him past the storms, but with option `market_two_levels` five runs were defeated 54 times on the
 * way back. Only where a rule limits the Markets, which is what drives him so far: with the original's rules he stays near anyway, and does what he did before.
 */
const STORMS = { any: 30, day: 10 } as const;
/** So many days each battle, and each ship lost in a storm, in the waters that he crosses is worth to him to avoid: also to somebody who doesn't care for simple routes. */
const DANGER = 3;

const n = PORTS.count;
/** The place of a way in the tables of Legs. */
export const leg = (from: number, to: number): number => from * n + to;

/** The tables have a row for each of the 130 ports, see `leg`. */
export interface Legs {
    /** Days at sea, with the calls on the way. */
    readonly days: Float64Array;
    /** How many of them are far from any port, and in waters with storms or calms. */
    readonly open: Float64Array;
    readonly rough: Float64Array;
    /** How many in waters with storms. */
    readonly stormy: Float64Array;
    /** The longest stretch without a port. */
    readonly longest: Float64Array;
    /** The first port on the way; the destination itself if it's sailed at once. */
    readonly first: Uint8Array;
}

let ways: (Way | undefined)[] | undefined;
const known = new Map<string, Legs>();
/** Each takes half a megabyte. */
const KEPT = 40;

/** The ways for a fleet that makes so many half knots, see Fleet.speeds. */
export function legs_for(speeds: readonly number[], is_summer: boolean): Legs {
    const key = `${is_summer} ${speeds.map((speed) => Math.round(speed * 2)).join(" ")}`, made = known.get(key);
    if (made) {
        return made;
    }
    ways ??= Array.from({ length: n * n }, (_, i) => way_between(Math.floor(i / n) as PortId, i % n as PortId));
    const wind = winds(is_summer), current = currents(), is_rough = rough_waters(), is_stormy = stormy_waters();
    /** Days for a step in these waters with this heading. It blows with the usual strength or one more. */
    const day = (waters: number, heading: number): number => {
        const angle = (wind.heading[waters]! - heading + ANGLES) % ANGLES, strength = wind.strength[waters]!;
        const speed = (speeds[strength * ANGLES + angle]! + speeds[Math.min(strength + 1, WINDS - 1) * ANGLES + angle]!) / 2;
        return 1 / Math.max(1, STEPS * (speed + current.strength[waters]! * HELPS[(current.heading[waters]! - heading + ANGLES) % ANGLES]!));
    };
    const all: Legs = {
        days: new Float64Array(n * n).fill(Infinity), open: new Float64Array(n * n), rough: new Float64Array(n * n), stormy: new Float64Array(n * n), longest: new Float64Array(n * n), first: Uint8Array.from({ length: n * n }, (_, i) => i % n),
    };
    const { days, open, rough, stormy, longest, first } = all, direct = new Float64Array(n * n).fill(Infinity);
    for (const [i, way] of ways.entries()) {
        if (way) {
            let sum = way.steps > 0 ? COAST : 0;
            for (const { waters, heading, steps } of way.parts) {
                const time = steps * day(waters, heading);
                sum += time;
                rough[i]! += time * is_rough[waters]!;
                stormy[i]! += time * is_stormy[waters]!;
            }
            direct[i] = longest[i] = sum;
            days[i] = sum <= DAYS_WITHOUT_PORT ? sum : Infinity;
            open[i] = way.steps > 0 ? sum * way.open / way.steps : 0;
        }
    }
    for (let via = 0; via < n; via++) {
        for (let from = 0; from < n; from++) {
            const head = days[leg(from, via)]! + CALL;
            if (head === Infinity || from === via) {
                continue;
            }
            for (let to = 0; to < n; to++) {
                const there = leg(from, to), rest = leg(via, to);
                if (to !== from && to !== via && head + days[rest]! < days[there]!) {
                    days[there] = head + days[rest]!;
                    open[there] = open[leg(from, via)]! + open[rest]!;
                    rough[there] = rough[leg(from, via)]! + rough[rest]!;
                    stormy[there] = stormy[leg(from, via)]! + stormy[rest]!;
                    longest[there] = Math.max(longest[leg(from, via)]!, longest[rest]!);
                    first[there] = first[leg(from, via)]!;
                }
            }
        }
    }
    for (let i = 0; i < n * n; i++) {
        if (days[i] === Infinity) { // nothing on the way: at once
            days[i] = direct[i]!;
        }
    }
    if (known.size >= KEPT) {
        known.delete(known.keys().next().value!);
    }
    known.set(key, all);
    return all;
}

/** The same, but for legs that he has sailed before he remembers how much longer or shorter than reckoned they are: with the wind there, against it back. */
export function with_experience(legs: Legs, factors: ReadonlyMap<number, number>): Legs {
    const days = legs.days.slice(), longest = legs.longest.slice();
    for (const [i, factor] of factors) {
        if (legs.first[i] === i % n) {
            days[i]! *= factor;
            longest[i]! *= factor;
        }
    }
    return { ...legs, days, longest };
}

/**
 * The days that each way seems longer than it is. A row for each Market. `simplicity`: how much he likes simple routes, see Settings; `dangers`: how many battles and wrecks he has met in the waters, see
 * waters_at; `avoids_storms`: see STORMS.
 */
export function unpleasant_days(legs: Legs, dangers: ReadonlyMap<number, number>, simplicity: number, avoids_storms = false): Float64Array {
    const all = new Float64Array(MARKETS * MARKETS);
    for (let from = 0; from < MARKETS; from++) {
        for (let to = 0; to < MARKETS; to++) {
            const i = leg(from, to), stormy = avoids_storms ? Math.max(legs.stormy[i]!, legs.stormy[leg(to, from)]!) : 0;
            let more = simplicity * (Math.max(0, legs.days[i]! - SHORT) * Unpleasant.long + legs.open[i]! * Unpleasant.open + legs.rough[i]! * Unpleasant.rough) + (stormy > 0 ? STORMS.any + stormy * STORMS.day : 0);
            if (dangers.size > 0) {
                for (const waters of new Set(ways![i]?.parts.map((part) => part.waters))) {
                    more += (dangers.get(waters) ?? 0) * DANGER * Math.max(1, simplicity);
                }
            }
            all[from * MARKETS + to] = more;
        }
    }
    return all;
}
