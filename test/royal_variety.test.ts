// Option `royal_missions` (decomp repo, docs/port/guild_goods.md, "Variety"): the ruler's missions are never about the same as the last job from a Guild, or as his own last mission.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, GoodsId, NationId, PersonId, PortId } from "../src/game/gen/ids.ts";
import { GOODS_COUNT, PERSONS } from "../src/game/gen/limits.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { discovery_ptr, fame_ptr, fleet_ptr, nation_ptr, port_economy_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { own_offers } from "../src/game/main_exe/port/job_talks.ts";
import { palace_cmd_meet_ruler } from "../src/game/main_exe/port/palace.ts";
import { recent_jobs, recent_jobs_in_file } from "../src/game/main_exe/port/recent_jobs.ts";
import { drawn_captain } from "../src/game/main_exe/port/royal_fleet.ts";
import { mission_dice } from "../src/game/main_exe/port/royal_missions.ts";
import { royal } from "../src/game/main_exe/port/royal_terms.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { snr_match_shared_route } from "../src/game/main_exe/story/stories.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { port_called } from "./bot_game.ts";
import { has_offers, some_seeds } from "./guild_game.ts";
import { before_ruler, has_fame, NO, OFFER, play_as, scene, YES } from "./ruler_game.ts";

afterEach(() => {
    setOption("royal_missions", false);
    setOption("guild_jobs", false);
    setTextShown(undefined);
});
const { royal_trade: GOODS, royal_letter: LETTER, treaty: TREATY, fleet: FLEET, discoveries: DISCOVER, buy_goods: BUY, letter: GUILD_LETTER, transport: TRANSPORT, pirates: PIRATE } = Job;
const JOAO = 0, ALI = 5;
const NATIONS = [0, 1, 2, 3, 4, 5] as const;
const capital_of = (nation: number): PortId => nation_ptr(nation as NationId).capital_port;
const add = (kind: number, about: number): void => recent_jobs.add({ kind: kind as u16, about: about as u16 });
const seeds = some_seeds(40);

/** The ruler offers this hero a mission after these jobs. */
function is_offered(kind: number, seed: u16, { hero = JOAO, title = 3, after = [], answers = [YES] }: { hero?: number; title?: number; after?: readonly (readonly [kind: number, about: number])[]; answers?: readonly boolean[] } = {}): void {
    setOption("royal_missions", true);
    before_ruler(kind, OFFER, hero as u8);
    royal.forget();
    has_fame([9000, 9000, 9000]);
    fame_ptr(g.hero_id).title = title as u8;
    g.set_snr_shared_vars(31 as u16, seed);
    after.forEach(([of_kind, about]) => add(of_kind, about));
    scene(answers, palace_cmd_meet_ruler);
}
/** The different things that he wants, by many seeds. */
const wanted = (kind: number, how: Parameters<typeof is_offered>[2], what: () => number): number[] =>
    [...new Set(seeds.map((seed) => {
        is_offered(kind, seed, how);
        return what();
    }))].toSorted((a, b) => a - b);

test("goods: not those of the last Guild job or of his last mission, nor of those before them if there are others", () => {
    const about = (): number => royal.mission!.about;
    for (const title of [0, 3]) {
        const all = wanted(GOODS, { hero: ALI, title }, about);
        assert.ok(all.length > 2, all.join());
        const [a, b, c] = all as [number, number, number];
        assert.deepEqual(wanted(GOODS, { hero: ALI, title, after: [[BUY, a]] }, about).filter((goods) => goods === a), []);
        assert.deepEqual(wanted(GOODS, { hero: ALI, title, after: [[GOODS, b], [LETTER, 5]] }, about).filter((goods) => goods === b), []);
        assert.deepEqual(wanted(GOODS, { hero: ALI, title, after: [[GOODS, b], [BUY, a], [BUY, c]] }, about).filter((goods) => [a, c, b].includes(goods)), all.length > 3 ? [] : [a]);
        assert.deepEqual(wanted(GOODS, { hero: ALI, title, after: [[GUILD_LETTER, a], [TRANSPORT, b]] }, about), all, "that was about ports");
    }
});

test("a letter and a treaty: to another ruler than the last one, and by way of another town", () => {
    const abroad = (): number => capital_of(royal.errand!.about);
    const capitals = NATIONS.map(capital_of).toSorted((a, b) => a - b).filter((port) => port !== capital_of(0));
    for (const kind of [LETTER, TREATY]) {
        assert.deepEqual(wanted(kind, {}, abroad), capitals);
        assert.deepEqual(recent_jobs.save(), [{ kind, about: abroad() }], "a port, as for the Guild");
        const [a, b, c, d, e] = capitals as [PortId, PortId, PortId, PortId, PortId];
        assert.deepEqual(wanted(kind, { after: [[TREATY, a]] }, abroad), [b, c, d, e]);
        assert.deepEqual(wanted(kind, { after: [[LETTER, a], [GUILD_LETTER, b], [TRANSPORT, c]] }, abroad), [d, e]);
        assert.deepEqual(wanted(kind, { after: [[LETTER, a], [TREATY, b], [LETTER, c], [TRANSPORT, d], [GUILD_LETTER, e]] }, abroad), [a], "the one that was longest ago");
        assert.deepEqual(recent_jobs.save().map(({ about }) => about), [e, d, a, c, b], "and now it's the last");
    }
    const town = (): number => royal.errand!.town!, towns = wanted(LETTER, {}, town);
    assert.ok(towns.length > 3);
    assert.ok(!wanted(LETTER, { after: [[GUILD_LETTER, towns[0]!], [TRANSPORT, towns[1]!]] }, town).some((port) => port === towns[0] || port === towns[1]));
});

test("a fleet: another captain than the last one and the pirate of the last Guild job, if there is one; also after a NO", () => {
    const captain = (): number => (royal.mission?.kind === FLEET ? royal.mission.captain : -1), [first] = wanted(FLEET, {}, captain);
    const [second, ...others] = wanted(FLEET, { after: [[FLEET, first!]] }, captain);
    assert.ok(second !== undefined && second !== first && !others.includes(first!));
    assert.ok(!wanted(FLEET, { after: [[PIRATE, second], [FLEET, first!]] }, captain).some((one) => one === first || one === second));
    is_offered(FLEET, 1 as u16, { answers: [NO] });
    const [refused] = recent_jobs.save();
    assert.ok(refused?.kind === FLEET && royal.mission === undefined);
    assert.notEqual(fleet_ptr(drawn_captain(mission_dice(), [refused.about as PersonId])!.fleet).admiral, refused.about);

    setOption("royal_missions", true);
    before_ruler(FLEET, OFFER);
    has_fame([9000, 9000, 9000]);
    const only = drawn_captain(mission_dice())!.fleet;
    for (let id = 0; id < 70; id++) {
        if (id !== only) {
            fleet_ptr(id as FleetId).flags = 0 as u8;
        }
    }
    add(FLEET, fleet_ptr(only).admiral);
    scene([YES], palace_cmd_meet_ruler);
    assert.equal(captain(), fleet_ptr(only).admiral, "nobody else is left");
});

test("one certain discovery isn't remembered: it comes only once", () => {
    before_ruler(DISCOVER, OFFER);
    setOption("royal_missions", true);
    fame_ptr(g.hero_id).title = 5 as u8;
    Object.assign(discovery_ptr(3), { flags: 0, value: 200 }); // one is left
    add(BUY, 3);
    scene([YES], palace_cmd_meet_ruler);
    assert.deepEqual([royal.mission?.kind, recent_jobs.save()], [DISCOVER, [{ kind: BUY, about: 3 }]]);
});

test("the Guild doesn't want what the ruler has just wanted", () => {
    play_as(ALI);
    setOption("guild_jobs", true);
    g.cur_port = port_called("Naples");
    g.cur_port_economy = port_economy_ptr(g.cur_port);
    has_offers([1, 2, 4], [4277, 7, 99]);
    snr_match_shared_route(g.cur_port, Building.guild); // the texts of his story
    const asked = (): number => {
        scene([YES], () => own_offers()[0]!.ask());
        return job.subject;
    };
    const first = asked();
    assert.equal(asked(), first, "only looked at");
    add(GOODS, first);
    assert.notEqual(asked(), first);
});

test("kept with a saved game, with either option", () => {
    recent_jobs.forget();
    [[GOODS, 17], [LETTER, 5], [TREATY, 6], [FLEET, 100], [BUY, 28]].forEach(([kind, about]) => add(kind!, about!));
    const jobs = [{ kind: BUY, about: 28 }, { kind: FLEET, about: 100 }, { kind: TREATY, about: 6 }, { kind: LETTER, about: 5 }];
    assert.deepEqual(recent_jobs.save(), jobs);
    assert.equal(recent_jobs_in_file.save(), undefined);
    for (const id of ["guild_jobs", "royal_missions"] as const) {
        setOption(id, true);
        const data = recent_jobs_in_file.save();
        assert.deepEqual(data, { v: 1, jobs });
        recent_jobs.forget();
        recent_jobs_in_file.load(data);
        assert.deepEqual(recent_jobs.save(), jobs);
        setOption(id, false);
    }
    recent_jobs.forget();
    recent_jobs_in_file.load({ v: 1, jobs: [{ kind: GOODS, about: GOODS_COUNT }, { kind: LETTER, about: 100 }, { kind: FLEET, about: PERSONS.count }, { kind: DISCOVER, about: 1 }] });
    assert.deepEqual(recent_jobs.save(), []);
    const last = (GOODS_COUNT - 1) as GoodsId;
    recent_jobs_in_file.load({ v: 1, jobs: [{ kind: GOODS, about: last }] });
    assert.deepEqual(recent_jobs.save(), [{ kind: GOODS, about: last }]);
    recent_jobs.forget();
});
