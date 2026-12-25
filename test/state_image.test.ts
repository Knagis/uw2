import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { host } from "../src/game/machine/host.ts";
import { onStateImage, setStatePatches, type StatePatch, type StateSource } from "../src/game/machine/state_image.ts";
import { game_load_initial_state } from "../src/game/main_exe/core/main.ts";
import { ship_type_ptr } from "../src/game/main_exe/core/tables.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { gameFile } from "./dos-state.ts";
import { startGame } from "./game-state.ts";

const GALLEON = 5;

/** A made-up fix: the hold of ship type 5. */
const patch = (...sources: StateSource[]): StatePatch => ({
    id: "test", sources, apply: () => {
        ship_type_ptr(GALLEON).capacity = 400;
    },
});
const capacity = (): number => ship_type_ptr(GALLEON).capacity;

/** The end of a game: the state tables are loaded from DATA1.LZW. */
function loadAgain(): void {
    host.attach({ key: () => 0, sound: () => 0, io: () => 0 });
    g.title_enabled = 0; // no title menu
    game_load_initial_state(0);
}

let original: number;
beforeEach(() => {
    setStatePatches([]);
    startGame();
    original = capacity();
    assert.notEqual(original, 400);
});

test("without patches both sources give the same", () => {
    ship_type_ptr(GALLEON).capacity = 1;
    loadAgain();
    assert.equal(capacity(), original);
});

test("a patch comes after each load from its sources, and only from those", () => {
    setStatePatches([patch("exe")]);
    loadMainResources(gameFile("MAIN.EXE"));
    assert.equal(capacity(), 400);

    setStatePatches([]);
    startGame();
    setStatePatches([patch("exe")]);
    loadAgain();
    assert.equal(capacity(), original);
    setStatePatches([patch("exe", "newgame")]);
    loadAgain();
    assert.equal(capacity(), 400);

    ship_type_ptr(GALLEON).capacity = original; // a saved game brings its own tables
    onStateImage("save");
    assert.equal(capacity(), original);
    setStatePatches([patch("save")]);
    onStateImage("save");
    onStateImage("save"); // twice is harmless
    assert.equal(capacity(), 400);
});
