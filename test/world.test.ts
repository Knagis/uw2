// What the comparison with the original can't show in the rest of the world: events and options. The rest: decomp repo, tools/port/tests/world_*.py,
// where the options about the nations, the rivals and the mates' loyalty are, too.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { PersonId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, FLEETS, FLEETS_PER_NATION, ID_NONE, NATION_NONE, NATIONS } from "../src/game/gen/limits.ts";
import { WorldPos } from "../src/game/gen/types.ts";
import { setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { calendar_day_loop } from "../src/game/main_exe/core/day.ts";
import { Ending, game_ending } from "../src/game/main_exe/core/ending.ts";
import { calendar_midnight } from "../src/game/main_exe/core/midnight.ts";
import { calendar_month_end, sailor_monthly_wages, time_season_change } from "../src/game/main_exe/core/month.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { fame_ptr, fleet_ptr, nation_ptr, person_ptr, port_economy_ptr, port_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, opt, setOption } from "../src/game/main_exe/options.ts";
import { bank_monthly_interest, set_bank_balance } from "../src/game/main_exe/port/bank.ts";
import { sea_midnight_supplies } from "../src/game/main_exe/sea/supplies.ts";
import { fleet_auto_battle } from "../src/game/main_exe/world/fleet_battle.ts";
import { fleet_ai_daily, fleet_ai_retarget, npc_encounter_check } from "../src/game/main_exe/world/fleet_day.ts";
import { fleet_monthly_commanders, fleet_refill_convoy, fleet_refill_merchant } from "../src/game/main_exe/world/fleet_refill.ts";
import { FleetFlag, Order } from "../src/game/main_exe/world/fleets.ts";
import { Policy } from "../src/game/main_exe/world/nations.ts";
import { npc_objective_argument } from "../src/game/main_exe/world/orders.ts";
import { sea_in_loaded_window } from "../src/game/main_exe/world/local_route.ts";
import { u8 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";
import { Typist } from "./typist.ts";

const ENTER = 0x1C0D;
const SHIP = 0x10;

beforeEach(() => {
    startGame();
    g.hero_id = 0;
    newgame_init();
    g.rand_state = 4711;
});
afterEach(() => {
    for (const id of Object.keys(opt) as OptionId[]) {
        setOption(id, false);
    }
    setGameListener(undefined);
    setTextShown(undefined);
});

/** What happens meanwhile. */
function events(run: () => void): object[] {
    const seen: object[] = [];
    setGameListener(({ time: _, ...event }) => seen.push(event));
    run();
    setGameListener(undefined);
    return seen;
}

/** The texts that appear while somebody presses Enter. */
function texts(run: () => void): string {
    const seen: string[] = [];
    host.attach(new Typist([ENTER, ENTER]));
    setTextShown(({ text }) => seen.push(text));
    run();
    setTextShown(undefined);
    return seen.join(" ");
}

/** This fleet has so many ships, each as strong as that. */
function fleet_with(id: number, ships: number, durability = 50): ReturnType<typeof fleet_ptr> {
    const fleet = fleet_ptr(id);
    for (let i = 0; i < FLEET_SHIPS; i++) {
        Object.assign(fleet.ships(i), { status: i < ships ? SHIP : 0, durability, max_durability: durability });
    }
    fleet.power = Math.trunc((ships * durability + 4) / 5);
    return fleet;
}

test("events: ports that change hands at midnight", () => {
    g.cur_port = 0;
    for (let nation = 0; nation < NATION_NONE; nation++) {
        port_economy_ptr(50).set_support(nation, nation === 3 ? 75 : 0);
        port_economy_ptr(51).set_support(nation, 10);
    }
    port_ptr(50).flags = 1;
    port_ptr(51).flags = 2;
    calendar_midnight();
    const seen = events(calendar_midnight);
    assert.deepEqual(seen, [], "nothing more the next night");
    port_ptr(50).flags = 1;
    port_ptr(51).flags = 2;
    assert.deepEqual(events(calendar_midnight), [
        { kind: "portChangedHands", port: 50, from: 1, to: 3 },
        { kind: "portChangedHands", port: 51, from: 2, to: NATION_NONE },
    ]);
});

test("events of a month's end: interest, wages, permits", () => {
    set_bank_balance(-1000);
    assert.deepEqual(events(bank_monthly_interest), [{ kind: "interest", gold: -100, balance: -1100 }]);
    set_bank_balance(0);
    assert.deepEqual(events(bank_monthly_interest), []);

    g.set_mate_roster(0, 10);
    g.set_mate_wages(0, 12);
    g.gold = 200;
    assert.deepEqual(events(sailor_monthly_wages), [{ kind: "wagesPaid", gold: 120, owed: 0 }]);
    assert.deepEqual(events(sailor_monthly_wages), [{ kind: "wagesPaid", gold: 0, owed: 120 }]);
    assert.equal(g.gold, 80);

    g.set_inventory(3, 37);
    g.date.month = 8;
    assert.deepEqual(events(time_season_change), [{ kind: "permitExpired", item: 37 }]);
    assert.equal(g.inventory(3), ID_NONE);
});

test("a whole month without the hero: nobody listens, or somebody does, and it comes out the same", () => {
    const state = (): object => ({ random: g.rand_state, fleets: [...Array(FLEETS.count).keys()].map((i) => [fleet_ptr(i).x, fleet_ptr(i).y, fleet_ptr(i).mission]) });
    const month = (): object => {
        startGame();
        newgame_init();
        g.rand_state = 99;
        g.cur_port = 0;
        for (let day = 0; day < 30; day++) {
            for (let fleet = 0; fleet < FLEETS.count; fleet++) {
                g.time_tick = fleet + 1;
                g.fleet_skip = fleet;
                fleet_ai_daily(fleet_ptr(fleet));
            }
            calendar_midnight();
        }
        calendar_month_end();
        return state();
    };
    const alone = month();
    let heard: object = {};
    events(() => (heard = month()));
    assert.deepEqual(heard, alone);
});

/** Fleet `id` hunts the fleet of `prey`, and they are at the same place in the open sea, at noon. */
function meeting(id: number, prey: number): [ReturnType<typeof fleet_ptr>, ReturnType<typeof fleet_ptr>] {
    const [hunter, other] = [fleet_with(id, 5, 100), fleet_with(prey, 5, 20)];
    for (const fleet of [hunter, other]) {
        Object.assign(fleet, { x: 1000, y: 900, flags: FleetFlag.active });
    }
    Object.assign(hunter, { mission: Order.hunt, target: other.admiral });
    person_ptr(other.admiral).seamanship = 0; // he can't escape
    g.time_tick = 36;
    g.fleet_skip = id;
    return [hunter, other];
}

test("event: fleets that fight somewhere", () => {
    const [hunter, other] = meeting(37, 11);
    const [attacker, defender] = [hunter.admiral, other.admiral];
    assert.deepEqual(events(() => fleet_auto_battle(defender, hunter)), [
        { kind: "fleetsFought", attacker, defender, attacker_lost: 0, defender_lost: 0, attacker_defeated: false, defender_defeated: false },
    ]);
    fleet_with(11, 1, 5);
    Object.assign(hunter, { mission: Order.hunt, target: defender });
    assert.deepEqual(events(() => fleet_auto_battle(defender, hunter)), [
        { kind: "fleetsFought", attacker, defender, attacker_lost: 0, defender_lost: 1, attacker_defeated: false, defender_defeated: true },
    ]);
    assert.equal(other.flags & FleetFlag.active, 0);
});

test("option battle_nations: the friendship of the two who fight suffers, not that of somebody else", () => {
    const [england, spain, turkey] = [3, 1, 2];
    const friendship = (of: number, to: number): number => nation_ptr(of).friendship(to);
    for (const on of [false, true]) {
        for (const destroyed of [false, true]) {
            setOption("battle_nations", on);
            const [hunter, other] = meeting(37, 11);
            if (destroyed) {
                fleet_with(11, 1, 5);
            }
            g.port_fleet_nation = turkey; // the one that was in a port last
            for (const i of [england, spain, turkey]) {
                for (const j of [england, spain, turkey]) {
                    nation_ptr(i).set_friendship(j, 50);
                }
            }
            nation_ptr(turkey + 1).target_port = 40;
            fleet_auto_battle(other.admiral, hunter);
            const is_less = (i: number, j: number): boolean => friendship(i, j) < 50;
            assert.equal(is_less(england, spain) && friendship(spain, england) === friendship(england, spain), on);
            assert.equal(is_less(turkey, spain), !on && !destroyed);
            assert.equal(nation_ptr(turkey + 1).target_port < 40, !on && destroyed, "the port where England's merchants go");
            person_ptr(11 as PersonId).fleet = 11;
            startGame();
            newgame_init();
        }
    }
});

test("option pirates_merchants: pirates leave warships alone", () => {
    for (const on of [false, true]) {
        setOption("pirates_merchants", on);
        for (const [prey, is_merchant] of [[17, false], [15, false], [14, true], [11, true]] as const) {
            startGame();
            newgame_init();
            for (let i = 0; i < FLEETS.count; i++) {
                fleet_ptr(i).flags = 0;
            }
            const [pirates, other] = meeting(65, prey);
            pirates.mission = Order.attack_merchants;
            assert.equal(npc_encounter_check(pirates), is_merchant || !on ? other.admiral : ID_NONE, `${prey} ${on}`);
        }
    }
});

test("option defector_helpers: after Defect the guards of the hero's new nation hunt who hunts him, not those of the old one", () => {
    const PORTUGAL = 0, SPAIN = 1, PIRATES = 65;
    for (const on of [false, true]) {
        for (const serves of [PORTUGAL, SPAIN]) {
            for (const guard_of of [PORTUGAL, SPAIN]) {
                startGame();
                newgame_init();
                setOption("defector_helpers", on);
                for (let i = 0; i < FLEETS.count; i++) {
                    fleet_ptr(i).flags = 0;
                }
                const [pirates] = meeting(PIRATES, g.hero.fleet);
                g.hero.nation_flags = u8((g.hero.nation_flags & 0xF0) | serves);
                g.fleet_skip = u8(guard_of * FLEETS_PER_NATION + 7);
                const guard = fleet_with(g.fleet_skip, 5);
                person_ptr(guard.admiral).traits = 0; // not lazy
                for (const n of [7, 8, 9]) { // only one of these can be at sea
                    fleet_ptr(u8(guard_of * FLEETS_PER_NATION + n)).flags = FleetFlag.in_port;
                }
                Object.assign(guard, { x: 1200, y: 900, flags: FleetFlag.active | FleetFlag.in_port, mission: Order.guard_port });
                fleet_ai_retarget(guard);
                const hunts = guard.mission === Order.hunt_2 && guard.target === pirates.admiral;
                assert.equal(hunts, guard_of === (on ? serves : PORTUGAL), JSON.stringify({ on, serves, guard_of }));
            }
        }
    }
});

test("option defector_helpers: after Defect the enemies of the hero's new nation hunt him, not those of the old one", () => {
    const [PORTUGAL, SPAIN, ENGLAND, CATALINAS]: readonly number[] = [0, 1, 2, 10];
    /** Whom an English fleet goes after, in many turns: the numbers of the fleets. */
    const prey = (enemy: number, serves: number): number[] => {
        const found = new Set<number>();
        g.hero.nation_flags = u8((g.hero.nation_flags & 0xF0) | serves);
        Object.assign(nation_ptr(ENGLAND!), { enemy, policy: Policy.attack_stronger });
        g.fleet_skip = u8(ENGLAND! * FLEETS_PER_NATION + 7);
        for (let turn = 0; turn < 100; turn++) {
            for (let i = 0; i < FLEETS.count; i++) {
                fleet_ptr(i).flags = FleetFlag.active | FleetFlag.in_port;
            }
            const attacker = fleet_ptr(g.fleet_skip);
            attacker.mission = Order.hunt;
            [g.port_fleet, g.port_fleet_nation] = [attacker, u8(ENGLAND!)];
            npc_objective_argument();
            found.add(person_ptr(attacker.target as PersonId).fleet);
        }
        return [...found].sort((a, b) => a - b);
    };
    const [PORTUGUESE, SPANISH] = [[1, 2, 3, 4], [11, 12, 13, 14]] as const, HERO = g.hero.fleet;
    fame_ptr(g.hero_id).title = 3;
    assert.equal(HERO, 0);
    for (const [on, serves, of_portugal, of_spain] of [
        [false, PORTUGAL!, [HERO, ...PORTUGUESE], [CATALINAS, ...SPANISH]],
        [false, SPAIN!, [HERO, ...PORTUGUESE], [CATALINAS, ...SPANISH]],
        [true, PORTUGAL!, [HERO, ...PORTUGUESE], [CATALINAS, ...SPANISH]],
        [true, SPAIN!, PORTUGUESE, [HERO, ...SPANISH]],
    ] as const) {
        setOption("defector_helpers", on);
        assert.deepEqual([prey(PORTUGAL!, serves), prey(SPAIN!, serves)], [of_portugal, of_spain], `${on} ${serves}`);
    }
});

test("option fleets_by_power: each nation's own power decides how many ships it gets", () => {
    for (const on of [false, true]) {
        setOption("fleets_by_power", on);
        for (let nation = 0; nation < NATIONS.count; nation++) {
            nation_ptr(nation).power = nation === 5 ? 750 : 0;
            for (let n = 1; n < 10; n++) {
                fleet_with(10 * nation + n, 0).flags = 0; // no commander: they can get ten ships each
            }
        }
        fleet_refill_merchant();
        fleet_refill_convoy();
        const ships = (first: number, end: number): number => [...Array(end - first).keys()].reduce(
            (sum, n) => sum + [...Array(FLEET_SHIPS).keys()].filter((i) => fleet_ptr(first + n).ships(i).status & SHIP).length, 0);
        assert.deepEqual([ships(51, 55), ships(55, 57)], on ? [20, 15] : [5, 5], "Holland");
        assert.deepEqual([ships(11, 15), ships(15, 17)], [5, 5], "Spain");
    }
});

test("option commander_ships: one ship isn't enough for a new commander", () => {
    for (const on of [false, true]) {
        setOption("commander_ships", on);
        for (let i = 0; i < FLEETS.count; i++) {
            fleet_ptr(i).flags = FleetFlag.active;
        }
        for (const [id, ships, free] of [[13, 1, 90], [24, 3, 91], [35, 5, 92]] as const) {
            const fleet = fleet_with(id, ships);
            fleet.flags = 0;
            person_ptr(fleet.admiral).fleet = ID_NONE; // looks for a job
            person_ptr(free).nation_flags = 0; // and here is room for somebody new
        }
        fleet_monthly_commanders();
        assert.deepEqual([13, 24, 35].map((i) => (fleet_ptr(i).flags & FleetFlag.active) !== 0), on ? [false, false, true] : [true, true, true]);
    }
});

test("option fleets_in_streets: while the hero is in a port no sea is loaded", () => {
    g.map_part = 0;
    const pos = new WorldPos(fleet_ptr(5).p); // g.window_x and _y are 0: the upper left corner of the map
    [pos.x, pos.y] = [10, 10];
    for (const [on, port, loaded] of [[false, 3, 1], [false, ID_NONE, 1], [true, 3, 0], [true, ID_NONE, 1]] as const) {
        setOption("fleets_in_streets", on);
        g.cur_port = port;
        assert.equal(sea_in_loaded_window(pos), loaded);
    }
});

test("option retirement_date_text: the last day is in 1553", () => {
    for (const [on, year] of [[false, "1554"], [true, "1553"]] as const) {
        startGame();
        newgame_init();
        setOption("retirement_date_text", on);
        Object.assign(g.date, { year: 53, month: 12, day: 31 });
        let seen: object[] = [];
        const text = texts(() => (seen = events(() => game_ending(Ending.retirement))));
        assert.match(text, new RegExp(`^On Dec 31, ${year}, Joao Franco decided to put an end to his quest`));
        assert.deepEqual(seen, [{ kind: "gameOver", reason: Ending.retirement }]);
    }
});

test("option wind_reroll_every_tick: the wind changes every four hours, also on a day that begins at another time", () => {
    const is_new_wind = (tick: number): boolean => {
        startGame();
        newgame_init();
        g.day_start_tick = tick;
        host.attach(new Typist([]));
        g.date.month = 0xF1; // a game has been loaded, so the hero doesn't walk
        g.rand_state = 1;
        calendar_day_loop();
        return g.rand_state !== 1;
    };
    assert.deepEqual([0, 1, 12, 25, 36].map(is_new_wind), [true, true, true, true, true]);
    setOption("wind_reroll_every_tick", true);
    assert.deepEqual([0, 1, 12, 25, 36].map(is_new_wind), [true, false, true, false, true]);
});

test("events: the hero's crews run out of supplies", () => {
    g.cur_port = ID_NONE;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        Object.assign(ship_slot_ptr(slot), { status: slot < 2 ? SHIP : 0, sailors: 10 });
        Object.assign(supply_ptr(slot), { water: 1, food: 1000, captain: g.hero_id, morale: 100 });
    }
    const seen: object[] = [];
    setGameListener(({ time: _, ...event }) => seen.push(event));
    const text = texts(sea_midnight_supplies);
    assert.deepEqual(seen, [{ kind: "suppliesRanOut", food: false, water: true }]);
    assert.match(text, /ran out of Water/);
});
