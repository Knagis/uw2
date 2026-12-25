// The page's two speeds: Speed, and Speed at sea while the fleet sails. The game tells the page where it is (Device.sailing); a speed changes no results.
// "Sailing" is the steps of the time at sea with nobody ashore and nothing open that waits for the player: not a menu, a window, the time stopped, a story.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { ID_NONE } from "../src/game/gen/limits.ts";
import { setGameListener } from "../src/game/machine/game_events.ts";
import type { ResumePoint } from "../src/game/main_exe/core/resume.ts";
import { sea_time_stands } from "../src/game/main_exe/sea/sea_keys.ts";
import { SeaState } from "../src/game/main_exe/sea/sea_state.ts";
import { ui_save_background, ui_window_close } from "../src/game/main_exe/ui/window.ts";
import { InputRing } from "../src/game/shared/input_ring.ts";
import { FAST_FORWARD, speedNow } from "../src/shell/speeds.ts";
import { withHeroAtHarbor } from "./at_sea.ts";
import { gameFile } from "./dos-state.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame } from "./live-walk.ts";

const [ENTER, ESC, UP, DOWN, F4] = [0x1C0D, 0x011B, 0x4800, 0x5000, 0x3E00] as const;
/** The number keys: 0 stops the time, 8 and 2 steer north and south. */
const [ZERO, EIGHT, TWO] = [0x0B30, 0x0938, 0x0332] as const;
const TUNIS = 5;
/** Menus and questions open slowly, and what is pressed meanwhile is lost. */
const WINDOW_OPENS = 800;
/** The Harbor takes longer: somebody greets the hero. */
const HARBOR_OPENS = 3000;

afterEach(() => {
    setGameListener(undefined);
});

test("the page's speed: Speed, Speed at sea while the game sails, fast-forward in both, and standing still", () => {
    const chosen = { speed: 2, atSea: 4 };
    const now = (stands: boolean, fastForward: boolean, sailing: boolean): number => speedNow(chosen, { stands, fastForward, sailing });
    assert.deepEqual([now(false, false, false), now(false, false, true)], [2, 4]);
    assert.deepEqual([now(false, true, false), now(false, true, true)], [FAST_FORWARD, FAST_FORWARD]);
    assert.deepEqual([now(true, false, true), now(true, true, false)], [0, 0]);
});

test("the ring tells the page whether the game sails", () => {
    const page = new InputRing(), worker = new InputRing(page.memory);
    assert.equal(page.isSailing, false, "at first it doesn't");
    worker.sailing(true);
    assert.equal(page.isSailing, true);
    worker.sailing(false);
    assert.equal(page.isSailing, false);
    worker.sailing("stands");
    assert.equal(page.isSailing, false, "the player has stopped the time: Speed, not Speed at sea");
});

/** The functions that say whether the fleet sails. */
const SAYS = ["calendar_day_loop", "cmd_panel_sea", "sea_input_tick", "ui_save_background", "snr_run", "town_enter", "battle_start", "duel_run", "game_ending"];

/** A player who loads the first saved game in the title menu. He is there 7 seconds later. */
function loading(): Player {
    const player = new Player();
    [ENTER, ENTER, ENTER].forEach((key, i) => player.plan({ at: 2000 + 700 * i, input: { key } })); // Load Game, the first slot, YES
    return player;
}

/** At each place from which the game could go on: where it is, and whether it has said that it sails; the same twice in a row only once. */
function placesSeen(player: Player, onResumable: (from: ResumePoint, steps: number) => void): { readonly seen: string[]; readonly listener: (from: ResumePoint) => void } {
    const seen: string[] = [];
    let steps = 0;
    return {
        seen,
        listener: (from) => {
            const now = `${from}: ${player.isSailing ? "sails" : "doesn't sail"}`;
            if (seen.at(-1) !== now) {
                seen.push(now);
            }
            steps += from === "sea" ? 1 : 0;
            onResumable(from, steps);
        },
    };
}

test("the fleet sails from the first step of the time at sea until the menu for Port Call, which brings it into a town again", () => {
    const player = loading();
    player.plan({ at: 12_000, input: { key: UP } }, { at: 12_000 + HARBOR_OPENS, input: { key: ENTER } }, { at: 12_000 + 2 * HARBOR_OPENS, input: { key: ENTER } }); // the Harbor, Sail, YES
    const { game } = liveGame(player, withHeroAtHarbor(gameAtSea(), 0, TUNIS, gameFile("ZA_DAT.DAT")));
    let called = false;
    const { seen, listener } = placesSeen(player, (from, steps) => {
        assert.ok(player.real < 60_000, `it goes on forever: ${seen.join(", ")}`);
        if (from === "sea" && steps === 5) {
            [F4, DOWN, DOWN, ENTER, ENTER].forEach((key, i) => player.plan({ at: player.real + 200 + WINDOW_OPENS * i, input: { key } })); // Navigation > Port Call, YES
            called = true;
        }
        if (from === "town" && called) {
            throw new Enough();
        }
    });
    game.onResumable = listener;
    let in_town = false, at_first_picture_of_sea: boolean | undefined;
    player.onPublish = () => {
        in_town ||= g.cur_port !== ID_NONE; // in the title menu there is no port either
        if (in_town && g.cur_port === ID_NONE) {
            at_first_picture_of_sea ??= player.isSailing;
        }
    };
    assert.throws(() => game.start(), Enough);
    assert.notEqual(g.cur_port, ID_NONE, "in a port: the one beside the fleet, which is still where gameAtSea has left it");
    assert.equal(at_first_picture_of_sea, false, "the sea fades in at the Speed: the fleet sails from the first step of the time there");
    assert.deepEqual(seen, ["town: doesn't sail", "sea: sails", "town: doesn't sail"]);
    assert.deepEqual(player.sailed, [true, "covered", false], "it said so once each time: at the first step of the time, when the menu Navigation opened (cmd_panel_sea), and in the port");
});

test("End Game at sea: from then on the game doesn't sail, also in the title menu", () => {
    const player = loading();
    const { game } = liveGame(player, gameAtSea());
    let title = 0;
    setGameListener((event) => {
        if (event.kind === "titleMenu" && ++title === 2) { // the first one is at the start
            assert.equal(player.isSailing, false);
            throw new Enough();
        }
    });
    const { seen, listener } = placesSeen(player, (from, steps) => {
        assert.ok(player.real < 60_000, `it goes on forever: ${seen.join(", ")}`);
        if (from === "sea" && steps === 5) {
            [F4, UP, ENTER, UP, ENTER, ENTER].forEach((key, i) => player.plan({ at: player.real + 200 + WINDOW_OPENS * i, input: { key } })); // Navigation > Options > End Game, YES
        }
    });
    game.onResumable = listener;
    assert.throws(() => game.start(), Enough);
    assert.equal(g.cur_port, ID_NONE);
    assert.deepEqual(seen, ["sea: sails"]);
    assert.deepEqual(player.sailed, [true, "covered", false], "the first step of the time at sea, the menu Navigation, and the end (game_ending)");
});

test("at sea Speed counts in a menu, a window, a story, with the time stopped and ashore; steering keeps the Speed at sea", { timeout: 120_000 }, () => {
    const player = loading();
    const { game } = liveGame(player, gameAtSea());
    /** Who has said that the fleet sails or doesn't, in this order. */
    const said: string[] = [];
    const told = player.sailing.bind(player);
    player.sailing = (on) => {
        const by = new Error().stack!.split("\n").map((line) => /at (\w+) /.exec(line.trim())?.[1]).find((name) => name && SAYS.includes(name));
        said.push(`${by}: ${on === true ? "sails" : on === false ? "doesn't" : on}`);
        told(on);
    };
    const wrong: string[] = [];
    player.onPublish = () => {
        assert.ok(player.real < 120_000, `it goes on forever: ${said.join(", ")}`);
        const window = g.window_stack_top !== 0, stands = sea_time_stands();
        if (g.cur_port === ID_NONE && player.isSailing && (window || stands)) {
            wrong.push(`it sails with ${window ? "a window open" : "the time stopped"} at ${player.real} ms`);
        }
    };
    const steer = (at: number): void => void player.plan({ at, input: { key: EIGHT } }, { at: at + 300, input: { key: TWO } });
    let saidBefore = 0;
    const { listener } = placesSeen(player, (_from, steps) => {
        switch (steps) {
            case 2: // the number keys steer, and the arrows with option arrow_keys_steer
                steer(player.real + 100);
                break;
            case 4:
                assert.equal(g.hero_fleet.heading, 4, "south, after north"); // 0 north, clockwise
                assert.deepEqual(said, ["calendar_day_loop: sails"], "steering has changed nothing");
                player.plan({ at: player.real + 100, input: { key: F4 } }, { at: player.real + 100 + WINDOW_OPENS, input: { key: ESC } }); // Navigation, and closed again
                break;
            case 8:
                player.plan({ at: player.real + 100, input: { key: ZERO } }); // the time stands until the next key, which steers
                steer(player.real + 100 + WINDOW_OPENS);
                break;
            case 11: // any window, here one without the menu or the message that would open it
                saidBefore = said.length;
                assert.equal(player.isSailing, true);
                ui_save_background(10, 100, 4, 16);
                assert.equal(player.isSailing, false);
                ui_window_close();
                break;
            case 12: // as after Wait in the menu of a village: the party stays ashore while the time goes on
                assert.deepEqual(said.slice(saidBefore), ["ui_save_background: covered", "calendar_day_loop: sails"]);
                g.sea_state = g.sea_state & ~SeaState.to_destination | SeaState.anchored | SeaState.ashore;
                break;
            case 14:
                assert.equal(player.isSailing, false, "ashore");
                g.sea_state = g.sea_state & ~(SeaState.ashore | SeaState.anchored);
                break;
            case 16:
                throw new Enough();
        }
    });
    game.onResumable = listener;
    assert.throws(() => game.start(), Enough);
    assert.deepEqual(wrong, []);
    assert.deepEqual(said, [
        "calendar_day_loop: sails",
        "cmd_panel_sea: covered", "calendar_day_loop: sails", // Navigation
        "snr_run: covered", "calendar_day_loop: sails", // the story looks at each new day at sea; here it has nothing to say
        "sea_input_tick: stands", "calendar_day_loop: sails", // 0
        "ui_save_background: covered", "calendar_day_loop: sails",
        "calendar_day_loop: doesn't", "calendar_day_loop: sails", // ashore
    ]);
});
