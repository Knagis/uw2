import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { host } from "../src/game/machine/host.ts";
import { onStateImage, setStatePatches, type StatePatch, type StateSource } from "../src/game/machine/state_image.ts";
import { game_load_initial_state } from "../src/game/main_exe/core/main.ts";
import { ship_type_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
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

test("option title_music_again: the title menu has its music also after a game in which it was off", () => {
    const MUSIC_ON = 4, PLAY = 0x01, TITLE_SONG = g.music_song_map(3);
    /** The songs that begin. */
    const songs = (music: boolean): number[] => {
        const begun: number[] = [];
        host.attach({ key: () => 0, io: () => 0, sound: (ax) => (ax >>> 8 === PLAY && begun.push(ax & 0xFF), 0) });
        g.title_enabled = 0;
        g.fmdrv_present = 1;
        g.options = music ? g.options | MUSIC_ON : g.options & ~MUSIC_ON;
        game_load_initial_state(0);
        assert.notEqual(g.options & MUSIC_ON, 0, "a new game has music");
        return begun;
    };
    assert.deepEqual([songs(true), songs(false)], [[TITLE_SONG], []]);
    setOption("title_music_again", true);
    assert.deepEqual([songs(true), songs(false)], [[TITLE_SONG], [TITLE_SONG]]);
    setOption("title_music_again", false);
});
