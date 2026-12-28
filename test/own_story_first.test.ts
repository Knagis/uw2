// Option `own_story_first` (decomp repo, docs/port/more_fixes.md): in five parts of the stories every Harbor of a port sends the hero back until a scene has come in one other building. A job or a mission about which
// somebody wants to hear there comes first in the original, so the scene never does, and he can't leave the port.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, HeroId, PersonId, PortId } from "../src/game/gen/ids.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { fame_ptr, person_ptr, port_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import type { OptionId } from "../src/game/main_exe/options.ts";
import { day_in_months, Job, job } from "../src/game/main_exe/port/job.ts";
import { job_terms } from "../src/game/main_exe/port/job_terms.ts";
import { royal } from "../src/game/main_exe/port/royal_terms.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { s32, u16, u8 } from "../src/game/x86/int.ts";
import { game, listen, move_to, options_off } from "./bot_game.ts";
import { NOON } from "./guild_game.ts";

afterEach(options_off);

const CATALINA: HeroId = 1, OTTO: HeroId = 2, ALI: HeroId = 5;
const LISBON: PortId = 0, VENICE: PortId = 13, LONDON: PortId = 29;
const WOOL: GoodsId = 19, DEBTOR: PersonId = 80;
const CONTROLLER = 7; // port_t.flags

/** The bot's Ali is another of the six heroes, with the same fleet. */
function be(hero: HeroId): void {
    const { fleet } = g.hero;
    g.hero_id = hero;
    person_ptr(hero).fleet = fleet;
    supply_ptr(0).captain = hero;
    game_set_hero_record_ptrs();
    snr_open_files();
}

/** A stage of a story in which the Harbor of this port sends him back until a scene has come in one building. */
interface Stage {
    readonly name: string;
    readonly hero: HeroId;
    readonly port: PortId;
    readonly building: number;
    readonly section: number;
    readonly part: number;
    /** The first byte of the story's flags. */
    readonly flags: number;
    /** Words of the scene. */
    readonly scene: RegExp;
    /** What the Harbor says after it, if there is another building to go to first, where nobody gives jobs. */
    readonly then?: RegExp;
    readonly also?: () => void;
}
const STAGES: readonly Stage[] = [
    { name: "Ali brings Radino to the bank", hero: ALI, port: VENICE, building: Building.bank, section: 3, part: 1, flags: 0, scene: /why don't you come with me to see Ho/ },
    { name: "Ali asks Howell about the house", hero: ALI, port: VENICE, building: Building.bank, section: 5, part: 2, flags: 1, scene: /I'm going to start an orphanage/ },
    { name: "Otto finds two people tied up", hero: OTTO, port: LISBON, building: Building.market, section: 2, part: 1, flags: 0, scene: /there's two people tied up here/, then: /you're pretty good with the ladies/ },
    { name: "Otto asks about the Spanish fleet", hero: OTTO, port: LONDON, building: Building.guild, section: 4, part: 1, flags: 1, scene: /Do you have any information on the Spanish Fleet/ },
    { name: "Catalina finds Emilio", hero: CATALINA, port: LISBON, building: Building.market, section: 4, part: 7, flags: 0, scene: /Emilio! What happened/, also: () => g.set_snr_hero_vars(16 as u16, LISBON) },
];

/** What the hero has to do, and what he hears about it in this building. */
interface Task {
    readonly name: string;
    readonly building: number;
    readonly options: readonly OptionId[];
    begin(port: PortId): void;
    readonly hears: RegExp;
    /** It's over when he has heard it. */
    readonly only_once?: boolean;
}
const on_job = (kind: u16, part: number, vars: Parameters<typeof job.set>[0]): void => {
    [g.snr_shared.section, g.snr_shared.subsection] = [u8(kind), u8(part)];
    job.set({ kind, months: 3, deadline: day_in_months(3), payment: 5000, fame: 100, ...vars });
};
const buys = (port: PortId): void => on_job(Job.buy_goods, 1, { port, subject: WOOL, amount: 90, advance: 1000 });
const owed = (): void => on_job(Job.debt, 1, { port: VENICE, target: DEBTOR, subject: 0xFF, amount: 1 });
const brings_letter = (from: PortId, to: PortId): void => on_job(Job.letter, 0, { port: from, target: to });
const TASKS: readonly Task[] = [
    { name: "Collect Debt", building: Building.bank, options: [], begin: owed, hears: /haven't collected Afmet Glanie's outstanding loan/ },
    {
        name: "Collect Debt with `guild_jobs`", building: Building.bank, options: ["guild_jobs"], hears: /haven't collected Afmet Glanie's outstanding loan/,
        begin: () => {
            owed();
            job_terms.agree({ kind: Job.debt, port: VENICE, about: DEBTOR, payment: s32(5000), debt: { ingots: 5, face: person_ptr(DEBTOR).portrait, piracy: 100, refused: 0 } });
        },
    },
    { name: "Buy Goods", building: Building.market, options: [], begin: buys, hears: /Haven't you brought me 90 lots of Wool yet/ },
    {
        name: "Buy Goods with `guild_jobs`", building: Building.market, options: ["guild_jobs"], hears: /Haven't you brought me 90 lots of Wool yet/,
        begin: (port) => {
            buys(port);
            job_terms.agree({ kind: Job.buy_goods, port, about: WOOL, payment: s32(5000), advance: s32(1000) });
        },
    },
    { name: "Deliver Letter, given here", building: Building.guild, options: [], begin: (port) => brings_letter(port, LISBON), hears: /The letter still hasn't made it/ },
    {
        name: "Deliver Letter with `guild_jobs`, for this Guild", building: Building.guild, options: ["guild_jobs"], hears: /is this the letter from Lisbon/, only_once: true,
        begin: (port) => {
            brings_letter(LISBON, port);
            job_terms.agree({ kind: Job.letter, port: LISBON, about: port, payment: s32(5000) });
        },
    },
    {
        name: "a letter with `royal_missions`", building: Building.guild, options: ["royal_missions"], hears: /The documents from the envoy/, only_once: true,
        begin: (port) => {
            on_job(Job.royal_letter, 2, { subject: 1 });
            royal.agree({ kind: Job.royal_letter, about: 1, town: port, is_town_done: false });
        },
    },
];

function* into(h: Hands, building: number): Script<{ readonly is_in: boolean; readonly says: string }> {
    yield* h.leave();
    g.time_tick = u8(NOON);
    const hears = listen(), is_in = yield* h.enter(building);
    return { is_in, says: hears() };
}

/** The hero stands in the street, and this is what he has to do in his own story and for others. */
function begins(stage: Stage, task: Task): void {
    be(stage.hero);
    move_to(stage.port);
    port_ptr(stage.port).flags &= ~CONTROLLER; // Portugal's, whom he hasn't offended
    [g.snr_hero.section, g.snr_hero.subsection] = [u8(stage.section), u8(stage.part)];
    for (let i = 0; i < 4; i++) {
        g.set_snr_hero_flags(u16(i), i === 0 ? u8(stage.flags) : 0);
    }
    stage.also?.();
    task.begin(stage.port);
}

for (const stage of STAGES) {
    for (const task of TASKS.filter(({ building }) => building === stage.building)) {
        test(`${stage.name}, on the job ${task.name}`, () => {
            game(task.options, function* (h) {
                yield* h.leave();
                begins(stage, task);
                assert.equal((yield* into(h, Building.harbor)).is_in, false);
                for (let visit = 0; visit < (task.only_once ? 1 : 3); visit++) {
                    const { says } = yield* into(h, stage.building);
                    assert.ok(task.hears.test(says) && !stage.scene.test(says), says);
                    assert.equal((yield* into(h, Building.harbor)).is_in, false, "he can't get away");
                }
            });
            game([...task.options, "own_story_first"], function* (h) {
                yield* h.leave();
                begins(stage, task);
                const { says } = yield* into(h, stage.building);
                assert.ok(stage.scene.test(says) && !task.hears.test(says), says);
                const at_harbor = yield* into(h, Building.harbor);
                assert.ok(at_harbor.is_in || stage.then?.test(at_harbor.says), at_harbor.says);
                const later = yield* into(h, stage.building);
                assert.ok(task.hears.test(later.says) && !stage.scene.test(later.says), later.says);
            });
        });
    }
}

test("a story that only repeats itself doesn't keep the job from being told, and one that is silent changes nothing", () => {
    const [howell, letter] = [STAGES[1]!, TASKS[4]!];
    for (const options of [[], ["own_story_first"]] as const satisfies readonly (readonly OptionId[])[]) {
        game(options, function* (h) {
            yield* h.leave();
            begins({ ...howell, flags: 3 }, TASKS[0]!); // he knows the price, and hasn't the gold
            g.set_snr_hero_vars(21, 505);
            for (let visit = 0; visit < 2; visit++) {
                const { says, is_in } = yield* into(h, Building.bank);
                assert.equal(/It doesn't look like you have 505 gold ingots yet/.test(says), options.length > 0);
                assert.ok(TASKS[0]!.hears.test(says), says);
                assert.equal(is_in, false, "as the script of the job wants it");
            }
            begins({ ...howell, port: LONDON }, letter); // there his story has nothing to say
            const { says, is_in } = yield* into(h, Building.guild);
            assert.ok(letter.hears.test(says), says);
            assert.equal(is_in, false);
        });
    }
});

test("option story_opens_palace: Ali without a title, whom the Sultan has sent for, isn't locked in Istanbul", () => {
    const ISTANBUL: PortId = 2, SPAIN = 1, OTTOMAN_EMPIRE = 2, EXISTS = 0x20, COMMONERS = /Commoners are not permitted/, MEET_RULER = 0;
    // In the later part only the Sultan's own subject can't sail away, once a messenger has told him. He gets in if there is a mission for him, but not with as little fame as here.
    const [glad, heard_much] = [/I'm glad you made it/, /I have heard much of your adventures/];
    for (const [part, nation, scene, is_free] of [[[1, 1], SPAIN, glad, false], [[4, 0], SPAIN, heard_much, true], [[4, 0], OTTOMAN_EMPIRE, heard_much, false]] as const) {
        for (const options of [[], ["story_opens_palace"]] as const satisfies readonly (readonly OptionId[])[]) {
            game(options, function* (h) {
                yield* h.leave();
                move_to(ISTANBUL);
                fame_ptr(ALI).title = 0;
                g.hero.nation_flags = u8(EXISTS | nation); // Spain: he has been exiled and has gone to another ruler
                g.set_snr_hero_flags(0, 1); // the messenger has been there
                [g.snr_hero.section, g.snr_hero.subsection] = [u8(part[0]), u8(part[1])];
                const at_harbor = (yield* into(h, Building.harbor)).is_in, { is_in, says } = yield* into(h, Building.palace);
                assert.equal(at_harbor, is_free);
                if (options.length === 0) {
                    assert.ok(!is_in && COMMONERS.test(says), says);
                    assert.equal((yield* into(h, Building.harbor)).is_in, at_harbor);
                    return;
                }
                assert.ok(is_in, says);
                const hears = listen();
                yield* h.choose(MenuOf.palace, MEET_RULER);
                yield* h.back_to(MenuOf.palace);
                assert.match(hears(), scene);
                assert.equal(g.snr_hero.section, part[0] + 1);
                const { is_in: again, says: then } = yield* into(h, Building.palace);
                assert.ok(!again && COMMONERS.test(then), "that was all");
                assert.equal((yield* into(h, Building.harbor)).is_in, true);
            });
        }
    }
});
