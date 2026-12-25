// A live game that a Player plays, for live_game.test.ts and the process that goes on with it.
import assert from "node:assert/strict";
import { g } from "../src/game/gen/globals.ts";
import { ID_NONE } from "../src/game/gen/limits.ts";
import type { Fmdrv } from "../src/game/machine/fmdrv/driver.ts";
import { not_ported, setStandIn } from "../src/game/machine/exit.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { screen, vga } from "../src/game/machine/vga.ts";
import { dos } from "../src/game/machine/dos.ts";
import { LiveGame, type SavedGame } from "../src/game/main_exe/live_game.ts";
import { SAVE_FILE } from "../src/game/shared/save_file.ts";
import type { LiveHost } from "../src/game/machine/live_host.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import type { u16 } from "../src/game/x86/int.ts";
import { withGameAtSea } from "./at_sea.ts";
import { attachGameFiles, gameFile } from "./dos-state.ts";
import { Player, start } from "./live-player.ts";

const UP = 0x4800, DOWN = 0x5000, ENTER = 0x1C0D, ESC = 0x011B, F4 = 0x3E00;

/** When Joao is in the streets of Lisbon, in milliseconds, if toStreet plays. */
export const STREET = 12_500;

/** New game, the first hero, his names unchanged. */
export function toStreet(player: Player): Player {
    player.plan({ at: 2000, input: { key: DOWN } });
    for (let at = 2500; at <= 11_500; at += 1500) {
        player.plan({ at, input: { key: ENTER } });
    }
    return player;
}

/** The windows open slowly, and what is pressed meanwhile is lost. */
const WINDOW_OPENS = 800;

/** From the street to Navigation > Options, and there `downs` items further; then the first slot and YES, and `more`. */
function inOptions(player: Player, at: number, downs: number, ...more: readonly number[]): Player {
    [F4, UP, ENTER, ...Array<number>(downs).fill(DOWN), ENTER, ENTER, ENTER, ...more].forEach((key, i) => player.plan({ at: at + WINDOW_OPENS * i, input: { key } }));
    return player;
}
/** Loads the game in the first slot, e.g. that of gameAtSea. It takes 6 seconds. */
export const toSea = (player: Player, at: number): Player => inOptions(player, at, 2);
/** The first key of toSea; with it he leaves the street. */
export const LEAVES: u16 = F4;

/** What takes the mouse pointer away. The game asks for a stand-in there. */
export const MISSING = "0000:4CBB";
/** For tests of what happens when the game comes to something that isn't ported: from now on that's the case as soon as the hero leaves the town for the sea. */
export function nothingAtSea(): void {
    let was_in_town = false; // in the title menu there is no port either
    setStandIn((addr) => {
        was_in_town ||= g.cur_port !== ID_NONE;
        return addr === MISSING && was_in_town && g.cur_port === ID_NONE ? not_ported(addr, "mouse_hide") : undefined;
    });
}

/** KOUKAI2.DAT with a game in the first slot that was saved at sea. `orders`: see withGameAtSea. */
export function gameAtSea(orders?: number): Uint8Array {
    const player = inOptions(toStreet(new Player()), STREET + 500, 1, ESC, ESC);
    const { game } = liveGame(player);
    playUntil(game, () => game.start(), () => player.real > STREET + 10_000);
    assert.notEqual(dos.contents(SAVE_FILE)![1], 0, "the game was saved");
    return withGameAtSea(dos.contents(SAVE_FILE)!, 0, 0, orders);
}

/** The graphics card when the PC is switched on. */
const SWITCHED_ON = vga.save();

export function liveGame(player: Player, saves?: Uint8Array, mouse = false): { game: LiveGame; live: LiveHost; driver: Fmdrv; player: Player } {
    ram.attach(new ArrayBuffer(RAM_SIZE));
    vga.restore(SWITCHED_ON); // the test before may have ended in the middle of a drawing
    attachGameFiles(saves && [[SAVE_FILE, saves]]);
    loadMainResources(gameFile("MAIN.EXE"));
    const { live, driver } = start(player, mouse);
    return { game: new LiveGame(live, driver), live, driver, player };
}

export class Enough extends Error {}

/** Runs the game until `enough` is true, which is asked at every resumable point. */
export function playUntil(game: LiveGame, run: () => never, enough: () => boolean): void {
    game.onResumable = () => {
        if (enough()) {
            throw new Enough();
        }
    };
    try {
        run();
    } catch (e) {
        if (!(e instanceof Enough)) {
            throw e;
        }
    } finally {
        game.onResumable = undefined;
    }
}

/** What is on the screen, and all that the game has in DGROUP. */
export interface Picture {
    readonly screen: Uint8Array;
    readonly memory: Uint8Array;
}
export const pictureNow = (): Picture => ({ screen: screen.readCopy(), memory: ds.readCopy(0, 0x10000) });

/** The last resumable point of a game. */
export interface LiveEnd {
    readonly last: SavedGame | undefined;
}
