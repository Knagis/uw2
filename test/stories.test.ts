// The stories: who says what and where the words come from, what listeners hear, the option for the original's bug, and a scene that is interrupted.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { ID_NONE, MATES_MOST } from "../src/game/gen/limits.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { gfxContext } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import type { Speaker } from "../src/game/machine/speakers.ts";
import { setTextShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { person_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { snr_gold_sub } from "../src/game/main_exe/story/effects.ts";
import { snr_panel_close_top, snr_panel_draw_portrait, snr_panel_open, snr_panels_close_all } from "../src/game/main_exe/story/panels.ts";
import { snr_load_mes_expanded } from "../src/game/main_exe/story/texts.ts";
import { snr_dispatch_protagonist, snr_dispatch_shared } from "../src/game/main_exe/story/stories.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const [ENTER, RIGHT] = [0x1C0D, 0x4D00] as const;
const YES = ENTER, NO = [RIGHT, ENTER];
const JOAO = 0, ERNST = 3, LISBON = 0, AMSTERDAM = 33;
const ROCCO = 69, ENRICO = 70;

let events: object[] = [];

function play_as(hero: number): void {
    g.hero_id = hero;
    game_set_hero_record_ptrs();
    snr_open_files();
}

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    play_as(JOAO);
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, ID_NONE);
    }
    g.cur_port = LISBON;
    g.time_tick = 24;
    events = [];
    setGameListener(({ time: _, ...event }: GameEvent) => events.push(event));
});
afterEach(() => {
    setOption("snr_e9_flag_clear", false);
    setOption("snr_e7_negative_gold", false);
    setGameListener(undefined);
    setTextShown(undefined);
    setFocusChanged(undefined);
});

/** Everything that is said while `run` runs and the player presses these keys, and by whom. */
function heard(keys: readonly number[], run: () => void): (TextShown & { readonly speaker: Speaker | undefined })[] {
    const all: ReturnType<typeof heard> = [];
    setTextShown((shown) => all.push({ ...shown, speaker: gfxContext.current?.speaker }));
    host.attach(new Player(keys));
    run();
    setTextShown(undefined);
    return all;
}
const enter = (times: number): number[] => Array<number>(times).fill(ENTER);
const set_flags = (...flags: number[]): void => flags.forEach((flag) => {
    g.set_snr_hero_flags(flag >> 3, g.snr_hero_flags(flag >> 3) | 1 << (flag & 7));
});
const is_set = (flag: number): boolean => (g.snr_hero_flags(flag >> 3) & 1 << (flag & 7)) !== 0;

test("who says what, and where it is written", () => {
    const all = heard(enter(60), () => assert.equal(snr_dispatch_protagonist(LISBON, Building.residence), 0));
    const [first] = all.filter(({ text }) => text.startsWith("Father"));
    assert.deepEqual([first!.speaker, first!.source], [{ who: "hero", person: JOAO }, { kind: "story", script: 1, entry: 22 }]);
    const duke = all.find(({ text }) => text.startsWith("|Duke Franco|"))!;
    assert.deepEqual(duke.speaker, { who: "named", face: 18, name: undefined }, "he isn't in the table of persons");
    assert.deepEqual(duke.source, { kind: "story", script: 1, entry: 23 });
    assert.deepEqual(duke.args, [
        { text: "Franco", source: { kind: "name", of: "person", id: JOAO, field: "family_name" } },
        { text: "Joao", source: { kind: "name", of: "person", id: JOAO, field: "given_name" } },
    ]);
    assert.deepEqual(events, [{ kind: "mateJoined", mate: ROCCO }]);
    const rocco = new Set(all.flatMap(({ speaker }) => speaker && "person" in speaker && speaker.person === ROCCO ? [speaker.who] : []));
    assert.deepEqual([...rocco], ["person"], "he speaks before he belongs to the crew");
    assert.ok(is_set(0));
});

test("two people talk; who is in which panel", () => {
    const now = (): Speaker | undefined => gfxContext.current?.speaker;
    const rocco: Speaker = { who: "person", person: ROCCO }, joao: Speaker = { who: "hero", person: JOAO };
    snr_panel_open(0);
    assert.deepEqual(now(), { who: "vendor" });
    snr_panel_open(1);
    assert.equal(now(), undefined, "an empty panel");
    snr_panel_draw_portrait(person_ptr(ROCCO).portrait);
    assert.deepEqual(now(), rocco);
    snr_panel_close_top();
    assert.deepEqual(now(), { who: "vendor" });
    snr_panels_close_all();
    assert.equal(now(), undefined);

    snr_panel_open(1);
    snr_panel_draw_portrait(person_ptr(ROCCO).portrait);
    snr_panel_open(2);
    snr_panel_draw_portrait(g.hero.portrait);
    assert.deepEqual(now(), joao);
    snr_panel_open(1);
    assert.deepEqual(now(), rocco, "his portrait is still there");
    snr_panels_close_all();
});

test("numbers and other texts in a text", () => {
    g.snr_mes_handle = g.snr_shared_mes_fd;
    g.snr_vars_ptr = G.snr_shared_vars as typeof g.snr_vars_ptr;
    g.set_snr_shared_vars(12, 5);
    const filled_in = (entry: number): string => {
        snr_load_mes_expanded(entry);
        return String.fromCharCode(...ds.readCopy(G.snr_text_buf, 200)).split("\0")[0]!;
    };
    assert.match(filled_in(107), /You've only got 5 days/);
    g.set_snr_shared_vars(33, person_ptr(ROCCO).given_name as never);
    g.set_snr_shared_vars(34, person_ptr(ROCCO).family_name as never);
    assert.match(filled_in(111), /His name is Rocco Alemkel/);
});

test("a ship, a mate, and the story goes on", () => {
    play_as(ERNST);
    g.cur_port = AMSTERDAM;
    const before = g.snr_hero.subsection;
    let scenes = 0;
    while (g.snr_hero.section === 0 && g.snr_hero.subsection === before && scenes++ < 12) {
        for (const building of [Building.residence, Building.harbor, Building.shipyard, Building.pub, Building.palace]) {
            heard(enter(200), () => void snr_dispatch_protagonist(AMSTERDAM, building));
        }
    }
    const kinds = events.map((event) => (event as GameEvent).kind);
    assert.ok(kinds.includes("shipDelivered") || kinds.includes("mateJoined"), `${kinds.join()}`);
});

test("option: a negative amount of gold", () => {
    g.snr_vars_ptr = G.snr_shared_vars as typeof g.snr_vars_ptr;
    const left = (gold: number, amount: number): number => {
        g.gold = gold as typeof g.gold;
        g.set_snr_shared_vars(1, (amount & 0xFFFF) as never);
        snr_gold_sub(1);
        return g.gold;
    };
    const cases = [[500, 200], [500, 500], [500, 501], [500, -20], [0, -20]] as const;
    assert.deepEqual(cases.map(([gold, amount]) => left(gold, amount)), [300, 0, 0, 0, 0]);
    setOption("snr_e7_negative_gold", true);
    assert.deepEqual(cases.map(([gold, amount]) => left(gold, amount)), [300, 0, 0, 520, 20]);
});

test("a job ends", () => {
    g.snr_shared.section = 2;
    g.snr_shared.subsection = 1;
    g.set_snr_shared_vars(6, 2);
    g.set_snr_shared_vars(16, LISBON);
    g.set_snr_shared_vars(24, 0); // the time is over
    g.set_snr_shared_vars(18, 20);
    heard(enter(10), () => void snr_dispatch_shared(LISBON, Building.market));
    assert.deepEqual(events, [{ kind: "jobEnded", job: 2 }]);
    assert.deepEqual([g.snr_shared.section, g.snr_shared.subsection], [0, 0]);
});

const TEXTS_BEFORE = 17; // until Rocco asks

/** In the first chapter Joao has got his gold from the church and his rapier from the Item Shop. Rocco asks him to make Enrico his bookkeeper. */
function refuses_enrico(): void {
    set_flags(0, 1, 2, 3, 8, 9);
    person_ptr(ENRICO).post = 6;
    const said = heard([...enter(TEXTS_BEFORE), ...NO, ...enter(5)], () => void snr_dispatch_protagonist(LISBON, Building.harbor));
    assert.ok(said.some(({ text }) => text.startsWith("No, it's not right to ask Brother Enrico")));
    assert.equal(is_set(11), false);
}
const church = (): boolean => heard([...enter(2), YES, ...enter(3)], () => void snr_dispatch_protagonist(LISBON, Building.church))
    .some(({ text }) => text.startsWith("I managed to get together some gold"));
const item_shop = (): boolean => heard(enter(8), () => void snr_dispatch_protagonist(LISBON, Building.item_shop)).some(({ text }) => text.includes("I have something for you"));

test("after NO the original gives Joao his presents once more; not with the option", () => {
    refuses_enrico();
    g.gold = 0;
    assert.deepEqual([church(), item_shop(), g.gold], [true, true, 1000]);
    assert.deepEqual([church(), item_shop(), g.gold], [false, false, 1000]);
});
test("option: a story remembers everything after NO", () => {
    setOption("snr_e9_flag_clear", true);
    refuses_enrico();
    g.gold = 0;
    assert.deepEqual([church(), item_shop(), g.gold], [false, false, 0]);
});
