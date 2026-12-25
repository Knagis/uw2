import assert from "node:assert/strict";
import { test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { person_ptr } from "../src/game/main_exe/core/tables.ts";
import { ds } from "../src/game/machine/mem.ts";
import { startGame } from "./game-state.ts";

test("a new game is reported once, with the hero, the name and the date", () => {
    const events: GameEvent[] = [];
    startGame();
    g.hero_id = 1;
    ds.write(person_ptr(1).given_name, Buffer.from("Anna\0"));
    setGameListener((event) => events.push(event));
    newgame_init();
    setGameListener(undefined);
    newgame_init(); // nobody listens
    const port = g.cur_port;
    assert.deepEqual(events, [{ kind: "newGame", hero: 1, port, name: "Anna Erantzo", time: { year: 1522, month: 4, day: 16, tick: 24 } }]);
});
