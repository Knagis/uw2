// The map of a battle as a scene (docs/port/architecture.md 12.1 G10): what is to be seen, in terms of the game. An HD renderer draws the map from this and needs none of
// the drawing operations.
//
// What the player sees isn't always what is in memory: a ship that loses its last sailors in a volley is drawn with its number until the smoke is gone, and marks are
// nowhere but on the screen. So the drawing functions write down here which ships and marks are on the map now.
import { g } from "../../gen/globals.ts";
import type { HexDirectionId, HexId, ShipTypeId } from "../../gen/ids.ts";
import { BATTLE_COLUMNS, BATTLE_ROWS, BATTLE_SIDES, BATTLE_VIEW_COLUMNS, BATTLE_VIEW_ROWS } from "../../gen/limits.ts";
import { BattleUnit } from "../../gen/types.ts";
import { type Asset, assets } from "../../machine/assets.ts";
import type { ShipInBattle } from "../../machine/game_events.ts";
import { type DrawContext, gfxContext } from "../../machine/gfx_trace.ts";
import { idiv16, s16, u16, u8 } from "../../x86/int.ts";
import { id_of_person, ship_ptr } from "../core/tables.ts";
import { HAS_SAILS } from "../sea/fleet_speed.ts";
import { sea_place } from "../sea/sea_scene.ts";
import { col_of, HexBit, Marker, row_of } from "./hexes.ts";
import { Role, ships_of } from "./units.ts";

// ------------------------------------------------------------ what is on the screen
/** A ship as it was drawn. */
interface ShownShip {
    readonly hex: HexId;
    readonly facing: HexDirectionId;
    /** With its number. */
    readonly has_crew: boolean;
}

/** Number of a ship during this battle, 0 to 39: its place in g.battle_units. */
export const unit_number = (unit: BattleUnit): u8 => u8(idiv16(s16(unit.p - g.battle_units(0).p), BattleUnit.size));

/** The ships and marks on the map that the player sees; the ships also outside of the view, for the small map. */
class ShownOnMap {
    #ships = new Map<number, ShownShip>();
    #markers: (readonly [HexId, kind: u16])[] = [];

    public set_ship(unit: BattleUnit, has_crew: boolean): void {
        this.#ships.set(unit_number(unit), { hex: unit.pos, facing: unit.facing, has_crew });
    }
    public take_ship(unit: BattleUnit): void {
        this.#ships.delete(unit_number(unit));
    }
    public ship(unit: BattleUnit): ShownShip | undefined {
        return this.#ships.get(unit_number(unit));
    }
    public add_marker(hex: HexId, kind: u16): void {
        this.#markers.push([hex, kind]);
    }
    /** Sea or coast was drawn over the marks of a hex. */
    public take_markers(hex: HexId): void {
        this.#markers = this.#markers.filter(([at]) => at !== hex);
    }
    /** In the order in which they were drawn; a hex can have several. */
    public get markers(): readonly (readonly [HexId, kind: u16])[] {
        return this.#markers;
    }
    /** The map is drawn anew. */
    public clear(): void {
        this.restore({ ships: [], markers: [] });
    }

    public save(): { ships: (readonly [number, ShownShip])[]; markers: (readonly [HexId, u16])[] } {
        return { ships: [...this.#ships], markers: [...this.#markers] };
    }
    public restore(state: ReturnType<ShownOnMap["save"]>): void {
        this.#ships = new Map(state.ships);
        this.#markers = [...state.markers];
    }
}
export const shown_on_map = new ShownOnMap();

// ------------------------------------------------------------ the context of drawing operations
/** Where and when the battle is. */
export interface BattlePlace {
    /** The part of the world, see SeaPlace. */
    readonly region: u16;
    /** Time of day in steps of 20 minutes; a turn takes one. */
    readonly time_tick: u8;
}

function battle_place(): BattlePlace {
    const { region, time_tick } = sea_place();
    return { region, time_tick };
}

/** What is known about everything that is drawn on the map of a battle and in the panels beside it. */
export interface BattleContext extends DrawContext, BattlePlace {
    readonly scene: "battle";
    /** If a ship is drawn: its number, see BattleShip.id. */
    readonly ship?: u8;
}

/** Everything that `draw` draws belongs to the battle. */
export function in_battle(draw: () => void): void {
    const context: BattleContext = { scene: "battle", ...battle_place() };
    gfxContext.during(context, draw);
}

// ------------------------------------------------------------ the description
/** A place on the map of 52 x 48 hexes. The odd columns lie half a hex lower than the even ones. */
export interface Hex {
    readonly column: number;
    readonly row: number;
}
const place = (hex: HexId): Hex => ({ column: col_of(hex), row: row_of(hex) });

const WHOSE = { [Role.hero]: "hero", [Role.helps_hero]: "helps hero", [Role.enemy]: "enemy", [Role.helps_enemy]: "helps enemy" } as const;

export interface BattleShip extends Hex {
    /** Its number during this battle, 0 to 39. */
    readonly id: u8;
    /** 0 the attacker, 1 the defender, 2 who helps the attacker, 3 who helps the defender. */
    readonly side: number;
    readonly whose: ShipInBattle["whose"];
    /** The number that is written on it. */
    readonly number: number;
    readonly is_flagship: boolean;
    readonly type: ShipTypeId;
    /** It has sails; else oars. */
    readonly has_sails: boolean;
    /** Where its bow points to: 0 north, then clockwise up to 5. */
    readonly facing: HexDirectionId;
    /** It's on the map, perhaps outside of the view. False: it has sunk or left; then its place is where that happened. */
    readonly is_there: boolean;
    /** Nobody is on it any more. It stays where it is, without a number, and is in the way. */
    readonly is_wreck: boolean;
    /** These are what they are now. While a volley or a fight is shown, they have already changed. */
    readonly sailors: u16;
    readonly durability: u8;
    readonly max_durability: u8;
}

const MARKERS = { [Marker.choice]: "choice", [Marker.possible]: "possible", [Marker.in_range]: "in range", [Marker.beside]: "beside" } as const;

export interface BattleMark extends Hex {
    /**
     * What the mark says:
     * - choice: the player can choose this hex now: his next step, or one of his ships
     * - possible: the course can come here later; or an enemy to choose
     * - in range: the guns reach the enemy there
     * - beside: the enemy there can be boarded
     * - course: a step of the course plotted so far. They are in the order of the steps
     */
    readonly kind: typeof MARKERS[keyof typeof MARKERS] | "course";
    /** The course: where the bow points to after this step. */
    readonly facing?: HexDirectionId;
}

/** A ball flies from one ship to another. The original moves it by one pixel 60 times a second. */
export interface FlyingBall {
    readonly kind: "ball";
    readonly from: Hex;
    readonly to: Hex;
    /** 0 to `steps`. */
    readonly step: number;
    readonly steps: number;
    /**
     * The upper left corner of its 8 x 8 pixels where the original shows it, in pixels of the map (32 for each hex). Undefined: it can't be seen, because it's outside of the view
     * or still above the ship that has fired.
     */
    readonly at: { readonly x: number; readonly y: number } | undefined;
}

/** The volley hits. It takes 12 pictures of 0.13 s, all on the hex of the target. */
export interface Hits {
    readonly kind: "hits";
    readonly at: Hex;
    /** 0 to 11. */
    readonly step: number;
    /** Which of its four pictures. Undefined: none, only the splash. */
    readonly explosion: number | undefined;
    /** Water splashes beside the ship: which of its four pictures, and whether on the right or the left. */
    readonly splash: { readonly picture: number; readonly is_right: boolean } | undefined;
}

/** The fight when a ship is boarded, shown on the target, then on the attacker, then on the target again. */
export interface Melee {
    readonly kind: "boarding";
    readonly attacker: Hex;
    readonly target: Hex;
    /** Where it is shown now. */
    readonly at: Hex;
    /** 0 to 23, 8 for each place. Those of a place outside of the view are left out. */
    readonly step: number;
    /** Which of the four pictures. */
    readonly picture: number;
}

export type BattleAction = FlyingBall | Hits | Melee;

export interface BattleScene extends BattlePlace {
    readonly scene: "battle";
    /** When this is true; the same clock for all scenes. */
    readonly tick: number;
    /** Where the 32 x 32 pixels of the tiles come from, 0x200 bytes for each number. The pictures of ships and hits are behind them. */
    readonly tile_set: Asset | undefined;
    /**
     * The number of each hex's tile, row by row: 52 x 48. + 0x80: nobody can sail there. The tiles lie in straight rows of 32 pixels; they don't follow the odd columns, whose ships lie half a hex
     * lower.
     */
    readonly map: Uint8Array;
    readonly map_columns: number;
    /** The part of the map that the player sees: its first column and row, and how many. Below the last row half a row more is to be seen. */
    readonly view: { readonly column: number; readonly row: number; readonly columns: number; readonly rows: number };
    /** Where the wind blows to, as for `facing`, and how strong it is: 1 to 8. */
    readonly wind: { readonly direction: HexDirectionId; readonly strength: u8 };
    /** All ships, in the order in which they are drawn. */
    readonly ships: readonly BattleShip[];
    /** Marks on the hexes, on top of the ships, in the order in which they are drawn. A hex can have two: a step of the course where it can also come again. */
    readonly marks: readonly BattleMark[];
    /** What moves, on top of everything. */
    readonly action: BattleAction | undefined;
}

/** Which ship this is, for events. */
export function ship_in_battle(unit: BattleUnit): ShipInBattle {
    const { role, captain } = unit;
    return { id: unit_number(unit), whose: WHOSE[(role & Role.whose) as keyof typeof WHOSE], number: role & Role.number, captain: id_of_person(captain) };
}

function describe_ship(unit: BattleUnit, side: number, is_flagship: boolean): BattleShip {
    const shown = shown_on_map.ship(unit);
    const { slot } = unit;
    const ship = ship_ptr(slot.ship);
    const { id, whose, number } = ship_in_battle(unit);
    return {
        id, side, whose, number, is_flagship, type: ship.type, has_sails: (ship.flags & HAS_SAILS) !== 0,
        ...place(shown?.hex ?? unit.pos), facing: shown?.facing ?? unit.facing, is_there: shown !== undefined, is_wreck: shown !== undefined && !shown.has_crew,
        sailors: slot.sailors, durability: slot.durability, max_durability: slot.max_durability,
    };
}

function describe_marker([hex, kind]: readonly [HexId, u16]): BattleMark {
    return kind >= Marker.course
        ? { ...place(hex), kind: "course", facing: (kind & 7) as HexDirectionId }
        : { ...place(hex), kind: MARKERS[kind as keyof typeof MARKERS] };
}

/** What the map of the battle shows now, all of it copied. `tick` and `action` are put in as they are. */
export function battle_scene(tick: number, action?: BattleAction): BattleScene {
    const map = Uint8Array.from({ length: BATTLE_COLUMNS * BATTLE_ROWS }, (_, hex) => g.battle_map(u16(hex)) & (HexBit.picture | HexBit.blocked));
    const sides = Array.from({ length: BATTLE_SIDES }, (_, i) => g.battle_sides(u16(i)));
    return {
        scene: "battle", tick, ...battle_place(),
        tile_set: assets.find(u16(g.map_tiles >>> 16), 0)?.asset,
        map, map_columns: BATTLE_COLUMNS,
        view: { column: g.battle_view_col, row: g.battle_view_row, columns: BATTLE_VIEW_COLUMNS, rows: BATTLE_VIEW_ROWS },
        wind: { direction: g.battle_wind_dir, strength: g.battle_wind_strength },
        ships: sides.flatMap((side, i) => [...ships_of(side)].map((unit) => describe_ship(unit, i, unit.p === side.flagship.p))),
        marks: shown_on_map.markers.map(describe_marker), action,
    };
}
