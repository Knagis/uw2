// A live game at sea: the arrow keys steer, shortcuts, the time that stands still, and going on later.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { g } from "../src/game/gen/globals.ts";
import { host } from "../src/game/machine/host.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import type { SavedGame } from "../src/game/main_exe/live_game.ts";
import { Arrow } from "../src/game/shared/arrows.ts";
import type { Input } from "../src/game/shared/input_ring.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, playUntil, STREET, toSea, toStreet } from "./live-walk.ts";

const ENTER = 0x1C0D, ESC = 0x011B, F4 = 0x3E00, ZERO = 0x0B30, M = 0x326D, I = 0x1769, N = 0x316E, EIGHT = 0x4838, FIVE = 0x4C35;
const UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00, F3 = 0x3D00;
const [NORTH, NORTH_EAST, EAST, SOUTH, SOUTH_WEST, WEST] = [0, 1, 2, 4, 5, 6];
const BALM = 42;
const SECOND = 291; // timer interrupts
/** When the hero is at sea. */
const AT_SEA = STREET + 12_000;
/** Between two keys; a menu opens and closes meanwhile. */
const PAUSE = 2500;
const saves = gameAtSea();

afterEach(() => {
    setFocusChanged(undefined);
    setSceneShown(undefined);
    setTextShown(undefined);
    switchOn();
});

/** These options are on, and no others. */
function switchOn(...options: readonly OptionId[]): void {
    for (const id of ["more_shortcuts", "arrow_keys_steer"] as const) {
        setOption(id, options.includes(id));
    }
}

const sailor = (): Player => toSea(toStreet(new Player()), STREET + 1000);

/** The player does these things at sea, one after the other, every `pause` milliseconds. Returns what `look` sees after each. */
function after<T>(inputs: readonly Input[], look: () => T, pause: number, options: readonly OptionId[]): T[] {
    const player = sailor();
    switchOn(...options);
    inputs.forEach((input, i) => player.plan({ at: AT_SEA + pause * i, input }));
    const seen: T[] = [];
    player.onPublish = () => {
        if (player.real > AT_SEA + pause * (seen.length + 1) - 20) {
            seen.push(look());
        }
        if (seen.length === inputs.length) {
            throw new Enough();
        }
    };
    const { game } = liveGame(player, saves);
    assert.throws(() => game.start(), Enough);
    return seen;
}

/** The heading after each of these. */
const headings = (inputs: readonly Input[], ...options: OptionId[]): number[] => after(inputs, () => g.hero_fleet.heading, 150, options);
const keys = (...all: number[]): Input[] => all.map((key) => ({ key }));

test("the arrow keys steer only with the option", () => {
    const all = keys(EIGHT, RIGHT, DOWN, LEFT, UP);
    assert.deepEqual(headings(all), [NORTH, NORTH, NORTH, NORTH, NORTH]);
    assert.deepEqual(headings(all, "arrow_keys_steer"), [NORTH, EAST, SOUTH, WEST, NORTH]);
});

test("two arrows that are held together steer diagonally, also if they were pressed at the same time", () => {
    const { up, right, down, left } = Arrow;
    assert.deepEqual(headings([
        { key: UP, arrows: up }, { key: RIGHT, arrows: up | right }, { key: RIGHT, repeat: true }, { key: UP, repeat: true, arrows: up }, { key: LEFT, arrows: left },
        { key: DOWN, arrows: left | down }, ...keys(EIGHT), { key: RIGHT, arrows: right },
    ], "arrow_keys_steer"), [NORTH, NORTH_EAST, NORTH_EAST, NORTH, WEST, SOUTH_WEST, NORTH, EAST]);

    const player = sailor();
    switchOn("arrow_keys_steer");
    player.plan({ at: AT_SEA, input: { key: UP, arrows: up } }, { at: AT_SEA, input: { key: RIGHT, arrows: up | right } });
    const { game } = liveGame(player, saves);
    playUntil(game, () => game.start(), () => player.real > AT_SEA + 500);
    assert.equal(g.hero_fleet.heading, NORTH_EAST, "the game throws the second key away, but knows of it");
});

test("in a menu it means nothing that the player lets go of one of two arrows: the cursor has moved already", () => {
    const { right, down } = Arrow;
    let item = "";
    setFocusChanged((focus) => {
        item = focus?.label?.text ?? "";
    });
    const inputs: Input[] = [{ key: F4 }, { key: RIGHT, arrows: right }, { key: DOWN, arrows: right | down }, { key: DOWN, repeat: true, arrows: down }];
    assert.deepEqual(after(inputs, () => item, PAUSE, ["arrow_keys_steer"]), ["Auto Sail", "Auto Sail", "Sail", "Sail"]);
});

/** What can be seen after each key: "sea", "stopped", a menu with the name of the item that the cursor is on, or a map. */
function seenAfter(all: readonly number[], options: readonly OptionId[], begin = (): void => {}): string[] {
    let now = "sea", shown = 0, begun = false;
    setSceneShown(({ scene }) => {
        if (scene === "sea") {
            now = scene;
            shown = host.irq0;
            if (!begun) {
                begun = true;
                begin();
            }
        }
    });
    setFocusChanged((focus) => {
        now = focus ? (focus.label?.text ?? "world map") : now;
    });
    return after(keys(...all), () => (now === "sea" && host.irq0 - shown > SECOND ? "stopped" : now), PAUSE, options);
}

test("0 stops the time until the next key; Esc does, too, or opens the Options", () => {
    assert.deepEqual(seenAfter([ZERO, EIGHT, ESC, N, ZERO, ZERO, EIGHT], []), ["stopped", "sea", "stopped", "sea", "stopped", "sea", "sea"]);
    assert.deepEqual(seenAfter([ESC, ESC, ZERO, ESC, ESC, ZERO, N], ["more_shortcuts"]), ["Settings", "sea", "stopped", "Settings", "sea", "stopped", "sea"]);
});

test("M and I at sea", () => {
    const with_balm = (): void => g.set_inventory(0, BALM);
    assert.deepEqual(seenAfter([M, M, M, ESC, I, I, N], ["more_shortcuts"], with_balm), ["world map", "sea", "world map", "sea", "Balm", "sea", "sea"]);
    assert.deepEqual(seenAfter([M, I], [], with_balm), ["sea", "sea"]);
    assert.deepEqual(seenAfter([F3, ESC], ["more_shortcuts"]), ["Mate Info", "sea"]);
});

test("a held Esc opens the Options once", () => {
    const player = sailor();
    switchOn("more_shortcuts");
    player.plan({ at: AT_SEA, input: { key: ESC } }, { at: AT_SEA + PAUSE, input: { key: ESC } });
    for (let at = AT_SEA + PAUSE + 500; at < AT_SEA + 2 * PAUSE; at += 33) {
        player.plan({ at, input: { key: ESC, repeat: true } });
    }
    const seen: string[] = [];
    setFocusChanged((focus) => player.real > AT_SEA && focus && seen.push(focus.label?.text ?? ""));
    const { game } = liveGame(player, saves);
    player.onPublish = () => {
        if (player.real > AT_SEA + 2 * PAUSE) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    assert.deepEqual(seen, ["Settings"]);
});

/** In what two games differ. A list of all bytes that do would take minutes. */
function differences(one: SavedGame, other: SavedGame): string[] {
    const flat = (game: SavedGame): readonly (readonly [string, unknown])[] => [
        ["reads", game.reads], ["inputs", game.inputs], ["from", game.snapshot.from], ...Object.entries(game.snapshot.parts), ["device", game.snapshot.device], ["sound", game.snapshot.sound],
    ];
    const others = flat(other);
    return flat(one).filter(([, value], i) => !isDeepStrictEqual(value, others[i]![1])).map(([name]) => name);
}

test("a game goes on at sea from where it was kept, also in the middle of a menu; and it can go back", () => {
    const player = sailor();
    player.plan(...[EIGHT, N, F3, DOWN, ENTER, ESC, ESC, ESC, ZERO, EIGHT].map((key, i) => ({ at: AT_SEA + 400 * i, input: { key } })));
    const { game, live } = liveGame(player, saves);
    const saved: SavedGame[] = [];
    const at = [AT_SEA + 300, AT_SEA + 1100, AT_SEA + 2100];
    player.onPublish = () => {
        if (player.real >= at[saved.length]!) {
            saved.push(structuredClone(game.save()!));
        }
    };
    let last: SavedGame | undefined;
    playUntil(game, () => game.start(), () => {
        last = structuredClone(game.save());
        return player.real > AT_SEA + 6000;
    });
    assert.deepEqual(saved.map(({ snapshot }) => snapshot.from), ["sea", "sea", "sea"]);
    assert.ok(saved[2]!.inputs.length >= 2, "the menu was opened since the last step");
    const { reads } = live;

    for (const from of saved) {
        const { game: again, live: later } = liveGame(new Player());
        playUntil(again, () => again.continue({ ...from, inputs: live.inputsAfter(from.snapshot.device.reads), reads }), () => later.reads >= reads);
        assert.deepEqual(differences(again.save()!, last!), []);
    }

    const back = new Player();
    const { game: before } = liveGame(back);
    playUntil(before, () => before.goBack(saved[2]!.snapshot), () => back.real > 1000);
    assert.deepEqual([before.last!.from, g.window_stack_top], ["sea", 0], "he sails, and the menu isn't open");
});

test("at sea a snapshot is taken once in eight steps, the first one after eight", () => {
    const player = sailor();
    const { game } = liveGame(player, saves);
    const ticks: number[] = [];
    playUntil(game, () => game.start(), () => {
        if (game.last!.from === "sea") {
            ticks.push(g.time_tick);
        }
        return ticks.length === 4;
    });
    const [first] = ticks;
    assert.deepEqual(ticks, [0, 8, 16, 24].map((more) => first! + more));
});

test("5 asks for a destination; the arrows move the box and don't steer meanwhile", () => {
    const seen: string[] = [];
    setFocusChanged((focus) => focus && seen.push(focus.label?.text ?? "a place"));
    const states = after(keys(LEFT, FIVE, RIGHT, RIGHT), () => [g.hero_fleet.heading, g.sea_state & 0xA0], 600, ["arrow_keys_steer", "more_shortcuts"]);
    assert.deepEqual(states, [[WEST, 0], [WEST, 0x20], [WEST, 0x20], [WEST, 0x20]], "the fleet lies at anchor while he chooses");
    assert.equal(seen.at(-1), "a place");
});

test("5 again takes the destination, but not where the fleet is; without more_shortcuts only Enter does", () => {
    const state = (options: readonly OptionId[], ...pressed: number[]): number => after(keys(...pressed), () => g.sea_state & 0xA0, 300, options).at(-1)!;
    const FAR = [LEFT, LEFT, LEFT, LEFT, LEFT, LEFT], [CHOOSING, SAILING] = [0x20, 0x80];
    assert.equal(state([], FIVE, ...FAR, ENTER), SAILING);
    assert.equal(state([], FIVE, ...FAR, FIVE), CHOOSING);
    assert.equal(state(["more_shortcuts"], FIVE, ...FAR, FIVE), SAILING);
    assert.equal(state(["more_shortcuts"], FIVE, FIVE, FIVE), CHOOSING, "a held key");
});
