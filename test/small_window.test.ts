// The page in small windows (layout.ts, present.ts) and on phones (awake.ts). In a browser: scripts/phone-test.ts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BELOW_WHEEL, HEIGHT, WIDTH } from "../src/game/shared/front_buffer.ts";
import { Awake, type WakeLocks } from "../src/shell/awake.ts";
import { type Layout, trimmedLayout } from "../src/shell/layout.ts";
import { positionOnWheel } from "../src/shell/present.ts";

test("a window that is smaller than the picture shows it without the black rows, as large as it can be with the buttons beside or above it", () => {
    for (const [width, height] of [[640, 480], [1920, 1080], [2000, 480]] as const) {
        assert.equal(trimmedLayout({ width, height }), undefined, `${width} x ${height}`);
    }
    const at = (width: number, height: number): Layout => trimmedLayout({ width, height })!;
    assert.deepEqual(at(390, 664), { left: 0, top: 210.125, width: 390, beside: false }, "a phone upright: in the middle");
    assert.deepEqual(at(800, 350), { left: 120, top: 0, width: 560, beside: true }, "sideways: in the middle too, for there is room");
    assert.deepEqual(at(667, 375), { left: 0, top: 5.3125, width: 583, beside: true }, "or as far right as the buttons let it");
    assert.deepEqual(at(500, 400), { left: 0, top: 43.75, width: 500, beside: false });
    const { left: aside, ...others } = at(560, 360);
    assert.deepEqual({ ...others, aside: Math.round(aside * 10) }, { top: 24, width: 537.6, beside: false, aside: 112 }, "no room above: the buttons get it");
    for (let width = 100; width < 1000; width += 37) {
        for (let height = 100; height < 480; height += 23) {
            const { left, top, width: w, beside } = at(width, height), h = w * 400 / 640;
            assert.ok(left >= 0 && top >= 0 && left + w <= width + 1e-9 && top + h <= height + 1e-9, `inside ${width} x ${height}`);
            assert.ok(beside ? width - left - w >= 84 - 1e-9 : top >= 24, `room for the buttons in ${width} x ${height}`);
        }
    }
});

test("the fleet's position is moved up to the wheel only where the wheel can be seen", () => {
    const pixels = new Uint8Array(WIDTH * HEIGHT), letter = (BELOW_WHEEL.top + 3) * WIDTH + BELOW_WHEEL.left + 10;
    assert.deepEqual(positionOnWheel(pixels), [], "nothing is written");
    pixels[letter] = 7;
    assert.deepEqual(positionOnWheel(pixels), [], "another picture is there; the real wheel is in scripts/phone-test.ts");
});

test("the screen stays on while the game runs, until nobody has touched anything for 10 minutes; a refusal isn't asked again at once", async () => {
    const log: string[] = [], soon = (): Promise<void> => new Promise((done) => setImmediate(done));
    let refuses = false, taken = (): void => {};
    const locks: WakeLocks = {
        request: async (type) => {
            log.push(type);
            if (refuses) {
                throw new Error("the battery is low");
            }
            return { release: async () => void log.push("released"), addEventListener: (_, listener) => (taken = listener) };
        },
    };
    const awake = new Awake(locks), frame = async (now: number, runs: boolean): Promise<string[]> => {
        awake.frame(now, runs);
        awake.frame(now, runs); // the answer isn't there yet
        await soon();
        return log.splice(0);
    };
    const MINUTE = 60_000;
    assert.deepEqual(await frame(0, true), [], "nobody has touched anything");
    awake.touched(1000);
    assert.deepEqual(await frame(1000, false), [], "no game");
    assert.deepEqual(await frame(1000, true), ["screen"]);
    assert.deepEqual(await frame(9 * MINUTE, true), []);
    taken(); // the page was hidden
    assert.deepEqual(await frame(9 * MINUTE, true), ["screen"], "again when it can be seen");
    assert.deepEqual(await frame(11 * MINUTE + 1, true), ["released"]);
    awake.touched(20 * MINUTE);
    refuses = true;
    assert.deepEqual(await frame(20 * MINUTE, true), ["screen"]);
    assert.deepEqual(await frame(20 * MINUTE + 500, true), []);
    assert.deepEqual(await frame(21 * MINUTE + 1, true), ["screen"]);
    const without = new Awake(undefined);
    without.touched(0);
    without.frame(0, true);
});
