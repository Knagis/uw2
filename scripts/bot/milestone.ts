// The first thing that the bot's hands did (part 1): Carpet from Istanbul to Athens, Art back, for so many months, with Ali's first ship, supplies and sailors. No decisions: what to buy where is fixed.
//   node scripts/bot/milestone.ts [months] [seed] [blind]       seed: where the random numbers begin; blind: see How in game.ts
import { readFileSync } from "node:fs";
import { g } from "../../src/game/gen/globals.ts";
import type { GoodsId, PortId } from "../../src/game/gen/ids.ts";
import { setGameListener } from "../../src/game/machine/game_events.ts";
import { Building } from "../../src/game/main_exe/port/town.ts";
import type { u32 } from "../../src/game/x86/int.ts";
import { onlyArguments } from "../arguments.ts";
import { assign, recruit } from "./crew.ts";
import { active_ships } from "./fleet.ts";
import { type How, play, type Script } from "./game.ts";
import { Hands } from "./hands.ts";
import { barrels, sailors_in_fleet, set_sail, supply } from "./harbor.ts";
import { handle_interrupts } from "./interrupts.ts";
import { START } from "./make_start.ts";
import { buy, look, sell } from "./market.ts";
import { sail_to } from "./sea.ts";
import { damage, repair } from "./shipyard.ts";
import { visit } from "./visits.ts";

const ISTANBUL: PortId = 2, ATHENS: PortId = 16;
const CARPET: GoodsId = 37, ART: GoodsId = 36;
/** What is bought here, for the other port. */
const LOAD = new Map<PortId, GoodsId>([[ISTANBUL, CARPET], [ATHENS, ART]]);

/** The ship sails with so many men, and so much to eat and drink. */
const SAILORS = 15, DAYS = 8;

export interface Month {
    readonly name: string;
    /** In the Market of the first port after its last day: gold before anything is bought, all goods sold. */
    readonly gold: number;
    readonly stops: number;
    readonly days_at_sea: number;
    /** Real time for it, in seconds. */
    readonly took: number;
}

/** Fixed loop: into the Market, sells, brings sailors, ship and supplies up to what is needed, buys, sails. */
export function* fixed_loop(h: Hands, months: number, each_month: (month: Month) => void): Script {
    const month_now = (): string => `${1501 + g.date.year}/${String(g.date.month + 1).padStart(2, "0")}`;
    let month = month_now(), began = performance.now(), stops = 0, at_sea = 0, done = 0;
    const [ship] = active_ships() as [0];
    yield* h.enter(Building.pub);
    yield* recruit(h, [{ slot: ship, sailors: SAILORS }]);
    yield* h.leave();
    yield* assign(h, [{ slot: ship, helm: 80, lookout: 20 }]);
    for (;;) {
        const here = g.cur_port as PortId, there = here === ISTANBUL ? ATHENS : ISTANBUL;
        yield* visit(h, Building.market);
        yield* sell(h, LOAD.get(there)!, ship);
        if (month_now() !== month) {
            each_month({ name: month, gold: g.gold, stops, days_at_sea: at_sea, took: (performance.now() - began) / 1000 });
            [month, began, stops, at_sea] = [month_now(), performance.now(), 0, 0];
            if (++done === months) {
                return;
            }
        }
        if (sailors_in_fleet() < SAILORS && (yield* h.enter(Building.pub))) {
            yield* recruit(h, [{ slot: ship, sailors: SAILORS }]);
        }
        if (damage(ship) >= 10 && (yield* h.enter(Building.shipyard))) {
            yield* repair(h);
        }
        yield* h.enter(Building.harbor);
        const needed = Math.ceil(DAYS * SAILORS / 10);
        yield* supply(h, [{ slot: ship, water: needed, food: needed }]);
        yield* visit(h, Building.market);
        const goods = LOAD.get(here)!;
        if (look().offers.some((offer) => offer.goods === goods)) { // it can be sold out
            yield* buy(h, goods, ship);
        }
        yield* h.enter(Building.harbor);
        if (!(yield* set_sail(h))) {
            throw new Error(`can't sail: ${sailors_in_fleet()} sailors, ${JSON.stringify(barrels(ship))}`);
        }
        yield* sail_to(h, there);
        stops++;
        at_sea += g.days_at_sea;
    }
}

export interface Run {
    readonly months: readonly Month[];
    /** What has happened, and how often. */
    readonly events: ReadonlyMap<string, number>;
    /** See Played. */
    readonly ending: number;
}
const ORDINARY: readonly string[] = ["titleMenu", "gameLoaded", "buildingEntered", "goodsBought", "goodsSold", "portLeft", "portEntered", "wagesPaid", "sailorsHired"];

export function run(months: number, seed?: number, how?: How): Run {
    const events = new Map<string, number>(), all: Month[] = [];
    const h = new Hands(handle_interrupts);
    let harbor = 0;
    const count = (what: string): unknown => events.set(what, (events.get(what) ?? 0) + 1);
    setGameListener((event) => {
        count(event.kind);
        if (event.kind === "buildingEntered" && event.building === Building.lodge) {
            count("nights in the Lodge");
        }
        if (event.kind === "buildingEntered" && event.building === Building.harbor) {
            harbor++;
        } else if (event.kind === "portLeft") {
            harbor -= 2; // each stop needs two visits: for the supplies, and to sail
        }
    });
    try {
        const { ending } = play(readFileSync(START), (function* (): Script {
            yield* h.load();
            if (seed !== undefined) {
                g.rand_state = seed as u32;
            }
            yield* fixed_loop(h, months, (month) => all.push(month));
        })(), how);
        events.set("visits to the Harbor to wait for guards", harbor);
        return { months: all, events, ending };
    } finally {
        setGameListener(undefined);
    }
}

if (import.meta.main) {
    onlyArguments(["blind"], 2);
    const [months = 6, seed] = process.argv.slice(2).map(Number).filter((n) => !Number.isNaN(n));
    const began = performance.now(), { months: all, events, ending } = run(months, seed, { blind: process.argv.includes("blind") });
    for (const { name, gold, stops, days_at_sea, took } of all) {
        console.log(`${name}  gold ${String(gold).padStart(8)}  stops ${String(stops).padStart(3)}  days at sea ${String(days_at_sea).padStart(3)}  ${took.toFixed(2)} s`);
    }
    console.log([...events].filter(([kind]) => !ORDINARY.includes(kind)).map(([kind, n]) => `${kind} ${n}`).join(", "));
    console.log(`ending ${ending}, ${((performance.now() - began) / 1000).toFixed(1)} s in all, random numbers at ${g.rand_state}`);
}
