// Option `halved_fame` (decomp repo, docs/port/halved_fame.md): each of the 30 places where a story halves the fame, by its own script; the first mate's warning before it.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { type Answer, FastDevice, type Question } from "../scripts/bot/device.ts";
import { MenuOf } from "../scripts/bot/hands.ts";
import { capital, meet_ruler } from "../scripts/bot/palace.ts";
import { G, g } from "../src/game/gen/globals.ts";
import type { HeroId, NobleId, PortId } from "../src/game/gen/ids.ts";
import { DISCOVERIES, ID_NONE, MATES_MOST } from "../src/game/gen/limits.ts";
import { ProgramExit } from "../src/game/machine/exit.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { discovery_ptr, fame_ptr, nation_ptr, noble_ptr, person_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { cartographer_cmd_contract } from "../src/game/main_exe/port/cartographer.ts";
import { collector_cmd_contract } from "../src/game/main_exe/port/collector.ts";
import { day_in_months, Job, job, Mission } from "../src/game/main_exe/port/job.ts";
import { CONTRACT, Kind, person_appears, Skill } from "../src/game/main_exe/port/residence.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { snr_dispatch_protagonist, snr_dispatch_shared } from "../src/game/main_exe/story/stories.ts";
import { ui_yes_no } from "../src/game/main_exe/ui/menu.ts";
import { ui_window_close } from "../src/game/main_exe/ui/window.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, move_to, options_off } from "./bot_game.ts";
import { before_ruler, fame, GOES_ON, has_fame, has_mission, JOAO, MISSIONS, NO, OFFER, play_as, scene, YES } from "./ruler_game.ts";

const CATALINA = 1, OTTO = 2, ERNST = 3, PIETRO = 4, ALI = 5;
const MEET_RULER = 21; // where a building would be: palace_cmd_meet_ruler
const FAME = [4500, 300, 20_000] as const;
const GOLD_MEDALLION = 0x61, ENRICO = 70, LISBON = 0, PALMA = 9;

afterEach(() => {
    setOption("halved_fame", false);
    setOption("royal_missions", false);
    setTextShown(undefined);
});

// ------------------------------------------------------------ the ruler's missions
const meets_ruler = (): void => {
    snr_dispatch_shared(g.cur_port, MEET_RULER);
};

const refused = "Commodore, if you refuse, you will lose half of your fame:", given_up = "Commodore, if you give up, you will lose half of your fame:";
const ACCEPT = "Do you accept that?";

for (const part of [OFFER, GOES_ON]) {
    const turns_down = part === GOES_ON, why = part === OFFER ? refused : given_up; // NO to the offer, YES to "Do you want to give up?"
    test(`the ruler's 7 missions, ${part === OFFER ? "refused" : "given up"}: half of all fame is gone without a word; with the option there is a warning, and the adventure fame stays`, () => {
        for (const kind of MISSIONS) {
            before_ruler(kind, part);
            has_fame(FAME);
            const original = scene([turns_down], meets_ruler);
            assert.deepEqual([fame(), has_mission()], [[2250, 150, 10_000], false], `${kind}`);
            assert.match(original.last_words, part === OFFER ? /You refuse to do my bidding\?!/ : /I no longer wish to see your face/);

            setOption("halved_fame", true);
            before_ruler(kind, part);
            has_fame(FAME);
            const now = scene([turns_down, YES], meets_ruler);
            assert.deepEqual([fame(), has_mission()], [[2250, 150, 20_000], false], `${kind}`);
            assert.deepEqual(now.questions.map(({ begins_at }) => begins_at), [0, 1]);
            assert.equal(now.questions[0]!.words, original.questions[0]!.words);
            assert.equal(now.questions[1]!.words, `${why} trade 4500 to 2250, piracy 300 to 150. ${ACCEPT}`);
            assert.equal(now.last_words, original.last_words);
            setOption("halved_fame", false);
        }
    });
}

test("NO to the warning: the ruler asks again whether the hero takes the mission; one that he has goes on", () => {
    setOption("halved_fame", true);
    for (const kind of MISSIONS) {
        before_ruler(kind, OFFER);
        has_fame(FAME);
        const taken = scene([NO, NO, NO, NO, YES], meets_ruler);
        assert.deepEqual([fame(), g.snr_shared.section, g.snr_shared.subsection], [[...FAME], kind, GOES_ON]);
        assert.deepEqual(taken.questions.map(({ begins_at }) => begins_at), [0, 1, 0, 1, 0]);
        const [ruler, mate, ...later] = taken.questions.map(({ windows }) => windows);
        assert.ok(mate! > ruler!); // he has a window of his own, below the ruler's; it's closed afterwards
        assert.deepEqual(later, [ruler, mate, ruler]);
        assert.ok(taken.questions[0]!.y < 160 && taken.questions[1]!.y > 200, `${taken.questions[0]!.y} ${taken.questions[1]!.y}`);
        assert.match(taken.last_words, /complete this task, I will/);
        before_ruler(kind, OFFER);
        has_fame(FAME);
        scene([NO, NO, NO, YES], meets_ruler);
        assert.deepEqual([fame(), has_mission()], [[2250, 150, 20_000], false]);

        before_ruler(kind, GOES_ON);
        has_fame(FAME);
        assert.equal(scene([YES, NO], meets_ruler).last_words, "");
        assert.deepEqual([fame(), g.snr_shared.section, g.snr_shared.subsection], [[...FAME], kind, GOES_ON]);
    }
});

test("no warning for whoever takes the mission or goes on with it", () => {
    setOption("halved_fame", true);
    for (const kind of MISSIONS) {
        for (const part of [OFFER, GOES_ON]) {
            before_ruler(kind, part);
            has_fame(FAME);
            scene([part === OFFER], meets_ruler);
            assert.deepEqual([fame(), g.snr_shared.section, g.snr_shared.subsection], [[...FAME], kind, GOES_ON]);
        }
    }
});

test("the question names what he loses; with less than 1,000 of both kinds there is none", () => {
    setOption("halved_fame", true);
    for (const [before, words, after] of [
        [[0, 0, 0], undefined, [0, 0, 0]],
        [[1, 1, 1], undefined, [0, 0, 1]],
        [[999, 999, 40_000], undefined, [499, 499, 40_000]],
        [[1000, 0, 5], "trade 1000 to 500", [500, 0, 5]],
        [[0, 1000, 5], "piracy 1000 to 500", [0, 500, 5]],
        [[999, 1000, 5], "trade 999 to 499, piracy 1000 to 500", [499, 500, 5]],
        [[1000, 1, 5], "trade 1000 to 500, piracy 1 to 0", [500, 0, 5]],
        [[50_000, 50_000, 50_000], "trade 50000 to 25000, piracy 50000 to 25000", [25_000, 25_000, 50_000]],
    ] as const) {
        for (const part of [OFFER, GOES_ON]) {
            before_ruler(Job.allied_ports, part);
            has_fame(before);
            const { questions } = scene([part === GOES_ON, ...(words ? [YES] : [])], meets_ruler);
            assert.equal(questions[1]?.words, words && `${part === OFFER ? refused : given_up} ${words}. ${ACCEPT}`);
            assert.deepEqual(fame(), after);
        }
    }
});

test("every hero hears the warning, and other questions of the stories have none", () => {
    setOption("halved_fame", true);
    for (const hero of [JOAO, CATALINA, OTTO, ERNST, PIETRO, ALI] as const) {
        before_ruler(Job.fleet, OFFER, hero);
        has_fame(FAME);
        scene([NO, YES], meets_ruler);
        assert.deepEqual(fame(), [2250, 150, 20_000]);
    }
    play_as(JOAO, 0, 0); // his own story: he doesn't want Enrico as his bookkeeper
    has_fame(FAME);
    g.set_snr_hero_flags(0 as u16, 0b1111 as u8);
    g.set_snr_hero_flags(1 as u16, 0b11 as u8);
    person_ptr(ENRICO).post = Post.navigator;
    assert.match(scene([NO], () => {
        snr_dispatch_protagonist(LISBON, Building.harbor);
    }).last_words, /it's not right to ask Brother Enrico/);
    assert.deepEqual(fame(), [...FAME]);
    for (const gives_up of [YES, NO]) { // a job of the Guild costs a tenth of the trade fame, as before
        play_as(JOAO);
        has_fame(FAME);
        g.cur_port = LISBON;
        g.snr_shared.section = Job.buy_goods as u8;
        g.snr_shared.subsection = GOES_ON - 1 as u8;
        job.set({ kind: Job.buy_goods, port: LISBON, subject: 20 as u16, amount: 30 as u16, deadline: day_in_months(1 as u16) });
        scene([gives_up], () => {
            snr_dispatch_shared(LISBON, Building.market);
        });
        assert.deepEqual(fame(), [gives_up ? 4050 : 4500, 300, 20_000]);
    }
});

test("a story can still give adventure fame", () => {
    setOption("halved_fame", true);
    for (const [before, after] of [[0, 1000], [100, 1100], [49_500, 50_000], [50_000, 50_000]] as const) {
        play_as(PIETRO, 1, 1);
        has_fame([0, 0, before]);
        g.set_inventory(0 as u16, GOLD_MEDALLION as u8);
        assert.match(scene([], () => {
            snr_dispatch_protagonist(PALMA, Building.harbor);
        }).last_words, /could I take a look at the gold medallion/);
        assert.deepEqual(fame(), [0, 0, after]);
    }
});

test("at the palace: the hero is asked, refuses, and can talk to the ruler afterwards", () => {
    for (const [on, adventure] of [[true, 20_000], [false, 10_000]] as const) {
        game(on ? ["halved_fame"] : [], function* (h) {
            yield* h.leave();
            move_to(capital() as PortId);
            g.time_tick = 36 as u8; // noon
            g.options = (g.options & ~0x40) as u8; // his own story doesn't let him in yet
            has_fame(FAME);
            fame_ptr(g.hero_id).title = 3 as u8;
            g.snr_shared.section = 0 as u8;
            g.snr_shared.subsection = 0 as u8;
            job.mission = Mission.waits | Mission.invited;
            job.set({ next_mission: Job.fleet });
            assert.ok(yield* h.enter(Building.palace));
            yield* meet_ruler(h, false);
            assert.deepEqual([fame(), has_mission(), h.sees_menu(MenuOf.palace)], [[2250, 150, adventure], false, true]);
        });
    }
    options_off();
});

test("the buttons appear so that the mouse pointer is on NO", () => {
    for (const [begins_at, x, y] of [[0, 320, 200], [1, 320, 200], [1, 200, 100], [1, 105, 300]] as const) {
        play_as(JOAO);
        g.mouse_present = 1 as u16;
        const device = Object.assign(new FastDevice(() => {
            const { left, right, top, bottom } = g.menu_hit_rects(begins_at as u16);
            assert.ok(left <= x && x < right && top <= y && y < bottom, `${left} to ${right}, ${top} to ${bottom}`);
            assert.equal(g.menu_cursor, begins_at);
            return { key: 0x1C0D as u16 };
        }), { mouse: () => ({ buttons: 0 as u16, x, y: y + 40 }) });
        host.attach(device);
        assert.equal(ui_yes_no(begins_at), begins_at === 0 ? 1 : 0);
        device.detach();
    }
});

// ------------------------------------------------------------ Ernst and Pietro
interface Betrayed {
    readonly hero: HeroId;
    readonly patron: NobleId;
    readonly name: string;
    /** How many parts each chapter of his story has. */
    readonly parts: readonly number[];
}
const BETRAYED: readonly Betrayed[] = [
    { hero: ERNST, patron: 9, name: "Mercator", parts: [2, 1, 1, 1, 5] },
    { hero: PIETRO, patron: 0, name: "the Duchess", parts: [2, 2, 3, 4] },
];
const places = ({ parts }: Betrayed): [section: number, part: number][] => parts.flatMap((count, section) => Array.from({ length: count }, (_, part): [number, number] => [section, part]));
const NOBLES_WITH_CONTRACTS = 10;
const kind_of = (id: number): number => noble_ptr(id as NobleId).kind;

function has_contract_with(noble: number): void {
    for (let id = 0; id < NOBLES_WITH_CONTRACTS; id++) {
        const one = noble_ptr(id as NobleId);
        one.contract = (id === noble ? one.contract | CONTRACT : one.contract & ~CONTRACT) as u8;
    }
}
const contracts = (): number[] => Array.from({ length: NOBLES_WITH_CONTRACTS }, (_, id) => id).filter((id) => (noble_ptr(id as NobleId).contract & CONTRACT) !== 0);

/** The hero comes to his patron's door with a contract with somebody else. Returns whether that has cost him half of his trade fame. */
function is_punished({ hero, patron }: Betrayed, section: number, part: number): boolean {
    play_as(hero, section, part);
    has_fame(FAME);
    const other = Array.from({ length: NOBLES_WITH_CONTRACTS }, (_, id) => id).find((id) => id !== patron && kind_of(id) === kind_of(patron))!;
    has_contract_with(other);
    g.cur_port = noble_ptr(patron).port;
    scene(YES, () => {
        try {
            snr_dispatch_protagonist(g.cur_port as PortId, Building.residence);
        } catch (error) {
            assert.ok(error instanceof ProgramExit); // the end of Pietro's story
        }
    });
    const [trade, piracy, adventure] = fame();
    if (trade === FAME[0]) {
        return false;
    }
    assert.deepEqual([trade, piracy, adventure, contracts()], [2250, 150, adventure, [patron]]);
    assert.equal(adventure, g.hero_id === hero && has_option ? FAME[2] : FAME[2] / 2);
    return true;
}
let has_option = false;

test("Ernst's and Pietro's patrons punish another contract in 16 parts of their stories; with the option the adventure fame stays", () => {
    for (const [on, is_royal] of [[false, false], [true, false], [false, true]] as const) { // option `royal_missions` is about the ruler only
        has_option = on;
        setOption("halved_fame", on);
        setOption("royal_missions", is_royal);
        const punished = BETRAYED.map((one) => places(one).filter(([section, part]) => is_punished(one, section, part)).map((place) => place.join("/")));
        assert.deepEqual(punished, [["1/0", "2/0", "3/0", "4/0", "4/1", "4/2", "4/3", "4/4"], ["1/0", "1/1", "2/0", "2/1", "2/2", "3/0", "3/1", "3/2"]]);
    }
});

/** The hero signs, or not, at this person's house. */
function wants_contract(noble: number, answers: readonly boolean[]): ReturnType<typeof scene> {
    g.residence_noble = noble_ptr(noble as NobleId);
    g.cur_port = g.residence_noble.port;
    g.hero.skills = (g.hero.skills | Skill.cartography) as u8;
    return scene(answers, () => {
        person_appears();
        (kind_of(noble) === Kind.collector ? collector_cmd_contract : cartographer_cmd_contract)();
        ui_window_close();
    });
}

test("the warning comes before the contract, exactly when a later part of the story would punish it", () => {
    for (const one of BETRAYED) {
        setOption("halved_fame", false);
        has_option = false;
        const all = places(one), punished = all.map(([section, part]) => is_punished(one, section, part));
        setOption("halved_fame", true);
        for (const [i, [section, part]] of [...all, [0xFF, 0] as const].entries()) {
            for (let other = 0; other < NOBLES_WITH_CONTRACTS; other++) {
                play_as(one.hero, section, part);
                has_fame(FAME);
                has_contract_with(one.patron);
                const is_breach = other !== one.patron && kind_of(other) === kind_of(one.patron) && punished.slice(i).includes(true);
                const { questions } = wants_contract(other, is_breach ? [YES, YES] : [YES]), what = `${one.name} ${section}/${part}, ${other}`;
                assert.equal(questions[1]?.words, is_breach
                    ? `Commodore, that breaks your contract with ${one.name} and costs half of your fame: trade 4500 to 2250, piracy 300 to 150. ${ACCEPT}` : undefined, what);
                assert.deepEqual([contracts(), fame()], [kind_of(other) === kind_of(one.patron) ? [other] : [one.patron, other].toSorted(), [...FAME]], what);
            }
        }
    }
});

test("NO to the warning: nothing is signed, and the person says the same as after NO to the contract", () => {
    for (const { hero, patron } of BETRAYED) {
        const other = patron === 0 ? 3 : 6;
        play_as(hero);
        has_fame(FAME);
        has_contract_with(patron);
        g.chart_cells_unreported = 17 as u16;
        const { last_words } = wants_contract(other, [NO]);
        setOption("halved_fame", true);
        const now = wants_contract(other, [YES, NO]);
        assert.deepEqual([contracts(), g.chart_cells_unreported, now.last_words, now.questions[1]!.begins_at], [[patron], 17, last_words, 1]);
        assert.deepEqual(wants_contract(other, [NO]).last_words, last_words);
        setOption("halved_fame", false);
    }
});

test("no warning without the option, for another hero, without the patron's contract, after the story, and with little fame", () => {
    const signs = (hero: HeroId, from: number, to: number, answers: readonly boolean[], change?: () => void): void => {
        play_as(hero);
        has_fame(FAME);
        has_contract_with(from);
        change?.();
        wants_contract(to, answers);
        assert.deepEqual(contracts(), [to]);
    };
    signs(ERNST, 9, 5, [YES]);
    signs(PIETRO, 0, 4, [YES]);
    setOption("halved_fame", true);
    signs(ERNST, 9, 5, [YES, YES]);
    signs(PIETRO, 0, 4, [YES, YES]);
    for (const hero of [JOAO, CATALINA, OTTO, ALI] as const) {
        signs(hero, 9, 5, [YES]);
        signs(hero, 0, 4, [YES]);
    }
    signs(ERNST, 0xFF, 5, [YES]);
    signs(ERNST, 8, 5, [YES]);
    signs(PIETRO, 1, 4, [YES]);
    signs(ERNST, 9, 5, [YES], () => {
        g.options = (g.options & ~0x40) as u8;
    });
    signs(ERNST, 9, 5, [YES], () => has_fame([999, 999, 50_000]));
    signs(ERNST, 9, 5, [YES, YES], () => has_fame([1000, 0, 0]));
    signs(PIETRO, 0, 4, [YES, YES], () => has_fame([0, 1000, 0]));
});
