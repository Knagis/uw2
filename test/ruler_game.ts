// What the tests of a ruler's missions have in common: the hero before his ruler, or anywhere in a story, without the bot's hands; what he is asked, and what he answers.
import assert from "node:assert/strict";
import { type Answer, FastDevice, type Question } from "../scripts/bot/device.ts";
import { G, g } from "../src/game/gen/globals.ts";
import type { HeroId } from "../src/game/gen/ids.ts";
import { DISCOVERIES, ID_NONE, MATES_MOST } from "../src/game/gen/limits.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { discovery_ptr, fame_ptr, nation_ptr } from "../src/game/main_exe/core/tables.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { recent_jobs } from "../src/game/main_exe/port/recent_jobs.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";

export const JOAO = 0;
export const YES = true, NO = false;
const ITEMS_CARRIED = 20;

/** The game with this hero, without mates, and his story at this place. */
export function play_as(hero: HeroId, section = 1, subsection = 0): void {
    startGame();
    recent_jobs.forget();
    g.options = (g.options & ~1) as u8; // no animations
    g.hero_id = hero;
    game_set_hero_record_ptrs();
    snr_open_files();
    ds.wr8(G.str_event_dat + 7, 0x31 + hero as u8); // as game_init_runtime_state
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, ID_NONE);
    }
    g.time_tick = 24 as u8;
    g.snr_hero.section = section as u8;
    g.snr_hero.subsection = subsection as u8;
}
export function has_fame([trade, piracy, adventure]: readonly number[]): void {
    Object.assign(fame_ptr(g.hero_id), { trade, piracy, adventure });
}
export function fame(): number[] {
    const { trade, piracy, adventure } = fame_ptr(g.hero_id);
    return [trade, piracy, adventure];
}

export interface Asked {
    /** Everything that has been said since the question before. */
    readonly words: string;
    /** 0: the cursor begins at YES. */
    readonly begins_at: number;
    /** How much is open on the screen; and where the last words stand. */
    readonly windows: number;
    readonly y: number;
}
/** Runs a scene in which these answers are given, no more and no fewer, or this one to every question; from a list the first one is chosen. Returns the questions, and what is said after the last one. */
export function scene(answers: readonly boolean[] | boolean, run: () => void): { readonly questions: Asked[]; readonly last_words: string } {
    const questions: Asked[] = [], left = typeof answers === "boolean" ? undefined : [...answers];
    let words = "", last_y = 0;
    setTextShown(({ text, y }) => {
        words += ` ${text}`;
        last_y = y;
    });
    const said = (): string => {
        const all = words.replace(/\s+/g, " ").trim();
        words = "";
        return all;
    };
    const device = new FastDevice((question: Question): Answer => {
        assert.ok(question.kind === "menu", `${question.kind}: ${words}`);
        if (question.list !== undefined) {
            return { item: 0 };
        }
        assert.ok(question.yes_no, words);
        questions.push({ words: said(), begins_at: question.focus.item, windows: g.window_stack_top, y: last_y });
        const answer = left ? left.shift() : answers === true;
        assert.ok(answer !== undefined, `one question more: ${questions.at(-1)!.words}`);
        return { item: answer ? 0 : 1 };
    });
    host.attach(device);
    run();
    device.detach();
    assert.deepEqual(left ?? [], [], "questions that nobody has asked");
    return { questions, last_words: said() };
}

/** Parts of a mission: the ruler offers it; the hero comes back. */
export const OFFER = 1, GOES_ON = 2;
export const MISSIONS = [Job.royal_trade, Job.royal_letter, Job.treaty, Job.allied_ports, Job.discoveries, Job.treasure, Job.fleet] as const;
export const has_mission = (): boolean => g.snr_shared.section !== 0;

/** The hero stands before his ruler, who offers him this mission, or whom he has nothing to show for it. */
export function before_ruler(kind: number, part: number, hero: HeroId = JOAO): void {
    play_as(hero);
    const { capital_port } = nation_ptr((g.hero.nation_flags & 7) as never);
    g.hero_fleet.home_port = g.cur_port = capital_port;
    g.snr_shared.section = kind as u8;
    g.snr_shared.subsection = part as u8;
    job.set({ kind: kind as u16, subject: (kind === Job.treasure ? 90 : 3) as u16, amount: 99 as u16, target: 1 as u16 });
    for (let id = 0; id < DISCOVERIES.count; id++) {
        discovery_ptr(id as never).flags = 0x80 as u8; // nothing to show
    }
    discovery_ptr(50).item = 90 as u8; // a treasure that is still there
    for (let i = 0; i < ITEMS_CARRIED; i++) {
        g.set_inventory(i as u16, 0xFF as u8);
    }
}
