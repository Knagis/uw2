// Option `royal_missions` (decomp repo, docs/port/royal_missions.md), part 3: the captain whom the ruler wants beaten, and the two documents that he gives together with a title. Who it can be,
// what everybody says about him, each way in which it ends, and what the journal, a saved game and the story script make of it.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { treat } from "../scripts/bot/crew.ts";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf, save } from "../scripts/bot/hands.ts";
import { meet_ruler } from "../scripts/bot/palace.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, ItemId, NationId, PersonId, PortId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, FLEETS, ID_NONE, NOBLE_KING_FIRST, SHIP_TYPES } from "../src/game/gen/limits.ts";
import type { Fleet } from "../src/game/gen/types.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { Outcome } from "../src/game/main_exe/battle/units.ts";
import { time_season_change } from "../src/game/main_exe/core/month.ts";
import { fame_ptr, fleet_ptr, nation_ptr, noble_ptr, person_ptr, port_economy_ptr, port_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { Beaten } from "../src/game/main_exe/port/job_terms.ts";
import { level_of_way } from "../src/game/main_exe/port/job_offers.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { palace_cmd_meet_ruler } from "../src/game/main_exe/port/palace.ts";
import { somebody_loses_fleet } from "../src/game/main_exe/port/hunts.ts";
import { ships_of_fleet } from "../src/game/main_exe/port/pirate_offers.ts";
import { recent_jobs } from "../src/game/main_exe/port/recent_jobs.ts";
import { document_for } from "../src/game/main_exe/port/royal_documents.ts";
import { captains_of, drawn_captain, fleet_strength, wanted_captain } from "../src/game/main_exe/port/royal_fleet.ts";
import { type FleetWanted, royal } from "../src/game/main_exe/port/royal_terms.ts";
import { refusal } from "../src/game/main_exe/port/ship_steps.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { waitress_job_info } from "../src/game/main_exe/port/waitress.ts";
import { npc_fleet_defeated } from "../src/game/main_exe/world/fleet_battle.ts";
import { fleet_ai_daily } from "../src/game/main_exe/world/fleet_day.ts";
import { Order } from "../src/game/main_exe/world/fleets.ts";
import { roads_of, ways_from } from "../src/game/main_exe/world/sea_distance.ts";
import { STEPS } from "../src/game/shared/rules.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, journal_entries, listen, move_to, options_off, port_called, port_name, text_at } from "./bot_game.ts";
import { fights, goes_to_sea, into, NOON, some_seeds } from "./guild_game.ts";
import { before_ruler, fame, has_fame, has_mission, NO, OFFER, play_as, scene, YES } from "./ruler_game.ts";
import { at_home, FAME, is_asked, journal } from "./ruler_town.ts";

const ON = ["royal_missions", "journal_jobs"] as const, OFF = ["journal_jobs"] as const;
const FLEET = Job.fleet, FILE = 319_591;
const PORTUGAL = 0, SPAIN = 1, TURKEY = 2, ENGLAND = 3, ITALY = 4, HOLLAND = 5, PIRATES = 6;
const NATIONS = [0, 1, 2, 3, 4, 5, 6] as const;
const ACTIVE = 0x01, IN_PORT = 0x10, OF_STORY = 0x40; // fleet_t.flags
const HIDDEN = 0x20; // port_t.flags
const MARQUE = 29, PERMIT = 35, ITEMS = 20;
const HALF = [2250, 1500, 20_000];

afterEach(() => {
    options_off();
    setOption("royal_missions", false);
    setTextShown(undefined);
});

// ------------------------------------------------------------ who it can be
const levels_of = (nation: number): Record<number, number[]> => {
    const all: Record<number, number[]> = {};
    for (const { fleet, level } of captains_of(nation as NationId)) {
        (all[level] ??= []).push(fleet % 10);
    }
    return all;
};
const dice = (...numbers: readonly number[]): ((n: u16) => u16) => {
    const left = [...numbers];
    return (n) => ((left.shift() ?? 0) % n) as u16;
};
const has_piracy = (level: number): void => {
    fame_ptr(g.hero_id).piracy = STEPS[level - 1]!.fame as u16;
};
/** Nobody commands these fleets of the nation any more, but the `left` ones. */
function only(nation: number, ...left: readonly number[]): void {
    for (let n = 1; n < 10; n++) {
        if (!left.includes(n)) {
            fleet_ptr((10 * nation + n) as FleetId).flags = 0 as u8;
        }
    }
}
/** Fleets that are in this port now. */
function are_in(port: string, ...fleets: readonly number[]): void {
    const { x, y } = port_ptr(port_called(port));
    for (const id of fleets) {
        const fleet = fleet_ptr(id as FleetId);
        [fleet.x, fleet.y, fleet.flags] = [x, y, (ACTIVE | IN_PORT) as u8];
    }
}
/** The hero, who has nothing to do with stories, at home; his nation is after this one. */
function is_after(nation: number, hero = 4): void {
    before_ruler(FLEET, OFFER, hero as u8);
    nation_ptr((g.hero.nation_flags & 7) as NationId).enemy = nation as u8;
}
const own_ruler_dislikes = (nation: number): void => NATIONS.forEach((one) => nation_ptr((g.hero.nation_flags & 7) as NationId).set_friendship(one, (one === nation ? 30 : 90) as u8));
/** The first number of the ruler's: he wants somebody near, or somebody far away. */
const NEAR = 99, FAR = 0;
const drawn = (first = 0, where = NEAR): readonly [nation: number, number: number, level: number] => {
    const { nation, fleet, level } = drawn_captain(dice(where, first))!;
    return [nation, fleet % 10, level];
};

test("the captains of a new game, by nation and level: merchants for the first two, fleets of war for the others", () => {
    is_after(TURKEY);
    assert.deepEqual(NATIONS.map(levels_of), [
        { 1: [3, 4], 2: [1, 2], 3: [5, 6], 4: [8], 5: [7, 9] }, { 1: [3, 4], 2: [1, 2], 3: [5, 6], 4: [8], 5: [7, 9] }, { 2: [1, 2, 3, 4], 3: [7, 8, 9], 4: [5, 6] },
        { 1: [2, 3, 4], 2: [1], 3: [6], 4: [5, 9], 5: [7, 8] }, { 1: [4], 2: [1, 2, 3], 3: [8, 9], 4: [5, 6, 7] }, { 1: [2, 3, 4], 2: [1], 4: [5, 6, 9], 5: [7, 8] },
        { 3: [2, 4], 4: [1, 3, 9], 5: [5, 6, 7, 8] },
    ]);
    assert.deepEqual([fleet_strength(13), fleet_strength(17), fleet_strength(65), fleet_strength(64)], [95, 1250 - 20, 1550, 464]);
});

test("none of the six heroes, nor Antonio Khan; nobody without a fleet or whom a story commands; nobody near a port that the story hides", () => {
    is_after(TURKEY);
    for (const nation of NATIONS) {
        const id = (10 * nation) as FleetId;
        [fleet_ptr(id).flags, fleet_ptr(id).admiral] = [ACTIVE as u8, (nation === PIRATES ? 60 : nation) as PersonId];
        assert.ok(captains_of(nation).every(({ fleet }) => fleet % 10 !== 0 && fleet_ptr(fleet).admiral > 5 && fleet_ptr(fleet).admiral !== 60));
    }
    const has = (n: number): boolean => captains_of(SPAIN).some(({ fleet }) => fleet === n);
    assert.ok(has(17) && has(18) && has(19));
    fleet_ptr(17).flags = (ACTIVE | OF_STORY) as u8;
    fleet_ptr(18).flags = 0 as u8;
    assert.ok(!has(17) && !has(18));
    const port = port_ptr(port_called("Havana")), fleet = fleet_ptr(19);
    [fleet.x, fleet.y, fleet.flags] = [port.x, port.y, (ACTIVE | IN_PORT) as u8];
    assert.ok(has(19));
    port.flags = (port.flags | HIDDEN) as u8;
    assert.ok(!has(19));
});

test("nobody whom the hero's own story still needs: the fleets that its script sends against him", () => {
    const needed: Readonly<Record<number, readonly (readonly [chapter: number, fleets: readonly number[]])[]>> = {
        0: [[0, [15, 16, 17, 18, 19, 25, 26, 27, 28, 29]], [3, [15, 16, 17, 18, 19, 25, 26, 27, 28, 29]], [4, [15, 16, 17, 18, 19]], [5, [15, 16, 17, 18, 19]], [0xFF, []]],
        1: [[6, [15, 16, 17, 18, 19, 25, 26, 27, 28, 29]], [7, [15, 16, 17, 18, 19]], [0xFF, []]],
        2: [[1, [11, 15, 16, 17, 18, 19]], [3, [11, 15, 16, 17, 18, 19]], [4, [15, 16, 17, 18, 19]], [5, []]],
        3: [[0, []]], 4: [[0, []]], 5: [[0, []]],
    };
    for (const [hero, chapters] of Object.entries(needed)) {
        for (const [chapter, fleets] of chapters) {
            play_as(Number(hero) as u8, chapter);
            const there = NATIONS.flatMap((nation) => captains_of(nation).map(({ fleet }) => fleet as number));
            assert.deepEqual(Array.from({ length: 60 }, (_, id) => id).filter((id) => id % 10 !== 0 && !there.includes(id)), fleets, `hero ${hero}, chapter ${chapter}`);
        }
    }
});

test("the level goes by the hero's piracy fame, not by his title; nobody of that level: another nation, then a weaker one, and a stronger one last", () => {
    is_after(TURKEY);
    for (const title of [0, 9]) {
        fame_ptr(g.hero_id).title = title as u8;
        for (const [level, of_it] of [[2, 2], [3, 3], [4, 4]] as const) {
            has_piracy(level);
            for (const seed of [0, 1, 2]) {
                assert.deepEqual([drawn(seed)[0], drawn(seed)[2]], [TURKEY, of_it], `${level}`);
            }
        }
    }
    is_after(HOLLAND);
    own_ruler_dislikes(SPAIN);
    has_piracy(3);
    are_in("Lisbon", 51, 15);
    assert.deepEqual([drawn()[0], drawn()[2]], [SPAIN, 3]);
    NATIONS.forEach((nation) => only(nation, ...(nation === SPAIN || nation === HOLLAND ? [1] : [])));
    are_in("Macao", 11);
    nation_ptr((g.hero.nation_flags & 7) as NationId).enemy = SPAIN as u8;
    assert.deepEqual(drawn(), [HOLLAND, 1, 2], "a weaker one near by before one far away");
    NATIONS.filter((nation) => nation !== HOLLAND).forEach((nation) => only(nation));
    assert.deepEqual(drawn(), [HOLLAND, 1, 2]);
    only(HOLLAND);
    are_in("Lisbon", 55);
    assert.deepEqual(drawn(), [HOLLAND, 5, 4]);
});

test("a beginner isn't sent after pirates, who are all strong, nor far away while another nation has somebody near", () => {
    is_after(PIRATES);
    own_ruler_dislikes(SPAIN);
    are_in("Lisbon", 13, 14, 11, 12, 62);
    for (const [level, nation] of [[1, SPAIN], [2, SPAIN], [3, PIRATES], [4, PIRATES], [5, PIRATES]] as const) {
        has_piracy(level);
        assert.deepEqual([drawn()[0], drawn()[2]], [nation, level]);
    }
    has_piracy(2);
    are_in("Macao", 11, 12);
    assert.notEqual(drawn()[0], SPAIN, "somebody near of another nation");
    NATIONS.filter((nation) => nation !== SPAIN && nation !== PIRATES).forEach((nation) => only(nation));
    assert.deepEqual([drawn()[0], drawn()[2]], [SPAIN, 2], "a weak one far away before a strong one near by");
});

const OF_LEVEL_4 = [8, 18, 25, 35, 45, 55, 61]; // one of each nation
test("the nation that his own is after; if it has no captain, the one that his ruler likes least, and pirates; nobody at all: none", () => {
    is_after(SPAIN);
    const own = nation_ptr(ITALY);
    [0, 1, 2, 3, 4, 5, 6].forEach((nation) => own.set_friendship(nation, [70, 65, 25, 50, 100, 50, 30][nation]! as u8));
    has_piracy(4);
    are_in("Lisbon", ...OF_LEVEL_4);
    const order: number[] = [];
    for (let i = 0; i < 6; i++) {
        const [nation] = drawn();
        order.push(nation);
        only(nation);
    }
    assert.deepEqual(order, [SPAIN, TURKEY, PIRATES, ENGLAND, HOLLAND, PORTUGAL]);
    assert.equal(drawn_captain(dice()), undefined, "never his own");
    is_after(7);
    has_piracy(4);
    are_in("Lisbon", ...OF_LEVEL_4);
    assert.equal(drawn()[0], own.friendship(TURKEY) <= own.friendship(PIRATES) ? TURKEY : PIRATES, "a nation that is after the hero himself");
});

test("one of those that are as near as the Guild's jobs of that level go, else the nearest one", () => {
    is_after(SPAIN);
    const ways = ways_from(g.cur_port);
    const places = (names: readonly string[], numbers: readonly number[]): void => names.forEach((name, i) => are_in(name, 10 + numbers[i]!));
    NATIONS.filter((nation) => nation !== SPAIN).forEach((nation) => only(nation));
    has_piracy(1);
    only(SPAIN, 3, 4);
    places(["Lisbon", "Havana"], [3, 4]);
    assert.ok(level_of_way(ways[port_called("Lisbon")]! as u16) === 1 && level_of_way(ways[port_called("Havana")]! as u16) > 1);
    assert.deepEqual([0, 1, 2, 3].map((seed) => drawn(seed)[1]), [3, 3, 3, 3]);
    places(["Lisbon", "Venice"], [3, 4]);
    assert.deepEqual(new Set([0, 1, 2, 3].map((seed) => drawn(seed)[1])), new Set([3, 4]));
    places(["Havana", "Macao"], [4, 3]);
    assert.deepEqual([0, 1, 2, 3].map((seed) => drawn(seed)[1]), [4, 4, 4, 4]);
});

// ------------------------------------------------------------ at the ruler's
test("the higher his level, the more captains are far away on purpose: none on the first two, then 20, 40 and 60 percent", () => {
    is_after(SPAIN);
    for (const [level, near, far, where, percent] of [[1, 13, 14, "Pernambuco", 0], [2, 11, 12, "Pernambuco", 0], [3, 15, 16, "Pernambuco", 20], [4, 18, 25, "Goa", 40], [5, 17, 19, "Macao", 60]] as const) {
        NATIONS.forEach((nation) => only(nation));
        are_in("Lisbon", near);
        are_in(where, far);
        has_piracy(level);
        assert.deepEqual(Array.from({ length: 100 }, (_, one) => drawn_captain(dice(one))!.fleet), Array.from({ length: 100 }, (_, one) => (one < percent ? far : near)), `${level}`);
    }
});

test("far away: as the Guild's jobs of his level or of the one below it go; from the next nations as well until there are three; nobody there: somebody near", () => {
    const all_far = (): number[] => [...new Set(Array.from({ length: 12 }, (_, first) => drawn_captain(dice(FAR, first))!.fleet as number))].sort((a, b) => a - b);
    is_after(SPAIN);
    const own = nation_ptr(ITALY);
    NATIONS.forEach((nation) => own.set_friendship(nation, [90, 90, 20, 30, 90, 40, 90][nation]! as u8));
    NATIONS.forEach((nation) => only(nation));
    has_piracy(4);
    are_in("Lisbon", 18);
    assert.deepEqual(all_far(), [18], "nobody is far away");
    are_in("Goa", 25);
    for (const [port, level, is_far] of [["Lisbon", 1, false], ["Pernambuco", 2, false], ["Sofala", 3, true], ["Goa", 4, true], ["Macao", 5, false]] as const) {
        are_in(port, 18);
        assert.equal(level_of_way(ways_from(g.cur_port)[port_called(port)]!), level);
        assert.deepEqual(all_far(), is_far ? [18, 25] : [25], port);
    }
    are_in("Goa", 17, 18, 35, 55); // 17 is too strong for him
    assert.deepEqual(all_far(), [18, 25, 35], "the first three nations");
    are_in("Goa", 26);
    assert.deepEqual(all_far(), [18, 25, 26], "the first two have three");
    assert.deepEqual([0, 1, 2].map((first) => drawn_captain(dice(FAR, first), [fleet_ptr(18).admiral])!.fleet), [25, 26, 35], "not again the one who has lost his fleet");
});

const names_of = (person: number): string => `${text_at(person_ptr(person as PersonId).given_name)} ${text_at(person_ptr(person as PersonId).family_name)}`;
const now = (): FleetWanted => {
    const { mission } = royal;
    assert.ok(mission?.kind === Job.fleet, "he has such a mission");
    return mission;
};
const his_fleet = (): Fleet => fleet_ptr(now().fleet);
const title = (): number => fame_ptr(g.hero_id).title;
type Said = ReturnType<typeof scene>;
const words = ({ questions, last_words }: Said): string => [...questions.map((question) => question.words), last_words].join(" | ");
/** Meet Ruler in his own capital. */
function meets(answers: readonly boolean[] = []): string {
    g.cur_port_economy = port_economy_ptr(g.cur_port);
    g.palace_ruler = noble_ptr((NOBLE_KING_FIRST + (g.hero.nation_flags & 7)) as u8);
    return words(scene(answers, palace_cmd_meet_ruler));
}
function before(seed = 1, hero = 4, after = SPAIN, title_now = 1): void {
    setOption("royal_missions", true);
    is_after(after, hero);
    royal.forget();
    has_fame(FAME);
    fame_ptr(g.hero_id).title = title_now as u8;
    g.set_snr_shared_vars(31 as u16, seed as u16);
}
/** He is in the open sea near a port, and does nothing but wait there. */
function lies_in_wait(fleet: Fleet): boolean {
    const { x, y } = fleet, place = roads_of(fleet.target as PortId);
    return fleet.mission === Order.lie_in_wait && x === place.x && y === place.y && (fleet.flags & IN_PORT) === 0;
}
const beats = (): void => {
    const { captain } = now();
    royal.agree({ ...now(), beaten: Beaten.in_time });
    job.is_fleet_beaten = true;
    person_ptr(captain).fleet = ID_NONE;
};
const items = (): number[] => Array.from({ length: ITEMS }, (_, i) => g.inventory(i as u16) as number).filter((item) => item !== ID_NONE);
function carries(...some: readonly number[]): void {
    for (let i = 0; i < ITEMS; i++) {
        g.set_inventory(i as u16, (some[i] ?? ID_NONE) as ItemId);
    }
}

test("the offer: the script's words, then who he is, his ships and where he was seen; YES: he waits at sea, and the DOS game finds its own mission", () => {
    for (const [after, by] of [[SPAIN, "Our merchant ships are being tormented by the Spanish fleet."], [TURKEY, "Our merchant ships have become a favorite target of the Turkish fleet."], [PIRATES, "Pirates have been attacking our merchant ships."]] as const) {
        for (const seed of some_seeds(6)) {
            before(seed, 4, after);
            has_piracy(3); // there are no weaker pirates
            job.is_fleet_beaten = true; // left over
            const said = meets([YES]), { captain, fleet, face, about, beaten } = now(), { given_name, family_name, portrait } = person_ptr(captain);
            const ships = ships_of_fleet(fleet_ptr(fleet)).length;
            assert.ok(said.includes(`${by} This is slowly becoming a major problem. I want you to beat ${text_at(given_name)} ${text_at(family_name)}! He has ${ships} ships and was last seen in `), said);
            assert.match(said, /^Hello there, .* You look like someone I can count on\. I'd like you to do a task for me\. /);
            assert.match(said, / was last seen in [\w ]+\. Do you accept this duty\? \| If you complete this task, I will give you a new title\.$/);
            assert.deepEqual([about, Math.floor(fleet / 10), fleet_ptr(fleet).admiral, face, beaten], [after, after, captain, portrait, Beaten.no]);
            assert.deepEqual([job.chapter, g.snr_shared.subsection, job.subject, g.snr_shared_flags(0)], [FLEET, 2, after, 1]);
            assert.ok(lies_in_wait(fleet_ptr(fleet)));
        }
    }
    before();
    only(SPAIN, 4);
    has_piracy(1);
    are_in("Lisbon", 14);
    for (let i = 1; i < FLEET_SHIPS; i++) {
        fleet_ptr(14).ships(i).status = 0 as u8;
    }
    assert.match(meets([YES]), /He has 1 ship and was last seen in/);
});

test("NO: the first one in a year is free, the next one costs half; another captain when he asks again; nobody at all: the original's mission", () => {
    before();
    const said = meets([NO]);
    assert.match(said, /I will overlook it this once/);
    assert.deepEqual([fame(), has_mission(), royal.mission], [[...FAME], false, undefined]);
    assert.ok(Array.from({ length: FLEETS.count }, (_, id) => fleet_ptr(id as FleetId)).every(({ mission }) => mission !== Order.lie_in_wait));
    g.snr_shared.section = FLEET;
    g.snr_shared.subsection = OFFER;
    const again = meets([NO, YES]);
    assert.notEqual(again.split("I want you to beat ")[1]!.split("|")[0], said.split("I want you to beat ")[1]!.split("|")[0]);
    assert.deepEqual([fame(), has_mission()], [HALF, false]);
    before();
    NATIONS.forEach((nation) => only(nation));
    assert.match(meets([YES]), /teach the Spanish fleet a lesson\. Do you accept this responsibility\?/);
    assert.deepEqual([royal.mission, job.subject, has_mission()], [undefined, SPAIN, true]);
});

test("what was agreed about him doesn't count for a later mission of the original's against another nation", () => {
    before();
    meets([YES]);
    assert.ok(royal.mission && wanted_captain());
    job.set({ subject: TURKEY as u16 });
    assert.deepEqual([royal.mission, wanted_captain()], [undefined, undefined]);
});

test("home before that: NO goes on, YES costs half and lets the captain sail home, also with the option off", () => {
    for (const is_on of [true, false]) {
        before();
        meets([YES]);
        setOption("royal_missions", is_on);
        const { captain } = now(), fleet = his_fleet();
        assert.equal(meets([NO]), `${names_of(captain)} is still at sea with his fleet. Don't tell me you're going to give up? | `);
        assert.ok(has_mission() && lies_in_wait(fleet));
        assert.match(meets(is_on ? [YES, YES] : [YES]), /Go\. Leave this place\. I no longer wish to see your face\.$/);
        assert.deepEqual([fame(), has_mission(), royal.mission, title()], [HALF, false, undefined, 1]);
        assert.deepEqual([fleet.mission, fleet.target], [Order.go_home, fleet.home_port]);
    }
});

test("somebody else has beaten him: the ruler names another one, and the mission goes on; nobody left: any fleet of that nation, by the script", () => {
    for (const how of ["battle", "record", "fleet"] as const) {
        before();
        meets([YES]);
        const { captain, fleet } = now(), name = names_of(captain);
        if (how === "battle") {
            npc_fleet_defeated(his_fleet());
            assert.equal(now().beaten, Beaten.by_others);
            somebody_loses_fleet(captain, true);
            assert.equal(now().beaten, Beaten.by_others, "only the first time counts");
        } else if (how === "record") {
            person_ptr(captain).portrait = 0xC123 as u16;
            only(SPAIN, ...[1, 2, 5].filter((n) => n !== fleet % 10));
        } else {
            person_ptr(captain).fleet = ID_NONE;
            only(SPAIN, ...[1, 2, 5].filter((n) => n !== fleet % 10));
        }
        const said = meets(), next = now();
        assert.ok(said.startsWith(`| Somebody else has beaten ${how === "record" ? names_of(captain) : name} before you! Then beat ${names_of(next.captain)} for me! He has `) || said.startsWith(`Somebody else has beaten ${name} before you! Then beat ${names_of(next.captain)} for me! He has `), said);
        assert.match(said, /was last seen in [\w ]+\.$/);
        assert.deepEqual([has_mission(), next.beaten, next.fleet === fleet, job.subject], [true, Beaten.no, false, next.about]);
        assert.deepEqual(fame(), [...FAME]);
        assert.ok(lies_in_wait(his_fleet()));
        assert.deepEqual(recent_jobs.save().map(({ about }) => about), [next.captain, captain]);
    }
    before();
    meets([YES]);
    only(SPAIN);
    npc_fleet_defeated(his_fleet());
    meets();
    assert.notEqual(now().about, SPAIN);
    assert.equal(job.subject, now().about, "also for the script");
    before();
    meets([YES]);
    NATIONS.forEach((nation) => only(nation));
    npc_fleet_defeated(his_fleet());
    assert.match(meets(), /Then any Spanish fleet will do\. Beat one of them!$/);
    assert.deepEqual([royal.mission, has_mission(), job.subject], [undefined, true, SPAIN]);
    assert.match(meets([NO]), /I see you haven't yet defeated the Spanish fleet\. Are you a cowardly quitter\?/);
    job.is_fleet_beaten = true;
    assert.match(meets(), /You did a marvelous job defeating the enemy fleet/);
    assert.equal(title(), 2);
});

test("somebody who has lost his fleet and has a new one by now isn't named again", () => {
    for (const seed of some_seeds(8)) {
        before(seed);
        only(SPAIN, 1, 2);
        has_piracy(2);
        meets([YES]);
        const { captain } = now();
        royal.agree({ ...now(), beaten: Beaten.by_others });
        meets();
        assert.notEqual(now().captain, captain);
    }
});

test("beaten: the title, and the Letter of Marque of his own nation; the second time that of the nation that likes him best, but not of the one that he has fought against", () => {
    before();
    carries();
    meets([YES]);
    beats();
    assert.match(meets(), /You did a marvelous job defeating the enemy fleet\. Please accept this title as a reward for your services\..* you shall be known as .*And take our Letter of Marque with you!$/);
    assert.deepEqual([items(), title(), has_mission(), royal.mission, royal.kept], [[MARQUE + ITALY], 2, false, undefined, []]);
    before();
    carries(MARQUE + ITALY);
    [[SPAIN, 150], [HOLLAND, 120], [ENGLAND, 110]].forEach(([nation, points]) => fame_ptr(g.hero_id).set_nation_fame(nation as NationId, points as u8));
    meets([YES]);
    beats();
    assert.match(meets(), /And take the Dutch Letter of Marque with you! I have asked their ruler for it\.$/);
    assert.deepEqual(items(), [MARQUE + ITALY, MARQUE + HOLLAND].toSorted((a, b) => items().indexOf(a) - items().indexOf(b)));
});

// ------------------------------------------------------------ the documents
test("which document: his own nation's; a friend's from 81 points on, the best friend first; none if he has them all, and no permit that is free for him anyway", () => {
    before();
    carries();
    const friends = (...points: readonly number[]): void => points.forEach((one, nation) => fame_ptr(g.hero_id).set_nation_fame(nation as NationId, one as u8));
    friends(80, 80, 80, 80, 80, 80);
    for (const [kind, first] of [["letter", MARQUE], ["permit", PERMIT]] as const) {
        carries();
        assert.equal(document_for(kind), ITALY);
        carries(first + ITALY);
        assert.equal(document_for(kind), undefined, "up to 80 they may seize him");
        friends(80, 81, 80, 80, 80, 80);
        assert.equal(document_for(kind), SPAIN);
        assert.equal(document_for(kind, SPAIN as NationId), undefined);
        friends(90, 91, 80, 95, 200, 95);
        assert.equal(document_for(kind), ENGLAND);
        carries(first + ITALY, first + ENGLAND, first + HOLLAND);
        assert.equal(document_for(kind), SPAIN);
        carries(...[0, 1, 2, 3, 4, 5].map((nation) => first + nation));
        assert.equal(document_for(kind), undefined);
        friends(80, 80, 80, 80, 80, 80);
    }
    carries();
    friends(80, 80, 80, 85, 100, 80);
    royal.kept = [{ item: (MARQUE + ITALY) as ItemId, by: ITALY as NationId }];
    assert.equal(document_for("letter"), ENGLAND, "the ruler keeps his own for him already");
    royal.kept = [];
    fame_ptr(g.hero_id).title = 5 as u8;
    assert.equal(document_for("permit"), ITALY);
    fame_ptr(g.hero_id).title = 6 as u8;
    assert.deepEqual([document_for("permit"), document_for("letter")], [ENGLAND, ITALY]);
});

const APRIL = 3, SEPTEMBER = 8, MARCH = 2;
/** The end of this month. */
function month_ends(month: number): void {
    g.month = month as u8;
    time_season_change();
}
/** Goods for the ruler, all on board; he brings them. */
function brings_goods(title_now: number, best_friend: number): string {
    setOption("royal_missions", true);
    before_ruler(Job.royal_trade, 2);
    royal.forget();
    fame_ptr(g.hero_id).title = title_now as u8;
    fame_ptr(g.hero_id).set_nation_fame(best_friend as NationId, 140 as u8);
    const goods = 20 as u8;
    carries();
    ship_slot_ptr(0).status = 0x10 as u8;
    supply_ptr(0).set_cargo_goods(0, goods);
    supply_ptr(0).set_cargo_qty(0, 50 as u16);
    job.set({ kind: Job.royal_trade, subject: goods, amount: 50 as u16 });
    royal.agree({ kind: Job.royal_trade, about: goods, price: 100 as u16 });
    return meets();
}

test("goods: the Tax Free Permit, that lasts over the end of one half year; bought ones don't", () => {
    const said = brings_goods(1, TURKEY);
    assert.match(said, /you shall be known as .*And take our Tax Free Permit with you! It lasts half a year longer than others\.$/);
    assert.deepEqual([items(), royal.lasting, title()], [[PERMIT + PORTUGAL], [PERMIT + PORTUGAL], 2]);
    g.set_inventory(3 as u16, (PERMIT + SPAIN) as ItemId);
    month_ends(APRIL);
    assert.deepEqual(items(), [PERMIT + SPAIN, PERMIT + PORTUGAL]);
    month_ends(SEPTEMBER);
    assert.deepEqual([items(), royal.lasting], [[PERMIT + PORTUGAL], []]);
    month_ends(MARCH);
    assert.deepEqual(items(), []);
    assert.match(brings_goods(5, TURKEY), /And take the Turkish Tax Free Permit with you! It lasts half a year longer than others\.$/, "Viscount now: his own is free");
});

test("letter, treaty, ports and discoveries bring no document; nor does a mission of the original's", () => {
    before();
    carries();
    setOption("royal_missions", false);
    job.set({ kind: FLEET, subject: SPAIN as u16 });
    g.snr_shared.subsection = 2 as u8;
    job.is_fleet_beaten = true;
    assert.match(meets(), /You did a marvelous job/);
    assert.deepEqual([items(), title()], [[], 2]);
    setOption("royal_missions", true);
    before_ruler(Job.allied_ports, 2);
    job.set({ amount: 1 as u16 });
    assert.match(meets(), /you shall be known as/);
    assert.deepEqual([items(), royal.kept], [[], []]);
});

test("he carries too much: the ruler keeps it, says so at each visit, and gives it as soon as there is room; another ruler doesn't have it", () => {
    before();
    carries(...Array<number>(ITEMS).fill(1));
    meets([YES]);
    beats();
    assert.match(meets(), /And take our Letter of Marque with you! But you carry too much already\. I will keep it for you until your next visit\.$/);
    const kept = [{ item: MARQUE + ITALY, by: ITALY }];
    assert.deepEqual(royal.kept, kept);
    const visit = (nation: number): string => {
        g.cur_port = nation_ptr(nation as NationId).capital_port;
        g.palace_ruler = noble_ptr((NOBLE_KING_FIRST + nation) as u8);
        try {
            return scene([], palace_cmd_meet_ruler).last_words;
        } catch (e) {
            assert.equal(g.snr_panel_count, 0);
            return (e as Error).message.trim(); // his ordinary menu comes afterwards; these are the words before it
        }
    };
    job.set({ ruler_face: 0 as u16 });
    assert.match(visit(ITALY), /^But you carry too much already\./);
    assert.equal(job.ruler_face, noble_ptr((NOBLE_KING_FIRST + ITALY) as u8).portrait, "it's he who says it");
    assert.deepEqual(royal.kept, kept);
    g.set_inventory(7 as u16, ID_NONE);
    assert.doesNotMatch(visit(SPAIN), /kept|carry/);
    assert.deepEqual([royal.kept, g.inventory(7 as u16)], [kept, ID_NONE]);
    g.hero.nation_flags = (g.hero.nation_flags & ~7 | SPAIN) as u8;
    assert.doesNotMatch(visit(ITALY), /kept|carry/, "he has gone over to another nation");
    g.hero.nation_flags = (g.hero.nation_flags & ~7 | ITALY) as u8;
    [g.snr_shared.section, g.snr_shared.subsection] = [Job.debt as u8, 2 as u8]; // the script has nothing to say here
    assert.match(visit(ITALY), /^Here is what I have kept for you\./);
    assert.deepEqual([royal.kept, royal.lasting, g.inventory(7 as u16)], [[], [], MARQUE + ITALY]);
    royal.kept = [{ item: (MARQUE + ITALY) as ItemId, by: ITALY as NationId }];
    assert.doesNotMatch(visit(ITALY), /kept|carry/, "he has got one himself since");
    assert.deepEqual(royal.kept, []);
});

test("a permit that the ruler has kept begins to last when the hero gets it", () => {
    before();
    carries();
    royal.kept = [{ item: (PERMIT + ITALY) as ItemId, by: ITALY as NationId }];
    month_ends(MARCH);
    assert.deepEqual(royal.kept.length, 1);
    meets([NO]);
    assert.deepEqual([items(), royal.lasting, royal.kept], [[PERMIT + ITALY], [PERMIT + ITALY], []]);
});

test("option earned_ships: the ruler's Letter of Marque counts in the ports of its nation, as one from the palace does", () => {
    before();
    carries();
    has_fame([0, 0, 0]);
    g.hero.battle_level = STEPS[1]!.level as u8;
    meets([YES]);
    beats();
    meets();
    assert.deepEqual([items(), title()], [[MARQUE + ITALY], 2]);
    const sells = (nation: number): number[] => {
        const port = port_ptr(g.cur_port);
        port.flags = (port.flags & ~7 | nation) as u8;
        return Array.from({ length: SHIP_TYPES.count }, (_, type) => type).filter((type) => refusal(type as never) === undefined);
    };
    const [with_it, abroad] = [ITALY, SPAIN].map(sells);
    carries();
    assert.deepEqual(sells(ITALY), abroad);
    assert.ok(with_it!.length > abroad!.length, `${abroad} without, ${with_it} with it`);
});

// ------------------------------------------------------------ in the game
/** The hero has the mission from his ruler in Istanbul, and is in the street. */
function* has_mission_now(h: Hands, title_now = 3): Script {
    nation_ptr(TURKEY as NationId).enemy = ITALY as u8;
    yield* is_asked(h, title_now, true, FLEET);
    yield* h.leave();
}
function* audience(h: Hands): Script<string> {
    yield* h.leave();
    move_to(g.hero_fleet.home_port);
    g.time_tick = NOON as u8;
    assert.ok(yield* h.enter(Building.palace));
    const hears = listen();
    yield* meet_ruler(h, false);
    return hears();
}
const sunk = (): number => Outcome.duel_won, left = (): number => Outcome.enemy_left;

test("a battle: a mate says that it was he, and at home there is the title with the letter; if he flees, or it was another fleet of his nation, it goes on, also for the DOS game", () => {
    game(ON, function* (h) {
        yield* has_mission_now(h);
        const { captain, about } = now(), capital = g.cur_port;
        yield* goes_to_sea(h);
        assert.doesNotMatch(yield* fights(h, captain, left), /that was/);
        assert.deepEqual([now().beaten, g.snr_shared_flags(0)], [Beaten.no, 1]);
        const { fleet: other } = captains_of(about).find(({ fleet }) => fleet !== now().fleet)!, { admiral } = fleet_ptr(other);
        assert.doesNotMatch(yield* fights(h, admiral, sunk), /that was/);
        assert.equal(person_ptr(admiral).fleet, ID_NONE);
        assert.deepEqual([now().beaten, g.snr_shared_flags(0)], [Beaten.no, 1], "the script has counted it");
        const friends = fame_ptr(g.hero_id).nation_fame(about), piracy = fame()[1]!;
        const said = yield* fights(h, captain, sunk);
        assert.ok(said.includes(`Commodore, that was ${names_of(captain)}! Now let's go home and tell our ruler.`), said);
        assert.deepEqual([now().beaten, g.snr_shared_flags(0), person_ptr(captain).fleet], [Beaten.in_time, 1 | 4, ID_NONE]);
        assert.ok(fame_ptr(g.hero_id).nation_fame(about) < friends && fame()[1]! > piracy, "it costs and brings what any battle does");
        const { fleet: third } = captains_of(about)[0]!;
        assert.doesNotMatch(yield* fights(h, fleet_ptr(third).admiral, sunk), /that was/, "only once");
        assert.equal(job.is_fleet_beaten, true);
        g.cur_port = capital;
    });
    game(ON, function* (h) {
        yield* has_mission_now(h);
        carries();
        beats();
        assert.match(yield* audience(h), /You did a marvelous job .* you shall be known as .*Letter of Marque/);
        assert.deepEqual([title(), items(), has_mission()], [4, [MARQUE + TURKEY], false]);
    });
});

/** A day of his fleet. */
function day_of(id: FleetId): void {
    g.fleet_skip = id;
    fleet_ai_daily(fleet_ptr(id));
}
test("he is always there: turned round when something has sent him home, but not against a story; and nobody waits who isn't wanted any more", () => {
    for (const options of [ON, [...ON, "livelier_seas"]] as const) {
        game(options, function* (h) {
            yield* has_mission_now(h);
            const { fleet: id } = now(), fleet = his_fleet(), port = fleet.target;
            for (let day = 0; day < 40; day++) {
                day_of(id);
            }
            assert.ok(lies_in_wait(fleet) && fleet.target === port);
            fleet.mission = Order.go_home;
            day_of(id);
            assert.ok(lies_in_wait(fleet));
            [fleet.mission, fleet.flags] = [Order.hunt_for_good, (ACTIVE | OF_STORY) as u8];
            day_of(id);
            assert.equal(fleet.mission, Order.hunt_for_good);
            fleet.flags = ACTIVE as u8;
            day_of(id);
            assert.ok(lies_in_wait(fleet));
            g.snr_shared.section = g.snr_shared.subsection = 0 as u8; // as after the hero's exile
            day_of(id);
            assert.equal(fleet.mission, Order.go_home);
        });
    }
    game(OFF, function* () {
        const fleet = fleet_ptr(45);
        [fleet.mission, fleet.flags] = [Order.lie_in_wait, ACTIVE as u8];
        day_of(45);
        assert.equal(fleet.mission, Order.lie_in_wait, "without the options nothing is new");
    });
});

test("Treat in any Pub and the waitress: near which port he is, or that somebody else was faster; the journal names him, and with the option off it reads as in the original", () => {
    game(ON, function* (h) {
        yield* has_mission_now(h);
        const { captain, about } = now(), name = names_of(captain), port = port_name(his_fleet().target as PortId);
        const treats = function* (town: string): Script<string> {
            yield* h.leave();
            move_to(port_called(town));
            yield* into(h, Building.pub);
            const hears = listen();
            yield* treat(h);
            yield* h.back_to(MenuOf.pub);
            return hears();
        };
        const asks = (): string => scene([], waitress_job_info).last_words;
        const near = `${name}? His fleet was seen near ${port}.`;
        for (const town of ["London", "Athens", "Lisbon"]) {
            const said = yield* treats(town);
            assert.ok(said.includes(near) && /\d+@[NS] ?\d+@[EW]/.test(said), said);
        }
        const attached = asks();
        assert.ok(attached.startsWith(`${near} I believe it's around`), attached);
        royal.agree({ ...now(), beaten: Beaten.by_others });
        assert.equal(asks(), `${name}? Somebody else was faster. He has lost his fleet.`);
        royal.agree({ ...now(), beaten: Beaten.in_time });
        assert.equal(asks(), "You have done everything. Now your ruler is waiting for you!");
        royal.agree({ ...now(), beaten: Beaten.no });
        assert.deepEqual(journal_entries().at(-1)!.slice(1), [30, about, captain, now().face]);
        assert.match(journal(), new RegExp(`Ordered to defeat ${name} and his fleet\\.`));
        const person = person_ptr(captain), { portrait } = person;
        person.portrait = (portrait + 1) as u16;
        assert.match(journal(), /Ordered to vanquish Italy's fleet\./, "his record is somebody else's");
        person.portrait = portrait;
        setOption("royal_missions", false);
        assert.match(journal(), /Ordered to vanquish Italy's fleet\./);
        assert.ok(wanted_captain(), "he still has the mission");
    });
    game(ON, function* (h) {
        yield* has_mission_now(h);
        const name = names_of(now().captain);
        npc_fleet_defeated(his_fleet());
        yield* into(h, Building.pub);
        const hears = listen();
        yield* treat(h);
        assert.ok(hears().includes(`${name}? Somebody else was faster. He has lost his fleet.`));
        yield* h.back_to(MenuOf.pub);
        const { captain } = now();
        assert.match(yield* audience(h), /Somebody else has beaten .* Then beat /);
        assert.notEqual(now().captain, captain);
        assert.deepEqual(journal_entries().at(-1)!.slice(1), [30, now().about, now().captain, now().face]);
        yield* into(h, Building.pub);
        royal.agree({ ...now(), beaten: Beaten.in_time });
        const again = listen();
        yield* treat(h);
        assert.doesNotMatch(again(), /Somebody else was faster|was seen near/);
    });
});

// ------------------------------------------------------------ saved games
test("a saved game keeps the captain and the documents; the slot alone, as the DOS game leaves it, is the original's mission: any fleet of the nation", () => {
    for (const step of ["sought", "beaten"] as const) {
        let state: ReturnType<typeof royal.save> | undefined;
        const file = game(ON, function* (h) {
            yield* has_mission_now(h);
            if (step === "beaten") {
                beats();
            }
            royal.kept = [{ item: (MARQUE + ENGLAND) as ItemId, by: TURKEY as NationId }];
            royal.lasting = [(PERMIT + TURKEY) as ItemId];
            state = royal.save();
            at_home(3);
            yield* save(h, 2);
        });
        for (const options of [ON, OFF] as readonly (readonly OptionId[])[]) {
            game(options, function* () {
                assert.deepEqual([royal.save(), royal.mission, job.is_fleet_beaten], [state, state!.mission, step === "beaten"]);
            }, { file, slot: 2 });
        }
        game(ON, function* (h) {
            assert.deepEqual([royal.mission, royal.kept, royal.lasting, job.is_fleet_beaten, job.subject], [undefined, [], [], step === "beaten", ITALY]);
            at_home(3);
            assert.match(yield* audience(h), step === "beaten" ? /You did a marvelous job.* you shall be known as/ : /I see you haven't yet defeated the Italian fleet\./);
        }, { file: file.slice(0, FILE), slot: 2 });
    }
});

test("a saved game keeps the documents also without a mission", () => {
    const file = game(ON, function* (h) {
        yield* h.leave();
        royal.lasting = [(PERMIT + TURKEY) as ItemId];
        yield* save(h, 2);
    });
    game(OFF, function* () {
        assert.deepEqual([royal.mission, royal.kept, royal.lasting], [undefined, [], [PERMIT + TURKEY]]);
    }, { file, slot: 2 });
});

test("what doesn't look right in a saved game is left out", () => {
    const file = game(ON, function* (h) {
        yield* has_mission_now(h);
        yield* save(h, 2);
    });
    const slots = file.subarray(0, FILE), extras = readExtras(file.subarray(FILE))!;
    const loads = (block: object, check: () => void): void => {
        game(ON, function* () {
            check();
        }, { file: Uint8Array.from([...slots, ...writeExtras({ 3: { ...extras[3]!, royal_missions: { v: 1, ...block } } })]), slot: 2 });
    };
    const right = { kind: 12, about: 4, captain: 42, fleet: 41, face: 79, beaten: 0 };
    const missions: readonly (readonly [mission: object, is_right: boolean])[] = [
        [right, true], [{ ...right, beaten: 1 }, true], [{ ...right, beaten: 3 }, true], [{ ...right, beaten: 2 }, false], [{ ...right, beaten: 4 }, false], [{ ...right, kind: 13 }, false], [{ ...right, about: 3 }, false],
        [{ ...right, fleet: 40 }, false], [{ ...right, about: 7, fleet: 70 }, false], [{ ...right, about: 6, fleet: 69 }, true], [{ ...right, captain: 120 }, false], [{ ...right, captain: 119 }, true], [{ ...right, face: -1 }, false],
        [{ ...right, face: undefined }, false],
    ];
    for (const [mission, is_right] of missions) {
        loads({ mission }, () => assert.deepEqual(royal.save().mission, is_right ? mission : null, JSON.stringify(mission)));
    }
    const kept = [{ item: 29, by: 0 }, { item: 40, by: 5 }, { item: 28, by: 0 }, { item: 41, by: 0 }, { item: 30, by: 6 }, { item: 30 }, 7, null];
    loads({ documents: { kept, lasting: [35, 28, 41, "x", null, 40] } }, () => assert.deepEqual([royal.kept, royal.lasting], [kept.slice(0, 2), [35, 40]]));
    for (const documents of [undefined, 5, null, [], { kept: 3, lasting: {} }]) {
        loads({ documents }, () => assert.deepEqual([royal.kept, royal.lasting], [[], []]));
    }
});
