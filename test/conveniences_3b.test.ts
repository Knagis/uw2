// Conveniences of part 3b, in battles, on and off, in the running game (decomp repo, docs/port/conveniences.md). With all of them off the game is compared with the original
// elsewhere.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { BATTLE_SIDES, FLEET_SHIPS } from "../src/game/gen/limits.ts";
import type { BattleUnit } from "../src/game/gen/types.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { ds } from "../src/game/machine/mem.ts";
import { plainText, setTextShown } from "../src/game/machine/text_trace.ts";
import { gameRow, SCREEN_W, screen } from "../src/game/machine/vga.ts";
import { battle_hex_distance, battle_hex_in_view, col_of, hex_at, row_of } from "../src/game/main_exe/battle/hexes.ts";
import { is_on_map, place_of } from "../src/game/main_exe/battle/map_pieces.ts";
import { battle_hero_slot_index, heros_side, is_friend, ships_of, UnitOrder } from "../src/game/main_exe/battle/units.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { ship_ptr } from "../src/game/main_exe/core/tables.ts";
import { Order } from "../src/game/main_exe/world/fleets.ts";
import { Arrow } from "../src/game/shared/arrows.ts";
import { lookWord } from "../src/shell/arrows.ts";
import { type MoreShip, piratesHave, withShips } from "./at_sea.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, STREET, toSea, toStreet } from "./live-walk.ts";

const ENTER = 0x1C0D, ESC = 0x011B, UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00;
const OPTIONS: readonly OptionId[] = ["enemy_number_colors", "escape_without_fighters", "crew_split_rounding", "combat_share", "panel_shows_ship", "hover_selects", "look_around", "battle_course_keys"];
afterEach(() => {
    OPTIONS.forEach((id) => setOption(id, false));
    setFocusChanged(undefined);
});

const AT_SEA = gameAtSea(Order.hunt);
/** The hero with two more ships, and pirates with three, who attack him at once. */
const SAVES = withShips(piratesHave(AT_SEA, 0, [50, 90], [50, 50], [50, 60]), 0, [{ sailors: 20 }, { sailors: 20 }], [80, 81]);

/**
 * A battle that pirates begin, with these options on. When the menu of the flagship's first turn is there, `menu(player, at)` plans what the player does from then on; `look`
 * is asked at every picture after that, until it returns something.
 */
function battle<T>(options: readonly OptionId[], menu: (player: Player, at: number) => void, look: (since: number, focus: string) => T | undefined, saves = SAVES, mouse = false): T {
    OPTIONS.forEach((id) => setOption(id, false));
    const player = toSea(toStreet(new Player()), STREET + 1000);
    options.forEach((option) => player.plan({ at: 0, input: { option, value: true } }));
    const { game } = liveGame(player, saves, mouse);
    let focus = "", next = STREET + 12_400, at_menu = Infinity, seen: T | undefined;
    setFocusChanged((now) => {
        focus = now?.label?.text ?? focus;
    });
    player.onPublish = () => {
        assert.ok(player.real < at_menu + 60_000, `no battle, or nothing to see: ${focus}`);
        if (at_menu === Infinity && focus === "Move") {
            at_menu = player.real;
            menu(player, at_menu);
        } else if (at_menu === Infinity && player.real > next) {
            player.plan({ at: player.real, input: { key: ENTER } });
            next = player.real + 400;
        }
        if (at_menu !== Infinity && (seen = look(player.real - at_menu, focus)) !== undefined) {
            throw new Enough();
        }
    };
    try {
        assert.throws(() => game.start(), Enough);
    } finally {
        setFocusChanged(undefined);
    }
    return seen!;
}

/** All ships of the battle that are on the map. */
function units(): BattleUnit[] {
    const all: BattleUnit[] = [];
    for (let i = 0; i < BATTLE_SIDES * FLEET_SHIPS; i++) {
        const unit = g.battle_units(i);
        if (unit.slot.p !== 0 && is_on_map(unit)) {
            all.push(unit);
        }
    }
    return all;
}

const is_flagship = (unit: BattleUnit): boolean => g.battle_sides((unit.role & 0x30) >> 4).flagship.p === unit.p;

// ------------------------------------------------------------ enemy_number_colors
/** Where the number of a ship in view is written: x and y of its upper left pixel on the screen. */
function number_at(unit: BattleUnit): readonly [x: number, y: number] | undefined {
    const [col, row] = [col_of(unit.pos), row_of(unit.pos)];
    if (!battle_hex_in_view(col, row)) {
        return undefined;
    }
    const { x_col, y } = place_of(col, row);
    return [((unit.role & 0x20) !== 0 ? x_col + 3 : x_col) * 8, gameRow(y)];
}

interface Number {
    readonly friend: boolean;
    readonly flagship: boolean;
    readonly x: number;
    readonly y: number;
}

/** The picture half a second after the menu of the first turn is there, and the numbers of the ships in view. */
function battleMap(options: readonly OptionId[]): { readonly picture: Uint8Array; readonly numbers: readonly Number[] } {
    return battle(options, () => {}, (since) => {
        if (since < 500) {
            return undefined;
        }
        const numbers = units().flatMap((unit) => {
            const at = number_at(unit);
            return at ? [{ friend: is_friend(unit), flagship: is_flagship(unit), x: at[0], y: at[1] }] : [];
        });
        return { picture: screen.save(), numbers };
    });
}

/** The colours that a pixel has in the picture without the option and with it, where they differ, for each number: how often. */
function changes(without: Uint8Array, with_option: Uint8Array, numbers: readonly Number[]): { readonly inside: Map<Number, Map<string, number>>; readonly outside: number } {
    const inside = new Map<Number, Map<string, number>>();
    let outside = 0;
    without.forEach((pixel, i) => {
        if (pixel === with_option[i]) {
            return;
        }
        const [x, y] = [i % SCREEN_W, Math.floor(i / SCREEN_W)];
        const number = numbers.find((one) => x >= one.x && x < one.x + 8 && y >= one.y && y < one.y + 16);
        if (number === undefined) {
            outside++;
            return;
        }
        const seen = inside.get(number) ?? new Map<string, number>();
        const change = `${pixel}>${with_option[i]}`;
        seen.set(change, (seen.get(change) ?? 0) + 1);
        inside.set(number, seen);
    });
    return { inside, outside };
}

test("the enemy's numbers are red, his flagship's yellow; the hero's side stays as it was", () => {
    const original = battleMap([]);
    const coloured = battleMap(["enemy_number_colors"]);
    assert.deepEqual(coloured.numbers, original.numbers, "the same battle");
    const kinds = (friend: boolean): number[] => original.numbers.filter((one) => one.friend === friend).map(({ flagship }) => Number(flagship));
    assert.deepEqual([kinds(true).sort(), kinds(false).sort()], [[0, 0, 1], [0, 0, 1]], "in view: all ships of both sides");
    const { inside, outside } = changes(original.picture, coloured.picture, original.numbers);
    assert.equal(outside, 0, "only numbers have changed");
    for (const number of original.numbers) {
        const seen = [...inside.get(number)?.keys() ?? []];
        assert.deepEqual(seen, number.friend ? [] : number.flagship ? ["7>6"] : ["1>2"], `${JSON.stringify(number)}: ${seen}`);
    }
});

// ------------------------------------------------------------ escape_without_fighters
/** When the menu of the first turn is there: the orders of the hero's ships by their place in his fleet, and the state of the random numbers. */
function firstOrders(options: readonly OptionId[], ...ships: readonly MoreShip[]): { readonly orders: readonly number[]; readonly random: number } {
    const saves = withShips(piratesHave(AT_SEA, 0, [50, 90], [50, 50], [50, 60]), 0, ships, [80, 81, 82].slice(0, ships.length));
    return battle(options, () => {}, () => {
        const orders: number[] = [];
        for (const unit of ships_of(heros_side())) {
            orders[battle_hero_slot_index(unit)] = unit.orders;
        }
        return { orders, random: g.rand_state };
    }, saves);
}

const ATTACK = UnitOrder.attack, CHASE = UnitOrder.chase;

test("a ship on which nobody is for combat begins with Escape; the others, the flagship among them, as in the original, and so are the random numbers", () => {
    const ships: MoreShip[] = [{ sailors: 20, helm: 50, lookout: 50 }, { sailors: 20, helm: 20, lookout: 20 }, { sailors: 20, helm: 100 }];
    const original = firstOrders([], ...ships);
    const escaping = firstOrders(["escape_without_fighters"], ...ships);
    assert.equal(escaping.random, original.random, "the courage of each captain is still rolled");
    assert.ok(original.orders.every((orders) => (orders & ATTACK) !== 0), "in the original all attack");
    assert.deepEqual(escaping.orders, original.orders.map((orders, i) => (i === 1 || i === 3 ? orders & ~(ATTACK | CHASE) : orders)));
});

test("\"nobody for combat\" is what Crew shows: with crew_split_rounding 3 sailors at 50 % and 50 % are all at work, without it one is left for combat", () => {
    const ships: MoreShip[] = [{ sailors: 3, helm: 50, lookout: 50 }];
    const escapes = (...options: OptionId[]): boolean => (firstOrders(["escape_without_fighters", ...options], ...ships).orders[1]! & ATTACK) === 0;
    assert.deepEqual([escapes(), escapes("crew_split_rounding"), escapes("combat_share")], [false, true, false]);
});

// ------------------------------------------------------------ panel_shows_ship
const PANEL_NAME_Y = gameRow(216), SHOTS_X = 74 * 8, SHOTS_Y = gameRow(296);
/** The panel beside the map: left, top, right, bottom on the screen. */
const PANEL = [432, gameRow(212), 624, gameRow(316)] as const;
const ORDER = [DOWN, DOWN, DOWN, DOWN, ENTER]; // in the menu of a turn
const TARGET = [DOWN, DOWN, ENTER]; // in the orders of a ship

/** The keys that move the cursor of the hex picker from one hex in view to another: first across, then up or down. */
function path(from: number, to: number): number[] {
    const [dx, dy] = [col_of(to) - col_of(from), row_of(to) - row_of(from)];
    return [...Array<number>(Math.abs(dx)).fill(dx < 0 ? LEFT : RIGHT), ...Array<number>(Math.abs(dy)).fill(dy < 0 ? UP : DOWN)];
}

/** The hexes on which the cursor stands on its way, after each key of `path`. */
function hexesOn(from: number, to: number): number[] {
    const [dx, dy] = [col_of(to) - col_of(from), row_of(to) - row_of(from)];
    const hexes: number[] = [];
    let [col, row] = [col_of(from), row_of(from)];
    for (let i = 0; i < Math.abs(dx); i++) {
        col += Math.sign(dx);
        hexes.push(hex_at(col, row));
    }
    for (let i = 0; i < Math.abs(dy); i++) {
        row += Math.sign(dy);
        hexes.push(hex_at(col, row));
    }
    return hexes;
}

/** What the panel should write while the cursor goes over these hexes: the name of one of `ships` there, else `otherwise`; each name only when it changes. */
function namesOver(hexes: readonly number[], ships: readonly BattleUnit[], otherwise: string, before: string): string[] {
    const names: string[] = [];
    let shown = before;
    for (const hex of hexes) {
        const there = ships.find(({ pos }) => pos === hex);
        const name = there ? name_of(there) : otherwise;
        if (name !== shown) {
            names.push(name);
            shown = name;
        }
    }
    return names;
}

const PAPER = 7;
/** Is this pixel of panelPixels() one of the shots? */
const is_shots = (i: number): boolean => {
    const [x, y] = [PANEL[0] + i % (PANEL[2] - PANEL[0]), PANEL[1] + Math.floor(i / (PANEL[2] - PANEL[0]))];
    return x >= SHOTS_X && x < SHOTS_X + 24 && y >= SHOTS_Y && y < SHOTS_Y + 16;
};

/** The pixels of the panel. */
function panelPixels(): number[] {
    const [left, top, right, bottom] = PANEL, picture = screen.readCopy(), pixels: number[] = [];
    for (let y = top; y < bottom; y++) {
        pixels.push(...picture.subarray(y * SCREEN_W + left, y * SCREEN_W + right));
    }
    return pixels;
}

/** The names of the ships: the hero's, his other two, and the enemy's flagship and other ships. */
function shipsInBattle(): { readonly own: readonly BattleUnit[]; readonly enemies: readonly BattleUnit[] } {
    const all = units();
    return { own: all.filter((unit) => is_friend(unit)).sort((a, b) => Number(is_flagship(b)) - Number(is_flagship(a))), enemies: all.filter((unit) => !is_friend(unit)) };
}

interface PanelSeen {
    /** The names that the panel has written, one after the other. */
    readonly names: readonly string[];
    /** The shots that it has written, as many times. */
    readonly shots: readonly string[];
    /** The panel at the moments of `at`. */
    readonly pictures: readonly (readonly number[])[];
    /** The memory of the game and the screen, at the end. */
    readonly memory: Uint8Array;
    readonly picture: Uint8Array;
    /** Where the view of the map has been. */
    readonly views: ReadonlySet<string>;
}

/** What the player does in watchPanel: these keys, 0.4 s apart (0: nothing), and the panel is kept just before the keys with these numbers. */
interface Keys {
    readonly keys: readonly number[];
    readonly look?: readonly number[];
}

/**
 * In the first turn: `plan(own, enemies)` says what the player presses from the menu of the turn on; `mouse` can plan more from the first key on. Meanwhile the texts of the panel are collected;
 * and at the end, 1 s after the last key, everything.
 */
function watchPanel(options: readonly OptionId[], plan: (own: readonly BattleUnit[], enemies: readonly BattleUnit[]) => Keys, mouse?: (player: Player, start: number, own: readonly BattleUnit[], enemies: readonly BattleUnit[]) => void): PanelSeen {
    const names: string[] = [], shots: string[] = [], pictures: number[][] = [], views = new Set<string>();
    let moments: number[] = [], end = Infinity, playing: Player | undefined;
    setTextShown((shown) => {
        if (shown.y === PANEL_NAME_Y && shown.x >= PANEL[0]) {
            names.push(shown.text);
        } else if (shown.y === SHOTS_Y && shown.x === SHOTS_X) {
            shots.push(shown.text.trim());
        }
    });
    try {
        return battle(options, (player, menu) => {
            const { own, enemies } = shipsInBattle();
            const { keys, look = [] } = plan(own, enemies);
            const start = menu + 400;
            keys.forEach((key, i) => key !== 0 && player.plan({ at: start + 400 * i, input: { key } }));
            moments = look.map((i) => start + 400 * i - 50);
            mouse?.(player, start, own, enemies);
            end = start + 400 * keys.length + 1000;
            [names.length, shots.length, playing] = [0, 0, player];
        }, () => {
            const real = playing!.real;
            views.add(`${g.battle_view_col},${g.battle_view_row}`);
            while (pictures.length < moments.length && real >= moments[pictures.length]!) {
                pictures.push(panelPixels());
            }
            return real >= end ? { names: [...names], shots: [...shots], pictures, memory: ds.readCopy(0, 0x10000), picture: screen.readCopy(), views } : undefined;
        }, SAVES, mouse !== undefined);
    } finally {
        setTextShown(undefined);
    }
}

/** The name of a ship as the panel writes it. */
const name_of = (unit: BattleUnit): string => plainText(ship_ptr(unit.slot.ship).name);

test("Order: the panel shows the own ship under the cursor, then the one whose orders change; the enemy under the cursor while the target is chosen, without shots; then the flagship again", () => {
    let ships: { own: readonly BattleUnit[]; enemies: readonly BattleUnit[] } | undefined;
    const keys = (own: readonly BattleUnit[], enemies: readonly BattleUnit[]): Keys => {
        ships = { own, enemies };
        const [flagship, second, third] = own.map(({ pos }) => pos) as [number, number, number];
        const target = enemies[0]!.pos;
        const on_target = [...ORDER, ...path(flagship, second), ...path(second, third), ...path(third, flagship), ...path(flagship, second), ENTER, ...TARGET, ...path(flagship, target)];
        return { keys: [...on_target, ESC, ESC, ESC, ESC], look: [on_target.length] };
    };
    const seen = watchPanel(["panel_shows_ship"], keys);
    const { own, enemies } = ships!;
    const [flagship, second, third] = own.map(({ pos }) => pos) as [number, number, number];
    const choosing = namesOver([flagship, second, third, flagship, second].flatMap((from, i, all) => (i === 0 ? [] : hexesOn(all[i - 1]!, from))), own.slice(1), name_of(own[0]!), name_of(own[0]!));
    const targets = namesOver(hexesOn(flagship, enemies[0]!.pos), enemies, name_of(own[1]!), name_of(own[1]!));
    assert.deepEqual(seen.names, [...choosing, ...targets, name_of(own[1]!), name_of(own[0]!)]);
    assert.ok(targets.includes(name_of(enemies[0]!)));
    const shots = seen.pictures[0]!.filter((_, i) => is_shots(i));
    assert.ok(shots.length === 3 * 8 * 16 && shots.every((pixel) => pixel === PAPER), "with the cursor on the enemy the shots are empty");
    assert.deepEqual(seen.shots.length, seen.names.length - 1, "no shots of the enemy");
    const original = watchPanel([], keys);
    assert.deepEqual(original.names, [], "in the original the panel isn't written meanwhile");
    assert.ok(original.picture.every((pixel, i) => pixel === seen.picture[i]), "afterwards the picture is the original's");
    const differ: number[] = [];
    original.memory.forEach((byte, i) => byte !== seen.memory[i] && differ.push(i));
    assert.deepEqual(differ, [], "and so is everything that the game keeps");
});

/** In the menu of a turn: Info and back, so that the menu is drawn again and offers Attack for the ship that besideFlagship has moved; then Attack. */
const ATTACK_KEYS = [DOWN, DOWN, ENTER, 0, ESC, 0, DOWN, ENTER];

/** Puts the enemy's ship on a free hex beside the hero's flagship, in view, so that Attack offers it. */
function besideFlagship(enemy: BattleUnit, flagship: BattleUnit): void {
    const [col, row] = [col_of(flagship.pos), row_of(flagship.pos)];
    const SHIPS = 0x30; // battle map: a ship of one side or the other is there
    for (const [dc, dr] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 2], [0, -2], [1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const hex = hex_at(col + dc, row + dr);
        if (battle_hex_distance(col, row, col + dc, row + dr) === 1 && battle_hex_in_view(col + dc, row + dr) !== 0 && (g.battle_map(hex) & SHIPS) === 0) {
            const bits = g.battle_map(enemy.pos) & SHIPS;
            g.set_battle_map(enemy.pos, g.battle_map(enemy.pos) & ~SHIPS);
            enemy.pos = hex;
            g.set_battle_map(hex, g.battle_map(hex) | bits);
            return;
        }
    }
    throw new Error("no free hex beside the flagship");
}

test("Attack: the panel shows the enemy under the cursor while the flagship's target is chosen, and the flagship afterwards", () => {
    let ships: { own: readonly BattleUnit[]; enemies: readonly BattleUnit[] } | undefined;
    const keys = (own: readonly BattleUnit[], enemies: readonly BattleUnit[]): Keys => {
        ships = { own, enemies };
        besideFlagship(enemies[0]!, own[0]!);
        return { keys: [...ATTACK_KEYS, ...path(own[0]!.pos, enemies[0]!.pos), ESC], look: [ATTACK_KEYS.length + path(own[0]!.pos, enemies[0]!.pos).length] };
    };
    const seen = watchPanel(["panel_shows_ship"], keys);
    const { own, enemies } = ships!;
    assert.deepEqual(seen.names, [name_of(enemies[0]!), name_of(own[0]!)]);
    const shots = seen.pictures[0]!.filter((_, i) => is_shots(i));
    assert.ok(shots.length > 0 && shots.every((pixel) => pixel === PAPER), "the enemy's shots are empty");
    const original = watchPanel([], keys);
    assert.deepEqual(original.names, [], "in the original the panel isn't written meanwhile");
    assert.ok(original.picture.every((pixel, i) => pixel === seen.picture[i]), "afterwards the picture is the original's");
});

/** The middle of a hex in view, in pixels of the game. */
function middle(hex: number): [x: number, y: number] {
    const { x_col, y } = place_of(col_of(hex), row_of(hex));
    return [x_col * 8 + 16, y + 16];
}

test("with the mouse the panel follows the pointer, and a click chooses the ship", () => {
    let ships: { own: readonly BattleUnit[]; enemies: readonly BattleUnit[] } | undefined;
    const keys = (own: readonly BattleUnit[], enemies: readonly BattleUnit[]): Keys => {
        ships = { own, enemies };
        return { keys: [...ORDER, 0, 0, 0, 0, 0, ESC, ESC] };
    };
    const seen = watchPanel(["panel_shows_ship", "hover_selects"], keys, (player, start, own) => {
        const after = start + 400 * ORDER.length;
        player.plan({ at: after, mouse: middle(own[2]!.pos) }, { at: after + 400, mouse: middle(own[1]!.pos) }, { at: after + 800, mouse: [16, 16] });
        player.click(after + 1200, ...middle(own[1]!.pos));
    });
    const [flagship, second, third] = ships!.own.map(name_of) as [string, string, string];
    assert.deepEqual(seen.names, [third, second, flagship, second, flagship], "over the third ship, the second, the sea, a click on the second, Esc");
});

test("while the target is chosen the player can look around: the panel stays as it was, with the enemy under the cursor", () => {
    let ships: { own: readonly BattleUnit[]; enemies: readonly BattleUnit[] } | undefined;
    const keys = (own: readonly BattleUnit[], enemies: readonly BattleUnit[]): Keys => {
        ships = { own, enemies };
        const on_target = [...ORDER, ...path(own[0]!.pos, own[1]!.pos), ENTER, ...TARGET, ...path(own[0]!.pos, enemies[0]!.pos)];
        return { keys: [...on_target, 0, 0, 0, ESC, ESC, ESC, ESC], look: [on_target.length, on_target.length + 3] };
    };
    let looked = 0;
    const seen = watchPanel(["panel_shows_ship", "look_around"], keys, (player, start) => {
        looked = start + 400 * (keys(ships!.own, ships!.enemies).look![0]!) + 100;
        player.plan({ at: looked, look: lookWord(Arrow.right | Arrow.down, 0) }, { at: looked + 600, look: 0 });
    });
    assert.ok(seen.views.size > 3, `the view has moved: ${[...seen.views].join(" ")}`);
    const [before, after] = seen.pictures as [number[], number[]];
    assert.ok(before.every((pixel, i) => pixel === after[i]), "the panel is as before");
    assert.equal(seen.names.filter((name) => name === name_of(ships!.enemies[0]!)).length, 1, "the enemy was written once");
});

test("with battle_course_keys the cursor begins at the nearest ship, and the panel shows it at once", () => {
    let own: readonly BattleUnit[] = [];
    const seen = watchPanel(["panel_shows_ship", "battle_course_keys"], (ships) => {
        own = ships;
        return { keys: [...ORDER, 0, ESC] };
    });
    assert.equal(seen.names.length, 2, seen.names.join(", "));
    assert.ok([name_of(own[1]!), name_of(own[2]!)].includes(seen.names[0]!));
    assert.equal(seen.names[1], name_of(own[0]!));
});
