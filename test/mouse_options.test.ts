// The options for the mouse, on and off, in the running game. With all of them off the game is compared with the original elsewhere (decomp repo: mouse_menus.py, mouse_places.py).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { Key } from "../src/game/kl/input/kbd.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { type OptionId, opt, setOption } from "../src/game/main_exe/options.ts";
import { set_hit_rect } from "../src/game/main_exe/ui/menu.ts";
import { ui_rect_selector } from "../src/game/main_exe/ui/picker.ts";
import type { s16 } from "../src/game/x86/int.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, playUntil, STREET, toSea, toStreet } from "./live-walk.ts";

const OPTIONS: readonly OptionId[] = ["click_walks_there", "click_beside_closes", "keys_ignore_pointer", "town_any_key_walks", "menu_keys", "hover_selects", "map_scroll", "more_shortcuts"];
afterEach(() => {
    OPTIONS.forEach((id) => setOption(id, false));
    setSceneShown(undefined);
});

const F4 = 0x3E00, ESC = 0x011B, ZERO = 0x0B30;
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
        assert.notDeepEqual(without[3]!.at, without[2]!.at);
    }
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
