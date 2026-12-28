// What the comparison with the original can't show of the way into a battle: the options. The rest: decomp repo, tools/port/tests/battle_start.py, and the recorded battles.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, PersonId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, SHIP_TEMPLATE_FIRST } from "../src/game/gen/limits.ts";
import type { BattleUnit } from "../src/game/gen/types.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { battle_boarding_kills } from "../src/game/main_exe/battle/boarding.ts";
import { battle_encounter_enemy_attacks } from "../src/game/main_exe/battle/encounter.ts";
import { battle_setup_field } from "../src/game/main_exe/battle/setup.ts";
import { battle_add_supporting_fleets, battle_turn_loop } from "../src/game/main_exe/battle/start.ts";
import { fighters_of_hero, Outcome, ships_of } from "../src/game/main_exe/battle/units.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { fleet_ptr, person_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { opt, type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { u16, u8 } from "../src/game/x86/int.ts";
import { small_battle } from "./at_battle.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const DOWN = 0x5000, ENTER = 0x1C0D;
const SHIP = 0x10, NAO = 8, COMMANDER: PersonId = 99;
const ENGLISH: FleetId = 36, PIRATES: readonly FleetId[] = [61, 64, 65, 69];

beforeEach(() => {
    startGame();
    g.hero_id = 0;
    newgame_init();
    g.cur_port = ID_NONE;
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        Object.assign(ship_slot_ptr(slot), { status: slot < 2 ? SHIP : 0, ship: slot, sailors: 50, durability: 30, max_durability: 30 });
        Object.assign(supply_ptr(slot), { captain: slot === 0 ? g.hero_id : 81, helm: 20, lookout: 0 });
    }
    Object.assign(ship_ptr(0), { type: NAO });
});
afterEach(() => {
    for (const id of Object.keys(opt) as OptionId[]) {
        setOption(id, false);
    }
    setGameListener(undefined);
});

/** Each of these options off and on. */
function both<T>(option: OptionId, run: () => T): { readonly off: T; readonly on: T } {
    setOption(option, false);
    const off = run();
    setOption(option, true);
    return { off, on: run() };
}

/** A fleet with these ships attacks the hero. Returns its units, the flagship first. */
function attacked_by(id: FleetId, ships: readonly { readonly sailors: number; readonly max_durability: number }[]): BattleUnit[] {
    const fleet = fleet_ptr(id);
    Object.assign(fleet, { admiral: COMMANDER, flags: 1, x: g.hero_fleet.x, y: g.hero_fleet.y });
    person_ptr(COMMANDER).fleet = id;
    for (let i = 0; i < FLEET_SHIPS; i++) {
        Object.assign(fleet.ships(i), { status: i < ships.length ? SHIP : 0, ship: SHIP_TEMPLATE_FIRST + NAO, durability: 30, ...ships[i] });
    }
    g.rand_state = 4711;
    battle_setup_field(COMMANDER, g.hero_id, ID_NONE, ID_NONE);
    return [...ships_of(g.battle_sides(0))];
}

test("option crewless_flagship: the largest ship leads the enemy, with a crew or without", () => {
    const flagship = (...sailors: readonly number[]): number => attacked_by(ENGLISH, [30, 90, 60].map((max_durability, i) => ({ sailors: sailors[i]!, max_durability })))[0]!.slot.max_durability;
    assert.deepEqual(both("crewless_flagship", () => flagship(20, 0, 20)), { off: 90, on: 60 });
    assert.deepEqual(both("crewless_flagship", () => flagship(20, 1, 20)), { off: 90, on: 90 });
    assert.deepEqual(both("crewless_flagship", () => flagship(0, 0, 0)), { off: 90, on: 90 }, "nobody is left at all");
});

test("option pirate_shot_setup: all pirates have the shots of war fleets", () => {
    const some = Math.floor(ship_type_ptr(NAO).max_guns / 5);
    assert.ok(some >= 3);
    const fewest = (id: FleetId): number => Math.min(...attacked_by(id, Array(10).fill({ sailors: 20, max_durability: 30 }) as never).map(({ shots }) => shots));
    const { off, on } = both("pirate_shot_setup", () => PIRATES.map((id) => fewest(id) >= some));
    assert.deepEqual([off, on], [[false, false, true, true], [true, true, true, true]]);
    assert.deepEqual(both("pirate_shot_setup", () => fewest(31) >= some), { off: false, on: false }, "merchants stay as they are");
});

test("option combat_share: who is neither at the helm nor on lookout fights", () => {
    const his = (): number => {
        attacked_by(ENGLISH, [{ sailors: 20, max_durability: 30 }]);
        return g.battle_sides(1).flagship.combat_pct;
    };
    Object.assign(supply_ptr(0), { helm: 20, lookout: 30 });
    supply_ptr(20).lookout = 0; // nobody is on lookout on the ship in the dock
    assert.deepEqual(both("combat_share", his), { off: 80, on: 50 });
    supply_ptr(20).lookout = 90;
    assert.deepEqual(both("combat_share", his), { off: 246, on: 50 });
});

test("option crew_split_rounding: in a battle those fight whom Crew shows, also after losses", () => {
    const fighters = (helm: number, lookout: number, ...crews: number[]): (u16 | undefined)[] => {
        Object.assign(supply_ptr(0), { helm, lookout });
        setOption("combat_share", true);
        attacked_by(ENGLISH, [{ sailors: 20, max_durability: 30 }]);
        const result = crews.map((sailors) => fighters_of_hero(g.battle_sides(1).flagship, u16(sailors)));
        setOption("combat_share", false);
        return result;
    };
    assert.deepEqual(both("crew_split_rounding", () => fighters(74, 26, 16, 5, 1)), { off: [undefined, undefined, undefined], on: [0, 0, 0] }, "0 % stay nobody");
    assert.deepEqual(both("crew_split_rounding", () => fighters(50, 25, 16, 10, 7, 1)).on, [4, 3, 2, 1]);
    attacked_by(ENGLISH, [{ sailors: 20, max_durability: 30 }]);
    assert.deepEqual(both("crew_split_rounding", () => fighters_of_hero(g.battle_sides(0).flagship, u16(20))), { off: undefined, on: undefined }, "the enemy's crew isn't shown anywhere");

    const strikes = (): number[] => [10, 11].map((sailors) => {
        fighters(50, 25);
        const { flagship } = g.battle_sides(1);
        Object.assign(flagship, { boarding: 100 });
        flagship.slot.sailors = u16(sailors);
        return Array.from({ length: 300 }, () => battle_boarding_kills(flagship)).reduce((sum, n) => sum + n);
    });
    const { off, on } = both("crew_split_rounding", strikes);
    assert.ok(on[0]! > off[0]!, "more of ten sailors fight than two and a half rounded down");
});

test("option surrender_share: a war fleet takes what it says", () => {
    const surrender = (id: FleetId): readonly number[] => {
        attacked_by(id, [{ sailors: 20, max_durability: 30 }]);
        g.gold = 30_000;
        [90, 1, 0].forEach((amount, i) => {
            supply_ptr(1).set_cargo_qty(i, amount);
            supply_ptr(1).set_cargo_goods(i, 12);
        });
        host.attach(new Player([ENTER, DOWN, DOWN, ENTER, ENTER, ENTER]));
        assert.equal(battle_encounter_enemy_attacks(), 1);
        assert.equal(g.battle_outcome, Outcome.surrendered);
        return [g.gold, ...[0, 1, 2].flatMap((i) => [supply_ptr(1).cargo_qty(i), supply_ptr(1).cargo_goods(i)])];
    };
    assert.deepEqual(both("surrender_share", () => surrender(ENGLISH)), { off: [20_000, 60, 12, 0, ID_NONE, 0, ID_NONE], on: [10_000, 30, 12, 0, ID_NONE, 0, ID_NONE] });
    assert.deepEqual(both("surrender_share", () => surrender(65)), { off: [5_000, 0, ID_NONE, 0, ID_NONE, 0, ID_NONE], on: [5_000, 0, ID_NONE, 0, ID_NONE, 0, ID_NONE] }, "pirates do as before");
});

test("option defector_helpers: the fleets of the nation for which the hero sails now help him", () => {
    const [PORTUGUESE, SPANISH, SPANISH_2]: readonly FleetId[] = [7, 17, 18], PORTUGAL = 0, SPAIN = 1, EXISTS = 0x20;
    const PIRATE = fleet_ptr(61).admiral;
    for (const id of Array.from({ length: 70 }, (_, i): FleetId => i).filter((i) => i > 0)) {
        fleet_ptr(id).flags = 0;
    }
    for (const id of [PORTUGUESE!, SPANISH!, SPANISH_2!, 61]) {
        Object.assign(fleet_ptr(id), { flags: 1, x: g.hero_fleet.x, y: g.hero_fleet.y });
    }
    /** Who helps the attacker and who the defender: a number of a fleet, or undefined. */
    const helpers = (nation: number, attacker: PersonId, defender: PersonId): (FleetId | undefined)[] => {
        g.hero.nation_flags = u8(EXISTS | nation);
        const helps: [PersonId][] = [[ID_NONE], [ID_NONE]];
        host.attach(new Player([ENTER, ENTER]));
        battle_add_supporting_fleets(attacker, defender, helps[0]!, helps[1]!);
        return helps.map(([person]) => (person === ID_NONE ? undefined : person_ptr(person).fleet));
    };
    assert.deepEqual(both("defector_helpers", () => helpers(PORTUGAL, g.hero_id, PIRATE)), { off: [PORTUGUESE, undefined], on: [PORTUGUESE, undefined] });
    assert.deepEqual(both("defector_helpers", () => helpers(SPAIN, g.hero_id, PIRATE)), { off: [PORTUGUESE, undefined], on: [SPANISH, undefined] });
    assert.deepEqual(both("defector_helpers", () => helpers(SPAIN, PIRATE, g.hero_id)), { off: [undefined, PORTUGUESE], on: [undefined, SPANISH] });
    assert.deepEqual(both("defector_helpers", () => helpers(SPAIN, g.hero_id, fleet_ptr(PORTUGUESE!).admiral)), { off: [undefined, undefined], on: [SPANISH, undefined] });
    assert.deepEqual(both("defector_helpers", () => helpers(SPAIN, g.hero_id, fleet_ptr(SPANISH!).admiral)), { off: [PORTUGUESE, SPANISH_2], on: [undefined, SPANISH_2] });
});

test("a battle without anybody who could end it ends at night", () => {
    small_battle(1, 1);
    const told: GameEvent[] = [];
    setGameListener((event) => void told.push(event));
    for (const side of [g.battle_sides(0), g.battle_sides(1)]) {
        side.flagship.slot.sailors = 0;
    }
    g.time_tick = 61;
    g.battle_outcome = Outcome.none;
    battle_turn_loop();
    assert.deepEqual([g.battle_outcome, g.time_tick, told], [Outcome.nightfall, 63, []]);
});
