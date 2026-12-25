// What the hexes in view are called while the player chooses one, for a screen reader (machine/menu_trace.ts): "hex 24, 20: enemy ship No. 2, in range".
import { g } from "../../gen/globals.ts";
import type { HexId } from "../../gen/ids.ts";
import { BATTLE_SIDES, BATTLE_VIEW_COLUMNS, BATTLE_VIEW_ROWS } from "../../gen/limits.ts";
import type { BattleUnit } from "../../gen/types.ts";
import { ship_in_battle, shown_on_map } from "./battle_scene.ts";
import { hex_at, HexBit, Marker } from "./hexes.ts";
import { is_on_map } from "./map_pieces.ts";
import { ships_of } from "./units.ts";

const WHOSE = { "hero": "your", "helps hero": "ally's", "enemy": "enemy", "helps enemy": "enemy ally's" } as const;

/** "enemy ship No. 2" */
function ship_name(unit: BattleUnit): string {
    const { whose, number } = ship_in_battle(unit);
    return `${WHOSE[whose]} ${number === 0 ? "flagship" : `ship No. ${number}`}${unit.slot.sailors === 0 ? ", a wreck" : ""}`;
}

/** What a mark says about a hex with a ship, and about one without. */
const MARKS: Readonly<Record<number, readonly [ship: string, sea: string]>> = {
    [Marker.choice]: ["can be chosen", "next step"], [Marker.possible]: ["can be chosen", "within reach"], [Marker.in_range]: ["in range", "in range"],
    [Marker.beside]: ["can be boarded", "can be boarded"],
};

/** The names of the 13 x 12 hexes in view, row by row. */
export function hex_names(): string[] {
    const ships = new Map<HexId, string>();
    for (let side = 0; side < BATTLE_SIDES; side++) {
        for (const unit of ships_of(g.battle_sides(side))) {
            if (is_on_map(unit)) {
                ships.set(unit.pos, ship_name(unit));
            }
        }
    }
    const { markers } = shown_on_map;
    const steps = markers.filter(([, kind]) => kind >= Marker.course);

    const names: string[] = [];
    for (let row = g.battle_view_row; row < g.battle_view_row + BATTLE_VIEW_ROWS; row++) {
        for (let col = g.battle_view_col; col < g.battle_view_col + BATTLE_VIEW_COLUMNS; col++) {
            const hex = hex_at(col, row);
            const ship = ships.get(hex);
            const there = [
                ship ?? ((g.battle_map(hex) & HexBit.blocked) !== 0 ? "land" : undefined),
                ...steps.flatMap(([at], step) => (at === hex ? [`step ${step + 1}`] : [])),
                ...markers.flatMap(([at, kind]) => (at === hex ? [MARKS[kind]?.[ship === undefined ? 1 : 0]] : [])),
            ].filter((text) => text !== undefined);
            names.push(`hex ${col}, ${row}${there.length > 0 ? `: ${there.join(", ")}` : ""}`);
        }
    }
    return names;
}
