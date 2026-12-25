// Conveniences of the controls (part 2b), on and off, in the running game: walking diagonally in towns (town_diagonals). With all of them off the game is compared with the original
// elsewhere.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { type LoggedInput, unpack } from "../src/game/machine/input_log.ts";
import type { SavedGame } from "../src/game/main_exe/live_game.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { encode, type Input, LooksHere, stickWord } from "../src/game/shared/input_ring.ts";
import { HeldWay, looksWithShift, lookWord } from "../src/shell/arrows.ts";
import { Order } from "../src/game/main_exe/world/fleets.ts";
import { screen } from "../src/game/machine/vga.ts";
import { piratesHave, withSailors } from "./at_sea.ts";
import { slot_memory } from "../src/game/main_exe/ui/menu_memory.ts";
import { supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { Arrow } from "../src/game/shared/arrows.ts";
import { shown_sprites, SPRITE_BYTES } from "../src/game/main_exe/port/town_draw.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { playOn } from "./fresh-process.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, type LiveEnd, liveGame, playUntil, STREET, toSea, toStreet } from "./live-walk.ts";

const OPTIONS: readonly OptionId[] = ["town_diagonals", "town_any_key_walks", "more_shortcuts", "arrow_keys_steer", "map_scroll", "click_on_bars", "hold_less_more", "click_beside_closes", "menus_remember", "look_around"];
afterEach(() => {
    OPTIONS.forEach((id) => setOption(id, false));
    slot_memory.slot = undefined; // a new game in another process wouldn't know it
});

const UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00;
const F2 = 0x3C00, F4 = 0x3E00, PAD_7 = 0x4737, PAD_9 = 0x4939, PAD_1 = 0x4F31, PAD_3 = 0x5133, ENTER = 0x1C0D, ESC = 0x011B, F3 = 0x3D00, M = 0x326D;
/** W A S D, and those keys on a French keyboard: Z Q S D. */
const W = 0x1177, A = 0x1E61, S = 0x1F73, D = 0x2064, Z_AT_W = 0x117A, Q_AT_A = 0x1E71;

/** One key or another input, so many milliseconds after the one before. */
const PAUSE = 400;
type Act = number | Input | ((player: Player, at: number) => void);

/** The hero's place on the map of the town. */
const place = (): string => `${g.town_view_x + g.town_player_x},${g.town_view_y + g.town_player_y}`;

interface Where {
    /** A game from gameAtSea: then it begins at sea. */
    readonly saves?: Uint8Array;
    /** Called when the game is there. */
    readonly begin?: () => void;
    /** What there is to see after each act; the hero's place in the town if it isn't said. */
    readonly look?: () => string;
    /** The game has a mouse. */
    readonly mouse?: boolean;
}

/** The player of the last seenWith. */
let player_now: Player | undefined;

/** Does this in the street of Lisbon, or at sea, one act every PAUSE ms, with these options on. Returns what `look` sees after each act. */
function seenWith(acts: readonly Act[], options: readonly OptionId[], { saves, begin, look = place, mouse = false }: Where = {}): string[] {
    const player = toStreet(new Player());
    player_now = player;
    const from = saves ? STREET + 9000 : STREET;
    if (saves) {
        toSea(player, STREET + 500);
    }
    acts.forEach((act, i) => {
        const at = from + PAUSE * (i + 1);
        if (typeof act === "function") {
            act(player, at);
        } else {
            player.plan({ at, input: typeof act === "number" ? { key: act } : act });
        }
    });
    const { game } = liveGame(player, saves, mouse);
    OPTIONS.forEach((id) => setOption(id, options.includes(id)));
    let has_begun = false;
    const seen: string[] = [];
    player.onPublish = () => {
        if (!has_begun && player.real > from) {
            has_begun = true;
            begin?.();
        }
        if (player.real > from + PAUSE * (seen.length + 2) - 20) {
            seen.push(look());
        }
        if (seen.length === acts.length) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    return seen;
}

/** Every place where the hero stood, from the street on, until `to` ms; and the inputs that the game took, with what is needed to play them again. */
/** The game that walk() plays, as it is now. */
let game_now = (): SavedGame | undefined => undefined;

function walk(player: Player, to: number, begin?: () => void, begin_always = false): { readonly places: string[]; readonly log: readonly LoggedInput[]; readonly reads: number; readonly last: SavedGame } {
    const { game, live } = liveGame(player);
    game_now = () => game.save();
    const places: string[] = [];
    playUntil(game, () => game.start(), () => {
        if (player.real > STREET) {
            if (places.length === 0 || begin_always) {
                begin?.();
            }
            if (places.at(-1) !== place()) {
                places.push(place());
            }
        }
        return player.real > to;
    });
    return { places, log: live.log, reads: live.reads, last: game.save()! };
}

/** The hero on an open square north of the Harbor of Lisbon, at 60,61. */
const onSquare = (): void => {
    Object.assign(g, { town_view_x: 48, town_view_y: 48, town_player_x: 12, town_player_y: 13 });
};

/** Steps from place to place: "U" up, "L" left and so on. */
function stepsOf(places: readonly string[]): string {
    const xy = places.map((at) => at.split(",").map(Number) as [number, number]);
    return xy.slice(1).map(([x, y], i) => {
        const [x0, y0] = xy[i]!;
        return y < y0 ? "U" : y > y0 ? "D" : x < x0 ? "L" : x > x0 ? "R" : "?";
    }).join("");
}

// ------------------------------------------------------------ diagonal ways in towns
test("7 9 1 3 walk by turns towards their corner; a wall on the way makes him go the other way, and so does a door that he doesn't walk straight at", () => {
    // Joao stands below the door of the Harbor (54,67), between two walls
    assert.deepEqual(seenWith([PAD_7, PAD_7, PAD_7, PAD_7, PAD_7, PAD_7], ["town_diagonals"]), ["53,68", "52,68", "51,68", "50,68", "50,67", "49,67"],
        "up from a place where x + y is even, else left; up is blocked by the door and the wall");
    assert.deepEqual(seenWith([PAD_9, PAD_9, PAD_9, PAD_9, PAD_9], ["town_diagonals"]), ["55,68", "56,68", "57,68", "58,68", "58,67"]);
    assert.deepEqual(seenWith([PAD_1, PAD_1, PAD_3, PAD_3], ["town_diagonals"]), ["54,69", "53,69", "54,69", "55,69"],
        "1: down, then left; 3: the wall below him lets him go only sideways");
    assert.deepEqual(seenWith([LEFT, PAD_7, PAD_7], ["town_diagonals", "town_any_key_walks"]), ["53,68", "52,68", "51,68"], "after a step left 7 goes left, and then up is blocked");
});

test("on a diagonal way he keeps looking one way: the one of the two in which he looked already, else up or down", () => {
    const looks = (): string => `${place()} ${shown_sprites.hero! / (2 * SPRITE_BYTES) | 0}`; // the picture of the hero: by the direction, 0 up, 1 right, 2 down, 3 left
    assert.deepEqual(seenWith([PAD_7, PAD_7, PAD_7, PAD_7], ["town_diagonals"], { begin: onSquare, look: looks }), ["59,61 0", "59,60 0", "58,60 0", "58,59 0"], "he looked down: up");
    assert.deepEqual(seenWith([LEFT, PAD_7, PAD_7, PAD_7], ["town_diagonals", "town_any_key_walks"], { begin: onSquare, look: looks }), ["59,61 3", "59,60 3", "58,60 3", "58,59 3"], "he looked left");
});

test("without the option 7 9 1 3 are like any other key", () => {
    assert.deepEqual(seenWith([PAD_7, LEFT, PAD_7, PAD_9], []), ["54,68", "53,68", "52,68", "51,68"], "the original: a step in the last direction");
    assert.deepEqual(seenWith([PAD_7, LEFT, PAD_7, PAD_9], ["town_any_key_walks"]), ["54,68", "53,68", "53,68", "53,68"]);
});

/** With option town_diagonals, as an input: so it is in the log. */
const diagonals = (player: Player): Player => toStreet(player).plan({ at: STREET - 100, input: { option: "town_diagonals", value: true } });

test("a held 7 walks on diagonally, as smoothly as an arrow, and the log has all that is needed to play it again", () => {
    assert.match(stepsOf(walk(diagonals(new Player()).hold(PAD_7, STREET + 500, STREET + 1500), STREET + 2500, onSquare).places), /^(LU){3}LU?$/, "seven or eight steps in a second");
    const { places, log, reads, last } = walk(diagonals(new Player()).hold(PAD_7, STREET + 500, STREET + 1500), STREET + 2500);
    assert.match(stepsOf(places), /^LLLLULU/, "along the wall beside the Harbor, until it ends");
    assert.deepEqual(playOn<LiveEnd>("live", { inputs: log, reads }, reads), { last });
});

/** Moves the stick so (right, down), as the page does: the key of its larger value at once, and held with the stick. */
const stick = (key: number, right: number, down: number) => (player: Player): Player =>
    diagonals(player).plan({ at: STREET + 500, input: { key }, held: key, stick: stickWord(right, down) }, { at: STREET + 1700, held: 0, stick: 0 });

test("the stick walks by its angle: at 30 degrees from up about two steps up and one to the left, near the axis straight up", () => {
    const thirty = stepsOf(walk(stick(UP, -0.5, -0.866)(new Player()), STREET + 2500, onSquare).places);
    assert.match(thirty, /^U(U?UL){3,}U*$/, thirty);
    assert.ok(Math.abs(thirty.split("L").length - 1 - thirty.length * 0.37) < 1, `${thirty}: a third to the left`);
    assert.match(stepsOf(walk(stick(UP, -0.7, -0.7)(new Player()), STREET + 2500, onSquare).places), /^U(LU){4,}L?$/, "45 degrees: by turns");
    assert.match(stepsOf(walk(stick(UP, -0.2, -0.95)(new Player()), STREET + 2500, onSquare).places), /^U{8}/, "12 degrees: straight, until a house is in the way");
    const { places, log, reads, last } = walk(stick(LEFT, -0.866, -0.5)(new Player()), STREET + 2500);
    assert.match(stepsOf(places), /^LLL+U/, "up is blocked by the wall beside the Harbor");
    assert.ok(log.some(({ input }) => "diagonal" in input), "a step of the stick says the other direction");
    assert.deepEqual(playOn<LiveEnd>("live", { inputs: log, reads }, reads), { last });
});

test("with the stick he looks where each step goes, not one way", () => {
    const player = stick(UP, -0.7, -0.7)(new Player());
    const { game } = liveGame(player);
    const faces: number[] = [];
    playUntil(game, () => game.start(), () => {
        if (player.real > STREET) {
            if (faces.length === 0) {
                onSquare();
            }
            const face = shown_sprites.hero! / (2 * SPRITE_BYTES) | 0; // 0 up, 3 left
            if (faces.at(-1) !== face) {
                faces.push(face);
            }
        }
        return player.real > STREET + 2500;
    });
    assert.match(faces.join(""), /(03){3}/, "up and left by turns");
});

test("the page: two arrows held together are their corner after a moment, so that changing from one to the other isn't one; the cross of the gamepad too, and the stick", () => {
    const way = new HeldWay(), none = { direction: 0, cross: 0, stick: 0 }, ON = { diagonals: true, letters: false }, OFF = { diagonals: false, letters: false };
    assert.deepEqual(way.of([UP, LEFT], none, ON, 1000), { direction: LEFT, stick: 0, fromKeys: true });
    assert.deepEqual(way.of([UP, LEFT], none, ON, 1150), { direction: LEFT, stick: 0, fromKeys: true });
    assert.deepEqual(way.of([UP, LEFT], none, ON, 1200), { direction: PAD_7, stick: 0, fromKeys: true });
    assert.deepEqual(way.of([UP, LEFT], none, OFF, 1300), { direction: LEFT, stick: 0, fromKeys: true }, "without the option");
    assert.deepEqual(way.of([PAD_3], none, ON, 1400), { direction: PAD_3, stick: 0, fromKeys: true });
    assert.deepEqual(way.of([PAD_3], none, OFF, 1400), { direction: 0, stick: 0, fromKeys: false });
    assert.deepEqual(way.of([DOWN, RIGHT, PAD_1], none, ON, 1500), { direction: PAD_1, stick: 0, fromKeys: true }, "the key pressed last");
    const cross = { direction: RIGHT, cross: 2 | 4, stick: 0 };
    assert.deepEqual([way.of([], cross, ON, 2000), way.of([], cross, ON, 2200)], [{ direction: RIGHT, stick: 0, fromKeys: false }, { direction: PAD_3, stick: 0, fromKeys: false }]);
    const stick = { direction: UP, cross: 0, stick: stickWord(-0.5, -0.866) };
    assert.deepEqual([way.of([], stick, ON, 3000), way.of([], stick, OFF, 3000)], [{ direction: UP, stick: stick.stick, fromKeys: false }, { direction: UP, stick: 0, fromKeys: false }]);
});

// ------------------------------------------------------------ W A S D
test("W A S D walk in the street like the arrows, by their place on the keyboard; without More shortcuts they are letters", () => {
    assert.deepEqual(seenWith([A, A, S, D, W], ["more_shortcuts"]), ["53,68", "52,68", "52,69", "53,69", "53,68"]);
    assert.deepEqual(seenWith([Z_AT_W, Q_AT_A], ["more_shortcuts"], { begin: onSquare }), ["60,60", "59,60"], "a French keyboard: Z and Q");
    assert.deepEqual(seenWith([A, LEFT, S, W], []), ["54,68", "53,68", "52,68", "51,68"], "the original: any key is a step in the last direction");
    assert.match(stepsOf(walk(toStreet(new Player()).plan({ at: STREET - 100, input: { option: "more_shortcuts", value: true } }).hold(W, STREET + 500, STREET + 1500), STREET + 2500, onSquare).places),
        /^U{7,8}$/, "held, as smoothly as an arrow");
});

test("the page: W A S D held are directions with More shortcuts, two of them a corner", () => {
    const way = new HeldWay(), none = { direction: 0, cross: 0, stick: 0 };
    assert.deepEqual(way.of([W], none, { diagonals: false, letters: true }, 0), { direction: W, stick: 0, fromKeys: true });
    assert.deepEqual(way.of([W], none, { diagonals: false, letters: false }, 0), { direction: 0, stick: 0, fromKeys: false });
    assert.deepEqual([way.of([W, A], none, { diagonals: true, letters: true }, 100), way.of([W, A], none, { diagonals: true, letters: true }, 300)], [{ direction: A, stick: 0, fromKeys: true }, { direction: PAD_7, stick: 0, fromKeys: true }]);
});

const AT_SEA = gameAtSea();

test("W A S D steer at sea like the arrows, two together diagonally", () => {
    const heading = (): string => `${g.hero_fleet.heading}`;
    const { up, right, left } = Arrow;
    const acts: Act[] = [{ key: D, arrows: right }, { key: W, arrows: up | right }, { key: A, arrows: left }, { key: W, arrows: up }];
    assert.deepEqual(seenWith(acts, ["more_shortcuts", "arrow_keys_steer"], { saves: AT_SEA, look: heading }), ["2", "1", "6", "0"]);
    assert.deepEqual(seenWith(acts, ["arrow_keys_steer"], { saves: AT_SEA, look: heading }), ["0", "0", "0", "0"], "letters");
});

test("W A S D move the Port Map, but not the cursor of a menu", () => {
    let shown = "street";
    setSceneShown((scene) => (shown = scene.scene === "port_map" ? `${scene.left} ${scene.top}` : "street"));
    try {
        const acts = [M, S, W, W, D, ESC, () => {}];
        assert.deepEqual(seenWith(acts, ["more_shortcuts", "map_scroll"], { look: () => shown }), ["24 48", "24 48", "24 36", "24 24", "36 24", "36 24", "street"],
            "down is the edge of the town");
    } finally {
        setSceneShown(undefined);
    }
    let on = "";
    setFocusChanged((focus) => {
        on = focus?.label?.text ?? "";
    });
    try {
        assert.deepEqual(seenWith([F3, S, S, DOWN, ESC], ["more_shortcuts"], { look: () => on }), ["Mate Info", "Mate Info", "Mate Info", "Hero Info", ""]);
    } finally {
        setFocusChanged(undefined);
    }
});

// ------------------------------------------------------------ bars that the mouse sets
/** The mouse is pressed at the first of these places of the picture, moves to the others while it is held, and is released at the last one; 100 ms each. */
const drag = (...places: readonly (readonly [number, number])[]) => (player: Player, at: number): void => {
    const [x, y] = places[0]!;
    player.plan({ at: at - 50, mouse: [x, y] }, ...places.map(([to_x, to_y], i) => ({ at: at + 100 * i, mouse: [to_x, to_y, 1] as const })),
        { at: at + 100 * places.length, mouse: [...places.at(-1)!, 0] as const });
};
/** The value of a short bar at so many percent: 50 pixels from x_col * 8 + 10, and the middle of its height. */
const on_bar = (x_col: number, y: number, percent: number): [number, number] => [x_col * 8 + 10 + percent / 2, y + 4];
/** Rations at sea, and the bars of water and food there. */
const RATIONS = [F2, UP, ENTER] as const, WATER = (percent: number): [number, number] => on_bar(66, 244, percent);
const FOOD = (percent: number): [number, number] => on_bar(66, 276, percent);
const rations = (): string => `${g.water_ration} ${g.food_ration}`;

test("a click on a bar of Rations sets it, and while the button is held it follows the pointer, also beyond the ends", () => {
    const held = (percent: number): [number, number][] => Array<[number, number]>(5).fill(FOOD(percent));
    const acts: Act[] = [...RATIONS, drag(WATER(30)), drag(...held(50), FOOD(140)), () => {}, drag(WATER(60), WATER(-20)), ESC];
    for (const also of [[], ["hold_less_more", "click_beside_closes"]] as const) {
        assert.deepEqual(seenWith(acts, ["click_on_bars", ...also], { saves: AT_SEA, mouse: true, look: rations }).slice(3), ["30 100", "30 50", "30 100", "0 100", "0 100"], also.join());
    }
    assert.deepEqual(seenWith(acts, [], { saves: AT_SEA, mouse: true, look: rations }).slice(3), Array<string>(5).fill("100 100"), "the original: the bar does nothing");
});

test("in Assign Crew a bar goes there by the rules of the buttons: helm takes from lookout first, then from combat", () => {
    const crew = (): string => {
        const { helm, lookout } = supply_ptr(0);
        return `${helm} ${lookout} ${100 - helm - lookout}`;
    };
    const HELM = (percent: number): [number, number] => on_bar(66, 244, percent), COMBAT = (percent: number): [number, number] => on_bar(66, 308, percent);
    const acts: Act[] = [F2, DOWN, DOWN, DOWN, ENTER, ENTER, drag(HELM(40)), drag(HELM(90)), drag(COMBAT(100)), drag(HELM(10)), ESC, ESC];
    assert.deepEqual(seenWith(acts, ["click_on_bars"], { saves: AT_SEA, mouse: true, look: crew }).slice(5, 10), ["50 25 25", "40 35 25", "90 0 10", "0 0 100", "10 0 90"]);
    assert.deepEqual(seenWith(acts, [], { saves: AT_SEA, mouse: true, look: crew }).slice(5, 10), Array<string>(5).fill("50 25 25"), "the original");
});

test("a click on a bar of the settings sets its number, the nearest one to the pointer", () => {
    const settings = (): string => `${g.mouse_sensitivity} ${g.scroll_range} ${g.sea_speed}`;
    const MOUSE_DELAY = (percent: number): [number, number] => on_bar(41, 116, percent), SAIL_DELAY = (percent: number): [number, number] => on_bar(41, 180, percent);
    const acts: Act[] = [F4, UP, ENTER, ENTER, () => {}, drag(SAIL_DELAY(30)), drag(SAIL_DELAY(76)), drag(MOUSE_DELAY(36)), drag(MOUSE_DELAY(40)), ESC];
    assert.deepEqual(seenWith(acts, ["click_on_bars"], { mouse: true, look: settings }).slice(4), ["2 6 5", "2 6 3", "2 6 8", "1 6 8", "2 6 8", "2 6 8"], "36 % of 4 is 1, 40 % is 2");
    assert.deepEqual(seenWith(acts, [], { mouse: true, look: settings }).slice(4), Array<string>(6).fill("2 6 5"), "the original");
});

// ------------------------------------------------------------ the shared place of Save and Load
test("Save and Load begin at the slot that was chosen last in either, also after the street; the snapshot of the street keeps it", () => {
    /** From the street: Navigation > Options, and there the item `downs` further down. The windows open slowly, so a key every 800 ms. */
    const options = (downs: number): number[] => [F4, UP, ENTER, ...Array<number>(downs).fill(DOWN), ENTER];
    const keys = [...options(1), DOWN, DOWN, ENTER, ENTER, ESC, ESC, LEFT, ...options(2)];
    const end = STREET + 800 * (keys.length + 1);
    const slotAfter = (on: boolean): { readonly slot: string; readonly street: SavedGame | undefined } => {
        const player = toStreet(new Player());
        keys.forEach((key, i) => player.plan({ at: STREET + 800 * (i + 1), input: { key } }));
        const { game } = liveGame(player);
        setOption("menus_remember", on);
        let slot = "", street: SavedGame | undefined;
        setFocusChanged((focus) => {
            slot = focus?.label?.text ?? slot;
        });
        game.onResumable = () => {
            street = game.save();
        };
        player.onPublish = () => {
            if (player.real > end) {
                throw new Enough();
            }
        };
        try {
            assert.throws(() => game.start(), Enough);
            return { slot, street };
        } finally {
            setFocusChanged(undefined);
        }
    };
    const remembered = slotAfter(true);
    assert.match(remembered.slot, /^3: /, "saved in slot 3, and Load begins there");
    assert.match(slotAfter(false).slot, /^1/, "the original");
    assert.deepEqual(remembered.street?.snapshot.parts.slot_memory, { slot: 2 }, "in the snapshot of the street");
});

// ------------------------------------------------------------ looking around
/** The view of the town, the hero's place in it, and his place on the map. */
const view = (): string => `${g.town_view_x},${g.town_view_y} ${g.town_player_x},${g.town_player_y} ${place()}`;
/** Looks around so (right, down: arrows of the keys) for so many milliseconds, as the page says it. */
const looking = (right: number, down: number, ms: number) => (player: Player, at: number): void => {
    player.plan({ at, look: lookWord((right > 0 ? Arrow.right : right < 0 ? Arrow.left : 0) | (down > 0 ? Arrow.down : down < 0 ? Arrow.up : 0), 0) }, { at: at + ms, look: 0 });
};

test("Shift with the arrows looks around in the street: the view stays there, as far as walking keeps the hero from its edges, and he walks on from there", () => {
    const acts: Act[] = [looking(1, 0, 450), () => {}, LEFT, looking(1, 1, 2500), () => {}, () => {}, () => {}, () => {}, () => {}, () => {}, LEFT];
    assert.deepEqual(seenWith(acts, ["look_around"], { look: view }), [
        "46,54 8,14 54,68", "47,54 7,14 54,68", "47,54 6,14 53,68", "51,58 2,10 53,68", "56,63 -3,5 53,68", "61,68 -8,0 53,68", "65,72 -12,-4 53,68", "70,72 -17,-4 53,68",
        "72,72 -19,-4 53,68", "54,64 -1,4 53,68", "48,64 4,4 52,68",
    ], "twelve steps a second (a quarter faster than in a battle); a step left from there; to the lower edge of the town and beyond the hero, who comes back to 4 tiles from the edge of the view; and walks on from there");
    assert.deepEqual(new Set(seenWith(acts, [], { look: view }).slice(0, 2)), new Set(["42,54 12,14 54,68"]), "the original");
    const player = toStreet(new Player()).plan({ at: STREET - 100, input: { option: "look_around", value: true } }, { at: STREET + 1200, input: { key: LEFT } });
    looking(-1, -1, 800)(player, STREET + 300);
    const moments: SavedGame[] = [];
    const { log, reads, last } = walk(player, STREET + 2500, (): void => void moments.push(game_now()!), true);
    const looks = log.filter(({ input }) => "look" in input);
    assert.ok(looks.length > 5, "each step is in the log");
    assert.deepEqual(playOn<LiveEnd>("live", { inputs: log, reads }, reads), { last }, "and the game played again is the same");
    const before = moments.findLast((moment) => moment.reads <= looks[0]!.read)!; // the moment in the street right before the first step
    const from_street = { ...before, inputs: new Float64Array(log.filter(({ read }) => read > before.reads).flatMap(({ read, irq0, input }) => [read, irq0, encode(input)])), reads };
    assert.deepEqual(playOn<LiveEnd>("live", from_street, reads), { last }, "also from the moment in the street right before he looked, as a kept game");
});

test("the page: Shift with the arrows looks at a fixed speed, the right stick as far as it is pushed", () => {
    assert.equal(lookWord(Arrow.right | Arrow.up, stickWord(0.1, 0.9)), stickWord(0.6, -0.6));
    assert.equal(lookWord(0, stickWord(0.1, 0.9)), stickWord(0.1, 0.9));
    assert.equal(lookWord(0, 0), 0);
});

/** In a battle, when the menu of the flagship's first turn is there: these keys, then the player looks around for 0.6 s. Returns the views while he looks, and whether the view and the
 * picture are the same afterwards as before he looked. */
function lookInBattle(...keys: number[]): { readonly views: Set<string>; readonly same_view: boolean; readonly same_picture: boolean; readonly here: LooksHere } {
    const player = toSea(toStreet(new Player()), STREET + 1000).plan({ at: 0, input: { option: "look_around", value: true } });
    const { game } = liveGame(player, withSailors(piratesHave(gameAtSea(Order.hunt), 0, [50, 90], [50, 50]), 0, 90));
    let focus = "", next = STREET + 12_400, end = Infinity, menu = Infinity;
    let before: { readonly view: string; readonly picture: Uint8Array; readonly here: LooksHere } | undefined;
    const views = new Set<string>();
    const view_now = (): string => `${g.battle_view_col},${g.battle_view_row}`;
    setFocusChanged((now) => {
        focus = now?.label?.text ?? focus;
    });
    player.onPublish = () => {
        assert.ok(player.real < STREET + 120_000, "no battle");
        if (menu === Infinity && focus === "Move") {
            menu = player.real;
            keys.forEach((key, i) => player.plan({ at: menu + 400 * i, input: { key } }));
        } else if (menu === Infinity && player.real > next) {
            player.plan({ at: player.real, input: { key: ENTER } });
            next = player.real + 400;
        }
        if (before === undefined && player.real > menu + 400 * keys.length + 300) {
            before = { view: view_now(), picture: screen.save(), here: player.keysThatLook };
            player.plan({ at: player.real + 100, look: lookWord(Arrow.right | Arrow.down, 0) }, { at: player.real + 700, look: 0 });
            end = player.real + 1200;
        }
        if (before !== undefined) {
            views.add(view_now());
        }
        if (player.real > end) {
            throw new Enough();
        }
    };
    try {
        assert.throws(() => game.start(), Enough);
    } finally {
        setFocusChanged(undefined);
    }
    return { views, same_view: view_now() === before!.view, same_picture: screen.save().every((pixel, i) => pixel === before!.picture[i]), here: before!.here };
}

test("in a battle the view moves while the player looks around, and when he lets go everything is as before: in the menu of a turn and while he chooses a hex", () => {
    for (const keys of [[], [ENTER]]) {
        const { views, same_view, same_picture, here } = lookInBattle(...keys);
        assert.ok(views.size > 4, `the view has moved: ${[...views].join(" ")}`);
        assert.deepEqual([same_view, same_picture], [true, true], keys.length === 0 ? "the menu" : "Move: the course");
        assert.equal(here, LooksHere.arrows, "only Shift with the arrows looks there: W A S D are the battle's letters");
    }
});

test("Shift with W A S D looks around only in the street, where they walk; in its menus Shift is what it always was, also with the arrows", () => {
    const said = (): string => String(player_now!.keysThatLook);
    assert.deepEqual(seenWith([() => {}, F2, ESC], ["look_around", "more_shortcuts"], { look: said }), ["2", "0", "2"], "the street, the menu of Fleet, the street again");
    assert.deepEqual(seenWith([() => {}, F2], [], { look: said }), ["0", "0"], "without the option the game says nothing");
    const page = (here: LooksHere, letters: boolean): string => ["ArrowUp", "KeyW", "KeyS"].map((code) => Number(looksWithShift(code, here, letters))).join("");
    assert.deepEqual([page(LooksHere.letters, true), page(LooksHere.letters, false), page(LooksHere.arrows, true), page(LooksHere.none, true)], ["111", "100", "100", "000"]);
});

test("a game played again that ends while the player looks around: he has let go since, and the game goes on", () => {
    const player = toStreet(new Player()).plan({ at: STREET - 100, input: { option: "look_around", value: true } });
    looking(1, 0, 3000)(player, STREET + 300);
    const { game, live } = liveGame(player);
    player.onPublish = () => {
        if (player.real > STREET + 1000) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    const kept = game.save()!; // as the page keeps it: the last moment in the street, and what he has done since
    assert.ok(unpack(kept.inputs).filter(({ input }) => "look" in input).length > 3, "he is looking");
    const { game: again } = liveGame(new Player());
    let back = 0;
    playUntil(again, () => again.continue(kept), () => ++back === 2);
    assert.equal(back, 2, "the game has let go of the view and come to the street again");
});
