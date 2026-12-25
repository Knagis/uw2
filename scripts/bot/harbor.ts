// What the hero does in the Harbor of a port or a supply port: supplies, and setting sail. He must be inside (Hands.enter).
import { g } from "../../src/game/gen/globals.ts";
import type { ShipSlotId } from "../../src/game/gen/ids.ts";
import { ship_slot_ptr, supply_ptr } from "../../src/game/main_exe/core/tables.ts";
import { Keys, Stuck } from "./device.ts";
import type { Script } from "./game.ts";
import { active_ships } from "./fleet.ts";
import { type Hands, MenuOf } from "./hands.ts";

const Command = { sail: 0, supply: 1 } as const;
/** The columns of the table Supply. */
export const Supplies = { water: 0, food: 1, lumber: 2, shot: 3 } as const;
const COLUMNS = 4;

const harbor_menu = (h: Hands): number => (h.sees_menu(MenuOf.supply_port) ? MenuOf.supply_port : MenuOf.harbor);

/** What each ship is to have on board, in barrels and planks. */
export interface Stock {
    readonly slot: ShipSlotId;
    readonly water: number;
    readonly food: number;
    readonly lumber?: number;
}

/** Barrels on board now. */
export const barrels = (slot: ShipSlotId): { readonly water: number; readonly food: number; readonly lumber: number } => {
    const { water, food, lumber } = supply_ptr(slot);
    return { water: Math.floor(water / 10), food: Math.floor(food / 10), lumber };
};

/**
 * Supply: brings each ship to these amounts. What is too much is thrown away, which makes room, then the rest is bought, as far as there are room and gold. Returns what it cost.
 */
export function* supply(h: Hands, stocks: readonly Stock[]): Script<number> {
    const menu = harbor_menu(h), gold = g.gold;
    const rows = active_ships();
    interface Change {
        readonly item: number;
        readonly amount: number;
    }
    const loads: Change[] = [], unloads: Change[] = [];
    for (const { slot, water, food, lumber } of stocks) {
        const now = barrels(slot), row = rows.indexOf(slot);
        const wanted: readonly (readonly [column: number, more: number])[] = [
            [Supplies.water, water - now.water], [Supplies.food, food - now.food], [Supplies.lumber, lumber === undefined ? 0 : lumber - now.lumber],
        ];
        for (const [column, more] of wanted) {
            if (more !== 0) {
                (more > 0 ? loads : unloads).push({ item: row * COLUMNS + column, amount: Math.abs(more) });
            }
        }
    }
    if (loads.length + unloads.length === 0) {
        return 0;
    }
    yield* h.choose(menu, Command.supply);
    const change = function* ({ item, amount }: Change): Script {
        yield* h.choose_in_grid(item, COLUMNS);
        if (h.sees_number) { // else there is no gold for a single one
            yield* h.enter_number(Math.min(amount, g.numpad_max));
        }
    };
    const switch_over = function* (): Script {
        yield* h.choose_in_grid(rows.length * COLUMNS, COLUMNS);
    };
    if (unloads.length > 0) {
        yield* switch_over();
        for (const one of unloads) {
            yield* change(one);
        }
        yield* switch_over();
    }
    for (const one of loads) {
        yield* change(one);
    }
    yield* h.answer({ key: Keys.esc });
    return gold - g.gold;
}

/** Sail. False: somebody is missing at the helm of a ship, or there is nothing to eat and drink; then he is still in the Harbor. */
export function* set_sail(h: Hands): Script<boolean> {
    const menu = harbor_menu(h);
    yield* h.choose(menu, Command.sail);
    if (h.sees_menu(menu)) {
        return false;
    }
    yield* h.say(true);
    if (h.now.kind !== "sea") {
        throw new Stuck("he hasn't set sail");
    }
    return true;
}

/** Sailors on all ships. */
export const sailors_in_fleet = (): number => active_ships().reduce((sum, slot) => sum + ship_slot_ptr(slot).sailors, 0);
