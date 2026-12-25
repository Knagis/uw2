// Option `more_shortcuts` in the running game: what is on the screen after each key.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { screen } from "../src/game/machine/vga.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { journal_add_entry, LogKind } from "../src/game/main_exe/core/journal.ts";
import { Player } from "./live-player.ts";
import { Enough, liveGame, STREET, toStreet } from "./live-walk.ts";

const M = 0x326D, SHIFT_M = 0x324D, N = 0x316E, J = 0x246A, I = 0x1769, SHIFT_I = 0x1749;
const ENTER = 0x1C0D, ESC = 0x011B, UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00, F1 = 0x3B00, F3 = 0x3D00, F4 = 0x3E00;
const BALM = 42;
/** Between two keys: the maps fade in and out. */
const PAUSE = 2500;

function switchOn(...options: OptionId[]): void {
    for (const id of options) {
        setOption(id, true);
    }
}
afterEach(() => {
    for (const id of ["more_shortcuts", "map_scroll", "town_any_key_walks", "menu_keys"] as const) {
        setOption(id, false);
    }
    setFocusChanged(undefined);
    setSceneShown(undefined);
});

/**
 * Presses these keys in the street of Lisbon. Returns what can be seen after each of them, and how many steps the hero took. `begin` is called when he is there and the panels around the street are drawn.
 */
function seenWith(keys: readonly number[], begin = (): void => {}, player = toStreet(new Player())): { readonly seen: string[]; readonly steps: number } {
    keys.forEach((key, i) => player.plan({ at: STREET + 1000 + PAUSE * i, input: { key } }));
    const { game } = liveGame(player);
    let now = "", start: number | undefined, has_begun = false;
    setSceneShown(({ scene }) => {
        now = { town: "street", port_map: "port map", chart: "a place in the world" }[scene as string] ?? scene;
        if (scene === "town" && start === undefined) {
            start = place();
        } else if (scene === "town" && !has_begun) {
            has_begun = true;
            begin();
        }
    });
    setFocusChanged((focus) => {
        now = focus ? (focus.label?.text ?? "world map") : now;
    });
    const seen: string[] = [];
    player.onPublish = () => {
        if (player.real > STREET + 1000 + PAUSE * (seen.length + 1) - 100) {
            seen.push(now === "street" && g.window_stack_top !== 0 ? "a window" : now);
        }
        if (seen.length === keys.length) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    return { seen, steps: Math.abs(place() - start!) };
}
const place = (): number => g.town_view_x + g.town_player_x;

test("M: the map of the town, the map of the world, and back to the street", () => {
    switchOn("more_shortcuts");
    assert.deepEqual(seenWith([M, M, M, SHIFT_M, SHIFT_M, M]).seen, ["port map", "world map", "street", "port map", "world map", "street"]);
    assert.deepEqual(seenWith([M, ESC, M, ENTER, N]).seen, ["port map", "street", "port map", "street", "street"], "other keys close the map of the town as before");
    assert.deepEqual(seenWith([M, M, ENTER, M, M]).seen, ["port map", "world map", "a place in the world", "street", "port map"], "also from the map of a place at once to the street");
    assert.deepEqual(seenWith([M, M, ENTER, ENTER, ESC]).seen, ["port map", "world map", "a place in the world", "world map", "street"]);
});

test("M in the maps of the menu Info", () => {
    switchOn("more_shortcuts");
    assert.deepEqual(seenWith([F3, UP, ENTER, M, M]).seen.slice(2), ["port map", "world map", "street"]);
    assert.deepEqual(seenWith([F3, UP, UP, ENTER, M, ESC]).seen.slice(3), ["world map", "Mate Info", "street"], "the menu comes back after the Chart, as with Esc");
});

test("M and scrolling", () => {
    switchOn("more_shortcuts", "map_scroll");
    assert.deepEqual(seenWith([M, RIGHT, M, ENTER, LEFT, M]).seen, ["port map", "port map", "world map", "a place in the world", "a place in the world", "street"]);
});

test("the names on the map of the town are beside their buildings, wherever the last conversation was", () => {
    switchOn("more_shortcuts", "map_scroll");
    for (const keys of [[M], [M, RIGHT], [M, DOWN, RIGHT], [F3, UP, ENTER, RIGHT]]) {
        const pictures = [[0, 79], [13, 20]].map(([text_left, text_right]) => {
            assert.equal(seenWith(keys, () => Object.assign(g, { text_left, text_right })).seen.at(-1), "port map");
            return Buffer.from(screen.readCopy());
        });
        assert.ok(pictures[0]!.equals(pictures[1]!), `after ${keys.length} keys`);
    }
});

test("a hero who knows nothing of the world has no map of it", () => {
    switchOn("more_shortcuts");
    assert.deepEqual(seenWith([M, M, M], () => (g.chart_cells_known = 0)).seen, ["port map", "street", "port map"]);
});

test("M is no step, whatever the other options say; without the option it's a key like any other", () => {
    switchOn("more_shortcuts");
    assert.equal(seenWith([LEFT, M, ESC]).steps, 1);
    switchOn("town_any_key_walks");
    assert.equal(seenWith([LEFT, M, ESC]).steps, 1);
    setOption("more_shortcuts", false);
    assert.deepEqual(seenWith([LEFT, M]), { seen: ["street", "street"], steps: 1 });
    setOption("town_any_key_walks", false);
    assert.deepEqual(seenWith([LEFT, M]), { seen: ["street", "street"], steps: 2 });
});

test("Esc in the street opens the Options, and in there it closes them", () => {
    switchOn("more_shortcuts");
    assert.deepEqual(seenWith([ESC, ESC, ESC, DOWN, ESC]).seen, ["Settings", "street", "Settings", "Save", "street"]);
    assert.deepEqual(seenWith([F4, ESC, F1, ESC]).seen, ["Auto Sail", "street", "Fleet Info", "street"], "an Esc that closes something doesn't open the Options as well");
    assert.deepEqual(seenWith([LEFT, ESC, ESC]).steps, 1);
    switchOn("menu_keys");
    assert.deepEqual(seenWith([ESC, F4, ESC, F1, F1]).seen, ["Settings", "street", "Settings", "Fleet Info", "street"], "F1 to F4 work there as in the other menus");
});

test("Esc that is held closes a menu, and no more", () => {
    switchOn("more_shortcuts");
    const held = (first: number): Player => {
        const player = toStreet(new Player());
        for (let at = first + 500; at < first + 2000; at += 33) {
            player.plan({ at, input: { key: ESC, repeat: true } });
        }
        return player;
    };
    assert.deepEqual(seenWith([F1, ESC, N], undefined, held(STREET + 1000 + PAUSE)).seen, ["Fleet Info", "street", "street"]);
    assert.deepEqual(seenWith([ESC, N], undefined, held(STREET + 1000)).seen, ["Settings", "Settings"]);
});

test("J: the journal, and I: the items; the same letter closes them", () => {
    switchOn("more_shortcuts");
    const with_both = (entries: number) => (): void => {
        g.set_inventory(0, BALM);
        for (let i = 0; i < entries; i++) {
            journal_add_entry(LogKind.arrived, i, 0, 0, 0);
        }
    };
    assert.deepEqual(seenWith([I, N, I, SHIFT_I, ESC], with_both(0)).seen, ["Balm", "Balm", "street", "Balm", "street"]);
    const seen = ["Previous Page", "Previous Page", "street", "Previous Page", "Next Page", "street"];
    assert.deepEqual(seenWith([J, N, J, J, ENTER, J], with_both(6)).seen, seen, "two pages");
    assert.deepEqual(seenWith([J, J, J, J, J, J, J, N], with_both(1)).seen, ["a window", "street", "a window", "street", "a window", "street", "a window", "street"], "one page, and no key gets lost");
    assert.deepEqual(seenWith([J, I, N]).seen, ["street", "street", "street"], "in a new game nothing has happened yet, and Joao has no items");
    assert.equal(seenWith([LEFT, J, J, I, I], with_both(6)).steps, 1);
});

test("J and I also close what the menu Info has opened, and then the menu is there again", () => {
    switchOn("more_shortcuts");
    const with_items = (): void => g.set_inventory(0, BALM);
    assert.deepEqual(seenWith([F3, DOWN, DOWN, ENTER, I, ESC], with_items).seen.slice(4), ["Mate Info", "street"]);
    setOption("more_shortcuts", false);
    assert.match(seenWith([F3, DOWN, DOWN, ENTER, I], with_items).seen[4]!, /Balm/, "not without the option");
});
