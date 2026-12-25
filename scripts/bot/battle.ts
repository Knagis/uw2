// A battle that the hero doesn't want: Flee when somebody attacks, and if that doesn't work, the flagship sails to the nearest edge of the map where there is sea, and leaves. When it leaves, the battle
// is over for the whole fleet.
import { g } from "../../src/game/gen/globals.ts";
import { BATTLE_VIEW_COLUMNS, BATTLE_VIEW_ROWS } from "../../src/game/gen/limits.ts";
import type { HexDirectionId, HexId } from "../../src/game/gen/ids.ts";
import {
    battle_hex_in_view, battle_hex_is_exit, battle_hex_on_map, col_of, DIRECTIONS, hex_at, is_free, Mark, marks, neighbour_of, row_of, turned,
} from "../../src/game/main_exe/battle/hexes.ts";
import { course_end, item_of } from "../../src/game/main_exe/battle/hex_picker.ts";
import { Keys } from "./device.ts";
import type { Script } from "./game.ts";
import type { Hands } from "./hands.ts";

/** "Fight, Flee, Surrender" when somebody attacks; the menu of the flagship in each of its turns. */
export const ENCOUNTER = 54, TURN = 50;
const FLEE = 1;
const Command = { move: 0, wait: 5, escape: 7 } as const;
/** Straight on, or 60° to one side. */
const WAYS = [0, 1, 5] as const;

const is_exit = (hex: HexId): boolean => battle_hex_is_exit(col_of(hex), row_of(hex)) !== 0;
const neighbour = (hex: HexId, direction: number): HexId | undefined => {
    const [col, row] = neighbour_of(col_of(hex), row_of(hex), direction as HexDirectionId);
    return battle_hex_on_map(col, row) !== 0 ? hex_at(col, row) : undefined;
};

/** For each hex from which one can sail to an edge: how many steps that takes. */
function steps_to_exit(own: HexId): ReadonlyMap<HexId, number> {
    const steps = new Map<HexId, number>();
    const last = hex_at(...farthest);
    for (let hex = 0; hex <= last; hex++) {
        if ((is_free(hex as HexId) || hex === own) && is_exit(hex as HexId)) {
            steps.set(hex as HexId, 0);
        }
    }
    for (const [hex, n] of steps) { // new ones come behind it
        for (let direction = 0; direction < DIRECTIONS; direction++) {
            const next = neighbour(hex, direction);
            if (next !== undefined && !steps.has(next) && (is_free(next) || next === own)) {
                steps.set(next, n + 1);
            }
        }
    }
    return steps;
}
const farthest = [51, 47] as const; // the map has 52 x 48 hexes

/** The hexes that the picker offers as the next step: those with a cross beside the end of the course. */
function choices(): { readonly hex: HexId; readonly direction: number }[] {
    const facing = g.battle_course_facings(g.battle_course_steps), end = course_end();
    return WAYS.map((way) => turned(facing, way)).map((direction) => ({ direction, hex: neighbour(end, direction) }))
        .filter((one): one is { hex: HexId; direction: HexDirectionId } => one.hex !== undefined && battle_hex_in_view(col_of(one.hex), row_of(one.hex)) !== 0 && (marks.get(one.hex) & Mark.choice) !== 0);
}

/** The player is to choose a hex. */
const at_board = (h: Hands): boolean => h.now.kind === "menu" && h.now.focus.count === BATTLE_VIEW_COLUMNS * BATTLE_VIEW_ROWS;

/** One turn of the flagship: h.now is its menu. */
export function* turn(h: Hands): Script {
    const { pos } = g.battle_cur_unit;
    if (is_exit(pos)) {
        yield* h.choose(TURN, Command.escape);
        yield* h.say(true);
        return;
    }
    const steps = steps_to_exit(pos);
    const far = (hex: HexId): number => steps.get(hex) ?? Infinity;
    yield* h.choose(TURN, Command.move);
    // the course, or if there is no way ahead, where to turn; then perhaps whom to attack
    while (at_board(h)) {
        const best = choices().sort((a, b) => far(a.hex) - far(b.hex))[0];
        const turns = g.battle_course_steps === 0;
        yield* h.answer(best && (turns || far(best.hex) < far(course_end())) ? { item: item_of(best.hex), columns: BATTLE_VIEW_COLUMNS } : { key: Keys.esc });
        if (h.sees_yes_no) {
            yield* h.say(true); // "Is it OK to follow this course?"
            break;
        }
    }
    while (at_board(h) || h.sees_yes_no) {
        yield* h.answer(h.sees_yes_no ? { item: 1 } : { key: Keys.esc }); // no attack, no duel
    }
    if (h.sees_menu(TURN) && g.battle_cur_unit.pos === pos) {
        yield* h.choose(TURN, Command.wait);
        if (h.sees_yes_no) {
            yield* h.say(true);
        }
    }
}

/** Somebody attacks: Flee. */
export const flee = (h: Hands): Script => h.choose(ENCOUNTER, FLEE);

// ------------------------------------------------------------ a duel, when an enemy's commander challenges the hero
const ATTACKS: readonly string[] = ["Thrust", "Slash", "Strike"], DEFENCES: readonly string[] = ["Parry", "Block", "Dodge"];
const THRUST = 0, DODGE = 2;
const move_menu = ({ now }: Hands): readonly string[] | undefined => {
    const text = now.kind === "menu" && now.menu === undefined && now.focus.count === 3 ? now.focus.label?.text : undefined;
    return text === undefined ? undefined : [ATTACKS, DEFENCES].find((moves) => moves.includes(text));
};
export const is_duel = (h: Hands): boolean => move_menu(h) !== undefined;

/** The next move of the hero: always Dodge, and Thrust in between, because who has thrust before parries best: without an armour 78 % of all hits (battle.md section 10). After 20 exchanges it's a draw. */
export const duel = (h: Hands): Script => h.answer({ item: move_menu(h) === DEFENCES ? DODGE : THRUST });
