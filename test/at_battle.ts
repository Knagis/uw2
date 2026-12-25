// A fleet in a battle, and a small battle on the open sea, for tests of battles.
import { g } from "../src/game/gen/globals.ts";
import type { HexId, PersonId } from "../src/game/gen/ids.ts";
import { BATTLE_COLUMNS, BATTLE_ROWS, SHIP_TEMPLATE_FIRST } from "../src/game/gen/limits.ts";
import { type BattleSide, BattleUnit, type Fleet } from "../src/game/gen/types.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { battle_load_hdat } from "../src/game/main_exe/battle/box.ts";
import { battle_hex_in_view, col_of, hex_at, HexBit, row_of } from "../src/game/main_exe/battle/hexes.ts";
import { ATTACKER, DEFENDER, is_heros, Role, ships_of, UnitOrder } from "../src/game/main_exe/battle/units.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { fleet_ptr, person_ptr } from "../src/game/main_exe/core/tables.ts";
import { u16 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";

/** A fleet is this side of the battle, with its ships side by side. */
export function take_part(side: number, fleet: Fleet, commander: PersonId, ships: number, role: number): BattleSide {
    const it = g.battle_sides(side);
    Object.assign(it, { fleet, commander, ships, flagship: g.battle_units(10 * side) });
    for (let i = 0; i < ships; i++) {
        const unit = g.battle_units(10 * side + i);
        const next = i + 1 < ships ? unit.at(1) : new BattleUnit(0);
        Object.assign(unit, { captain: person_ptr(commander), slot: fleet.ships(i), pos: hex_at(20 + i, 20 + side), shots: 10, role: role | side << 4 | i, next });
    }
    return it;
}

const side_of = (unit: BattleUnit): number => (unit.role >> 4) & 3;

/**
 * The battle is won: how many ships of the beaten fleet could the hero take, if he had a mate for each and room? Those that are afloat and that the player sees on the map (battle_victory_loot,
 * battle_capture_ships). Chance places the ships at the start (battle_place_fleet), so it can be none. It only reads: ask it before the spoils, e.g. at the event battleEnded.
 */
export function beatenInView(): number {
    const [attacker, defender] = [g.battle_sides(ATTACKER), g.battle_sides(DEFENDER)];
    const beaten = is_heros(defender) ? attacker : is_heros(attacker) ? defender : undefined;
    return beaten ? [...ships_of(beaten)].filter(({ slot, pos }) => slot.durability !== 0 && battle_hex_in_view(col_of(pos), row_of(pos)) !== 0).length : 0;
}

/** The ship is on this hex, and nowhere else. */
export function put(unit: BattleUnit, hex: HexId): void {
    g.set_battle_map(unit.pos, 0);
    unit.pos = hex;
    g.set_battle_map(hex, HexBit.attackers_ship << (side_of(unit) & 1));
}

export function turn_of(unit: BattleUnit): void {
    g.battle_cur_unit = unit;
    g.battle_cur_side = g.battle_sides(side_of(unit));
}

const NAO = 8, ENGLISH = 36;

/**
 * On an open sea: so many ships of the hero and so many of England, side by side in the middle of the map, all heading north. It's the turn of the hero's flagship. The view is elsewhere, so nothing is shown.
 * Nobody is at the keyboard, and all waiting is over at once.
 */
export function small_battle(his: number, foes: number): { readonly his: BattleUnit[]; readonly foes: BattleUnit[] } {
    startGame();
    host.attach({ key: () => 0, sound: () => 0, io: () => 8 });
    newgame_init();
    battle_load_hdat();
    for (const [pointer, map] of [0, 0x9C0, 0x1380].entries()) {
        ds.wr16(u16(0x9C4E + 4 * pointer), map);
        ds.wr16(u16(0x9C50 + 4 * pointer), mem_get_seg(g.duel_canvas));
    }
    for (let hex = 0; hex < BATTLE_COLUMNS * BATTLE_ROWS; hex++) {
        g.set_battle_map(u16(hex), 0);
    }
    for (let i = 0; i < 6; i++) {
        g.set_battle_wind_weight(i, [1, 2, 3, 4, 3, 2][i]!);
    }
    g.battle_wind_strength = 5;
    g.rand_state = 4711;
    take_part(0, g.hero_fleet, g.hero_id, his, Role.hero);
    take_part(1, fleet_ptr(ENGLISH), fleet_ptr(ENGLISH).admiral, foes, Role.enemy);
    const units = (side: number, count: number): BattleUnit[] => Array.from({ length: count }, (_, i) => g.battle_units(u16(10 * side + i)));
    const ships = { his: units(0, his), foes: units(1, foes) };
    for (const [i, unit] of [...ships.his, ...ships.foes].entries()) {
        Object.assign(unit.slot, { ship: SHIP_TEMPLATE_FIRST + NAO, sailors: 60, durability: 50, max_durability: 60, power: 70, turn: 70, guns: 40, status: 0x10 });
        Object.assign(unit, { orders: UnitOrder.attack | UnitOrder.fire, facing: 0, gun_range: 3, boarding: 60, combat_pct: 80, turn_charge: 0 });
        Object.assign(unit.captain, { leadership: 80, swordplay: 60, battle_level: 10, battle_exp: 0, seamanship: 70 });
        unit.set_firepower(0, 0);
        for (let steps = 1; steps < 5; steps++) {
            unit.set_firepower(steps, 100);
        }
        put(unit, hex_at(20 + i, 20));
    }
    Object.assign(g, { battle_view_col: 39, battle_view_row: 36, battle_player_attacks: 1, battle_outcome: 0 });
    turn_of(ships.his[0]!);
    return ships;
}
