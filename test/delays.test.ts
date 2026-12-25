// The game's own settings Graphics Delay and Sail Delay, which the page shows and changes beside its speeds (main_exe/delays.ts).
import assert from "node:assert/strict";
import { test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { pal_fade_to_target } from "../src/game/kl/pal/fade.ts";
import { host } from "../src/game/machine/host.ts";
import { dac } from "../src/game/machine/vga.ts";
import { delays_now } from "../src/game/main_exe/delays.ts";
import { harbor_depart } from "../src/game/main_exe/port/harbor.ts";
import { type Delays, type Input, InputRing } from "../src/game/shared/input_ring.ts";
import type { u8 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, playUntil, STREET, toSea, toStreet } from "./live-walk.ts";
import { Typist } from "./typist.ts";

const [ESC, UP, DOWN, LEFT, ENTER, F4] = [0x011B, 0x4800, 0x5000, 0x4B00, 0x1C0D, 0x3E00] as const;
const ANIMATED = 1; // g.options

/** Sail Delay of a new game. */
const USUAL = 5;
const delays = (graphics: boolean, sail: number): Delays => ({ graphics, sail: sail as u8 });
const mean = (all: readonly number[]): number => all.reduce((sum, ms) => sum + ms, 0) / all.length;
/** The times from each of these moments to the next, for those between `from` and `to`. */
const between = (moments: readonly number[], from: number, to: number): number[] => moments.filter((at) => at > from && at < to).map((at, i, all) => at - (all[i - 1] ?? at)).slice(1);

test("what the page changes goes through the ring, and what the game says comes back", () => {
    const page = new InputRing(), worker = new InputRing(page.memory);
    assert.equal(page.delays, undefined, "nothing runs yet");
    for (const now of [delays(true, 0), delays(false, 10), undefined, delays(false, 0)]) {
        worker.tellsDelays(now);
        assert.deepEqual(page.delays, now);
    }
    const all: Input[] = [
        { delays: { graphics: true } }, { delays: { graphics: false } }, ...Array.from({ length: 11 }, (_, sail): Input => ({ delays: { sail: sail as u8 } })), { delays: delays(true, 7) },
        { saveDue: true }, { saveDue: false }, { skip: true }, { skip: false },
    ];
    all.forEach((input) => page.send(input));
    assert.deepEqual(all.map(() => worker.take()), all);
});

test("in the street, he walks twice as fast without it; another saved game has its own", () => {
    const file = gameAtSea(); // saved with it
    const OFF = STREET + 4000, LOADS = STREET + 8000;
    const player = toSea(toStreet(new Player()).hold(LEFT, STREET + 1000, STREET + 2500).hold(LEFT, OFF + 1000, OFF + 2000).plan({ at: OFF, input: { delays: { graphics: false } } }), LOADS);
    const { game, live } = liveGame(player, file);
    const steps: number[] = [];
    let place = "";
    const look = (): void => {
        const now = `${g.town_view_x + g.town_player_x} ${g.town_view_y + g.town_player_y}`;
        if (now !== place && player.real > STREET && player.real < LOADS) {
            steps.push(player.real);
        }
        place = now;
    };
    playUntil(game, () => game.start(), () => {
        look();
        return player.real > LOADS + 12_000;
    });
    const [slow, fast] = [between(steps, STREET + 1000, OFF), between(steps, OFF + 1000, LOADS)];
    assert.ok(slow.length > 5 && fast.length > 5, `${slow.length} and ${fast.length} steps`);
    assert.ok(Math.abs(mean(slow) / mean(fast) - 2) < 0.15, `${mean(slow)} ms, then ${mean(fast)}`);
    assert.deepEqual(player.delays, [delays(true, USUAL), delays(false, USUAL), delays(true, USUAL)], "a new game, the switch, the loaded game");
    assert.equal(live.log.filter(({ input }) => "delays" in input).length, 1, "a replay of the session does the same");
});

test("at sea, each step takes a sixtieth of a second longer for each step of Sail Delay", () => {
    const file = gameAtSea(), LOADS = STREET + 1000, SAILS = LOADS + 8000, SLOW = SAILS + 1000, FAST = SLOW + 2000, END = FAST + 1000;
    const player = toSea(toStreet(new Player()), LOADS).plan({ at: SLOW, input: { delays: { sail: 10 } } }, { at: FAST, input: { delays: { sail: 0 } } });
    const { game } = liveGame(player, file);
    const steps: number[] = [];
    let tick = -1;
    player.onPublish = () => {
        if (g.time_tick !== tick) {
            tick = g.time_tick;
            steps.push(player.real);
        }
        if (player.real > END) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    const UNIT = 1000 / 58.3;
    const [usual, slow, fast] = ([[SAILS, SLOW], [SLOW, FAST], [FAST, END]] as const).map(([from, to]) => {
        const all = between(steps, from + 100, to); // the step in which it changes doesn't count
        assert.ok(all.length > 5, `${all.length} steps`);
        return mean(all) / UNIT;
    }) as [number, number, number];
    assert.ok(Math.abs(slow - usual - (10 - USUAL)) < 0.3 && Math.abs(usual - fast - USUAL) < 0.8, `${usual}, then ${slow}, then ${fast}`); // without it, a step takes between one and two
    assert.deepEqual(player.delays.slice(-2), [delays(true, 10), delays(true, 0)]);
});

test("the page follows when he changes them in the game's Options", () => {
    const AT = STREET + 1000, player = toStreet(new Player());
    [F4, UP, ENTER, ENTER, ENTER, UP, ENTER, ESC, ESC, ESC].forEach((key, i) => player.plan({ at: AT + 800 * i, input: { key } })); // Navigation, Options, Settings: from Graphics Delay up to Sail Delay
    const { game } = liveGame(player);
    playUntil(game, () => game.start(), () => player.real > AT + 10_000);
    assert.deepEqual(player.delays, [delays(true, USUAL), delays(false, USUAL), delays(false, USUAL - 1)]);
    assert.deepEqual(delays_now(), delays(false, USUAL - 1));
});

test("switched while the Harbor's table of the fleet is drawn, the picture doesn't stay black", () => {
    /** Somebody who switches it at so many looks at the clock. */
    class Switching extends Typist {
        public looks = 0;
        readonly #at: number;
        public constructor(at: number) {
            super([ESC, ESC, DOWN]);
            this.#at = at;
        }
        public override sound(ax: number, bx: number): number {
            if (++this.looks === this.#at) {
                g.options ^= ANIMATED;
            }
            return super.sound(ax, bx);
        }
    }
    const depart = (animated: boolean, at: number): Switching => {
        startGame();
        g.options = (g.options & ~ANIMATED | (animated ? ANIMATED : 0)) as typeof g.options;
        g.cur_port = 0;
        const device = new Switching(at);
        host.attach(device);
        pal_fade_to_target();
        const before = dac.readCopy();
        assert.ok(before.some((level) => level > 0));
        const { looks } = device;
        assert.equal(harbor_depart(), 0);
        assert.deepEqual(dac.readCopy(), before, `${animated ? "on" : "off"} at first, switched at look ${at} (${looks} before)`);
        return device;
    };
    for (const animated of [true, false]) {
        const { looks } = depart(animated, 0);
        assert.ok(looks > 20, `${looks} looks`);
        for (let at = 1; at <= looks; at++) {
            depart(animated, at);
        }
    }
});
