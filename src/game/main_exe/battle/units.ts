// Who takes part in a battle (battle.md section 2). There are up to four fleets, the sides: 0 the attacker, 1 the defender, 2 who helps the attacker, 3 who helps the
// defender. So the even ones fight against the odd ones; which of them are the hero's says g.battle_player_attacks. A unit is one ship in the battle. The units of a side
// are a chain from its flagship on: `for (const unit of ships_of(side))`. What belongs to the ship itself (crew, durability, guns) is in `unit.slot`, the record
// that it has outside of battles, too.
import { g } from "../../gen/globals.ts";
import type { PersonId, ShipSlotId } from "../../gen/ids.ts";
import { FLEET_SHIPS } from "../../gen/limits.ts";
import { type BattleSide, BattleUnit } from "../../gen/types.ts";
import { s16, type u16, u8 } from "../../x86/int.ts";
import { supply_ptr } from "../core/tables.ts";
import { fair_split } from "../port/crew_split.ts";
import { battle_hex_distance, col_of, row_of } from "./hexes.ts";

/** How the battle ended: g.battle_outcome. The even ones are good for the hero. */
export const Outcome = {
    /** It goes on. */
    none: 0,
    nightfall: 1,
    /** The enemy's flagship has left, or a merchant has given up. */
    enemy_left: 2,
    /** The hero's flagship has left. */
    hero_left: 3,
    /** The enemy's flagship has sunk or has no crew any more. */
    victory: 4,
    /** The hero's. The game is over. */
    defeat: 5,
    duel_won: 6,
    /** The game is over. */
    duel_lost: 7,
    /** A story has cancelled the battle before it began. */
    cancelled: 8,
    surrendered: 9,
} as const;

/** It ended well: the enemy is beaten or has fled, or a story has cancelled the battle. */
export const is_good_outcome = (): boolean => (g.battle_outcome & 1) === 0;

/** Bits of unit.orders. */
export const UnitOrder = {
    /** Chase the enemy, else defend the flagship. */
    chase: 0x01,
    /** Attack, else escape. */
    attack: 0x02,
    /** Plan: fight back. */
    fight_back: 0x04,
    /** Plan: flee. Also set when a ship has lost its courage. */
    flee: 0x08,
    /** Fire the guns, else board. */
    fire: 0x10,
    /** It was a flagship at the start. Nothing looks at it. */
    flagship: 0x20,
    /** It has left the battle. */
    left: 0x40,
    /** The player has said which ship it has to attack: unit.target. */
    has_target: 0x80,
} as const;

/** Whose ship it is: unit.role & Role.whose; and the number that is written on it: & Role.number. */
export const Role = { number: 0x0F, whose: 0xC0, enemy: 0x00, helps_enemy: 0x40, hero: 0x80, helps_hero: 0xC0 } as const;
const ON_HEROS_SIDE = 0x80; // the bit that Role.hero and Role.helps_hero have in common
export const SIDE_SHIFT = 4; // unit.role: the side is in bits 4 and 5

/** Is it a ship of the hero's fleet or of who helps him? */
export const is_friend = (unit: BattleUnit): boolean => (unit.role & ON_HEROS_SIDE) !== 0;

// ------------------------------------------------------------ sides
export const ATTACKER = 0, DEFENDER = 1;
/** `side.at(HELPER)` is who helps a main side. */
export const HELPER = 2;

/** The ships of a side in their order, from the flagship on, also those that are lost or have left; none if the side isn't there. */
export function* ships_of(side: BattleSide): Generator<BattleUnit, void> {
    for (let unit = side.flagship; unit.p !== 0; unit = unit.next) {
        yield unit;
    }
}

/** Is it the side with the hero's own fleet? */
export const is_heros = (side: BattleSide): boolean => side.fleet.p === g.hero_fleet.p;

/** Is it the hero's flagship, the one that the player sails? */
export const is_players = (unit: BattleUnit): boolean => heros_side().flagship.p === unit.p;

/** The side with the hero's own fleet. */
export function heros_side(): BattleSide {
    let side = g.battle_sides(0);
    while (!is_heros(side)) {
        side = side.at(1);
    }
    return side;
}

/** Who commands the fleet that the hero fights against: the main one, not who helps it. */
export function enemy_commander(): PersonId {
    const attacker = g.battle_sides(ATTACKER).commander;
    return attacker === g.hero_id ? g.battle_sides(DEFENDER).commander : attacker;
}

/**
 * The side of a ship in the lowest two bits, and whose it is (Role) in the next two. Those who call it want to know only whether it is one of the attacker's (& 1 = 0) or of
 * the defender's, for which battle_own_side is easier. @addr 0000:D3D3
 */
export function battle_unit_side(unit: BattleUnit): u8 {
    return u8(unit.role >> SIDE_SHIFT);
}

/** The main side, 0 or 1, on which this ship fights. If the ship belongs to the helper, that's the one whom he helps: `.at(2)` is the helper. @addr 0000:D3EE */
export function battle_own_side(unit: BattleUnit): BattleSide {
    return g.battle_sides(battle_unit_side(unit) & 1);
}

/** The main side, 0 or 1, against which this ship fights; `.at(2)` is who helps it. @addr 0000:D3DB */
export function battle_enemy_main_side(unit: BattleUnit): BattleSide {
    return g.battle_sides((battle_unit_side(unit) & 1) ^ 1);
}

/** The ships of a main side and then those of who helps it, also the lost ones. */
function* both_fleets(main: BattleSide): Generator<BattleUnit, void> {
    yield* ships_of(main);
    yield* ships_of(main.at(HELPER));
}
/** All ships that fight against this one, also the lost ones: those of the main side first. */
export const enemies_of = (unit: BattleUnit): Generator<BattleUnit, void> => both_fleets(battle_enemy_main_side(unit));
/** All ships that fight beside this one, itself among them, also the lost ones. */
export const friends_of = (unit: BattleUnit): Generator<BattleUnit, void> => both_fleets(battle_own_side(unit));

// ------------------------------------------------------------ ships
/** No ship: where a function of the original returns a null pointer. Its `p` is 0. */
export const NO_SHIP = new BattleUnit(0);

/** Does the ship still take part: it has a crew, hasn't sunk and hasn't left? @addr 0000:D2E4 */
export function battle_unit_active(unit: BattleUnit): s16 {
    const { sailors, durability } = unit.slot;
    return sailors !== 0 && durability !== 0 && (unit.orders & UnitOrder.left) === 0 ? 1 : 0;
}

/** How many steps it is from this ship to a hex. @addr 0000:D36E */
export function battle_unit_hex_distance(unit: BattleUnit, col: s16, row: s16): s16 {
    return battle_hex_distance(col_of(unit.pos), row_of(unit.pos), col, row);
}

/** How many steps it is from one ship to another. @addr 0000:D396 */
export function battle_unit_distance(a: BattleUnit, b: BattleUnit): s16 {
    return battle_unit_hex_distance(a, col_of(b.pos), row_of(b.pos));
}

/** Is this ship right beside the hex, so that it can board a ship there? @addr 0000:D5A3 */
export function battle_unit_adjacent_to_hex(unit: BattleUnit, col: s16, row: s16): s16 {
    return u8(battle_unit_hex_distance(unit, col, row)) === 1 ? 1 : 0;
}

/** The place of this ship in the hero's fleet, for ship_slot_ptr and supply_ptr; 0 if it isn't one of his. @addr 0000:E944 */
export function battle_hero_slot_index(unit: BattleUnit): ShipSlotId {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        if (g.hero_fleet.ships(slot).p === unit.slot.p) {
            return slot;
        }
    }
    return 0;
}

/**
 * Option `crew_split_rounding`: how many of so many sailors fight on this ship of the hero, as Crew shows it, and not unit.combat_pct of them. Whom the original counts as a lookout by mistake, or doesn't,
 * stays the same (option `combat_share`). Undefined: the option is off, or it isn't a ship of the hero, and the percentage counts.
 */
export function fighters_of_hero(unit: BattleUnit, sailors: u16): u16 | undefined {
    if ((unit.role & Role.whose) !== Role.hero) {
        return undefined;
    }
    const { helm } = supply_ptr(battle_hero_slot_index(unit));
    const lookout = s16(100 - helm - unit.combat_pct);
    return lookout < 0 ? undefined : fair_split(sailors, { helm, lookout: u8(lookout) })?.combat;
}

/**
 * A battle ends when the flagship of one of the two main fleets is lost or leaves: then this sets g.battle_outcome. Who helps them doesn't count. Returns 1 while the battle
 * goes on, 0 when it is over, also if it already was. @addr 0000:A1F4
 */
export function battle_check_flagship_lost(): s16 {
    if (g.battle_outcome !== Outcome.none) {
        return 0;
    }
    for (const side of [g.battle_sides(ATTACKER), g.battle_sides(DEFENDER)]) {
        if (battle_unit_active(side.flagship) === 0) {
            const has_left = (side.flagship.orders & UnitOrder.left) !== 0;
            if (is_heros(side)) {
                g.battle_outcome = has_left ? Outcome.hero_left : Outcome.defeat;
            } else {
                g.battle_outcome = has_left ? Outcome.enemy_left : Outcome.victory;
            }
            return 0;
        }
    }
    return 1;
}
