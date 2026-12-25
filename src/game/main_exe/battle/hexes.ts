// The map of a battle: 52 x 48 hexes of sea and coast (battle.md section 2). A hex is a HexId (52 * row + column), and many functions of the original take column and
// row instead. Columns stand upright, and the odd ones lie half a hex lower than the even ones; so the neighbours in the north-east have the row above in an even column
// and the same row in an odd one. Directions: HexDirectionId, 0 = north, then clockwise.
//
//     for (let direction = 0; direction < DIRECTIONS; direction++) {
//         const [col, row] = neighbour_of(col_of(unit.pos), row_of(unit.pos), direction);
//         if (battle_hex_on_map(col, row) && is_free(hex_at(col, row))) { ... }
//     }
import { g } from "../../gen/globals.ts";
import type { HexDirectionId, HexId } from "../../gen/ids.ts";
import { BATTLE_COLUMNS, BATTLE_ROWS, BATTLE_VIEW_COLUMNS, BATTLE_VIEW_ROWS } from "../../gen/limits.ts";
import { int_abs } from "../../kl/math.ts";
import { ram } from "../../machine/mem.ts";
import { idiv16, imul16, irem16, s16, u16, type u32, type u8 } from "../../x86/int.ts";

/** What one byte of g.battle_map says about a hex. */
export const HexBit = {
    /** The picture: a number of a tile in HDAT.PUT. */
    picture: 0x1F,
    /** A ship of the attacker or of who helps him (sides 0 and 2) is there. */
    attackers_ship: 0x20,
    /** A ship of the defender or of who helps him (sides 1 and 3). */
    defenders_ship: 0x40,
    /** Nobody can sail there: land, or a ship that has lost its crew. */
    blocked: 0x80,
    /** Any of these: no ship can go there. */
    taken: 0xE0,
} as const;

export const DIRECTIONS = 6;

// ------------------------------------------------------------ hexes, columns and rows
export const hex_at = (col: s16, row: s16): HexId => u16(imul16(row, BATTLE_COLUMNS) + col);
export const col_of = (hex: HexId): s16 => irem16(s16(hex), BATTLE_COLUMNS);
export const row_of = (hex: HexId): s16 => idiv16(s16(hex), BATTLE_COLUMNS);

/** The direction so many steps of 60° further to the right; 5 = one to the left. */
export const turned = (direction: HexDirectionId, steps: u8): HexDirectionId => irem16(direction + steps, DIRECTIONS) as HexDirectionId;

/** Column and row of the hex beside this one. They can be outside of the map: see battle_hex_on_map. */
export function neighbour_of(col: s16, row: s16, direction: HexDirectionId): readonly [col: s16, row: s16] {
    const step = g.hex_neighbour_delta(direction);
    return [s16(col + step.dcol), s16(row + (irem16(col, 2) === 0 ? step.drow_even : step.drow_odd))];
}

/** Is the hex on the map? @addr 0000:D48A */
export function battle_hex_on_map(col: s16, row: s16): s16 {
    return col >= 0 && col < BATTLE_COLUMNS && row >= 0 && row < BATTLE_ROWS ? 1 : 0;
}

/** Is it in the part of the map that is on the screen? @addr 0000:BD45 */
export function battle_hex_in_view(col: s16, row: s16): s16 {
    const { battle_view_col: left, battle_view_row: top } = g;
    return left <= col && col < left + BATTLE_VIEW_COLUMNS && top <= row && row < top + BATTLE_VIEW_ROWS ? 1 : 0;
}

/** Can a ship leave the battle there: is the hex at the edge of the map, and sea? @addr 0000:99BB */
export function battle_hex_is_exit(col: s16, row: s16): s16 {
    const at_edge = col === 0 || row === 0 || col === BATTLE_COLUMNS - 1 || row === BATTLE_ROWS - 1;
    return at_edge && (g.battle_map(hex_at(col, row)) & HexBit.blocked) === 0 ? 1 : 0;
}

/** Can a ship go to this hex: neither land nor another ship is there. */
export const is_free = (hex: HexId): boolean => (g.battle_map(hex) & HexBit.taken) === 0;

/** Twice the row as it looks on the screen: the odd columns lie half a hex lower. */
const height_of = (col: s16, row: s16): s16 => s16(irem16(col, 2) + imul16(2, row));

/** From one hex to another: so many columns to the right, and so many halves of a hex down. Negative: to the left, up. */
export const offset_to = (col: s16, row: s16, to_col: s16, to_row: s16): readonly [right: s16, down: s16] =>
    [s16(to_col - col), s16(height_of(to_col, to_row) - height_of(col, row))];

/** So many steps it takes to get `right` and `down` from where you are, see offset_to. Each step changes the column or goes a whole hex up or down. */
export function steps_to(right: s16, down: s16): s16 {
    const [dx, dy] = [int_abs(right), int_abs(down)];
    return idiv16(s16((dy < dx ? dx : dy) + dx), 2);
}

/** How many steps it is from one hex to another, if nothing is in the way. @addr 0000:D302 */
export function battle_hex_distance(col: s16, row: s16, to_col: s16, to_row: s16): s16 {
    return steps_to(...offset_to(col, row, to_col, to_row));
}

// ------------------------------------------------------------ the maps of marks
/**
 * A map with a byte for each hex beside g.battle_map: marks.get(hex). They are in the memory block g.duel_canvas, and whoever draws a portrait or a picture writes over
 * them, so they are filled anew before each use.
 */
class WorkMap {
    readonly #pointer: () => u32;
    /** `pointer`: where the original keeps the far pointer to the map. */
    public constructor(pointer: () => u32) {
        this.#pointer = pointer;
    }
    public get(hex: HexId): u8 {
        const p = this.#pointer();
        return ram.rd8(u16(p >>> 16), u16(p) + hex);
    }
    public set(hex: HexId, value: u8): void {
        const p = this.#pointer();
        ram.wr8(u16(p >>> 16), u16(p) + hex, value);
    }
    /** Writes the same value to all hexes. */
    public fill(value: u8): void {
        battle_fill_map_buf(BATTLE_COLUMNS * BATTLE_ROWS, value, this.#pointer());
    }
}

/** Marks of the hexes to choose from, see Mark; the player's and the computer's. @unsaved it only knows where the map is */
export const marks = new WorkMap(() => g.battle_mark_map);
/** For the computer: how much of the enemy's fire a ship gets there. @unsaved as above */
export const exposure = new WorkMap(() => g.battle_exposure_map);
/** For the computer: how good the hex is to attack from. @unsaved as above */
export const attack_value = new WorkMap(() => g.battle_value_map);

/** What is in `marks`. */
export const Mark = {
    /** Nothing: what the map is filled with, for courses. */
    none: 0x0F,
    /** The same, before ships are marked: then the bits of in_range and beside mean something. */
    no_ship: 0,
    /** The guns of the ship whose turn it is reach the enemy there. */
    in_range: 0x42,
    /** It can board the enemy there. */
    beside: 0x41,
    /** The ship can sail there, or there is something to aim at. */
    possible: 0x10,
    /** The player can choose it now. */
    choice: 0x80,
} as const;

/** The pictures of marks, for battle_draw_marker. */
export const Marker = {
    /** A red cross: the next step of the course, or one of the hero's ships to choose from. */
    choice: 1,
    /** The same in green: where the course can go later, or an enemy to choose. */
    possible: 2,
    /** A circle: the guns reach the enemy there. */
    in_range: 3,
    /** A sword: the enemy there can be boarded. */
    beside: 4,
    /** + the direction of the bow: an arrow, a step of the course. */
    course: 0x80,
} as const;

/** Fills a map of marks, whose far pointer is `map`, with `value`: marks.fill(...) does that. @addr 0000:D1B3 */
export function battle_fill_map_buf(count: s16, value: u8, map: u32): void {
    const [seg, off]: [u16, u16] = [u16(map >>> 16), u16(map)];
    for (let i: u16 = 0; i < u16(count); i++) {
        ram.wr8(seg, off + i, value);
    }
}
