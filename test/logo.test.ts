// The logo of the welcome screen (src/game/open_exe/logo.ts) is what the intro shows. That the intro draws as the original does, the decomp repo's tools/port/tests/open_*.py compare.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Programs } from "../src/game/launcher.ts";
import { dac, gameRow, screen } from "../src/game/machine/vga.ts";
import { CLEAR, logo_pictures, type LogoPicture } from "../src/game/open_exe/logo.ts";
import { WIDTH } from "../src/game/shared/front_buffer.ts";
import { gameFile } from "./dos-state.ts";
import { Enough, liveGame, playUntil } from "./live-walk.ts";
import { Player } from "./live-player.ts";

const ENTER = 0x1C0D;

/** Is the picture on the screen now, with its upper left corner at x, y, in its colours, and black where it has nothing? */
function isShown({ width, height, pixels, palette }: LogoPicture, x: number, y: number): boolean {
    const shown = screen.readCopy(), colors = dac.readCopy();
    const rgb = (from: Uint8Array, color: number): number => (from[3 * color]! << 16) | (from[3 * color + 1]! << 8) | from[3 * color + 2]!;
    return pixels.every((color, i) => {
        const at = (gameRow(y) + Math.floor(i / width)) * WIDTH + x + i % width;
        return rgb(colors, shown[at]!) === (color === CLEAR ? 0 : rgb(palette, color));
    }) && pixels.length === width * height;
}

test("the logo of the welcome screen: the two pictures of the intro, pixel for pixel", () => {
    const { waters, horizons } = logo_pictures(gameFile("OPEN.EXE"), gameFile("OPGRAPH.LZW"));
    for (const { pixels } of [waters, horizons]) {
        const seen = pixels.filter((color) => color !== CLEAR).length / pixels.length;
        assert.ok(seen > 0.3 && seen < 0.7, `${seen} of the picture is there`);
    }
    const player = new Player().plan({ at: 32_000, input: { key: ENTER } }); // after "Uncharted Waters": the title comes next
    const { game } = liveGame(player);
    const programs: Programs = { open: gameFile("OPEN.EXE"), main: gameFile("MAIN.EXE"), end: gameFile("END.EXE") };
    let watersAt = 0;
    player.onPublish = () => {
        if (watersAt === 0 && isShown(waters, 120, 88)) {
            watersAt = player.real;
        } else if (watersAt > 0 && isShown(horizons, 64, 54)) {
            throw new Enough();
        }
        assert.ok(player.real < 60_000, watersAt > 0 ? `"Uncharted Waters" came after ${watersAt} ms, "New Horizons" didn't` : "neither came");
    };
    playUntil(game, () => game.launch(programs, { beep: () => {} }), () => false);
});
