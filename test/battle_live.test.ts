// Battles in the running game: the player attacks, or somebody attacks him; he wins, takes over ships and sails on. And the page is closed in the middle of it.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { g } from "../src/game/gen/globals.ts";
import { CLOCKS_PER_SECOND } from "../src/game/machine/clock.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import type { LiveHost } from "../src/game/machine/live_host.ts";
import { type Focus, setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { least_speed } from "../src/game/machine/pace.ts";
import { plainText } from "../src/game/machine/text_trace.ts";
import { Outcome } from "../src/game/main_exe/battle/units.ts";
import { Ending } from "../src/game/main_exe/core/ending.ts";
import { fleet_ptr, ship_ptr } from "../src/game/main_exe/core/tables.ts";
import type { LiveGame, SavedGame } from "../src/game/main_exe/live_game.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { is_ship } from "../src/game/main_exe/port/ships.ts";
import { Order } from "../src/game/main_exe/world/fleets.ts";
import type { Place } from "../src/game/shared/messages.ts";
import { BeforeBattle } from "../src/game/worker/before_battle.ts";
import { u16 } from "../src/game/x86/int.ts";
import { beatenInView } from "./at_battle.ts";
import { PIRATES, piratesAway, piratesHave, withMates, withSailors } from "./at_sea.ts";
import { playOn } from "./fresh-process.ts";
import { Player } from "./live-player.ts";
import { Enough, gameAtSea, type LiveEnd, liveGame, STREET, toSea, toStreet } from "./live-walk.ts";

const ENTER = 0x1C0D, ESC = 0x011B, UP = 0x4800, F4 = 0x3E00, W = 0x1177, X = 0x2D58, EIGHT = 0x4838;
const ATTACK = [F4, UP, UP, ENTER]; // Navigation > Battle
const AT_SEA = STREET + 12_000;
const PAUSE = 400; // between two keys
const WINDOW_OPENS = 800; // and in menus, which open slowly
const LATEST = AT_SEA + 120_000;
/** Items of the keyboard on the screen where the player gives a ship its name. */
const LETTERS = 66;
/** The table of the ships, where the player shares out the goods of the enemy. */
const TABLE_WIDTH = 304;

afterEach(() => {
    setGameListener(undefined);
    setGameListener(undefined, "game");
    setFocusChanged(undefined);
    setOption("more_shortcuts", false);
    setOption("quick_battles", false);
});

/** Somebody who waits in each of his turns, takes every ship and calls it X, leaves the goods, and says yes to everything else. */
class Fighter {
    public readonly player = new Player();
    public readonly game: LiveGame;
    public readonly live: LiveHost;
    public readonly events: GameEvent[] = [];
    public focus: Focus | undefined;
    /** Is told of each event when it happens. */
    public onEvent: ((event: GameEvent) => void) | undefined;
    #next = AT_SEA + PAUSE;
    readonly #first: number[];

    /**
     * `keys`: the first ones at sea. `fromTitle`: he loads the game in the title menu, as the page's test does (Load Game, the first slot, YES), with the first key at this moment; else
     * from the street.
     */
    public constructor(saves: Uint8Array, keys: readonly number[] = [], fromTitle?: number) {
        if (fromTitle === undefined) {
            toSea(toStreet(this.player), STREET + 1000);
        } else {
            [ENTER, ENTER, ENTER].forEach((key, i) => this.player.plan({ at: fromTitle + i * WINDOW_OPENS, input: { key } }));
            this.#next = fromTitle + 3 * WINDOW_OPENS;
        }
        this.player.plan({ at: 0, input: { option: "more_shortcuts", value: true } });
        this.#first = [...keys];
        ({ game: this.game, live: this.live } = liveGame(this.player, saves));
        setGameListener((event) => {
            this.events.push(event);
            this.onEvent?.(event);
        });
        setFocusChanged((focus) => {
            this.focus = focus;
        });
    }

    #key(): number[] {
        const first = this.#first.shift();
        if (first !== undefined) {
            return [first];
        }
        const { count, label, w } = this.focus ?? {};
        return label?.text === "Move" ? [W] : count === LETTERS ? [X, ENTER] : w === TABLE_WIDTH ? [ESC] : [ENTER];
    }

    /** Plays until `enough` is true, which is asked whenever the game waits, or `there`, which is asked at every place from which the game could go on. */
    public play(run: () => never, enough: () => boolean, there?: () => boolean): void {
        this.game.onResumable = there && (() => {
            if (there()) {
                throw new Enough();
            }
        });
        this.player.onPublish = () => {
            const { real } = this.player;
            assert.ok(real < LATEST, `it goes on forever: ${JSON.stringify([this.events.at(-1), this.focus])}`);
            if (enough()) {
                this.player.onPublish = undefined;
                throw new Enough();
            }
            if (real > this.#next) {
                this.#key().forEach((key, i) => this.player.plan({ at: real + 50 * i, input: { key } }));
                this.#next = real + PAUSE;
            }
        };
        assert.throws(run, Enough);
    }

    public told<K extends GameEvent["kind"]>(kind: K): Extract<GameEvent, { kind: K }>[] {
        return this.events.filter((event): event is Extract<GameEvent, { kind: K }> => event.kind === kind);
    }
}

/** The hero is at sea, and the time goes on. */
function sails(fighter: Fighter): void {
    const { player, game } = fighter;
    const steps: number[] = [];
    let first = true;
    player.plan({ at: player.real + 100, input: { key: EIGHT } });
    fighter.play(() => game.goBack(), () => {
        if (first || steps.at(-1) !== g.time_tick) {
            steps.push(g.time_tick);
            first = false;
        }
        return steps.length > 5;
    });
    assert.deepEqual([game.last!.from, g.exit_code, g.window_stack_top, g.hero_fleet.heading], ["sea", 0, 0, 0]);
}

const ships_of_hero = (): string[] => Array.from({ length: 10 }, (_, i) => g.hero_fleet.ships(i)).filter(is_ship).slice(1).map(({ ship }) => plainText(u16(ship_ptr(ship).name)));
const at_sea_again = (fighter: Fighter) => (): boolean => fighter.told("battleEnded").length > 0 && fighter.game.last?.from === "sea";

/** Nobody is left on the largest ship of these pirates, and that one is their flagship: so they are beaten after the first turn. The hero has two people who can command other ships. */
const beaten = (orders: number): Uint8Array => withMates(piratesHave(gameAtSea(orders), 0, [0, 90], [40, 50], [30, 60]), 0, 80, 81);

/** `in_view`: so many of the pirates' ships with a crew are near enough to be taken. */
for (const [who, orders, keys, in_view] of [["the player attacks", Order.lie_in_wait, ATTACK, 2], ["pirates attack him in their turn", Order.hunt, [], 1]] as const) {
    test(`${who}; he wins, takes over ${in_view} of their ships, and sails on`, () => {
        const fighter = new Fighter(beaten(orders), keys);
        const sails_at: string[] = []; // for the page's Speed at sea
        fighter.onEvent = ({ kind }) => {
            if (kind === "battleBegan" || kind === "battleEnded") {
                sails_at.push(`${kind} ${fighter.player.isSailing}`);
            }
        };
        fighter.play(() => fighter.game.start(), at_sea_again(fighter));
        assert.deepEqual([sails_at, fighter.player.sailed, fighter.player.isSailing], [["battleBegan false", "battleEnded false"], keys.length > 0 ? [true, "covered", false, true] : [true, false, true], true], "the game sails until the battle, or until he opens the menu, and after it");
        const [[began], [ended]] = [fighter.told("battleBegan"), fighter.told("battleEnded")];
        const admiral = keys.length > 0 ? began!.defender : began!.attacker;
        assert.deepEqual([began!.attacker, began!.defender, began!.helps_attacker, began!.helps_defender], keys.length > 0 ? [0, admiral, 0xFF, 0xFF] : [admiral, 0, 0xFF, 0xFF]);
        assert.deepEqual(began!.ships, keys.length > 0 ? [1, 3, 0, 0] : [3, 1, 0, 0]);
        assert.deepEqual([ended!.outcome, ended!.turns], [Outcome.victory, 1]);
        assert.deepEqual(fighter.told("shipCaptured").map(({ name, captain }) => [name, captain]), [["X", 80], ["X", 81]].slice(0, in_view));
        assert.deepEqual(fighter.told("commanderBeaten").map(({ commander, fleet }) => [commander, fleet]), [[admiral, PIRATES]]);
        assert.deepEqual([fighter.told("spoils").length, fighter.told("goodsTaken").length], [1, 1]);
        assert.deepEqual(ships_of_hero(), Array(in_view).fill("X"));
        assert.equal(fleet_ptr(PIRATES).flags & 1, 0);
        const told = fighter.player.sailed.length;
        sails(fighter);
        assert.deepEqual([fighter.player.sailed.slice(told), fighter.player.isSailing], [[false, true], true], "gone back to a moment at sea, the game says again that it sails");
    });
}

test("he loads the game in the title menu, as in the page's test: when he presses the keys decides where the pirates' ships lie, and he takes those in view, one for each mate; sometimes none", () => {
    const saves = beaten(Order.hunt), taken: number[] = [];
    for (let at = 1500; at < 2300; at += 37) { // each look at the keyboard draws a random number (picker.ts, poll)
        const fighter = new Fighter(saves, [], at);
        let in_view: number | undefined;
        fighter.onEvent = ({ kind }) => {
            in_view = kind === "battleEnded" ? beatenInView() : in_view;
        };
        fighter.play(() => fighter.game.start(), at_sea_again(fighter));
        const [ended] = fighter.told("battleEnded");
        taken.push(fighter.told("shipCaptured").length);
        assert.deepEqual([ended?.outcome, ended?.turns, taken.at(-1)], [Outcome.victory, 1, Math.min(in_view!, 2)], `the first key at ${at} ms`);
    }
    assert.deepEqual([...new Set(taken)].sort(), [0, 1, 2]);
});

test("with captains_without_jobs the mate without a job commands the first ship that the hero takes, the bookkeeper the second", () => {
    const fighter = new Fighter(withMates(piratesHave(gameAtSea(Order.lie_in_wait), 0, [0, 90], [40, 50], [30, 60]), 0, 80, 81, 82), ATTACK); // bookkeeper, chief navigator, navigator
    setOption("captains_without_jobs", true);
    try {
        fighter.play(() => fighter.game.start(), at_sea_again(fighter));
    } finally {
        setOption("captains_without_jobs", false);
    }
    assert.deepEqual(fighter.told("shipCaptured").map(({ captain }) => captain), [82, 80]);
});

/** In what two games differ. */
function differences(one: SavedGame, other: SavedGame): string[] {
    const flat = (game: SavedGame): readonly (readonly [string, unknown])[] => [
        ["reads", game.reads], ["inputs", game.inputs], ["from", game.snapshot.from], ...Object.entries(game.snapshot.parts), ["device", game.snapshot.device], ["sound", game.snapshot.sound],
    ];
    const others = flat(other);
    return flat(one).filter(([, value], i) => !isDeepStrictEqual(value, others[i]![1])).map(([name]) => name);
}

test("a game that is kept in a battle goes on there in another process: in the menu, while the pirates sail, and when it's over; whoever has attacked", () => {
    const saves = (orders: number): Uint8Array => withMates(piratesHave(gameAtSea(orders), 0, [2, 90], [1, 50], [1, 60]), 0, 80, 81);
    for (const [orders, keys] of [[Order.lie_in_wait, ATTACK], [Order.hunt, []]] as const) {
        const fighter = new Fighter(saves(orders), keys);
        const { game, live } = fighter;
        const moments: readonly (() => boolean)[] = [
            () => game.last?.from === "battle" && fighter.focus?.label?.text === "Move",
            () => fighter.focus === undefined && g.battle_cur_unit.slot.sailors === 1 && g.battle_outcome === 0,
            () => game.last?.from === "battle" && fighter.told("battleEnded").length > 0,
        ];
        const kept: SavedGame[] = [];
        fighter.play(() => game.start(), () => {
            if (moments[kept.length]?.()) {
                kept.push(structuredClone(game.save()!));
            }
            return false;
        }, at_sea_again(fighter));
        const last = structuredClone(game.save()!);
        assert.deepEqual(kept.map(({ snapshot }) => snapshot.from), ["battle", "battle", "battle"]);
        for (const from of kept) {
            const again = playOn<LiveEnd>("live", { ...from, inputs: live.log.filter(({ read }) => read > from.snapshot.device.reads), reads: last.reads }, last.reads);
            assert.deepEqual(differences(again.last!, last), []);
        }
    }
});

test("going back in a battle leads to the menu of the flagship's last turn", () => {
    const fighter = new Fighter(piratesHave(gameAtSea(Order.hunt), 0, [20, 90], [20, 50]));
    const { game } = fighter;
    fighter.play(() => game.start(), () => fighter.told("boarded").length > 0);
    const [turn, sailors] = [g.time_tick, g.hero_fleet.ships(0).sailors];
    fighter.focus = undefined;
    fighter.play(() => game.goBack(), () => fighter.focus !== undefined);
    assert.deepEqual([game.last!.from, g.battle_outcome, fighter.focus!.label!.text], ["battle", Outcome.none, "Move"]);
    assert.ok(g.time_tick <= turn && g.hero_fleet.ships(0).sailors > sailors, "nobody has boarded his ship yet");
});

/** They have enough courage to attack, but he survives that. */
const hunters = (): Uint8Array => withSailors(piratesHave(gameAtSea(Order.hunt), 0, [50, 90], [50, 50]), 0, 90);

/** A battle with quick_battles until the hero's ship has been hit. `chosen`: the speed that the player has chosen himself. `to_menu`: then on to his next turn. */
function quickBattle(chosen: number, saves = hunters(), to_menu = false): { fighter: Fighter; speeds: { hurries: boolean; speed: number }[]; hurried_when_hit: boolean[] } {
    const fighter = new Fighter(saves);
    const { player, live } = fighter;
    player.plan({ at: 0, input: { option: "quick_battles", value: true } }, { at: AT_SEA, speed: chosen });
    const speeds: { hurries: boolean; speed: number }[] = [], hurried_when_hit: boolean[] = [];
    let before = { real: 0, now: 0, least: 0 }, hit: number | undefined;
    setGameListener((event) => {
        fighter.events.push(event);
        if ((event.kind === "boarded" || event.kind === "volleyFired") && event.target.whose === "hero") {
            hurried_when_hit.push(least_speed > 0);
            hit ??= player.real;
        }
    });
    fighter.play(() => fighter.game.start(), () => {
        const { real } = player, { now } = live;
        if (least_speed === before.least && real > before.real + 1 && player.speed === chosen && fighter.told("battleBegan").length > 0) {
            speeds.push({ hurries: least_speed > 0, speed: (now - before.now) / CLOCKS_PER_SECOND * 1000 / (real - before.real) });
        }
        before = { real, now, least: least_speed };
        return hit !== undefined && (to_menu ? fighter.focus?.label?.text === "Move" : real > hit + 300);
    });
    return { fighter, speeds, hurried_when_hit };
}

test("quick_battles: the computer's turns run at 4 times the speed, or at the player's own if that is higher, and what happens to the flagship at his own", () => {
    for (const [chosen, hurried] of [[1, 4], [2, 4], [8, 8]] as const) {
        const { speeds, hurried_when_hit } = quickBattle(chosen);
        assert.ok(hurried_when_hit.every((hurries) => !hurries));
        for (const [hurries, wanted] of [[true, hurried], [false, chosen]] as const) {
            const all = speeds.filter((each) => each.hurries === hurries).map(({ speed }) => speed).sort((a, b) => a - b);
            assert.ok(all.length > 3 && Math.abs(all[all.length >> 1]! - wanted) < wanted / 20, `${chosen}: ${all.length} times ${all[all.length >> 1]} in place of ${wanted}`);
        }
        assert.equal(least_speed, 0);
    }
});

test("quick_battles changes no results: the same inputs without it lead to the same game", () => {
    const saves = hunters();
    const { game, live } = quickBattle(1, saves, true).fighter;
    const { reads } = game.last!.device;
    const play = (inputs: typeof live.log): SavedGame => playOn<LiveEnd>("live", { inputs, reads }, reads, saves).last!; // each in a process of its own, where nothing was before
    const quick = play(live.log), without = play(live.log.filter(({ input }) => !("option" in input && input.option === "quick_battles")));
    assert.deepEqual([quick.snapshot.from, quick.reads, differences(without, { ...quick, inputs: without.inputs })], ["battle", reads, ["device"]]);
    const { options, ...same } = quick.snapshot.device;
    assert.deepEqual(without.snapshot.device, { ...same, options: options.filter((id) => id !== "quick_battles") });
    assert.ok(options.includes("quick_battles"));
});

/** Plays with this saved game until the battle is lost, as the Worker does: what the page gets for going back. */
function loses(saves: Uint8Array, ...keys: readonly number[]): { fighter: Fighter; game: SavedGame; place: Place; steps: number } {
    const fighter = new Fighter(saves, keys);
    let before: { game: SavedGame; place: Place } | undefined, is_lost = false, began_at = 0;
    const battles = new BeforeBattle(fighter.game, {
        began: (game, place) => {
            before = structuredClone({ game, place });
            began_at = steps_now();
        },
        lost: () => {
            is_lost = true;
            assert.deepEqual([fighter.told("battleEnded").length, fighter.told("gameOver").map(({ reason }) => reason)], [1, [Ending.defeated]], "the original has said it");
        },
        over: () => assert.fail("it is lost"),
    });
    fighter.play(() => fighter.game.start(), () => is_lost, () => {
        battles.look();
        return false;
    });
    assert.equal(fighter.game.save(), undefined, "the game that is over isn't kept any more");
    return { fighter, ...before!, steps: began_at };
}

const steps_now = (): number => g.date.day * 72 + g.time_tick;
const tiles_away = (): number => Math.max(Math.abs(fleet_ptr(PIRATES).x - g.hero_fleet.x), Math.abs(fleet_ptr(PIRATES).y - g.hero_fleet.y));
const strong = (orders: number): Uint8Array => piratesHave(gameAtSea(orders), 0, [90, 90], [90, 90]);

/** Goes on from before the battle, and presses these keys at once. How many steps of the time later does a battle begin? Undefined: none does within a day and a half. */
function goesOn(from: SavedGame, ...keys: readonly number[]): { tiles: number; steps: number; battle: number | undefined } {
    const player = new Player().plan(...keys.map((key) => ({ at: 0, input: { key } })));
    const { game } = liveGame(player);
    let begin: { tiles: number; steps: number } | undefined, battle: number | undefined;
    setGameListener((event) => {
        if (event.kind === "battleBegan") {
            battle = steps_now();
        }
    });
    player.onPublish = () => {
        begin ??= { tiles: tiles_away(), steps: steps_now() };
        if (battle !== undefined || steps_now() > begin.steps + 108) {
            player.onPublish = undefined;
            throw new Enough();
        }
    };
    assert.throws(() => game.continue(from), Enough);
    return { ...begin!, battle };
}

test("End Game: at the title menu there is no game left to go on with, and the page is told so, once; at the start it isn't", () => {
    const player = toStreet(new Player()), [ENTER, UP, F4] = [0x1C0D, 0x4800, 0x3E00];
    [F4, UP, ENTER, UP, ENTER, ENTER].forEach((key, i) => player.plan({ at: STREET + 500 + 800 * i, input: { key } })); // Navigation > Options > End Game, YES
    const { game } = liveGame(player);
    let over = 0, was_kept = false;
    const battles = new BeforeBattle(game, { began: () => assert.fail("no battle"), lost: () => assert.fail("not lost"), over: () => over++ });
    game.onResumable = () => {
        battles.look();
        was_kept ||= game.save() !== undefined;
    };
    player.onPublish = () => {
        assert.ok(player.real > STREET || over === 0, "before any game");
        if (player.real > STREET + 10_000) {
            throw new Enough();
        }
    };
    assert.throws(() => game.start(), Enough);
    assert.deepEqual([was_kept, over, game.save()], [true, 1, undefined]);
});

test("after a lost battle with somebody who has hunted him, the player can go back to when that one was still at the edge of the picture, and sail away", () => {
    const { game, place, steps } = loses(piratesAway(strong(Order.hunt), 0, 14));
    assert.deepEqual([game.snapshot.from, place.port, place.hero], ["sea", undefined, "Joao Franco"]);
    const waits = goesOn(game);
    assert.ok(waits.tiles >= 10 && waits.tiles <= 12, `${waits.tiles} tiles away`);
    assert.ok(steps - waits.steps > 24, `${steps - waits.steps} steps before`);
    assert.ok(waits.battle !== undefined, "if he waits, they attack again");
    assert.equal(goesOn(game, EIGHT).battle, undefined);
});

test("after a lost battle that he has begun himself, the player is in front of the menu again", () => {
    const { game, steps } = loses(strong(Order.lie_in_wait), ...ATTACK);
    const waits = goesOn(game);
    assert.ok(waits.tiles === 0 && steps - waits.steps <= 8, `${waits.tiles} tiles away, ${steps - waits.steps} steps before`);
    assert.equal(waits.battle, undefined, "no key is left that would attack again");
});

test("who is attacked in the first step after Load Game goes back to that moment", () => {
    const { game, steps } = loses(strong(Order.hunt));
    const waits = goesOn(game);
    assert.deepEqual([game.snapshot.from, waits.steps <= steps], ["sea", true]);
});
