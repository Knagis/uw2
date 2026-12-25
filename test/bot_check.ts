// The bot's actions (scripts/bot) against the same things done by a player who types keys: the game's state must be the same afterwards. The bot plays on a PC on which time costs nothing; the player
// sits at the live game, with its clock, its sound driver and its pictures, and types what the test says, whatever the game shows. So nothing of the bot is in the second game.
import assert from "node:assert/strict";
import { G, g } from "../src/game/gen/globals.ts";
import { ID_NONE, STATE_BASE, STATE_SIZE } from "../src/game/gen/limits.ts";
import { host } from "../src/game/machine/host.ts";
import { ds, ram, RAM_SIZE } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { main } from "../src/game/main_exe/core/main.ts";
import { setResumable } from "../src/game/main_exe/core/resume.ts";
import { loadMainResources } from "../src/game/main_exe/load.ts";
import { SAVE_FILE } from "../src/game/shared/save_file.ts";
import type { u16, u32 } from "../src/game/x86/int.ts";
import { handle_interrupts } from "../scripts/bot/interrupts.ts";
import type { EachStep } from "../scripts/bot/device.ts";
import { type How, play, savesNow, type Script } from "../scripts/bot/game.ts";
import { Hands, save } from "../scripts/bot/hands.ts";
import { stand_before } from "../scripts/bot/street.ts";
import { attachGameFiles, gameFile } from "./dos-state.ts";
import { Player, start } from "./live-player.ts";

/** Where something is done. */
export interface Scene {
    readonly saves: Uint8Array;
    /** Changes the game when the hero is in the street for the first time. */
    readonly setup?: () => void;
    /** He stands before the door of this building. */
    readonly building?: number;
    readonly options?: readonly OptionId[];
    /** Called at each step of the time at sea. */
    readonly at_sea?: () => void;
}

/** What is compared: all that the game saves, and what the checks want to see of the rest. */
export interface State {
    readonly saved: Uint8Array;
    readonly rand: number;
    readonly gold: number;
    readonly port: number;
    readonly tick: number;
    readonly day: number;
}
const state_now = (): State => ({ saved: ds.readCopy(STATE_BASE, STATE_SIZE), rand: g.rand_state, gold: g.gold, port: g.cur_port, tick: g.time_tick, day: g.date.day });

/** Random numbers begin with this. */
export const SEED = 12345;
/**
 * The hero stands before the door, everybody else is far away, and the random numbers begin anew: so what depends on them until the first menu, e.g. how long the visit takes, is the same for both. Until
 * he has gone in.
 */
function before_the_door({ building }: Scene): void {
    for (let i = 0; i < 8; i++) {
        Object.assign(g.town_actors(i as u16), { x: 0xFF, y: 0xFF });
    }
    g.town_talk_counter = 0;
    g.rand_state = SEED as u32;
    if (building !== undefined) {
        stand_before(building);
    }
}

class Enough extends Error {}

/** The game sets its countdown to a tick at sea, right after the player's turn: before the other fleets and the hero sail. */
const SET_TIMER = 0xF101, A_STEP = 1;
/** The blinking arrow below a text sets it to this. */
const BLINK = 24;
/**
 * The looks at the keyboard in the menus take random numbers, and a player takes more than the bot. So they begin anew with the first step at sea, and after each turn of the player at sea in which a menu was open; from
 * then on they must be the same in both games.
 */
class SameRandomNumbers {
    #at_sea = false;
    #menu = false;

    public step(from: "town" | "sea" | "battle" | "menu"): void {
        if (from === "sea" && !this.#at_sea) {
            this.#at_sea = true;
            g.rand_state = SEED as u32;
        }
        this.#menu ||= from === "menu" && this.#at_sea;
    }
    /** `run`, with an ear on the countdown. `text`: called when the game waits until somebody has read a text, again and again. */
    public during(run: () => void, text?: () => void): void {
        const device = host as unknown as { sound?: (ax: u16, bx?: u16, dx?: u16, ds?: u16) => u16 };
        const ask = host.sound;
        device.sound = (ax, bx, dx, ds) => {
            if (ax === SET_TIMER && bx === BLINK) {
                text?.();
            }
            if (ax === SET_TIMER && bx === A_STEP && this.#menu) {
                this.#menu = false;
                g.rand_state = SEED as u32;
            }
            return ask.call(host, ax, bx, dx, ds);
        };
        try {
            run();
        } finally {
            delete device.sound; // the one of its class again
        }
    }
}

/** What both games do at each step. `begin`: the hero is in the street for the first time. `look`: something else to do each time. */
function steps(scene: Scene, same: SameRandomNumbers, begin: () => void, look: () => void): EachStep {
    let begun = false, tick = 0;
    return (from) => {
        same.step(from);
        if (from === "menu") {
            if (begun) {
                look();
            }
            return;
        }
        if (!begun) {
            begun = true;
            scene.setup?.();
            tick = g.time_tick;
            begin();
        }
        if (from === "town" && g.time_tick === tick) {
            before_the_door(scene);
        } else if (from === "sea") {
            scene.at_sea?.();
        }
        look();
    };
}

/** Runs the game with these options until somebody has had enough. */
function until_enough(options: readonly OptionId[], same: SameRandomNumbers, run: () => void, text?: () => void): void {
    options.forEach((id) => setOption(id, true));
    try {
        same.during(run, text);
    } catch (error) {
        if (!(error instanceof Enough)) {
            throw error;
        }
    } finally {
        setResumable(undefined);
        setFocusChanged(undefined);
        options.forEach((id) => setOption(id, false));
    }
}

/**
 * The bot does this, from the street on. Returns the state at the end of `script`; with `until`, as soon as that is true, which is asked at each step in the street and at sea and whenever the cursor of a menu is
 * drawn.
 */
export function by_bot(scene: Scene, script: (h: Hands) => Script, until?: () => boolean, how: How = {}): State {
    const h = new Hands(handle_interrupts), same = new SameRandomNumbers();
    let state: State | undefined;
    const look = (): void => {
        if (until?.()) {
            state = state_now();
            throw new Enough();
        }
    };
    until_enough(scene.options ?? [], same, () => play(scene.saves, (function* (): Script {
        yield* h.load();
        yield* script(h);
        state = until ? undefined : state_now();
    })(), { ...how, each_step: steps(scene, same, () => {}, look) }));
    assert.ok(state, "the game or the script was over too early");
    return state;
}

/** KOUKAI2.DAT with a game in the first slot that the bot has saved after this script, in a port. `change`: afterwards. */
export function saved_after(saves: Uint8Array, script: (h: Hands) => Script, change?: () => void): Uint8Array {
    const h = new Hands(handle_interrupts);
    play(saves, (function* (): Script {
        yield* h.load();
        yield* script(h);
        yield* h.leave();
        change?.();
        yield* save(h);
    })());
    return savesNow().slice();
}

const NAMES: Readonly<Record<string, u16>> = {
    up: 0x4800, down: 0x5000, left: 0x4B00, right: 0x4D00, enter: 0x1C0D, esc: 0x011B, f1: 0x3B00, f2: 0x3C00, f3: 0x3D00, f4: 0x3E00,
    0: 0x0B30, 1: 0x0231, 2: 0x0332, 3: 0x0433, 4: 0x0534, 5: 0x0635, 6: 0x0736, 7: 0x0837, 8: 0x0938, 9: 0x0A39,
};
/** "down*2 enter 1 5" as keys; other words are typed letter by letter. "wait": nothing for a while. */
function keys_of(text: string): number[] {
    return text.split(/\s+/).filter((word) => word !== "").flatMap((word) => {
        const [name, times] = word.split("*") as [string, string?];
        const keys = name === "wait" ? [0] : name in NAMES ? [NAMES[name]!] : [...name].map((c) => c.charCodeAt(0));
        return Array<number[]>(Number(times ?? 1)).fill(keys).flat();
    });
}

/** Between two keys, in milliseconds: the windows open slowly, and what is typed meanwhile is lost. */
const APART = 900;

/** What a player types, and when. */
export interface Typing {
    /** In the street; Up as the first key takes him through the door. */
    readonly keys: string;
    /** As soon as he is at sea. From then on he also presses Enter whenever a text waits for it, e.g. when the lookouts have seen something. */
    readonly at_sea?: string;
    /** When the cursor of a menu comes to an item with this name: once for each. */
    readonly answers?: Readonly<Record<string, string>>;
    /** See by_bot. Without it the state is taken two seconds after the last key. */
    readonly until?: () => boolean;
}
const SHOW_TEXTS = process.env.UW2_SHOW_TEXTS !== undefined;

/** A player types this at the live game. */
export function by_keys(scene: Scene, typing: Typing | string): State {
    const { keys, at_sea, until, answers = {} }: Typing = typeof typing === "string" ? { keys: typing } : typing;
    ram.attach(new ArrayBuffer(RAM_SIZE));
    attachGameFiles([[SAVE_FILE, scene.saves]]);
    loadMainResources(gameFile("MAIN.EXE"));
    const player = new Player();
    start(player);
    /** Returns when the last key is pressed. `wait`: in milliseconds before the first one. */
    const type = (text: string, wait: number): number => {
        const all = keys_of(text);
        all.forEach((key, i) => key !== 0 && player.plan({ at: player.real + wait + APART * i, input: { key: key as u16 } }));
        return player.real + wait + APART * all.length;
    };
    type("enter enter enter", 3000); // Load Game, the first one, YES
    let end = Infinity, at_port = true;
    const look = (): void => {
        if (at_sea !== undefined && at_port && g.cur_port === ID_NONE) {
            at_port = false;
            end = type(at_sea, 0) + 2000;
        }
        if (until ? until() : player.real > end) {
            throw new Enough();
        }
    };
    const same = new SameRandomNumbers();
    const step = steps(scene, same, () => {
        end = type(keys, APART) + 2000;
    }, look);
    player.onPublish = () => {
        if (!until && player.real > end) {
            throw new Enough();
        }
        assert.ok(player.real < end + 500_000, "it takes too long");
    };
    if (SHOW_TEXTS) {
        setTextShown(({ text }) => /[a-z]/.test(text) && console.log(Math.round(player.real / 100) / 10, JSON.stringify(text)));
    }
    const answered = new Set<string>();
    let reads_until = 0;
    until_enough(scene.options ?? [], same, () => {
        setFocusChanged((focus) => {
            const label = focus?.label?.text;
            if (label !== undefined && label in answers && !answered.has(label)) {
                answered.add(label);
                type(answers[label]!, APART);
            }
            if (focus) {
                step("menu");
            }
        });
        setResumable(step);
        main();
    }, () => {
        if (!at_port && player.real > reads_until) {
            reads_until = type("enter", APART);
        }
    });
    setTextShown(undefined);
    return state_now();
}

/** Names of the state's parts, by their addresses. */
const PLACES = Object.entries(G).filter(([, at]) => typeof at === "number" && at >= STATE_BASE && at < STATE_BASE + STATE_SIZE).sort((a, b) => (a[1] as number) - (b[1] as number)) as [string, number][];
const place_of = (at: number): string => {
    const [name, base] = PLACES.findLast(([, from]) => from <= at) ?? ["?", STATE_BASE];
    return `${name}+${at - base}`;
};

/** What differs because one of them walks, looks and waits longer; it means nothing for the hero's affairs. */
const OF_THE_SCREEN = new Set(["town_view_x", "town_view_y", "town_player_x", "town_player_y", "town_actors", "town_talk_counter", "list_windows"]);

/** The places in the saved state where the two differ, e.g. "gold+0: 12 / 14". */
export function differences(bot: State, player: State): string[] {
    const found: string[] = [];
    bot.saved.forEach((value, i) => {
        const other = player.saved[i]!, name = place_of(STATE_BASE + i);
        if (value !== other && !OF_THE_SCREEN.has(name.split("+")[0]!)) {
            found.push(`${name}: ${value} / ${other}`);
        }
    });
    return found;
}

/** Both have done the same: all that the game saves is equal, and so are gold, port and time. `except`: parts of the state that random numbers decide after the first menu, whose looks at the keyboard take some. */
export function assert_same(bot: State, player: State, except: readonly string[] = []): void {
    assert.deepEqual(differences(bot, player).filter((one) => !except.includes(one.split("+")[0]!)), []);
    assert.deepEqual([bot.gold, bot.port, bot.day, bot.tick], [player.gold, player.port, player.day, player.tick]);
}
