// What the comparison with the original can't show of the ships in a battle: what listeners are told, and the options. The rest: decomp repo, tools/port/tests/battle_ships.py.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { HexId } from "../src/game/gen/ids.ts";
import { BATTLE_COLUMNS } from "../src/game/gen/limits.ts";
import type { BattleUnit } from "../src/game/gen/types.ts";
import { setGameListener } from "../src/game/machine/game_events.ts";
import { battle_ai_pick_edge_hex } from "../src/game/main_exe/battle/ai_goals.ts";
import { battle_ai_ship_turn } from "../src/game/main_exe/battle/ai_turn.ts";
import { battle_board } from "../src/game/main_exe/battle/boarding.ts";
import { battle_fire } from "../src/game/main_exe/battle/fire.ts";
import { hex_at, HexBit, is_free } from "../src/game/main_exe/battle/hexes.ts";
import { UnitOrder } from "../src/game/main_exe/battle/units.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { put, small_battle, turn_of } from "./at_battle.ts";

/** Two ships of the hero and two of England. The view is elsewhere, so nothing is shown. */
let [his, his_other, foe, foe_other]: BattleUnit[] = [];
beforeEach(() => {
    const ships = small_battle(2, 2);
    [his, his_other, foe, foe_other] = [...ships.his, ...ships.foes];
});
afterEach(() => {
    setOption("boarder_without_crew", false);
    setOption("flee_right_edge", false);
    setGameListener(undefined);
});

const HIS = { id: 0, whose: "hero", number: 0 }, FOE = { id: 10, whose: "enemy", number: 0 }, HIS_OTHER = { id: 1, whose: "hero", number: 1 };

/** What listeners are told meanwhile, without the time and without who commands the ships. */
function watch(run: () => void): object[] {
    const told: object[] = [];
    setGameListener(({ time: _, ...event }) => told.push(JSON.parse(JSON.stringify(event, (key, value: unknown) => key === "captain" ? undefined : value)) as object));
    run();
    setGameListener(undefined);
    return told;
}

test("a volley is told with what the target has lost", () => {
    const { durability, sailors, max_durability, power, turn } = foe!.slot;
    const told = watch(() => battle_fire(foe!));
    const { slot } = foe!;
    assert.ok(slot.durability < durability);
    assert.deepEqual(told, [{
        kind: "volleyFired", ship: HIS, target: FOE, durability: durability - slot.durability, sailors: sailors - slot.sailors, max_durability: max_durability - slot.max_durability, power: power - slot.power,
        tacking: turn - slot.turn,
    }]);
});

test("a ship sinks, or has no crew any more", () => {
    foe!.slot.durability = 1;
    assert.deepEqual(watch(() => battle_fire(foe!)).slice(-1), [{ kind: "shipSunk", ship: FOE }]);
    assert.ok(is_free(foe!.pos));
    foe_other!.slot.sailors = 1;
    assert.deepEqual(watch(() => battle_board(foe_other!)).slice(-1), [{ kind: "shipCrewless", ship: { ...FOE, id: 11, number: 1 } }]);
    assert.equal(g.battle_map(foe_other!.pos), HexBit.blocked);
});

test("boarding is told with the losses of both", () => {
    turn_of(foe_other!);
    const told = watch(() => battle_board(his_other!));
    assert.deepEqual(told, [{
        kind: "boarded", ship: { ...FOE, id: 11, number: 1 }, target: HIS_OTHER, lost: 60 - foe_other!.slot.sailors, target_lost: 60 - his_other!.slot.sailors,
    }]);
});

for (const is_on of [false, true]) {
    for (const target_survives of [true, false]) {
        test(`boarder_without_crew ${is_on ? "on" : "off"}: the boarder loses its last sailors, the target ${target_survives ? "doesn't" : "does too"}`, () => {
            setOption("boarder_without_crew", is_on);
            Object.assign(his!, { orders: UnitOrder.attack | UnitOrder.has_target, target: foe_other! });
            foe_other!.slot.sailors = 1;
            his_other!.slot.sailors = target_survives ? 60 : 1;
            const { battle_exp } = his!.captain;
            turn_of(foe_other!);
            const told = watch(() => battle_board(his_other!)).slice(1);
            assert.deepEqual([foe_other!.slot.sailors, his_other!.slot.sailors > 0], [0, target_survives]);
            const wrecks = [...target_survives ? [] : [HIS_OTHER], ...is_on ? [{ ...FOE, id: 11, number: 1 }] : []];
            assert.deepEqual(told, wrecks.map((ship) => ({ kind: "shipCrewless", ship })));
            assert.equal(g.battle_map(foe_other!.pos), is_on ? HexBit.blocked : HexBit.defenders_ship);
            assert.equal((his!.orders & UnitOrder.has_target) !== 0, !is_on);
            assert.equal(his!.captain.battle_exp, battle_exp);
        });
    }
}

test("a wreck of one's own brings no experience", () => {
    setOption("boarder_without_crew", true);
    his!.slot.sailors = 1;
    const { battle_exp } = his!.captain;
    battle_board(foe_other!);
    assert.equal(his!.slot.sailors, 0);
    assert.equal(his!.captain.battle_exp, battle_exp + 10); // for the attack, as in the original
});

test("a ship flees when its flagship is in a bad state, and leaves at the edge", () => {
    foe!.slot.durability = 10;
    put(foe_other!, hex_at(0, 20));
    turn_of(foe_other!);
    const ship = { ...FOE, id: 11, number: 1 };
    const told = watch(() => assert.equal(battle_ai_ship_turn(), 1));
    assert.deepEqual(told, [{ kind: "ordersChanged", ship, orders: UnitOrder.attack | UnitOrder.fire | UnitOrder.flee }, { kind: "shipLeft", ship }]);
    assert.equal(foe_other!.orders & UnitOrder.left, UnitOrder.left);

    Object.assign(foe_other!, { orders: UnitOrder.flee, pos: hex_at(30, 20) });
    assert.deepEqual(watch(() => battle_ai_ship_turn()), []); // it has fled before
});

test("flee_right_edge: a ship doesn't make for a shore", () => {
    const [near_right, near_left]: [HexId, HexId] = [hex_at(48, 1), hex_at(1, 45)];
    const steps = (): number => battle_ai_pick_edge_hex(near_right % BATTLE_COLUMNS, 1);
    const steps_left = (): number => battle_ai_pick_edge_hex(near_left % BATTLE_COLUMNS, 45);
    assert.deepEqual([steps(), steps_left()], [3, 2]);
    for (const corner of [hex_at(51, 0), hex_at(0, 47)]) {
        g.set_battle_map(corner, HexBit.blocked);
    }
    assert.deepEqual([steps(), steps_left()], [3, 2]); // the original doesn't see that
    setOption("flee_right_edge", true);
    assert.deepEqual([steps(), steps_left()], [22, 22]);
    g.set_battle_map(hex_at(51, 0), 0);
    g.set_battle_map(hex_at(47, 0), HexBit.blocked); // where the original looks for the lower left corner
    assert.equal(steps(), 3);
    g.set_battle_map(hex_at(0, 47), 0);
    assert.equal(steps_left(), 2);
    setOption("flee_right_edge", false);
    assert.notEqual(steps_left(), 2);
});
