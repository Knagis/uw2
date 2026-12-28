// A game played by a script of the trading bot's hands, for tests of options that add something to a building: from the bot's saved game, Ali in the street of Istanbul in May 1522.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { type How, play, savesNow, type Script } from "../scripts/bot/game.ts";
import { Hands } from "../scripts/bot/hands.ts";
import { handle_interrupts } from "../scripts/bot/interrupts.ts";
import { START } from "../scripts/bot/make_start.ts";
import { g } from "../src/game/gen/globals.ts";
import type { PortId } from "../src/game/gen/ids.ts";
import { LOG_SIZE, PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { ds, ram } from "../src/game/machine/mem.ts";
import { setTextShown, textShown } from "../src/game/machine/text_trace.ts";
import { port_economy_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";

let switched_on: readonly OptionId[] = [];
/** For afterEach: everything is off again. */
export function options_off(): void {
    for (const id of switched_on) {
        setOption(id, false);
    }
    switched_on = [];
}

/** What the hero answers to the questions with YES and NO that come while he goes in or out of a building: to the first one, the next one, and so on; the last answer stays. */
let answers: boolean[] = [false];
export function agree(...all: readonly boolean[]): void {
    answers = [...all];
}
function* answer_between(h: Hands): Script {
    if (h.sees_yes_no && (answers.length > 1 ? answers.shift() : answers[0])) {
        yield* h.say(true);
    } else {
        yield* handle_interrupts(h);
    }
}

export interface Start extends How {
    /** KOUKAI2.DAT and the slot to load, 0 = the first. Without it the bot's own. */
    readonly file?: Uint8Array;
    readonly slot?: number;
}
export const start_file = (): Uint8Array => new Uint8Array(readFileSync(START));

/** Plays from a saved game with these options until the script is over. Returns KOUKAI2.DAT as it is then. */
export function game(options: readonly OptionId[], script: (h: Hands) => Script, { file = start_file(), slot = 0, ...how }: Start = {}): Uint8Array {
    options_off();
    switched_on = options;
    agree(false);
    for (const id of options) {
        setOption(id, true);
    }
    const h = new Hands(answer_between);
    let is_done = false;
    play(file, (function* (): Script {
        yield* h.load(slot);
        yield* script(h);
        is_done = true;
    })(), how);
    assert.ok(is_done);
    return savesNow().slice();
}

export const text_at = (address: number): string => {
    let text = "";
    for (let at = address; ds.rd8(at) !== 0; at++) {
        text += String.fromCharCode(ds.rd8(at));
    }
    return text;
};
export const port_name = (port: PortId): string => text_at(port_ptr(port).name);
export const goods_name = (goods: number): string => text_at(g.goods_names(goods));
export function port_called(name: string): PortId {
    const port = Array.from({ length: PORT_SUPPLY_FIRST }, (_, id) => id).find((id) => port_name(id) === name);
    assert.ok(port !== undefined, name);
    return port;
}
export function goods_called(name: string): number {
    const goods = Array.from({ length: 46 }, (_, id) => id).find((id) => goods_name(id) === name);
    assert.ok(goods !== undefined, name);
    return goods;
}

/** The hero is in this port now, still in the street of the town that is loaded: its streets and doors stay those of Istanbul. */
export function move_to(port: PortId): void {
    g.cur_port = port as typeof g.cur_port;
    g.cur_port_economy = port_economy_ptr(port);
}

/** The journal's entries, the oldest first: kind and four values. */
export function journal_entries(): number[][] {
    const seg = mem_get_seg(g.log_buffer_handle), entries: number[][] = [];
    for (let at = 0; at < LOG_SIZE && ram.rd16(seg, at) !== 0xFFFF; at += 16) {
        entries.push([1, 2, 3, 4, 5].map((word) => ram.rd16(seg, at + 2 * word)));
    }
    return entries;
}

/** Everything that is said from now on, until the next look at it. */
export function listen(): () => string {
    let heard: string[] = [];
    const before = textShown;
    setTextShown((shown) => {
        heard.push(shown.text);
        before?.(shown);
    });
    return () => {
        const all = heard.join(" ").replace(/\s+/g, " ").trim();
        heard = [];
        return all;
    };
}
