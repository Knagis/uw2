// The turn of the hero's flagship, as far as the original has nothing to compare: the keys of the options `battle_course_keys` and `more_shortcuts`, the options that correct mistakes, and what the hexes are
// called for a screen reader. The rest: decomp repo, tools/port/tests/battle_player.py.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import type { HexDirectionId, HexId } from "../src/game/gen/ids.ts";
import type { BattleUnit } from "../src/game/gen/types.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { ds, ram } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { begin_course, battle_pick_enemy_ship, battle_pick_own_ship, battle_pick_ship_hex } from "../src/game/main_exe/battle/hex_picker.ts";
import { col_of, hex_at, HexBit, Mark, marks, row_of } from "../src/game/main_exe/battle/hexes.ts";
import { battle_redraw_full, battle_redraw_map, battle_view_center_flagship } from "../src/game/main_exe/battle/map_view.ts";
import { battle_menu_order, battle_menu_plan } from "../src/game/main_exe/battle/orders.ts";
import { battle_cmd_attack, battle_menu_move, battle_move_plot_course } from "../src/game/main_exe/battle/player_moves.ts";
import { battle_player_turn_menu } from "../src/game/main_exe/battle/player_turn.ts";
import { battle_movement_points, next_steps } from "../src/game/main_exe/battle/sailing_points.ts";
import { battle_mark_enemy_ships, battle_mark_other_ships, battle_mark_own_ships } from "../src/game/main_exe/battle/ship_marks.ts";
import { Outcome, UnitOrder } from "../src/game/main_exe/battle/units.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { u16, u8 } from "../src/game/x86/int.ts";
import { put, small_battle } from "./at_battle.ts";
import { Player } from "./typist.ts";

const ENTER = 0x1C0D, ESC = 0x011B, UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00;
const PAD = { up: 0x4838, down: 0x5032, left: 0x4B34, right: 0x4D36 } as const;
const OPTIONS: readonly OptionId[] = ["battle_course_keys", "more_shortcuts", "plan_changes_orders", "course_step_back", "order_lost_ship"];

let his: BattleUnit[], foes: BattleUnit[];
beforeEach(() => ({ his, foes } = small_battle(3, 4)));
afterEach(() => {
    setFocusChanged(undefined);
    setGameListener(undefined);
    OPTIONS.forEach((id) => setOption(id, false));
});

/** The hero's flagship is in the middle of the screen, at column 20, row 20, and the enemy is far away. */
function in_view(): void {
    foes.forEach((unit, i) => put(unit, hex_at(45, 40 + i)));
    show();
}
function show(): void {
    begin_course();
    battle_view_center_flagship();
    battle_redraw_full();
    battle_redraw_map();
}

/** Runs `run` while somebody types these keys. The game has to take all of them, and no more. */
function typed<T>(keys: readonly number[], run: () => T): T {
    const player = new Player(keys);
    host.attach(player);
    const result = run();
    assert.equal(player.taken, keys.length, "keys taken");
    return result;
}

/** Where the cursor was, one after another, as a screen reader says it. */
function heard(run: () => void): string[] {
    const said: string[] = [];
    setFocusChanged((focus) => focus && said.push(`${focus.label?.text}${focus.enabled ? "" : ", grey"}`));
    run();
    setFocusChanged(undefined);
    return said;
}

// ------------------------------------------------------------ a course
type Way = "ahead" | "right" | "left" | "back";
const TURNS = { ahead: 0, right: 1, left: 5 } as const, ARROWS = { ahead: UP, right: RIGHT, left: LEFT, back: DOWN } as const;

/** The keys with which the cursor goes from one hex to another and takes it. */
function cursor_to(from: HexId, to: HexId): number[] {
    const [across, down] = [col_of(to) - col_of(from), row_of(to) - row_of(from)];
    const times = (n: number, key: number): number[] => Array.from({ length: Math.abs(n) }, () => key);
    return [...times(across, across > 0 ? RIGHT : LEFT), ...times(down, down > 0 ? DOWN : UP), ENTER];
}

/** What to type for a course, with the arrows that sail, and with the cursor of the original. Steps that aren't possible are left out for the cursor. Undefined: the original doesn't let the player finish such a course. */
function keys_for(ways: readonly Way[]): { readonly arrows: number[]; readonly cursor: number[]; readonly steps: number } {
    const unit = g.battle_cur_unit;
    const course = [{ hex: unit.pos, facing: unit.facing, points: u8(battle_movement_points(unit)), charge: u16(unit.turn_charge) }];
    const [arrows, cursor]: [number[], number[]] = [[], []];
    for (const way of ways) {
        const end = course.at(-1)!;
        arrows.push(ARROWS[way]);
        if (way === "back") {
            if (course.length > 1) {
                course.pop();
                cursor.push(ENTER);
            }
            continue;
        }
        const next = [...next_steps(end.hex, end.facing, end.points, end.charge)].find(({ facing }) => facing === (end.facing + TURNS[way]) % 6);
        if (next) {
            cursor.push(...cursor_to(end.hex, next.hex));
            course.push(next);
            if ([...next_steps(next.hex, next.facing, next.points, next.charge)].length === 0) {
                return { arrows, cursor, steps: course.length - 1 }; // it can't go on, so the question comes at once
            }
        }
    }
    return { arrows: [...arrows, ENTER], cursor: [...cursor, ESC], steps: course.length - 1 };
}

/** All of the PC's memory but the random number: each look at the keyboard takes one, and longer ways of the cursor have more of them. */
function everything(): Uint8Array {
    const memory = ram.readCopy(0, 0xA0000);
    memory.fill(0, ds.number * 16 + G.rand_state, ds.number * 16 + G.rand_state + 4);
    return memory;
}
const YES = ENTER;

test("a course plotted with the arrow keys is the same as with the cursor: where the ship goes, what it costs, and all else in memory", () => {
    setOption("course_step_back", true); // with Down it's always like that
    const WAYS: readonly Way[] = ["ahead", "ahead", "ahead", "left", "right", "right", "back"];
    let state = 7;
    const any = (n: number): number => Math.floor((state = (Math.imul(state, 1103515245) + 12345) >>> 0) / 65536) % n;
    let sailed = 0;
    for (let n = 0; n < 60; n++) {
        const ways = Array.from({ length: 1 + any(7) }, () => WAYS[any(WAYS.length)]!);
        const [col, facing, turn_charge, power] = [u8(20 + any(2)), u8(any(6)) as HexDirectionId, u8(any(101)), u8(30 + any(80))];
        const results = [true, false].map((arrows) => {
            ({ his, foes } = small_battle(3, 4));
            foes.forEach((unit, i) => put(unit, hex_at(45, 40 + i)));
            put(his[0]!, hex_at(col, 22));
            Object.assign(his[0]!, { facing, turn_charge });
            his[0]!.slot.power = power;
            show();
            const keys = keys_for(ways);
            setOption("battle_course_keys", arrows);
            const steps = typed([...(arrows ? keys.arrows : keys.cursor), ...(keys.steps > 0 ? [YES] : [])], battle_move_plot_course);
            assert.equal(steps, keys.steps, ways.join(" "));
            sailed += steps;
            return everything();
        });
        assert.deepEqual(results[0], results[1], ways.join(" "));
    }
    assert.ok(sailed > 100);
});

test("option battle_course_keys: what isn't possible does nothing, the number keys still move the cursor, and Enter ends the course only where it ends", () => {
    in_view();
    setOption("battle_course_keys", true);
    const before = his[0]!.pos;
    his[0]!.turn_charge = 100;
    g.set_battle_map(hex_at(20, 19), HexBit.blocked); // land ahead
    assert.equal(typed([DOWN, UP, RIGHT, DOWN, DOWN, UP, ENTER, UP, DOWN, ENTER], battle_menu_move), 0, "one step to the side and back; then the question where to turn, and Enter goes back to the menu");
    g.set_battle_map(hex_at(20, 19), 0);
    Object.assign(his[0]!.slot, { turn: 1 });
    his[0]!.turn_charge = 0; // it can't turn at once
    assert.equal(typed([LEFT, RIGHT, ENTER, ESC], battle_menu_move), 0);
    assert.deepEqual([his[0]!.pos, his[0]!.facing], [before, 0]);
    assert.equal(typed([ENTER, LEFT], battle_menu_move), 1);
    assert.deepEqual([his[0]!.pos, his[0]!.facing, his[0]!.turn_charge], [before, 5, 0], "it turns where it is");

    his[0]!.facing = 0;
    show();
    assert.equal(typed([PAD.up, ENTER, PAD.right, PAD.left, PAD.up, ENTER, UP, DOWN, ENTER, YES], battle_move_plot_course), 2);
    assert.equal(his[0]!.pos, hex_at(20, 18), "two steps with the cursor, one with an arrow, and Down takes that back, also without course_step_back");
});

test("option course_step_back: a step that was taken back isn't sailed", () => {
    for (const [is_on, row] of [[false, 18], [true, 19]] as const) {
        ({ his, foes } = small_battle(1, 1));
        in_view();
        setOption("course_step_back", is_on);
        assert.equal(typed([UP, ENTER, UP, ENTER, ENTER, ESC, YES], battle_move_plot_course), 1);
        assert.equal(his[0]!.pos, hex_at(20, row), `${is_on}`);
    }
});

// ------------------------------------------------------------ choosing a ship
/** Four enemies around the flagship, as far as its guns reach, or beside it. */
function surrounded(): void {
    const places = [[23, 20], [19, 20], [20, 17], [16, 21]] as const;
    places.forEach(([col, row], i) => put(foes[i]!, hex_at(col, row)));
    his.slice(1).forEach((unit, i) => put(unit, hex_at(22 + i, 24)));
    his[0]!.gun_range = 4;
    show();
}

test("option battle_course_keys: the cursor begins at the nearest ship, the arrows jump to the next one, and each hex has a name", () => {
    surrounded();
    setOption("battle_course_keys", true);
    const said = heard(() => typed([LEFT, UP, LEFT, RIGHT, RIGHT, RIGHT, ESC], battle_cmd_attack));
    assert.deepEqual(said, [
        "hex 19, 20: enemy ship No. 1, can be boarded", "hex 16, 21: enemy ship No. 3, in range", "hex 19, 20: enemy ship No. 1, can be boarded", "hex 16, 21: enemy ship No. 3, in range",
        "hex 19, 20: enemy ship No. 1, can be boarded", "hex 23, 20: enemy flagship, in range",
    ]);
    // in the original it begins at the own ship and goes from hex to hex
    for (const is_on of [true, false]) {
        setOption("battle_course_keys", is_on);
        const step_by_step = heard(() => typed([...(is_on ? [PAD.right, PAD.right] : [RIGHT, RIGHT]), ESC], battle_cmd_attack));
        assert.deepEqual(step_by_step, is_on
            ? ["hex 19, 20: enemy ship No. 1, can be boarded", "hex 20, 20: your flagship", "hex 21, 20"]
            : ["hex 20, 20: your flagship", "hex 21, 20", "hex 22, 20"]);
    }
});

test("option battle_course_keys: the same for the own ships and the targets of their orders; Enter takes the ship", () => {
    surrounded();
    setOption("battle_course_keys", true);
    const choose = (mark: () => number, pick: () => BattleUnit, ...keys: readonly number[]): number => {
        marks.fill(Mark.no_ship);
        battle_redraw_map();
        assert.equal(mark(), 1);
        return typed([...keys, ENTER], pick).p;
    };
    assert.equal(choose(battle_mark_own_ships, battle_pick_own_ship), his[1]!.p);
    assert.equal(choose(battle_mark_own_ships, battle_pick_own_ship, RIGHT), his[2]!.p);
    assert.equal(choose(battle_mark_own_ships, battle_pick_own_ship, RIGHT, RIGHT, UP, LEFT), his[1]!.p);
    assert.equal(choose(battle_mark_enemy_ships, battle_pick_enemy_ship), foes[1]!.p);
    assert.equal(choose(battle_mark_enemy_ships, battle_pick_enemy_ship, UP), foes[2]!.p);
    assert.equal(choose(battle_mark_other_ships, battle_pick_ship_hex, RIGHT), foes[0]!.p);
});

test("option order_lost_ship: the target is the ship that is there, not one that was lost there", () => {
    for (const [is_on, chosen] of [[false, 1], [true, 2]] as const) {
        setOption("order_lost_ship", is_on);
        for (const [mark, pick, loss] of [[battle_mark_enemy_ships, battle_pick_enemy_ship, "sunk"], [battle_mark_enemy_ships, battle_pick_enemy_ship, "left"], [battle_mark_other_ships, battle_pick_ship_hex, "left"]] as const) {
            ({ his, foes } = small_battle(3, 4));
            in_view();
            put(foes[1]!, hex_at(20, 18));
            if (loss === "sunk") {
                foes[1]!.slot.durability = 0;
            } else {
                foes[1]!.orders = UnitOrder.left;
            }
            put(foes[2]!, hex_at(20, 18));
            show();
            marks.fill(Mark.no_ship);
            mark();
            assert.equal(typed([UP, UP, ENTER], pick).p, foes[chosen]!.p, `${is_on} ${loss}`);
        }
    }
});

// ------------------------------------------------------------ the menu
const letter = (text: string): number => text.charCodeAt(0);

test("option more_shortcuts: letters choose a command, W doesn't ask, and what is grey stays so", () => {
    in_view();
    setOption("more_shortcuts", true);
    const turn = (...keys: readonly number[]): string[] => heard(() => typed(keys, battle_player_turn_menu));
    assert.deepEqual(turn(letter("w")), ["Move", "Wait"]);
    assert.deepEqual(turn(letter("W")), ["Move", "Wait"]);
    // nobody to attack, and the edge of the map is far away
    assert.deepEqual(turn(letter("a"), ENTER, letter("e"), ENTER, ESC, letter("w")).slice(0, 4), ["Move", "Attack, grey", "Escape, grey", "Escape, grey"], "Esc only draws the cursor again");
    assert.deepEqual(turn(letter("p"), ESC, letter("i"), ESC, letter("w")), ["Move", "Plan", "Fight", "Move", "Info", "Own Fleet", "Move", "Wait"]);
    assert.deepEqual(turn(letter("o"), ESC, letter("m"), ESC, ESC, letter("w")).filter((text) => !text.startsWith("hex")), ["Move", "Order", "Move", "Move", "Move", "Wait"]);
    g.set_inventory(0, 40);
    assert.ok(turn(letter("t"), ESC, letter("w")).includes("Item"));
    // with the cursor it asks as before
    assert.deepEqual(turn(UP, UP, UP, ENTER, RIGHT, ENTER, letter("w")).slice(3), ["Wait", "Yes", "No", "Move", "Wait"]);
    put(his[0]!, hex_at(0, 20));
    show();
    assert.deepEqual(turn(letter("e"), RIGHT, ENTER, letter("w")), ["Move", "Escape", "Yes", "No", "Move", "Wait"], "Escape asks");
    assert.equal(g.battle_outcome, Outcome.none);
    turn(letter("E"), ENTER);
    assert.equal(g.battle_outcome, Outcome.hero_left);
});

test("without more_shortcuts letters do nothing", () => {
    in_view();
    assert.deepEqual(heard(() => typed([letter("w"), letter("p"), UP, UP, UP, ENTER, ENTER], battle_player_turn_menu)), ["Move", "Escape, grey", "Item, grey", "Wait", "Yes"]);
});

test("option plan_changes_orders: only what is chosen in Plan goes to the ships", () => {
    const after = (is_on: boolean, ...keys: readonly number[]): number[] => {
        ({ his, foes } = small_battle(4, 1));
        in_view();
        [0, UnitOrder.chase | UnitOrder.attack | UnitOrder.fire, UnitOrder.fire | UnitOrder.fight_back, UnitOrder.attack].forEach((orders, i) => {
            his[i]!.orders = orders;
        });
        setOption("plan_changes_orders", is_on);
        typed([...keys, ESC], battle_menu_plan);
        return his.map(({ orders }) => orders);
    };
    assert.deepEqual(after(false), [0, 0x10, 0x10, 0], "Attack and Chase are gone");
    assert.deepEqual(after(true), [0, 0x13, 0x14, 2]);
    assert.deepEqual(after(false, ENTER), [8, 0x18, 0x18, 8]);
    assert.deepEqual(after(true, ENTER), [8, 0x1B, 0x1C, 10], "Flee");
    assert.deepEqual(after(true, RIGHT, ENTER), [4, 0x17, 0x14, 6], "Pack");
    assert.deepEqual(after(true, LEFT, ENTER), [1, 0x13, 0x17, 3], "Chase, so also Attack");
    assert.deepEqual(after(true, LEFT, ENTER, RIGHT, RIGHT, ENTER), [0, 0x10, 0x14, 0], "there and back: Defend for all");
    assert.deepEqual(after(false, LEFT, ENTER), [1, 0x13, 0x13, 3]);
});

test("listeners hear of each ship that has other orders after Plan or Order", () => {
    in_view();
    const told: GameEvent[] = [];
    setGameListener((event) => told.push(event));
    const orders = (): (readonly [number, number])[] => told.splice(0).map((event) => (event.kind === "ordersChanged" ? [event.ship.number, event.orders] : [-1, -1]));
    his[2]!.orders = 0x10;
    typed([ESC], battle_menu_plan);
    assert.deepEqual(orders(), [[1, 0x10]], "only No. 1 had the order to attack");
    put(foes[2]!, hex_at(20, 18));
    show();
    // Order: ship No. 1 is to the right. Tactic there and back, Method, Target; then Esc, and Esc again
    typed([RIGHT, ENTER, ENTER, ENTER, DOWN, ENTER, DOWN, DOWN, ENTER, UP, UP, ENTER, ESC, ESC], battle_menu_order);
    assert.deepEqual(orders(), [[1, 0x80]]);
    assert.equal(his[1]!.target.p, foes[2]!.p);
    typed([RIGHT, ENTER, ESC, ESC], battle_menu_order);
    assert.deepEqual(orders(), []);
});
