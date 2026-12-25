// A duel of a story in the running game: Joao meets Rudolph in a pub of South America. The page is closed in the middle of it, or he goes back to before it.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { speakers } from "../src/game/machine/speakers.ts";
import type { LiveGame } from "../src/game/main_exe/live_game.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { loadGolden } from "./golden.ts";
import { Player } from "./live-player.ts";
import { Enough, liveGame, type Picture, pictureNow, playUntil } from "./live-walk.ts";
import { playOn } from "./fresh-process.ts";

const ENTER = 0x1C0D, UP = 0x4800, DIGITS = [0x0231, 0x0332, 0x0433] as const;
const session = loadGolden("duel_joao_pub_won");
const skip = !session && "not recorded on this PC (see golden.ts)";

/** When the hero stands in front of the pub, after Load Game, the first one, YES. */
const STREET = 10_000;
const PAUSE = 700; // between two keys

afterEach(() => {
    setGameListener(undefined);
    setFocusChanged(undefined);
    setOption("more_shortcuts", false);
});

class Duel {
    public readonly player = new Player();
    public readonly game: LiveGame;
    public events: GameEvent[] = [];
    /** Moves that the player has taken. */
    #taken = 0;
    #menu_is_open = false;

    public constructor() {
        this.player.plan({ at: 0, input: { option: "more_shortcuts", value: true } });
        [[2000, ENTER], [2500, ENTER], [3000, ENTER]].forEach(([at, key]) => this.player.plan({ at: at!, input: { key: key! } }));
        ({ game: this.game } = liveGame(this.player, session!.files[0]![1]));
        setGameListener((event) => void this.events.push(event));
        setFocusChanged((focus) => {
            this.#menu_is_open = focus !== undefined;
        });
    }

    public get menu_is_open(): boolean {
        return this.#menu_is_open;
    }
    public kinds(): string[] {
        return this.events.map(({ kind }) => kind);
    }
    /** Exchanges so far. */
    public get strikes(): number {
        return this.kinds().filter((kind) => kind === "duelStrike").length;
    }

    /** Goes into the pub, listens to the story, takes one move after the other with 1, 2 and 3, and stops when `enough` is true, which is asked again and again while the game waits. */
    public play(run: () => never, enough: () => boolean): void {
        const from = Math.max(STREET, this.player.real + PAUSE);
        let next = from + PAUSE;
        this.player.plan({ at: from, input: { key: UP } });
        this.events = [];
        this.player.onPublish = () => {
            const { real } = this.player;
            if (enough()) {
                this.player.onPublish = undefined;
                throw new Enough();
            }
            const is_in_duel = this.kinds().includes("duelBegan") && !this.kinds().includes("duelEnded");
            if (real > next && (!is_in_duel || this.#menu_is_open)) {
                this.player.plan({ at: real, input: { key: is_in_duel ? DIGITS[this.#taken++ % 3]! : ENTER } });
                next = real + PAUSE;
            }
        };
        assert.throws(run, Enough);
    }
}

/** Where these are different; only the first few. */
const different = (a: Uint8Array, b: Uint8Array): number[] => [...a.entries()].filter(([at, byte]) => byte !== b[at]).slice(0, 8).map(([at]) => at);

test("a game that is kept in the middle of a duel goes on there: in the menu, in the middle of a move, and while both walk in", { skip }, () => {
    const duel = new Duel();
    const { game, player } = duel;
    let began: number | undefined;
    const moments: readonly (() => boolean)[] = [
        () => duel.kinds().includes("duelBegan") && player.real > (began ??= player.real) + 500, // they come from both sides
        () => duel.strikes === 2 && duel.menu_is_open,
        () => duel.strikes === 3 && !duel.menu_is_open && g.duel_hero_dx === 0, // in the middle of a defence
    ];
    moments.forEach((moment, i) => {
        duel.play(i === 0 ? () => game.start() : () => game.goBack(), () => moment());
        const kept = structuredClone(game.save()!);
        assert.ok(kept.inputs.length > 4, "everything since the street: the way in and the story");
        assert.equal(duel.menu_is_open, i === 1);
        const now = pictureNow();
        const later = playOn<Picture>("picture", kept);
        // The other process stops a moment later. Until then the menu looks for keys a few times more, each time with a random number; and who walks in takes perhaps another step, which is
        // only to be seen on the screen
        const others = different(now.memory, later.memory).filter((at) => i !== 1 || at < G.rand_state || at >= G.rand_state + 4);
        assert.deepEqual([others, i === 0 ? [] : different(now.screen, later.screen)], [[], []], `moment ${i}`);
    });
});

test("the whole duel with the keys 1, 2 and 3, and then back to the street, as if he had never gone in", { skip }, () => {
    const duel = new Duel();
    const { game, player } = duel;
    duel.play(() => game.start(), () => duel.kinds().includes("duelEnded"));
    const strikes = duel.events.filter((event) => event.kind === "duelStrike");
    assert.deepEqual(strikes.slice(0, 3).map(({ by_hero, attack, defence }) => (by_hero ? attack : defence)), [0, 1, 2], "each key takes its move");
    assert.equal(duel.kinds().filter((kind) => kind === "duelBegan").length, 1);

    player.onPublish = undefined;
    const from = player.real;
    let first: readonly number[] | undefined;
    playUntil(game, () => game.goBack(), () => {
        first ??= [g.snr_panel_count, g.window_stack_top];
        return player.real > from + 500;
    });
    assert.deepEqual(first, [0, 0]);
    assert.equal(speakers.current, undefined);
});
