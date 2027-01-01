// The options for the mouse, on and off, in the running game. With all of them off the game is compared with the original elsewhere (decomp repo: mouse_menus.py, mouse_places.py).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { Key } from "../src/game/kl/input/kbd.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { type OptionId, opt, setOption } from "../src/game/main_exe/options.ts";
import { compass_at, heading_at } from "../src/game/main_exe/ui/compass.ts";
import { set_hit_rect, WALKING_POINTERS } from "../src/game/main_exe/ui/menu.ts";
import { type Area, item_at, ui_rect_selector } from "../src/game/main_exe/ui/picker.ts";
import type { s16 } from "../src/game/x86/int.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, playUntil, STREET, toSea, toStreet } from "./live-walk.ts";

const OPTIONS: readonly OptionId[] = ["click_walks_there", "click_beside_closes", "keys_ignore_pointer", "town_any_key_walks", "menu_keys", "hover_selects", "click_between_items", "compass_reach", "held_opens_nothing", "click_one_step", "map_scroll", "more_shortcuts"];
afterEach(() => {
    OPTIONS.forEach((id) => setOption(id, false));
    setSceneShown(undefined);
});

const F4 = 0x3E00, ESC = 0x011B, ZERO = 0x0B30, ENTER = 0x1C0D, UP = 0x4800, DOWN = 0x5000;
type Spot = readonly [x: number, y: number];
/** The command buttons, and a place where there is nothing but the town or the sea. */
const FLEET: Spot = [628, 100], INFO: Spot = [628, 250], NAVIGATION: Spot = [628, 330], NOWHERE: Spot = [20, 250];
/** Items in the menus of these buttons. */
const IN_FLEET = 7, IN_INFO = 7, IN_NAVIGATION = 8;

/** What happens, and so many milliseconds later something is looked at. */
interface Act {
    readonly does: (player: Player, at: number) => void;
    readonly ms: number;
}
const move = (spot: Spot): Act => ({ does: (player, at) => player.plan({ at, mouse: spot }), ms: 300 });
const click = (spot: Spot, button: 1 | 2 = 1): Act => ({ does: (player, at) => player.click(at, ...spot, button), ms: 1200 });
const hold = (spot: Spot, ms: number): Act => ({ does: (player, at) => player.plan({ at, mouse: [...spot, 1] }, { at: at + ms, mouse: [...spot, 0] }), ms: ms + 500 });
/** Presses the button here, moves there and releases it. */
const drag = (from: Spot, to: Spot): Act => ({ does: (player, at) => player.plan({ at, mouse: [...from, 1] }, { at: at + 300, mouse: to }, { at: at + 600, mouse: [...to, 0] }), ms: 1500 });
const press = (key: number): Act => ({ does: (player, at) => player.plan({ at, input: { key } }), ms: 1200 });

interface Seen {
    /** The hero's place in the town. */
    readonly at: Spot;
    readonly menu: string;
}
const look = (): Seen => ({ at: [g.town_view_x + g.town_player_x, g.town_view_y + g.town_player_y], menu: g.window_stack_top === 0 ? "none" : `${g.menu_count} items` });

/** Plays up to `begin` with keys, then this with the mouse; what there is to see before it and after each act. */
function play(player: Player, begin: number, acts: readonly Act[], options: readonly OptionId[], saves?: Uint8Array, also: () => unknown = () => {}): Seen[] {
    const { game } = liveGame(player, saves, true), seen: Seen[] = [];
    OPTIONS.forEach((id) => setOption(id, options.includes(id)));
    let next = begin;
    player.onPublish = () => {
        if (player.real < next) {
            return;
        }
        seen.push(look());
        also();
        const act = acts[seen.length - 1];
        if (!act) {
            throw new Enough();
        }
        act.does(player, player.real + 1);
        next = player.real + act.ms;
    };
    assert.throws(() => game.start(), Enough);
    return seen;
}
const inStreet = (acts: readonly Act[], ...options: OptionId[]): Seen[] => play(toStreet(new Player()), STREET + 2000, acts, options);

/** The middle of the hero in Lisbon, when he has come there: tile 12, 14 of the view. */
const HERO: Spot = [96 + 13 * 16, 8 + 15 * 16];
const beside = (dx: number, dy: number): Spot => [HERO[0] + dx, HERO[1] + dy];

test("the hero walks to the pointer, the longer way first; in the original in the direction of the last movement", () => {
    const acts = [move(beside(-130, 8)), move(beside(-90, 8)), hold(beside(-90, 8), 2000)];
    const steps = (seen: readonly Seen[]): number[] => [seen.at(-1)!.at[0] - seen[0]!.at[0], seen.at(-1)!.at[1] - seen[0]!.at[1]];
    assert.deepEqual(steps(inStreet(acts, "click_walks_there")), [-5, 0], "he stops there");
    const [right, down] = steps(inStreet(acts)) as [number, number];
    assert.ok(right > 10 && down === 0, `${right} to the right`);
    assert.deepEqual(steps(inStreet([move(beside(-60, 30)), hold(beside(-60, 30), 2000)], "click_walks_there")), [-3, 1], "he also goes down");
    assert.deepEqual(steps(inStreet([move(beside(-10, -60)), hold(beside(-10, -60), 100)], "click_walks_there")), [0, 0], "up there is the door of the Harbor");
    assert.deepEqual(steps(inStreet([move(beside(-60, 5)), move(beside(-12, 5)), hold(beside(-12, 5), 1000)], "click_walks_there")), [0, 0], "the pointer is on him");
});

test("a click on a command button is no step", () => {
    const acts = [move(beside(-60, 0)), hold(FLEET, 250), click(NOWHERE, 2)]; // in the original only if the mouse has just come there
    for (const others of [[], ["click_walks_there"]] as const) {
        const [, , open, closed] = inStreet(acts, "town_any_key_walks", ...others) as [Seen, Seen, Seen, Seen];
        assert.deepEqual([open.menu, closed.menu, closed.at], [`${IN_FLEET} items`, "none", open.at]);
        const without = inStreet(acts, ...others);
        assert.equal(without[2]!.menu, open.menu);
        assert.equal(without[3]!.at.join() === without[2]!.at.join(), others.length > 0, "the original; there is nowhere to go from the buttons with click_walks_there");
    }
});

/** The compass of the streets is in the right corner below, and the wheel at sea a little higher. */
const COMPASS: Spot = [548, 348], WHEEL: Spot = [552, 328];
const from = ([x, y]: Spot, right: number, down: number): Spot => [x + right, y + down];

test("right of the map a click leads the hero on as far as the boxes at its left are wide, and not below, beside the compass", () => {
    const walked = (spot: Spot, ...options: OptionId[]): number => {
        const seen = inStreet([move(spot), hold(spot, 1000)], "click_walks_there", "town_any_key_walks", ...options);
        return seen.at(-1)!.at[0] - seen[0]!.at[0];
    };
    assert.deepEqual([[490, 200], [575, 200], [576, 200], [617, 200], [490, 300], [617, 420]].map(([x, y]) => walked([x!, y!]) > 0), [true, true, false, false, false, false]);
});

test("the compass reaches farther, its directions have no gaps, and the pointer shows them", () => {
    const WAYS: readonly (readonly [Spot, Spot])[] = [[[0, -70], [0, -1]], [[61, 0], [1, 0]], [[30, 42], [0, 1]], [[-66, 0], [-1, 0]], [[40, 30], [1, 0]]];
    for (const [[right, down], way] of WAYS) {
        const spot = from(COMPASS, right, down), pictures: number[] = [];
        const walks = (...options: OptionId[]): Spot => {
            const seen = play(toStreet(new Player()), STREET + 2000, [move(spot), hold(spot, 400)], ["click_walks_there", "town_any_key_walks", ...options], undefined, () => pictures.push(g.mouse_picture));
            return [Math.sign(seen.at(-1)!.at[0] - seen[0]!.at[0]), Math.sign(seen.at(-1)!.at[1] - seen[0]!.at[1])];
        };
        const first = walks("compass_reach");
        assert.ok(way[1] < 0 ? first[0] === 0 : first.join() === way.join(), `${right} ${down}: ${first.join()}`); // up there is the Harbor
        assert.deepEqual(pictures, [0x2570, WALKING_POINTERS[way[1] < 0 ? 0 : way[0] > 0 ? 1 : way[1] > 0 ? 2 : 3], pictures[2]], "only over it");
        assert.deepEqual(walks(), [0, 0], "the original");
        assert.equal(pictures[4], 0x2570);
    }
});

test("a click or a tap in the streets is one step, and who holds the button walks on", () => {
    const WEST = from(COMPASS, -45, 0), steps = (spot: Spot, ms: number, speed: number, slow: boolean, ...options: OptionId[]): number[] => [0, 25, 55].map((later) => {
        const player = toStreet(new Player()), begin: Act = {
            does: (_, at) => {
                g.options = (slow ? g.options | 1 : g.options & ~1) as typeof g.options;
                player.plan({ at, speed });
            }, ms: 300 + later,
        };
        const seen = play(player, STREET + 2000, [begin, move(spot), hold(spot, ms)], ["compass_reach", "click_walks_there", "town_any_key_walks", ...options]);
        return seen.at(-2)!.at[0] - seen.at(-1)!.at[0];
    });
    for (const slow of [false, true]) {
        for (const speed of [1, 4]) {
            for (const ms of [10, 200]) {
                for (const spot of [WEST, beside(-130, 5)]) {
                    assert.deepEqual(steps(spot, ms, speed, slow, "click_one_step"), [1, 1, 1], `${ms} ms at speed ${speed}, ${slow ? "with" : "without"} Graphics Delay`);
                }
            }
        }
        const held = steps(WEST, 1000, 1, slow, "click_one_step");
        assert.ok(held.every((n) => slow ? n >= 6 && n <= 8 : n >= 11 && n <= 14), held.join());
    }
    assert.ok(steps(WEST, 90, 1, false).every((n) => n === 1 || n === 2), "the original");
    assert.ok(steps(WEST, 1000, 1, false).every((n) => n >= 14 && n <= 16), "the original");
    // a finger that slides from the compass to a command button before he walks on has still been put down on the compass
    const slides: Act = { does: (player, at) => player.plan({ at, mouse: [...WEST, 1] }, { at: at + 100, mouse: FLEET }, { at: at + 900, mouse: [...FLEET, 0] }), ms: 1500 };
    const ON: readonly OptionId[] = ["compass_reach", "town_any_key_walks", "click_one_step"];
    assert.equal(inStreet([move(WEST), slides], ...ON, "held_opens_nothing").at(-1)!.menu, "none");
    assert.equal(inStreet([move(WEST), slides], ...ON).at(-1)!.menu, `${IN_FLEET} items`, "the original");
    assert.equal(inStreet([move(FLEET), hold(FLEET, 100), click(NOWHERE, 2)], ...ON, "click_beside_closes").at(-1)!.menu, "none");
});

test("each rectangle of the original is in the direction that it has now", () => {
    inStreet([]);
    setOption("compass_reach", true);
    for (let i = 0; i < 8; i++) {
        const { left, right, top, bottom } = g.town_click_areas(i);
        assert.equal(compass_at(((left + right) >> 1) as s16, ((top + bottom) >> 1) as s16), i & 3);
        const { x, y, w, h } = g.sea_buttons(i);
        assert.equal(heading_at((x + (w >> 1)) as s16, (y + (h >> 1)) as s16), i);
    }
    const around = (find: (x: s16, y: s16) => number | undefined, [x, y]: Spot, reach: number): string =>
        [...new Set(Array.from({ length: 360 }, (_, i) => find(Math.round(x + reach * Math.sin(i * Math.PI / 180)) as s16, Math.round(y - reach * Math.cos(i * Math.PI / 180)) as s16)))].join();
    assert.deepEqual([around(compass_at, COMPASS, 60), around(compass_at, COMPASS, 74)], ["0,1,2,3", ""]);
    assert.deepEqual([around(heading_at, WHEEL, 62), around(heading_at, WHEEL, 98)], ["0,1,2,3,4,5,6,7", ""]);
    assert.deepEqual([compass_at(...COMPASS as [s16, s16]), heading_at(...WHEEL as [s16, s16])], [undefined, undefined], "the middle");
    setOption("compass_reach", false);
    assert.deepEqual([compass_at(552, 300), heading_at(552, 270)], [undefined, undefined]);
});

test("at sea the wheel reaches farther, and the pointer shows its headings", () => {
    const saves = gameAtSea(), spots = [from(WHEEL, -64, -62), from(WHEEL, 28, 70), from(WHEEL, 64, 22)];
    const steered = (...options: OptionId[]): (readonly [number, number])[] => {
        const seen: (readonly [number, number])[] = [];
        play(toSea(toStreet(new Player()), STREET + 500), STREET + 9000, spots.flatMap((spot) => [move(spot), click(spot)]), options, saves, () => seen.push([g.hero_fleet.heading, g.mouse_picture]));
        return seen.filter((_, i) => i > 0 && i % 2 === 0);
    };
    const [NW, S, E] = [0x2960, 0x2690, 0x28D0];
    assert.deepEqual(steered("compass_reach"), [[7, NW], [4, S], [2, E]]);
    assert.ok(new Set(steered().map(([heading]) => heading)).size === 1, "the original: nothing is there");
});

test("who holds the button to walk or to steer opens nothing with it", () => {
    const held = (from: Spot, to: Spot): Act => ({
        does: (player, at) => player.plan({ at, mouse: [...from, 1] }, { at: at + 400, mouse: to }, { at: at + 900, mouse: NOWHERE }, { at: at + 1200, mouse: [...NOWHERE, 0] }), ms: 2500,
    });
    const acts = [move(beside(-60, 5)), held(beside(-60, 5), FLEET), click(INFO)], ON: readonly OptionId[] = ["click_walks_there", "town_any_key_walks", "held_opens_nothing"];
    assert.deepEqual(inStreet(acts, ...ON).slice(2).map(({ menu }) => menu), ["none", `${IN_INFO} items`], "a click on a button opens its menu as always");
    assert.equal(inStreet(acts, "click_walks_there", "town_any_key_walks")[2]!.menu, `${IN_FLEET} items`, "the original");

    const saves = gameAtSea(), atSea = (to: Spot, options: readonly OptionId[] = [], start: Spot = [300, 30]): string =>
        play(toSea(toStreet(new Player()), STREET + 500), STREET + 9000, [held(start, to)], options, saves).at(-1)!.menu;
    assert.deepEqual([atSea(FLEET), atSea(FLEET, ["held_opens_nothing"])], [`${IN_FLEET} items`, "none"]);
    assert.notEqual(atSea(WHEEL), "none", "the original asks for a destination as soon as the pointer comes over the wheel's hub");
    const SPOKE = from(WHEEL, 0, -50);
    assert.notEqual(atSea(WHEEL, [], SPOKE), "none");
    assert.deepEqual([atSea(WHEEL, ["held_opens_nothing"]), atSea(WHEEL, ["held_opens_nothing", "compass_reach"], SPOKE)], ["none", "none"]);
    assert.notEqual(atSea(WHEEL, ["held_opens_nothing", "compass_reach"], WHEEL), "none", "a click on the hub itself");
});

test("F4 is F4, wherever the mouse lies: in the street, and at sea while the time stands still", () => {
    const acts = [move(FLEET), press(F4)];
    assert.equal(inStreet(acts, "keys_ignore_pointer").at(-1)!.menu, `${IN_NAVIGATION} items`);
    assert.equal(inStreet(acts).at(-1)!.menu, `${IN_FLEET} items`);

    const saves = gameAtSea(), atSea = (last: Act, ...options: OptionId[]): string =>
        play(toSea(toStreet(new Player()), STREET + 500), STREET + 9000, [move(FLEET), press(ZERO), last], options, saves).at(-1)!.menu;
    assert.equal(atSea(press(F4), "keys_ignore_pointer"), `${IN_NAVIGATION} items`);
    assert.equal(atSea(press(F4)), `${IN_FLEET} items`);
    assert.equal(atSea(click(FLEET), "keys_ignore_pointer"), `${IN_FLEET} items`, "a click still counts");
    assert.equal(inStreet([move(FLEET), click(FLEET)], ...OPTIONS).at(-1)!.menu, `${IN_FLEET} items`, "with everything on as well");
});

test("a click beside a menu closes it, unless the button is released on an item", () => {
    const FIRST: Spot = [570, 220], menus = (acts: readonly Act[], ...options: OptionId[]): string[] => inStreet([move(INFO), click(INFO), ...acts], ...options).slice(3).map(({ menu }) => menu);
    const open = `${IN_INFO} items`;
    assert.deepEqual(menus([click(NOWHERE)], "click_beside_closes"), ["none"]);
    assert.deepEqual(menus([click(NOWHERE), click(NOWHERE, 2)]), [open, "none"], "the original");
    for (const options of [[], ["click_beside_closes"]] as const) {
        assert.deepEqual(menus([drag(FIRST, NOWHERE)], ...options), [open], "from an item away is nothing");
        const [chosen] = menus([drag(NOWHERE, FIRST)], ...options);
        assert.equal(chosen, "1 items", "onto an item chooses it: the list of those whom the hero can look at");
    }
});

test("a click anywhere beside the Settings closes them, also where the list of the saved games was before", () => {
    const toOptions = [press(F4), press(UP), press(ENTER)], saves = [press(DOWN), press(ENTER), press(ESC)];
    const SETTINGS = "10 items", OPTIONS_MENU = "4 items", IN_WINDOW: Spot = [220, 200];
    const after = (acts: readonly Act[], ...options: OptionId[]): string[] => inStreet([...toOptions, ...saves, press(ENTER), ...acts], ...options).slice(7).map(({ menu }) => menu);
    for (const spot of [[320, 235], [460, 160], [180, 160], [320, 20], NOWHERE] as const) {
        assert.deepEqual(after([click(IN_WINDOW), click(spot)], "click_beside_closes"), [SETTINGS, SETTINGS, OPTIONS_MENU], `at ${spot.join()}`);
    }
    assert.deepEqual(after([click([320, 235])]), [SETTINGS, SETTINGS], "the original");
});

test("a click beside the places for going ashore cancels, too", () => {
    const player = toStreet(new Player()), { game } = liveGame(player, undefined, true);
    playUntil(game, () => game.start(), () => player.real > STREET + 2000);
    const choose = (...acts: readonly Act[]): number => {
        g.menu_count = 2;
        g.menu_cursor = 0;
        g.menu_box_cursor = 1;
        [0, 1].forEach((n) => set_hit_rect(n, (200 + 64 * n) as s16, 200, 32, 32));
        let at = player.real + 100;
        for (const { does, ms } of acts) {
            does(player, at);
            at += ms;
        }
        const item = ui_rect_selector();
        g.menu_box_cursor = 0;
        return item;
    };
    assert.equal(choose(click([280, 216])), 1);
    assert.equal(opt.click_beside_closes, false);
    assert.equal(choose(click(NOWHERE), click([280, 216])), 1, "the original waits on");
    setOption("click_beside_closes", true);
    assert.equal(choose(click(NOWHERE)), 0xFF);
    assert.equal(choose(press(ESC)), 0xFF);
    assert.equal(choose(press(Key.enter | 0x1C00)), 0);
});

test("with a menu open, a click on another command button opens its menu at once, and on its own one closes it", () => {
    const acts = [click(FLEET), click(NAVIGATION), click(INFO), click(INFO)];
    const menus = (seen: readonly Seen[]): string[] => seen.slice(1).map(({ menu }) => menu);
    const [FLEET_MENU, INFO_MENU, NAVIGATION_MENU] = [IN_FLEET, IN_INFO, IN_NAVIGATION].map((n) => `${n} items`);
    assert.deepEqual(menus(inStreet(acts, "click_beside_closes", "menu_keys", "town_any_key_walks")), [FLEET_MENU, NAVIGATION_MENU, INFO_MENU, "none"]);
    assert.deepEqual(menus(inStreet(acts, "click_beside_closes", "town_any_key_walks")), [FLEET_MENU, "none", INFO_MENU, "none"], "without menu_keys it only closes");
    assert.deepEqual(menus(inStreet(acts, "menu_keys", "town_any_key_walks")), [FLEET_MENU, FLEET_MENU, FLEET_MENU, FLEET_MENU], "the original");
});

test("the item under the pointer is the selected one; one that only lies there leaves the arrow keys alone", () => {
    const cursors = (acts: readonly Act[], ...options: OptionId[]): number[] => {
        const cursor: number[] = [];
        play(toStreet(new Player()), STREET + 2000, [...acts, { does: () => {}, ms: 1 }], options, undefined, () => cursor.push(g.menu_cursor));
        return cursor.slice(2, -1);
    };
    const item = (n: number): Spot => {
        const r = g.menu_hit_rects(n); // of the menu Fleet, which the first run has opened
        return [r.left + 8, r.top + 8];
    };
    inStreet([click(FLEET)]);
    const [second, fourth, fifth] = [1, 3, 4].map(item) as [Spot, Spot, Spot];
    const DOWN = 0x5000, acts = [click(FLEET), move(fourth), press(DOWN), press(DOWN), move(second), move(NOWHERE), move(fifth)];
    assert.deepEqual(cursors(acts, "hover_selects"), [3, 4, 5, 1, 1, 4]);
    assert.deepEqual(cursors(acts), [0, 1, 2, 2, 2, 2], "the original");
});

test("between two items the nearer one takes the click, and only there", () => {
    const cursors = (acts: readonly Act[], ...options: OptionId[]): number[] => {
        const cursor: number[] = [];
        play(toStreet(new Player()), STREET + 2000, [...acts, { does: () => {}, ms: 1 }], options, undefined, () => cursor.push(g.menu_cursor));
        return cursor.slice(2, -1);
    };
    inStreet([click(FLEET)]);
    const [first, second, last] = [0, 1, IN_FLEET - 1].map((n): Area => {
        const { left, right, top, bottom } = g.menu_hit_rects(n);
        return { left, right, top, bottom };
    }) as [Area, Area, Area]; // of the menu Fleet, which has just been opened
    assert.equal(second.top - first.bottom, 8);
    const x = first.left + 8, nearFirst: Spot = [x, first.bottom + 3], nearSecond: Spot = [x, first.bottom + 4];
    const acts = [click(FLEET), move(nearSecond), move(nearFirst), move([x, last.bottom + 1]), move([first.left - 2, nearSecond[1]]), move([x, second.bottom + 5])];
    assert.deepEqual(cursors(acts, "hover_selects", "click_between_items"), [1, 0, 0, 0, 2]);
    assert.deepEqual(cursors(acts, "hover_selects"), [0, 0, 0, 0, 0], "without it the space belongs to nobody");

    const menus = (acts: readonly Act[], ...options: OptionId[]): string => inStreet([click(INFO), ...acts], ...options).at(-1)!.menu;
    menus([]);
    const { left, bottom } = g.menu_hit_rects(0), under: Spot = [left + 8, bottom + 2];
    assert.equal(menus([click(under)], "click_between_items"), "1 items", "the first item: the list of those whom the hero can look at");
    assert.equal(menus([click(under)]), `${IN_INFO} items`, "the original: nothing");
});

test("item_at: side by side as YES and NO, but not over a bar or between the places for going ashore", () => {
    const rects = (...places: readonly (readonly [left: number, top: number, w: number, h: number])[]): number => {
        places.forEach(([left, top, w, h], n) => set_hit_rect(n, left as s16, top as s16, w, h));
        return places.length;
    };
    setOption("click_between_items", true);
    const yesNo = rects([100, 200, 48, 20], [164, 200, 48, 20]) as s16;
    const at = (count: s16, ...spots: readonly Spot[]): (number | undefined)[] => spots.map(([x, y]) => item_at(count, x as s16, y as s16));
    assert.deepEqual(at(yesNo, [147, 210], [148, 210], [155, 210], [156, 210], [163, 210], [164, 210], [156, 221], [99, 210], [212, 210]), [0, 0, 0, 1, 1, 1, undefined, undefined, undefined]);
    const bar = rects([100, 200, 16, 16], [188, 200, 16, 16]) as s16;
    assert.deepEqual(at(bar, [120, 208], [186, 208]), [undefined, undefined]);
    const shore = rects([200, 200, 32, 32], [264, 200, 32, 32]) as s16;
    assert.deepEqual(at(shore, [233, 210], [262, 210]), [undefined, undefined]);
    const rows = rects([100, 100, 80, 16], [100, 124, 80, 16], [100, 148, 80, 16]) as s16;
    assert.deepEqual(at(rows, [110, 119], [110, 120], [110, 143], [110, 144], [110, 99], [110, 164]), [0, 1, 1, 2, undefined, undefined]);
    setOption("click_between_items", false);
    assert.deepEqual(at(rows, [110, 119], [110, 120], [110, 130]), [undefined, undefined, 1], "the original");
});

test("near a side of the port map the pointer is an arrow, and a click scrolls; one in the middle closes the map", () => {
    const M = 0x326D, [PLAIN, UP, RIGHT_ARROW, , LEFT_ARROW] = [0x2570, 0x29F0, 0x28D0, 0x2690, 0x27B0];
    const RIGHT_SIDE: Spot = [470, 200], LEFT_SIDE: Spot = [110, 210], TOP: Spot = [300, 20], MIDDLE: Spot = [290, 200];
    const seen: unknown[] = [];
    let shown: unknown = "the street";
    setSceneShown((scene) => (shown = scene.scene === "port_map" ? [scene.left, scene.top] : "the street"));
    const acts = [press(M), move(RIGHT_SIDE), click(RIGHT_SIDE), move(LEFT_SIDE), click(LEFT_SIDE), hold(LEFT_SIDE, 700), move(TOP), move(MIDDLE), click(MIDDLE)];
    const all = play(toStreet(new Player()), STREET + 2000, acts, ["map_scroll", "more_shortcuts", "click_walks_there", "town_any_key_walks"], undefined, () => seen.push([shown, g.mouse_picture]));
    const [left, top] = (seen[1] as [[number, number], number])[0];
    const at = (right: number): number[] => [left + right, top];
    assert.deepEqual(seen.slice(1, all.length), [
        [at(0), PLAIN], [at(0), RIGHT_ARROW], [at(12), RIGHT_ARROW], [at(12), LEFT_ARROW], [at(0), LEFT_ARROW], [at(-left), PLAIN], [at(-left), UP], [at(-left), PLAIN], ["the street", UP], // there it says where he would walk
    ]);
    assert.deepEqual(all.at(-1)!.at, all[0]!.at, "that click is no step");
});

test("at sea a click on the wheel's middle sends the fleet there", () => {
    const FIVE = 0x4C35, CORNER = 16, TILE = 16, [VIEW_X, VIEW_Y] = [96, 8];
    const hand: Spot = [VIEW_X + 5 * TILE + 8, VIEW_Y + 14 * TILE + 8], saves = gameAtSea(); // in the middle of a tile
    const chosen: number[][] = [];
    play(toSea(toStreet(new Player()), STREET + 500), STREET + 9000, [press(FIVE), { ...click([hand[0] - CORNER, hand[1] - CORNER]), ms: 500 }], [], saves, () => chosen.push([g.hero_fleet.dest_x, g.hero_fleet.dest_y, g.view_x, g.view_y]));
    const [, [, , view_x, view_y], [x, y]] = chosen as [number[], [number, number, number, number], [number, number]];
    assert.deepEqual([x - view_x, y - view_y], [4, 13], "the fleet has 2 x 2 tiles, and this is the upper left one");
});
