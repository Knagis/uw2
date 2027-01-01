// The page's clouds (decomp repo, docs/port/clouds.md): what the game tells for them, how many there are and how they move, and that nothing happens while they are off. How they look is in the
// page test and on pictures.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { g } from "../src/game/gen/globals.ts";
import { ID_NONE } from "../src/game/gen/limits.ts";
import { GATHERING, sky_now, STAYS_TODAY, Weather } from "../src/game/main_exe/sea/sea_state.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { PALETTE_SIZE } from "../src/game/kl/pal/fade.ts";
import { ds } from "../src/game/machine/mem.ts";
import { palette } from "../src/game/main_exe/core/daylight.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { windows_now } from "../src/game/main_exe/ui/window.ts";
import { dac, screen } from "../src/game/machine/vga.ts";
import { type Area, FrontBuffer, WIDTH } from "../src/game/shared/front_buffer.ts";
import { InputRing, type Sailing, type Sky } from "../src/game/shared/input_ring.ts";
import type { u16 } from "../src/game/x86/int.ts";
import { LOOK } from "../src/shell/cloud_look.ts";
import { makeClouds, makeMist, numbers, type Shape } from "../src/shell/cloud_shapes.ts";
import { type Cloud, CloudSky, driftIn, sunIn, VIEW } from "../src/shell/cloud_sky.ts";
import { Clouds } from "../src/shell/clouds.ts";
import { dosState } from "./dos-state.ts";
import { goldenFolder, loadGolden } from "./golden.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, pictureNow } from "./live-walk.ts";
import { playGolden } from "./play-golden.ts";

const ENTER = 0x1C0D, ZERO = 0x0B30, FIVE = 0x0635, EIGHT = 0x0938, F1 = 0x3B00, F4 = 0x3E00, ESC = 0x011B, RIGHT = 0x4D00, M = 0x326D;
const TILE = 16, FRAME = 1 / 60;
const shapes = makeClouds();

/** A sky with the ship in the middle of the view. `towards`: eighths of a circle from north, clockwise. */
const skyWith = (strength: number, towards = 2, more: Partial<Sky> = {}): Sky => ({ wind: (towards << 3 | strength) as Sky["wind"], weather: "ordinary", x: 1000, y: 500, shipX: 12, shipY: 12, ...more });
const newSky = (seed = 1): CloudSky => new CloudSky(shapes, numbers(seed));
/** So many seconds at the browser's usual rate. `after`: called for each picture. */
function pass(clouds: CloudSky, seconds: number, sky: Sky | ((at: number) => Sky), { speed = 1, open = true, after = () => {} }: { speed?: number; open?: boolean; after?: (at: number) => void } = {}): void {
    for (let i = 0; i < Math.round(seconds / FRAME); i++) {
        clouds.pass(FRAME, speed, typeof sky === "function" ? sky(i * FRAME) : sky, open);
        after(i * FRAME);
    }
}
const copyOf = (clouds: CloudSky): Cloud[] => clouds.clouds.map((cloud) => ({ ...cloud }));
/** Is it, with its shadow, over the view and at least so many pixels away from leaving it? */
const isInside = ({ shape, x, y }: Cloud, by: number): boolean =>
    x < VIEW - by && y < VIEW - by && x > by - shapes[shape]!.width - LOOK.shadow.right && y > by - shapes[shape]!.height - LOOK.shadow.below;


test("a dozen shapes of 4 to 8 tiles, the same ones each time, and mist that fits together with itself", () => {
    assert.equal(shapes.length, 12);
    for (const { width, height, levels } of shapes) {
        assert.ok(width >= 4 * TILE && width <= 8 * TILE && height < 4 * TILE, `${width} x ${height}`);
        const seen = levels.filter((level) => level > 0).length / levels.length;
        assert.ok(seen > 0.4 && seen < 0.85, `${width}: ${seen}`);
        assert.deepEqual([...new Set(levels)].sort(), [0, 1, 2, 3, 4]);
    }
    assert.deepEqual(makeClouds().map(({ levels }) => levels), shapes.map(({ levels }) => levels));
    const { levels } = makeMist(VIEW), step = (a: number, b: number): number => Math.abs(levels[a]! - levels[b]!);
    for (let i = 0; i < VIEW; i++) { // from the last row to the first one, and from the last column to the first one, no more than the dither
        assert.ok(step(i, (VIEW - 1) * VIEW + i) <= 2 && step(i * VIEW, i * VIEW + VIEW - 1) <= 2, `at ${i}`);
    }
});

test("they drift where the wind blows, faster in a stronger one, in all 8 directions", () => {
    const ways = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]]; // from north, clockwise
    ways.forEach(([right, down], towards) => {
        for (let strength = 1; strength <= 7; strength++) {
            const clouds = newSky(), sky = skyWith(strength, towards);
            pass(clouds, 0.5, sky);
            const [before] = copyOf(clouds);
            pass(clouds, 0.5, sky);
            const [now] = clouds.clouds, far = [now!.x - before!.x, now!.y - before!.y];
            if (now!.shape === before!.shape && Math.hypot(...far) < 40) { // else it has come in again on the other side
                assert.deepEqual(far.map((way) => Math.sign(Math.round(way * 100))), [right, down], `towards ${towards}, strength ${strength}`);
                assert.ok(Math.abs(Math.hypot(...far) / (strength * LOOK.speed * 0.5) - 1) < LOOK.uneven + 0.01, `strength ${strength}: ${Math.hypot(...far)}`);
            }
        }
    });
    assert.ok(driftIn(skyWith(7, 2, { weather: "storm" })).x > driftIn(skyWith(7)).x);
});

test("their number goes by the strength; calm: none; storm: many dark ones; fog: only mist", () => {
    for (let strength = 0; strength <= 7; strength++) {
        const clouds = newSky(strength);
        pass(clouds, 1, skyWith(strength));
        assert.equal(clouds.clouds.length, LOOK.number[strength]);
        assert.equal(new Set(clouds.clouds.map(({ shape }) => shape)).size, clouds.clouds.length, "no shape twice");
        assert.equal(clouds.mist, 0);
    }
    const clouds = newSky();
    pass(clouds, 5, skyWith(5));
    pass(clouds, 1, skyWith(0, 2, { weather: "calm" }));
    assert.ok(clouds.clouds.length > 0 && clouds.clouds.every(({ shown }) => shown > 0 && shown < 1), "they fade");
    pass(clouds, LOOK.appearing, skyWith(0, 2, { weather: "calm" }));
    assert.equal(clouds.clouds.length, 0);
    pass(clouds, LOOK.appearing + 0.1, skyWith(7, 2, { weather: "storm" }));
    assert.deepEqual([clouds.clouds.length, new Set(clouds.clouds.map(({ kind }) => kind))], [LOOK.inStorm, new Set(["storm"])]);
    pass(clouds, 10, skyWith(3, 2, { weather: "fog" })); // the storm's speed goes, too
    assert.deepEqual([clouds.clouds.length, clouds.mist], [0, 1]);
    const before = clouds.mistAt.map(({ x }) => x);
    pass(clouds, 1, skyWith(3, 2, { weather: "fog" }));
    clouds.mistAt.forEach(({ x }, i) => assert.ok(x > before[i]! && x < before[i]! + 15, "slowly, where the wind blows"));
});

test("a wind that is a point stronger every other time, as the game makes them, changes nothing in their number", () => {
    const clouds = newSky();
    let changes = 0, last = 0;
    pass(clouds, 120, (at) => skyWith(4 + Math.floor(at / 2.33) % 2), {
        after: () => {
            changes += clouds.clouds.length === last ? 0 : 1;
            last = clouds.clouds.length;
        },
    });
    assert.ok(changes <= 3, `${changes} changes in two minutes`); // the first ones, and perhaps once to the other number, with one that fades out
});

/** Pixels of the view that have a cloud over them, without the shadows. */
function covered(clouds: CloudSky): number {
    const seen = new Uint8Array(VIEW * VIEW);
    for (const { shape, mirrored, x, y } of clouds.clouds) {
        const { width, height, levels } = shapes[shape] as Shape, [left, top] = [Math.round(x), Math.round(y)];
        for (let row = Math.max(-top, 0); row < Math.min(height, VIEW - top); row++) {
            for (let column = Math.max(-left, 0); column < Math.min(width, VIEW - left); column++) {
                if (levels[row * width + (mirrored ? width - 1 - column : column)]! > 0) {
                    seen[(top + row) * VIEW + left + column] = 1;
                }
            }
        }
    }
    return seen.reduce((sum, one) => sum + one, 0) / seen.length;
}

test("in ordinary weather they cover at most a sixth of the view", () => {
    let most = 0;
    for (let seed = 0; seed < 6; seed++) {
        const clouds = newSky(seed), sky = skyWith(7, seed);
        for (let i = 0; i < 150; i++) {
            pass(clouds, 1, sky);
            most = Math.max(most, covered(clouds));
        }
    }
    assert.ok(most > 0.05 && most <= 1 / 6, String(most));
});

test("nothing pops up: whatever the weather, the wind and the map do, a cloud is seen a little more or less with each picture, moves a little, and becomes another one only outside of the view", () => {
    const random = numbers(7), clouds = newSky(2);
    let sky = skyWith(3), before: Cloud[] = [], [mist, seen] = [0, 0], fastest = 0;
    for (let i = 0; i < 60 * 600; i++) {
        if (i % (i % 12_000 < 6000 ? 15 : 120) === 0 && random() < 0.3) { // four hours of the game, with Sail Delay 0 and 10
            sky = { ...sky, wind: Math.floor(random() * 64) as Sky["wind"], weather: (["ordinary", "ordinary", "ordinary", "storm", "calm", "fog"] as const)[Math.floor(random() * 6)]! };
        }
        if (i % (i % 12_000 < 6000 ? 3 : 9) === 0 && i % 6000 > 1500) { // 20 tiles in a second, the fastest ship with Sail Delay 0; and almost seven
            sky = { ...sky, x: sky.x + 1 as Sky["x"], y: sky.y + (i % 3000 > 1500 ? 1 : 0) as Sky["y"] };
        }
        clouds.pass(FRAME, 1, sky, true);
        if (i === 0) {
            [mist, seen] = [clouds.mist, 0];
        }
        assert.ok(clouds.seen - seen <= FRAME / LOOK.backInView + 1e-9);
        assert.ok(Math.abs(clouds.mist - mist) <= FRAME / LOOK.appearing + 1e-9);
        const step = FRAME / LOOK.appearing + 1e-9;
        for (const old of before) {
            const now = clouds.clouds.find((cloud) => cloud.speed === old.speed);
            if (!now) {
                assert.ok(old.shown <= step || !isInside(old, 10), "one that goes was no longer seen");
                continue;
            }
            assert.ok(Math.abs(now.shown - old.shown) <= step);
            const far = Math.hypot(now.x - old.x, now.y - old.y);
            if (now.shape !== old.shape || far > 10) {
                assert.ok(!isInside(old, 10), `another one at ${old.x}, ${old.y}`); // it has left the view with the way of this picture
                assert.ok(!isInside(now, 0.1), "it comes in at the edge");
            } else {
                fastest = Math.max(fastest, far / FRAME);
            }
        }
        for (const cloud of clouds.clouds.filter(({ speed }) => !before.some((old) => old.speed === speed))) {
            assert.ok(i === 0 || cloud.shown <= step, "a new one can't be seen yet");
        }
        [before, mist, seen] = [copyOf(clouds), clouds.mist, clouds.seen];
    }
    assert.ok(fastest > 60 && fastest < 80, `${fastest} pixels in a second`);
});

test("when the view comes back they are the same ones, unless it's in another part of the world; the world has no edge between east and west", () => {
    const stay = (from: Partial<Sky>, to: Partial<Sky>): boolean => {
        const clouds = newSky(5), sky = skyWith(6, 2, from), shapesNow = (): string => clouds.clouds.map(({ shape, mirrored }) => `${shape}${mirrored}`).join(" ");
        pass(clouds, 1, sky);
        const before = shapesNow();
        pass(clouds, 1, sky, { open: false });
        clouds.pass(0, 1, { ...sky, ...to }, true);
        return shapesNow() === before;
    };
    assert.deepEqual([stay({ x: 700 }, { x: 710 }), stay({ x: 2155 }, { x: 5 }), stay({ x: 5 }, { x: 2155 })], [true, true, true]);
    assert.deepEqual([stay({ x: 700 }, { x: 724 }), stay({ y: 500 }, { y: 520 })], [false, false]);
});

test("only the wind moves them, however the ship sails; the mist, too", () => {
    for (const weather of ["ordinary", "storm", "fog"] as const) {
        const [sails, stays] = [newSky(6), newSky(6)], sky = skyWith(4, 2, { weather });
        pass(sails, 20, (at) => ({ ...sky, x: 1000 + Math.floor(at * 22) as Sky["x"], y: 500 - Math.floor(at * 5) as Sky["y"] })); // almost at full speed
        pass(stays, 20, sky);
        assert.deepEqual([sails.clouds, sails.mistAt], [stays.clouds, stays.mistAt]);
    }
});

test("in a storm the dark clouds take the place of the light ones, and the other way round afterwards, in the time that they need to appear", () => {
    const clouds = newSky(4), kinds = (): string[] => [...new Set(clouds.clouds.map(({ kind }) => kind))].sort();
    pass(clouds, 3, skyWith(4));
    assert.deepEqual(kinds(), ["fair"]);
    pass(clouds, 0.3, skyWith(4, 2, { weather: "storm" }));
    assert.deepEqual(kinds(), ["fair", "storm"], "both for a moment");
    pass(clouds, LOOK.appearing, skyWith(4, 2, { weather: "storm" }));
    assert.deepEqual(kinds(), ["storm"]);
    assert.ok(clouds.clouds.length === LOOK.inStorm && clouds.clouds.every(({ shown, shape }) => shown === 1 && shape >= LOOK.firstInStorm));
    pass(clouds, LOOK.appearing + 0.3, skyWith(4));
    assert.deepEqual(kinds(), ["fair"]);
});

test("a new cloud doesn't appear above the hero's ship", () => {
    for (let seed = 0; seed < 300; seed++) {
        const clouds = newSky(seed), sky = skyWith(7, 2, { shipX: (seed % 22) as Sky["shipX"], shipY: (seed % 19) as Sky["shipY"] });
        clouds.pass(0, 1, sky, true);
        for (const { shape, x, y } of clouds.clouds) {
            const [left, top] = [sky.shipX * TILE, sky.shipY * TILE], { width, height } = shapes[shape]!;
            assert.ok(x > left + 32 || x + width < left || y > top + 32 || y + height < top, `seed ${seed}: ${x}, ${y}`);
        }
    }
});

test("they are at most twice as fast in a faster game, stand still when it does, and all go and come back softly when something opens", () => {
    const way = (speed: number): number => {
        const clouds = newSky(9), sky = skyWith(0, 2, { wind: (2 << 3 | 1) as Sky["wind"] });
        pass(clouds, 2, sky, { speed });
        const [before] = copyOf(clouds);
        pass(clouds, 1, sky, { speed });
        return clouds.clouds[0]!.x - before!.x;
    };
    assert.ok(Math.abs(way(2) / way(1) - 2) < 0.01, `${way(1)} ${way(2)}`);
    assert.ok(Math.abs(way(4) - way(2)) < 0.01 && Math.abs(way(8) - way(2)) < 0.01);

    const clouds = newSky(), sky = skyWith(5);
    pass(clouds, 2, sky);
    pass(clouds, 1, sky, { speed: 0 });
    const stands = copyOf(clouds);
    assert.equal(clouds.pass(FRAME, 0, sky, true), false, "nothing to draw");
    assert.deepEqual(copyOf(clouds), stands);

    const seen: number[] = [];
    pass(clouds, 0.25 + FRAME, sky, { open: false, after: () => seen.push(clouds.seen) });
    assert.deepEqual(seen, seen.toSorted((a, b) => b - a));
    assert.ok(seen.at(-1)! === 0 && seen.filter((now) => now > 0 && now < 1).length > 9, seen.join(" "));
    const before = clouds.clouds.length;
    pass(clouds, 0.4, sky);
    assert.ok(clouds.seen > 0.4 && clouds.seen < 0.6 && clouds.clouds.length === before, "the same ones");
});

test("off, or without the sea: no canvas, no drawing, and nobody asks where the picture is", () => {
    const element = { hidden: true, width: 0, height: 0, getContext: () => assert.fail("a canvas") };
    const game = (sails: Sailing): Pick<InputRing, "sails" | "skyNow" | "speed"> => ({ sails, speed: 1, get skyNow(): Sky { return assert.fail("the sky"); } });
    const clouds = new Clouds(element), place = (): never => assert.fail("the place"), picture = { palette: new Uint8Array(48), windows: [] };
    clouds.frame(0, game(true), place, picture, { clouds: false, filter: "none" }); // off
    clouds.frame(16, game("stands"), place, picture, { clouds: false, filter: "none" });
    clouds.frame(33, game(false), place, picture, { clouds: true, filter: "none" }); // on, but in a town, a battle, a map
    clouds.frame(50, undefined, place, picture, { clouds: true, filter: "none" }); // no game
    assert.equal(element.hidden, true);
});

// ------------------------------------------------------------ what the game tells
test("the ring brings the sky to the page", () => {
    const page = new InputRing(), worker = new InputRing(page.memory);
    assert.equal(page.sails, false);
    for (const sails of ["stands", true, "covered", false] as const) {
        worker.sailing(sails);
        assert.equal(page.sails, sails);
    }
    for (const weather of ["ordinary", "storm", "calm", "fog"] as const) {
        const sky: Sky = { wind: 0xFF, weather, x: 2159, y: 1079, shipX: 23, shipY: 21 };
        worker.sky(sky);
        assert.deepEqual(page.skyNow, sky);
    }
    worker.sky({ wind: 0, weather: "calm", x: 0xFFFF, y: 0xFFFF, shipX: 0xFF, shipY: 0xFF });
    assert.deepEqual(page.skyNow, { wind: 0, weather: "calm", x: 0xFFFF, y: 0xFFFF, shipX: 0xFF, shipY: 0xFF });
});

/** Loads the first saved game in the title menu, and says Enter to whatever comes at sea until then. */
function loading(until = 60_000): Player {
    const player = new Player();
    for (let at = 2000; at < until; at += 700) {
        player.plan({ at, input: { key: ENTER } });
    }
    player.onPublish = () => assert.ok(player.real < 60_000, "it goes on forever");
    return player;
}

test("at each step at sea the game tells the wind, the weather and the place of the view; weather that is only gathering not yet", () => {
    const player = loading(), { game } = liveGame(player, gameAtSea()), told = new Set<Sky | undefined>();
    let steps = 0;
    game.onResumable = (from) => {
        if (from !== "sea") {
            return;
        }
        assert.deepEqual(player.skyNow, {
            wind: g.wind, weather: "ordinary", x: g.view_x, y: g.view_y, shipX: g.hero_fleet.x - g.view_x, shipY: g.hero_fleet.y - g.view_y,
        });
        told.add(player.skyNow);
        g.weather = 0; // whatever has begun
        if (++steps === 6) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    assert.equal(told.size, 6, "once in each step");
    const RATS = 0x10;
    const weathers = [0, RATS, Weather.storm | GATHERING, Weather.storm | STAYS_TODAY, Weather.storm | RATS, Weather.calm, Weather.fog | GATHERING, Weather.fog].map((weather) => {
        g.weather = weather as Sky["wind"];
        return sky_now().weather;
    });
    assert.deepEqual(weathers, ["ordinary", "ordinary", "ordinary", "storm", "storm", "calm", "ordinary", "fog"]);
});

test("they have shadows by day, at dawn and at dusk, but not at night, in a storm (which is as dark) or under an overcast sky", () => {
    liveGame(new Player()); // loads MAIN.EXE's data
    const shadows = Object.fromEntries((["night", "dawn", "day", "dusk", "overcast"] as const).map((light, slot) => [light, sunIn(ds.readCopy(palette(slot as u16), PALETTE_SIZE))]));
    assert.deepEqual(shadows, { night: 0, dawn: 1, day: 1, dusk: 1, overcast: 0 });
    assert.equal(sunIn(new Uint8Array(48)), 0, "all black");
});

/** The view at sea in the game's picture. */
const VIEW_AT = { left: 96, top: 48 } as const;
/** So many pixels of the view are different, outside of these windows. */
function differentBeside(windows: readonly Area[], before: Uint8Array, now: Uint8Array): number {
    let count = 0;
    for (let y = VIEW_AT.top; y < VIEW_AT.top + VIEW; y++) {
        for (let x = VIEW_AT.left; x < VIEW_AT.left + VIEW; x++) {
            const isBeside = !windows.some(({ left, top, width, height }) => x >= left && x < left + width && y >= top && y < top + height);
            count += isBeside && before[y * WIDTH + x] !== now[y * WIDTH + x] ? 1 : 0;
        }
    }
    return count;
}

test("the picture says where windows are open: up to 15, anywhere on the screen", () => {
    const page = new FrontBuffer(), worker = new FrontBuffer(page.memory);
    const all: Area[] = [{ left: 0, top: 0, width: 640, height: 480 }, { left: 632, top: 479, width: 8, height: 1 }, { left: 96, top: 48, width: 384, height: 384 }, { left: 168, top: 240, width: 240, height: 0 }];
    worker.publish(screen, dac, undefined, all);
    assert.deepEqual(page.take()!.windows, all);
    assert.equal(worker.publish(screen, dac, undefined, all), false, "the same picture");
    assert.equal(worker.publish(screen, dac), true, "another one: a window less");
    assert.deepEqual(page.take()!.windows, []);
    worker.publish(screen, dac, undefined, Array.from({ length: 20 }, () => all[1]!));
    assert.equal(page.take()!.windows.length, 15);
});

/**
 * At sea, with the time stopped: these keys, one each second. Returns what the game has told about the view meanwhile, and for each new picture the windows and how much of the view has changed beside
 * them.
 */
function atMenus(keys: readonly number[]): { readonly sailed: readonly Sailing[]; readonly pictures: readonly { readonly windows: readonly Area[]; readonly beside: number }[] } {
    const player = loading(4000), { game } = liveGame(player, gameAtSea()), pictures: { windows: readonly Area[]; beside: number }[] = [];
    let steps = 0, before: Uint8Array | undefined, until = Infinity;
    game.onResumable = (from) => {
        steps += from === "sea" ? 1 : 0;
        if (steps === 3) {
            player.sailed.length = 0;
            player.plan({ at: player.real + 100, input: { key: ZERO } }, ...keys.map((key, i) => ({ at: player.real + 1000 * (i + 1), input: { key: key as u16 } })));
            until = player.real + 1000 * (keys.length + 1);
        }
        if (player.real > until) {
            throw new Enough();
        }
    };
    player.onPublish = () => {
        assert.ok(player.real < 60_000, "it goes on forever");
        if (player.sailed.at(-1) !== "covered") {
            before = player.sailed.at(-1) === "stands" ? screen.readCopy() : undefined;
        } else if (before && player.sailed.at(-1) === "covered") {
            const windows = windows_now();
            pictures.push({ windows, beside: differentBeside(windows, before, screen.readCopy()) });
        }
    };
    assert.throws(() => game.start(), Enough);
    return { sailed: player.sailed, pictures };
}

test("menus and the choice of a destination cover only their own places of the view; with Graphics Delay they grow and close there", () => {
    setOption("sprites_after_menu", true); // without it the fleets are away for a moment when a menu closes
    const { sailed, pictures } = atMenus([F1, ESC, ZERO, F4, ESC, ZERO, FIVE, RIGHT, RIGHT, ESC]);
    setOption("sprites_after_menu", false);
    assert.deepEqual(sailed.slice(0, 9), ["stands", "covered", true, "stands", "covered", true, "stands", "covered", true]);
    assert.equal(Math.max(...pictures.map(({ beside }) => beside)), 0);
    assert.ok(pictures.some(({ windows }) => windows.length === 2), "the question for the destination, and the frame");
    const all = pictures.flatMap(({ windows }) => windows), [menu] = all.toSorted((a, b) => b.height - a.height);
    const heights = new Set(all.filter(({ left, width }) => left === menu!.left && width === menu!.width).map(({ height }) => height));
    assert.ok(heights.size > 3, `the menu closes from above and below: ${[...heights].join(" ")}`);
});

test("asking where the windows are changes nothing in the game, whichever blocks are in the EMS page frame", () => {
    const player = loading(4000), { game } = liveGame(player, gameAtSea()), seen: string[] = [];
    player.plan({ at: 6000, input: { key: F1 } });
    player.onPublish = () => {
        assert.ok(player.real < 60_000, "it goes on forever");
        if (g.window_stack_top === 0 || player.sailed.at(-1) !== "covered") {
            return;
        }
        for (const other of [g.window_stack, g.frame_gfx, g.snr_code_handle]) { // the game draws a window with the second of them in the frame
            mem_get_seg(other);
            const before = dosState(), windows = windows_now();
            assert.deepEqual(dosState(), before);
            seen.push(JSON.stringify(windows));
        }
        throw new Enough();
    };
    assert.throws(() => game.start(), Enough);
    assert.equal(seen.length, 3);
    assert.ok(new Set(seen).size === 1 && seen[0] !== "[]", seen.join(" "));
});

const ALL_OF_IT = { ...VIEW_AT, width: VIEW, height: VIEW };

test("a map of the world covers all of the view, until that is there again", () => {
    setOption("more_shortcuts", true);
    try {
        const { sailed, pictures } = atMenus([M, ESC]), mapAt = pictures.map(({ windows }) => windows.some((window) => isDeepStrictEqual(window, ALL_OF_IT)));
        assert.deepEqual(sailed.slice(0, 3), ["stands", "covered", true]);
        assert.ok(mapAt.lastIndexOf(true) - mapAt.indexOf(true) > 10 && mapAt.slice(mapAt.indexOf(true), mapAt.lastIndexOf(true)).every((is) => is));
        assert.ok(mapAt.at(-1) === false, "the view comes back");
    } finally {
        setOption("more_shortcuts", false);
    }
});

/**
 * Plays a recorded session. While something is open over the view at sea, looks at the picture each time when a window opens or closes, and now and then. Returns how often, and the largest number of pixels that are different
 * beside the windows; a few thousand don't count: in the original the fleets are away until the time goes on when one of these windows has closed.
 */
function besideInSession(name: string): { readonly looks: number; readonly beside: number } {
    const FLEETS = 6000;
    let pictures: readonly Area[] = []; // that of a storm or of rats is there before somebody speaks
    let last = "", state: Sailing = false, before: Uint8Array = new Uint8Array(), reads = 0, looks = 0, beside = 0;
    const look = (): void => {
        if (state !== "covered" || ++reads % 50 !== 0) {
            return;
        }
        const windows = windows_now(), places = JSON.stringify(windows);
        if (places === last && reads % 10_000 !== 0) {
            return;
        }
        last = places;
        looks++;
        const different = differentBeside([...windows, ...pictures], before, screen.readCopy());
        beside = Math.max(beside, different < FLEETS ? 0 : different);
    };
    const golden = loadGolden(name);
    assert.ok(golden, name);
    playGolden(name, golden, { watched: (replay) => ({
        key: (ah) => (look(), replay.key(ah)), sound: (...args) => (look(), replay.sound(...args)), io: (what) => (look(), replay.io(what)), mouse: (...args) => replay.mouse(...args),
        get hasMouse() { return replay.hasMouse; }, get irq0() { return replay.irq0; },
        sailing(on) {
            if (on === "covered" && state !== false && state !== "covered") {
                before = screen.readCopy();
                pictures = windows_now();
            }
            state = on === "covered" && state === false ? false : on;
        },
    }) });
    return { looks, beside };
}

const SESSIONS = ["sea_menu_crew", "sea_menu_fleet", "night_rats", "storm_comes", "gossip_attack_3", "village_0"];
const missing = !SESSIONS.every((name) => existsSync(goldenFolder(name))) && "not recorded on this PC (see golden.ts)";
test("whatever lies over the view in the original's sessions, the game tells where: the cards of mates and ships, the table of the ships, Fleet Info, the pictures of rats, a storm and a chest", { skip: missing }, () => {
    for (const name of SESSIONS) {
        const { looks, beside } = besideInSession(name);
        assert.ok(looks > 3 && beside === 0, `${name}: ${looks} looks, ${beside} pixels`);
    }
});

test("0 stops the time, and nothing covers the view: they stand still there; a menu that opens then covers only a part of it", () => {
    const player = loading(4000), { game } = liveGame(player, gameAtSea());
    let steps = 0;
    game.onResumable = (from) => {
        steps += from === "sea" ? 1 : 0;
        if (steps === 3) {
            player.sailed.length = 0;
            player.plan({ at: player.real + 100, input: { key: ZERO } }, { at: player.real + 900, input: { key: F4 } }, { at: player.real + 1700, input: { key: ESC } });
        }
        if (steps === 6) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    assert.deepEqual(player.sailed, ["stands", "covered", true]);
});

test("the game is the same whether anybody listens for its clouds or not", () => {
    const saves = gameAtSea();
    const played = (listens: boolean): readonly unknown[] => {
        const player = loading(), { game, live } = liveGame(player, saves);
        player.plan({ at: 6000, input: { key: EIGHT } });
        if (!listens) {
            Object.assign(player, { sky: undefined, sailing: undefined });
        }
        let steps = 0;
        game.onResumable = (from) => {
            if (from === "sea" && ++steps === 40) {
                throw new Enough();
            }
        };
        assert.throws(() => game.start(), Enough);
        assert.equal(g.cur_port, ID_NONE);
        return [pictureNow(), live.reads, live.now, live.irq0];
    };
    assert.deepEqual(played(true), played(false));
});
