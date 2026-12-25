// Option pad_last_bet: at Dice and Black Jack the number pad begins with the last bet at the table. With the option off the games are compared with the
// original (decomp repo, tools/port/tests/dice.py, blackjack.py).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { gamble_bj_play_hands } from "../src/game/main_exe/port/blackjack.ts";
import { gamble_dice_round } from "../src/game/main_exe/port/dice.ts";
import { last_bet } from "../src/game/main_exe/port/gambling.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const [ENTER, DOWN] = [0x1C0D, 0x5000] as const;
const typed = (text: string): number[] => [...text].map((c) => (c === "\r" ? ENTER : c.charCodeAt(0)));
const enter = (times: number): number[] => Array<number>(times).fill(ENTER);

let bets: number[] = [];
beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.gamble_gfx = 0x9000;
    g.gold = 1_000_000 as typeof g.gold;
    bets = [];
    setGameListener((event: GameEvent) => event.kind === "gambled" && bets.push(event.bet));
    last_bet.forget();
});
afterEach(() => {
    setOption("pad_last_bet", false);
    setGameListener(undefined);
});

/** Types these keys; the test fails if the game waits for more. Keys that are left over don't matter. */
const type = (...keys: readonly number[]): void => host.attach(new Player(keys));

/** Two rounds of Black Jack: a bet of 50, then Enter at the number pad, and without the option 20 after it. The hero stands at once. */
function blackjack(option: boolean): number[] {
    setOption("pad_last_bet", option);
    type(...typed("50\r"), DOWN, ...enter(3));
    gamble_bj_play_hands();
    type(ENTER, ...option ? [] : typed("20\r"), DOWN, ...enter(3));
    gamble_bj_play_hands();
    return bets;
}

test("Black Jack: with the option Enter takes the last bet; without it the pad is empty, and Enter isn't enough", () => {
    assert.deepEqual(blackjack(true), [50, 50]);
    bets = [];
    last_bet.forget();
    assert.deepEqual(blackjack(false), [50, 20]);
});

/** Two rounds of Dice: a bet of 300 (no proposal of the others from 200 on), then Enter at the number pad, and without the option 250 after it. The hero is content with his first throw. */
function dice(option: boolean): number[] {
    setOption("pad_last_bet", option);
    type(...typed("300\r"), ...enter(20));
    gamble_dice_round(0);
    type(ENTER, ...option ? [] : typed("250\r"), ...enter(20));
    gamble_dice_round(0);
    return bets;
}

test("Dice: with the option Enter takes the last bet; without it the pad is empty", () => {
    assert.deepEqual(dice(true), [300, 300]);
    bets = [];
    last_bet.forget();
    assert.deepEqual(dice(false), [300, 250]);
});

test("the last bet is cut to the most that the hero can bet now", () => {
    setOption("pad_last_bet", true);
    type(...typed("300\r"), ...enter(20));
    gamble_dice_round(0);
    g.gold = 120 as typeof g.gold;
    type(...enter(21));
    gamble_dice_round(0);
    assert.deepEqual(bets, [300, 120]);
});

test("the first round, and the first after sitting down again, begin empty", () => {
    setOption("pad_last_bet", true);
    type(ENTER, ...typed("40\r"), DOWN, ...enter(3));
    gamble_bj_play_hands();
    assert.deepEqual(bets, [40], "Enter isn't enough in the first round");
    last_bet.forget(); // as gamble_blackjack and gamble_dice do when the hero sits down
    type(ENTER, ...typed("60\r"), DOWN, ...enter(3));
    gamble_bj_play_hands();
    assert.deepEqual(bets, [40, 60]);
});
