// Option `guild_jobs` (decomp repo, docs/port/guild_pirates.md): one pirate by name, the stronger the more piracy fame the hero has; any Guild pays for him.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { TURN } from "../scripts/bot/battle.ts";
import { sleep, treat } from "../scripts/bot/crew.ts";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, save } from "../scripts/bot/hands.ts";
import { sail_near, sail_to } from "../scripts/bot/sea.ts";
import { is_sea, way_to_port, WIDTH } from "../scripts/bot/world.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, PersonId, PortId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, PERSONS, PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import type { Fleet, Person, ShipSlot } from "../src/game/gen/types.ts";
import { fleet_captain_loses_fleet } from "../src/game/main_exe/battle/ending.ts";
import { Outcome, ships_of } from "../src/game/main_exe/battle/units.ts";
import { LogKind } from "../src/game/main_exe/core/journal.ts";
import { calendar_monthly_maintenance, time_fleet_formation } from "../src/game/main_exe/core/month.ts";
import { OUR_TEXTS } from "../src/game/main_exe/core/our_texts.ts";
import { fame_ptr, fleet_ptr, person_ptr, port_ptr, ship_slot_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { port_near } from "../src/game/main_exe/port/debt_offers.ts";
import { day_in_months, Job, job } from "../src/game/main_exe/port/job.ts";
import { months_there, port_level } from "../src/game/main_exe/port/job_offers.ts";
import { is_waited_for, own_offers } from "../src/game/main_exe/port/job_talks.ts";
import { Beaten, job_terms, job_terms_in_file } from "../src/game/main_exe/port/job_terms.ts";
import { drawn_pirate, PIRATE_LEVELS, pirates_by_strength, pirates_of_level, pirates_seen, port_of_pirate, type Seen, ships_of_fleet } from "../src/game/main_exe/port/pirate_offers.ts";
import { wanted_day } from "../src/game/main_exe/port/hunts.ts";
import { guest_tells_of_pirate, keep_ships, pirate_hunt_after_battle, pirate_loses_fleet } from "../src/game/main_exe/port/pirates.ts";
import { fleet_recalc_strength } from "../src/game/main_exe/port/ships.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { Weather } from "../src/game/main_exe/sea/sea_state.ts";
import { fleet_auto_battle, npc_fleet_defeated } from "../src/game/main_exe/world/fleet_battle.ts";
import { go_home, lie_in_wait } from "../src/game/main_exe/world/orders.ts";
import { EXISTS } from "../src/game/main_exe/world/persons.ts";
import { nearest_by_sea, roads_of, ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import { STEPS } from "../src/game/shared/rules.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, journal_entries, listen, move_to, options_off, port_called, port_name, start_file, text_at } from "./bot_game.ts";
import { fame_of, fights, given_up, goes_to_sea, GUILD_MENU, has_fame, has_offers, into, into_guild, JOB_ASSIGNMENT, some_seeds, too_late, TOP } from "./guild_game.ts";

afterEach(options_off);
const OPTION = ["guild_jobs"] as const, WITH_JOURNAL = [...OPTION, "journal_jobs"] as const;
const GIVEN_UP = 19, DONE = 20, LATE = 21, FAILED = 22; // in the journal
const PIRATES = Job.pirates - 1; // in the list of offers
const ACTIVE = 0x01, IN_PORT = 0x10, OF_STORY = 0x40; // fleet_t.flags
const FIRST = 61, END = 70;

const fame = (): readonly number[] => [fame_ptr(g.hero_id).trade, fame_ptr(g.hero_id).piracy];
const has_piracy = (piracy: number): void => {
    has_fame(0);
    fame_ptr(g.hero_id).piracy = piracy as u16;
};
const pirate = (): Person => person_ptr(job.target as PersonId);
const fleet_of_pirate = (): Fleet => fleet_ptr(job_terms.now!.pirate!.fleet);
const names_of = ({ given_name, family_name }: Person): string => `${text_at(given_name)} ${text_at(family_name)}`;
const ended = (how: number): void => assert.deepEqual(journal_entries().at(-1), [LogKind.job_over, how, Job.pirates, 0, 0]);
const is_over = (): boolean => job.chapter === 0 && job_terms.now === undefined;
const has_days = (days: number): void => job.set({ deadline: (day_in_months(0) + days) as u16 });
const id_of = ({ p }: Fleet): number => (p - fleet_ptr(0).p) / (fleet_ptr(1).p - fleet_ptr(0).p);
const ids = (fleets: readonly Fleet[]): number[] => fleets.map(id_of);

/** These pirates lie in this port now. */
function lie_in(port: string, first = FIRST, end = END): void {
    const { x, y } = port_ptr(port_called(port));
    for (let id = first; id < end; id++) {
        const fleet = fleet_ptr(id as FleetId);
        [fleet.x, fleet.y, fleet.flags] = [x, y, (fleet.flags | IN_PORT) as u8];
    }
}
/** The ways from each port, which are always the same. */
const ways: (readonly u16[])[] = [];
/** All that there are, for the Guild of this port; or as if they were all beside it. */
const seen_here = (): Seen[] => pirates_seen(ways[g.cur_port] ??= ways_to_ports());
const seen_beside = (): Seen[] => pirates_seen(Array<u16>(PORT_SUPPLY_FIRST).fill(0));
/**
 * Asks the Guild about the first pirate in the list, on the level for so much piracy fame; all of them are in Athens, near enough for any level. Returns what it has said; the hero is still there.
 */
function* takes_job(h: Hands, piracy = TOP, says_yes = true): Script<string> {
    has_piracy(piracy);
    lie_in("Athens");
    yield* into_guild(h);
    const level = STEPS.findLastIndex(({ fame: least }) => piracy >= least), pirates = seen_here();
    const seed = Array.from({ length: 1000 }, (_, i) => i).find((one) => drawn_pirate(one as u16, pirates, [])!.payment === PIRATE_LEVELS[level]!.payment)!;
    has_offers([PIRATES, PIRATES, PIRATES], [seed, 2, 3]);
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    const hears = listen();
    yield* h.answer({ item: 0 });
    yield* h.until(() => h.sees_yes_no);
    const says = hears();
    yield* h.say(says_yes);
    return says;
}
/** The script draws three new jobs when the hero has none. */
const forgets_offers = (): void => has_offers([99, 99, 99]);
const has_new_offers = (): boolean => [0, 1, 2].every((i) => g.snr_shared_vars(i as u16) < 5);
/** Goes into the Guild of this port. Returns what is said before its menu. */
function* hears_guild(h: Hands, port = "Lisbon"): Script<string> {
    yield* h.leave();
    move_to(port_called(port));
    const hears = listen();
    yield* into_guild(h);
    assert.ok(h.sees_menu(GUILD_MENU));
    return hears();
}
/** Job Assignment while he has the job. Returns what the Guild says up to its question. */
function* asks_about_job(h: Hands, gives_up: boolean): Script<string> {
    yield* into_guild(h);
    const hears = listen();
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    yield* h.until(() => h.sees_yes_no);
    const asks = hears();
    forgets_offers();
    yield* h.say(gives_up);
    yield* h.until(() => h.sees_menu(GUILD_MENU));
    assert.match(hears(), /^1522 [^?!]* Job Assignment Country Info$/, "that was all");
    assert.equal(has_new_offers(), gives_up);
    return asks;
}
function* treats(h: Hands, port: string): Script<string> {
    yield* h.leave();
    move_to(port_called(port));
    yield* into(h, Building.pub);
    const hears = listen();
    yield* treat(h);
    return hears();
}
/** What happens to the pirate's flagship, and how the battle ends. */
const ENDS: Readonly<Record<string, readonly [(flagship: ShipSlot) => void, number]>> = {
    sunk: [(flagship) => { flagship.status = 0 as u8; }, Outcome.victory],
    no_durability: [(flagship) => { flagship.durability = 0 as u8; }, Outcome.victory],
    no_crew: [(flagship) => { flagship.sailors = 0 as u16; }, Outcome.victory],
    duel_won: [() => {}, Outcome.duel_won],
    enemy_left: [() => {}, Outcome.enemy_left],
    hero_left: [() => {}, Outcome.hero_left],
    nightfall: [() => {}, Outcome.nightfall],
    surrendered: [() => {}, Outcome.surrendered],
};
function* battle(h: Hands, how: string, enemy = job.target as PersonId): Script<string> {
    const [happens, outcome] = ENDS[how]!;
    return yield* fights(h, enemy, (flagship) => {
        happens(flagship);
        return outcome;
    });
}
/** Another pirate than the wanted one. */
const other_pirate = (): PersonId => pirates_by_strength().find(({ admiral }) => admiral !== job.target)!.admiral;

// ------------------------------------------------------------ who it is
test("a new game: five weaker pirates and four stronger ones, never Antonio Khan's fleet", () => {
    game([], function* () {
        assert.deepEqual(ids(pirates_by_strength()), [62, 69, 64, 61, 63, 68, 66, 67, 65], "by battle level");
        assert.deepEqual([1, 2, 3, 4, 5].map((level) => ids(pirates_of_level(level as u16, seen_beside()).map(({ fleet }) => fleet)).toSorted()), [[61, 62, 63, 64, 69], [61, 62, 63, 64, 69], [61, 62, 63, 64, 69], [66, 68], [65, 67]]);
        person_ptr(fleet_ptr(62).admiral).battle_level = person_ptr(fleet_ptr(69).admiral).battle_level;
        assert.deepEqual(ids(pirates_by_strength()).slice(0, 2), [62, 69], "of the same level the one whose ships are weaker");
        fleet_ptr(69).ships(0).durability = 1 as u8;
        fleet_ptr(69).ships(1).durability = 1 as u8;
        assert.deepEqual(ids(pirates_by_strength()).slice(0, 2), [69, 62]);
        const khan = fleet_ptr(60), { admiral } = fleet_ptr(69);
        [khan.flags, khan.admiral, khan.ships(0).status, khan.ships(0).durability] = [ACTIVE as u8, admiral, 0x10 as u8, 50 as u8];
        assert.equal(pirates_by_strength().length, 9);
    });
});

test("fewer pirates: the halves are made of those that there are; one that a story needs, or has no ships or no commander, isn't one", () => {
    game([], function* () {
        const levels = (): number[][] => [3, 4, 5].map((level) => ids(pirates_of_level(level as u16, seen_beside()).map(({ fleet }) => fleet)));
        fleet_ptr(63).flags = (fleet_ptr(63).flags | OF_STORY) as u8;
        assert.deepEqual(levels(), [[62, 69, 64, 61], [68, 66], [67, 65]]);
        person_ptr(fleet_ptr(62).admiral).nation_flags = 0 as u8;
        for (let i = 0; i < FLEET_SHIPS; i++) {
            fleet_ptr(69).ships(i).status = 0 as u8;
        }
        assert.deepEqual(levels(), [[64, 61, 68], [66, 67], [67, 65]], "the one in the middle is a weaker one");
        fleet_captain_loses_fleet(fleet_ptr(65).admiral);
        fleet_captain_loses_fleet(fleet_ptr(66).admiral);
        assert.deepEqual(levels(), [[64, 61], [68, 67], [68, 67]]);
        fleet_captain_loses_fleet(fleet_ptr(68).admiral);
        fleet_captain_loses_fleet(fleet_ptr(67).admiral);
        fleet_captain_loses_fleet(fleet_ptr(61).admiral);
        assert.deepEqual(levels(), [[64], [], []]);
    });
});

/** Where the pirates of a new game are at home, and after some months lie in port most of the time. */
function sail_home(): void {
    ["Caracas", "Cartegena", "Havana", "Margarita", "Algiers", "Algiers", "Tunis", "Tunis", "Tunis"].forEach((port, i) => lie_in(port, FIRST + i, FIRST + i + 1));
}
test("in every port, at the beginning and when all are at home: one of the two nearest of the level and not too far away, with its ships, gold and fame, twice the time for the way and a month", () => {
    for (const at_home of [false, true]) {
        game(OPTION, function* () {
            const fames = [...STEPS.flatMap((_, i) => (i > 0 ? [fame_of(i + 1) - 1, fame_of(i + 1)] : [0])), 50_000], tries = 10, nearer_than_he = [0, 0];
            const how = { own: 0, up: 0, lower: 0, none: 0, none_there: 0 };
            if (at_home) {
                sail_home();
            }
            for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
                move_to(port);
                const seen = seen_here(), highest = port_level();
                for (const [i, piracy] of fames.entries()) {
                    has_piracy(piracy);
                    const most = Math.min((i >> 1) + 1, highest), names = new Set<number>();
                    for (let seed = 0; seed < tries; seed++) {
                        const others = seed % 3 === 0 ? [...names].slice(0, 1) as PersonId[] : [], one = drawn_pirate((seed * 977) as u16, seen, others);
                        const there = (level: number): Seen[] => pirates_of_level(level as u16, seen).filter(({ fleet }) => !others.includes(fleet.admiral));
                        const best = [5, 4, 3, 2, 1].find((level) => level <= most && there(level).length > 0);
                        if (!one) {
                            how[best === undefined ? "none_there" : "none"]++; // else a lower level by chance, and there isn't anybody
                            continue;
                        }
                        const level = PIRATE_LEVELS.findIndex(({ payment }) => payment === one.payment) + 1, terms = PIRATE_LEVELS[level - 1]!, all = there(level);
                        const { fleet, way } = all.find(({ fleet: { admiral } }) => admiral === one.pirate)!, nearer = all.filter((other) => other.way < way);
                        assert.ok(level <= Math.min(most + 1, highest) && way < (level > 3 ? 155 : 85) && nearer.length < 2, `level ${level} with ${piracy} in ${port_name(port)}: ${id_of(fleet)}, ${way}`);
                        assert.deepEqual([one.port, one.fame, one.ships, one.months], [port_of_pirate(fleet), terms.fame, Math.min(terms.ships, ships_of_fleet(fleet).length), months_there(way) + 1]);
                        how[level === best ? "own" : level > most ? "up" : "lower"]++;
                        names.add(one.pirate);
                        nearer_than_he[nearer.length]!++;
                    }
                }
            }
            const drawn = how.own + how.up + how.lower + how.none;
            assert.ok(how.own > 0.8 * drawn && how.up > 0 && how.up < 0.1 * drawn && how.lower > 0 && how.none > 0 && how.none_there > 2000, JSON.stringify(how));
            assert.ok(nearer_than_he.every((times) => times > 500), `the nearest and the second: ${nearer_than_he.join()}`);
            assert.deepEqual(PIRATE_LEVELS.map(({ ships, days, payment, fame: points }) => [ships, days, payment, points]), [
                [2, 8, 10_000, 100], [4, 8, 30_000, 200], [10, 8, 80_000, 400], [10, 15, 150_000, 700], [10, 15, 250_000, 1200],
            ]);
        });
    }
});

test("only somebody near: at the beginning no Guild of Europe has a pirate for a beginner, later half of the world has none", () => {
    game(OPTION, function* () {
        const guilds = (level: number): string[] => Array.from({ length: PORT_SUPPLY_FIRST }, (_, id) => id as PortId).filter((port) => {
            move_to(port);
            return Array.from({ length: Math.min(level, port_level()) }, (_, i) => i + 1).some((one) => pirates_of_level(one as u16, seen_here()).length > 0);
        }).map(port_name);
        const in_europe = (names: readonly string[]): string[] => names.filter((name) => port_called(name) < 42);
        assert.deepEqual([1, 3, 5].map((level) => guilds(level).length), [35, 35, 49]);
        assert.deepEqual(in_europe(guilds(3)), []);
        assert.deepEqual(["Lisbon", "Istanbul", "London", "Copenhagen"].filter((name) => guilds(5).includes(name)), ["Lisbon", "Istanbul", "London"]);
        sail_home();
        assert.deepEqual([1, 3, 5].map((level) => [guilds(level).length, in_europe(guilds(level)).length]), [[47, 31], [47, 31], [51, 35]]);
        // 8 days and a half are too far for the weaker ones, 15 and a half for the stronger
        const at = (way: number): number[] => [3, 4, 5].map((level) => pirates_of_level(level as u16, pirates_seen(Array<u16>(PORT_SUPPLY_FIRST).fill(way as u16))).length);
        assert.deepEqual([84, 85, 154, 155].map(at), [[5, 2, 2], [0, 2, 2], [0, 2, 2], [0, 0, 0]]);
    });
});

test("nobody near of a level: one of the next lower level that has somebody, never one of a higher level instead", () => {
    game(OPTION, function* () {
        const levels = (piracy: number): number[] => {
            has_piracy(piracy);
            const seen = seen_here(), all = Array.from({ length: 200 }, (_, seed) => drawn_pirate(seed as u16, seen, [])?.payment);
            return [...new Set(all.map((gold) => PIRATE_LEVELS.findIndex(({ payment }) => payment === gold) + 1))].toSorted();
        };
        lie_in("Macao");
        assert.deepEqual([levels(0), levels(TOP)], [[0], [0]]);
        lie_in("Athens", 65, 66); // the strongest of all
        assert.deepEqual([levels(0), levels(fame_of(4) - 1), levels(fame_of(4)), levels(TOP)], [[0], [0], [0, 5], [0, 5]], "for level 4 only one time in ten");
        lie_in("Macao", 65, 66);
        lie_in("Athens", 62, 63); // the weakest
        assert.deepEqual([levels(0), levels(fame_of(3)), levels(TOP)], [[1, 2], [1, 2, 3], [1, 2, 3]]);
        keep_ships(fleet_ptr(62), 4 as u16);
        assert.deepEqual([levels(0), levels(fame_of(3)), levels(TOP)], [[1, 2], [1, 2], [1, 2]], "he has too few ships for level 3");
    });
});

test("trade fame and a title don't count", () => {
    game(OPTION, function* () {
        fame_ptr(g.hero_id).piracy = (fame_of(2) - 1) as u16;
        has_fame(50_000, 9);
        lie_in("Athens");
        const seen = seen_here(), pays = Array.from({ length: 200 }, (_, seed) => drawn_pirate(seed as u16, seen, [])!.payment);
        assert.ok(pays.every((gold) => gold <= 30_000) && pays.filter((gold) => gold === 10_000).length > 160);
    });
});

/** All pirates have so many ships at most, until `back`. */
function lose_ships(most: number): { pirates_have: number[]; back: () => void } {
    const fleets = Array.from({ length: END - FIRST }, (_, i) => fleet_ptr((FIRST + i) as FleetId)), before = fleets.map((fleet) => ships_of_fleet(fleet).map((ship) => [ship, ship.status] as const));
    fleets.forEach((fleet) => keep_ships(fleet, most as u16));
    return { pirates_have: fleets.map((fleet) => ships_of_fleet(fleet).length), back: () => before.flat().forEach(([ship, status]) => (ship.status = status)) };
}
test("a pirate who has lost most of his ships is only a job of a lower level; there is one as long as there is a pirate", () => {
    game(OPTION, function* () {
        has_piracy(fame_of(3));
        lie_in("Athens");
        const pays = (): number[] => {
            const seen = seen_here();
            return [...new Set(Array.from({ length: 300 }, (_, seed) => drawn_pirate(seed as u16, seen, [])?.payment ?? 0))].toSorted((a, b) => a - b);
        };
        assert.deepEqual(pays(), [10_000, 30_000, 80_000, 150_000]);
        for (const [most, best, all] of [[5, 250_000, [10_000, 30_000, 80_000, 150_000]], [4, 30_000, [10_000, 30_000]], [3, 30_000, [10_000, 30_000]], [1, 10_000, [10_000]]] as const) {
            const { pirates_have, back } = lose_ships(most);
            assert.deepEqual([pirates_have, pays()], [Array<number>(9).fill(most), all], `${most} ships`);
            has_piracy(TOP);
            assert.equal(pays().at(-1), best);
            has_piracy(fame_of(3));
            back();
        }
        for (let id = FIRST; id < END; id++) {
            keep_ships(fleet_ptr(id as FleetId), 4 as u16);
        }
        assert.deepEqual(pays(), [10_000, 30_000]);
        for (let id = FIRST; id < END; id++) {
            keep_ships(fleet_ptr(id as FleetId), 2 as u16);
        }
        assert.deepEqual(pays(), [10_000]);
        for (let id = FIRST; id < END; id++) {
            if (id !== 65) {
                fleet_captain_loses_fleet(fleet_ptr(id as FleetId).admiral);
            }
        }
        assert.deepEqual(pays(), [10_000], "the last one, however strong he is");
        assert.equal(drawn_pirate(5 as u16, seen_here(), [fleet_ptr(65).admiral]), undefined);
        fleet_captain_loses_fleet(fleet_ptr(65).admiral);
        assert.deepEqual(pays(), [0]);
    });
});

test("nobody near a port that the story hides: at sea it is the next one that counts", () => {
    game(OPTION, function* () {
        has_piracy(0);
        const sakai = port_called("Sakai"), nagasaki = port_called("Nagasaki"), hides = (is_hidden: boolean): void => {
            for (const port of [sakai, nagasaki]) {
                port_ptr(port).flags = (port_ptr(port).flags & ~0x20 | (is_hidden ? 0x20 : 0)) as u8;
            }
        };
        const drawn = (): (string | undefined)[] => {
            const one = drawn_pirate(1 as u16, seen_here(), []);
            return one ? [port_name(one.port)] : [];
        };
        move_to(port_called("Zeiton"));
        lie_in("Sakai");
        hides(true);
        assert.deepEqual(drawn(), []);
        hides(false);
        assert.deepEqual(drawn(), ["Sakai"], "it is one like the others");
        const { x, y } = roads_of(sakai);
        for (let id = FIRST; id < END; id++) {
            const fleet = fleet_ptr(id as FleetId);
            [fleet.x, fleet.y, fleet.flags] = [x, y, ACTIVE as u8];
        }
        assert.deepEqual([drawn(), port_name(port_of_pirate(fleet_ptr(61)))], [["Sakai"], "Sakai"]);
        hides(true);
        assert.equal(port_name(port_of_pirate(fleet_ptr(61))), "Zeiton");
        assert.deepEqual(drawn(), ["Zeiton"]);
    });
});

// ------------------------------------------------------------ the offer, and his ships
test("taken: who he is, how many ships he has left, where he was seen, what any Guild pays; and what the DOS game finds", () => {
    for (const [level, ships, payment, points] of [[1, 2, 10_000, 100], [2, 4, 30_000, 200], [3, 10, 80_000, 400], [4, 10, 150_000, 700], [5, 10, 250_000, 1200]] as const) {
        game(WITH_JOURNAL, function* (h) {
            g.set_snr_shared_flags(0 as u16, 0xFF as u8); // left by another job
            g.set_snr_shared_vars(23 as u16, 2 as u16);
            const before = Array.from({ length: 10 }, (_, i) => ships_of_fleet(fleet_ptr((60 + i) as FleetId)).length), says = yield* takes_job(h, fame_of(level));
            const fleet = fleet_of_pirate(), id = id_of(fleet), left = Math.min(ships, before[id - 60]!), { months } = job, deadline = job_terms.now!;
            assert.match(says, new RegExp(`There are so many pirates around here lately, .*Get rid of ${names_of(pirate())} for me\\. He has ${left} ships and was last seen in [\\w ]+\\.`));
            assert.match(says, new RegExp(`If you beat him within ${months} months, any Guild will pay you ${payment} gold\\. Will you do it\\?`));
            assert.deepEqual(Array.from({ length: 10 }, (_, i) => ships_of_fleet(fleet_ptr((60 + i) as FleetId)).length), before.map((count, i) => (i + 60 === id ? left : count)), "only he has lost ships");
            assert.deepEqual([job.chapter, job.kind, job.port, job.amount, job.fame, g.snr_shared_vars(21 as u16), job.subject, g.snr_shared_vars(23 as u16), g.snr_shared.subsection], [4, 4, g.cur_port, 1, points, Math.min(payment, 32_767), 6, 0, 0]);
            assert.deepEqual([job.deadline, g.snr_shared_flags(0 as u16)], [day_in_months(months as u16), 0xF3]);
            assert.deepEqual(deadline, { kind: 4, port: g.cur_port, about: job.target, payment, pirate: { fleet: id, face: pirate().portrait, beaten: Beaten.no } });
            assert.deepEqual(journal_entries().at(-1), [LogKind.job_pirates, months, 1, job.target, pirate().portrait]);
        });
    }
    game(WITH_JOURNAL, function* (h) {
        const strength = (): number[] => Array.from({ length: 10 }, (_, i) => ships_of_fleet(fleet_ptr((60 + i) as FleetId)).length), before = strength();
        yield* takes_job(h, 0, false);
        assert.deepEqual([is_over(), strength(), journal_entries().filter(([kind]) => kind === LogKind.job_pirates)], [true, before, []], "NO changes nothing");
    });
});

test("the ships that he has lost: the last ones, never the flagship, nor the first place that the game fills up; and the records are right", () => {
    game([], function* () {
        const fleet = fleet_ptr(61), places = (): number[] => Array.from({ length: FLEET_SHIPS }, (_, i) => i).filter((i) => (fleet.ships(i).status & 0x80 || fleet.ships(i).status) !== 0);
        const kept = (flagship: number, most: number, gone: readonly number[] = []): number[] => {
            for (let i = 0; i < FLEET_SHIPS; i++) {
                const ship = fleet.ships(i), model = fleet_ptr(68).ships(0);
                [ship.status, ship.durability, ship.sailors] = [(gone.includes(i) ? 0 : model.status) as u8, 10 as u8, 5 as u16];
                ship.max_durability = (i === flagship ? 90 : 50) as u8;
            }
            fleet.flags = ACTIVE as u8;
            keep_ships(fleet, most as u16);
            assert.equal(fleet.power, Math.floor((10 * places().length + 4) / 5));
            assert.equal(fleet.flags, ACTIVE);
            return places();
        };
        assert.deepEqual([kept(0, 2), kept(4, 2), kept(9, 2), kept(4, 4), kept(1, 4), kept(4, 1), kept(4, 10)], [[0, 1], [0, 4], [0, 9], [0, 1, 2, 4], [0, 1, 2, 3], [4], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]]);
        assert.deepEqual([kept(-1, 1), kept(4, 2, [0, 1, 7]), kept(4, 4, [5, 6, 7, 8, 9]), kept(4, 10, [2])], [[0], [2, 4], [0, 1, 2, 4], [0, 1, 3, 4, 5, 6, 7, 8, 9]]);
    });
});

test("they don't come back at the end of the month; after he was beaten his fleet starts again as any other", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        const fleet = fleet_of_pirate(), { target } = job, before = ships_of_fleet(fleet).map(({ p }) => p);
        for (let month = 0; month < 6; month++) {
            time_fleet_formation();
            calendar_monthly_maintenance();
            assert.deepEqual([ships_of_fleet(fleet).map(({ p }) => p), fleet.admiral], [before, target]);
        }
        fleet_captain_loses_fleet(target as PersonId);
        for (let month = 0; month < 12 && fleet.admiral === ID_NONE; month++) {
            time_fleet_formation();
        }
        const captain = person_ptr(fleet.admiral), ships = ships_of_fleet(fleet);
        assert.ok(ships.length > 2 && captain.fleet === id_of(fleet) && (fleet.flags & ACTIVE) !== 0);
        assert.ok(ships.every((ship) => ship.sailors > 0 && ship.durability === ship.max_durability && ship.durability > 0));
        fleet_recalc_strength(fleet);
        assert.equal(fleet.power, Math.floor((ships.reduce((sum, { durability }) => sum + durability, 0) + 4) / 5));
    });
});

test("one with a single ship", () => {
    game(OPTION, function* (h) {
        lose_ships(1);
        assert.match(yield* takes_job(h, 0), /He has 1 ship and was last seen in/);
        assert.equal(ships_of_fleet(fleet_of_pirate()).length, 1);
    });
});

// ------------------------------------------------------------ beaten
/** Somebody takes his fleet from him while the hero is ashore. */
function loses_fleet(by_hero: boolean, days = 5): void {
    has_days(days);
    if (by_hero) {
        pirate_loses_fleet(job.target as PersonId, true);
        fleet_captain_loses_fleet(job.target as PersonId);
    } else {
        npc_fleet_defeated(fleet_of_pirate());
    }
}

test("each way to beat him in a battle: a mate says so, any Guild pays once, however long that takes, and then has other jobs", () => {
    for (const [i, how] of (["sunk", "no_durability", "no_crew", "duel_won"] as const).entries()) {
        const [of_job, payment, points] = ([[1, 10_000, 100], [2, 30_000, 200], [3, 80_000, 400], [5, 250_000, 1200]] as const)[i]!, piracy = fame_of(of_job);
        game(WITH_JOURNAL, function* (h) {
            const istanbul = g.cur_port;
            yield* takes_job(h, piracy);
            const name = names_of(pirate()), level = pirate().battle_level;
            yield* goes_to_sea(h);
            const says = yield* battle(h, how);
            assert.ok(says.includes(`Commodore, that was ${name}. Any Guild will pay us ${payment} gold for him.`), says);
            assert.equal(fame()[1], piracy + 200 + 3 * Math.min(level, 15) * Math.min(level, 30), "the battle itself counts as ever");
            assert.deepEqual([job.chapter, job.amount, job.is_beaten_late, job_terms.now!.pirate!.beaten, pirate().fleet], [Job.pirates, 0, false, Beaten.in_time, ID_NONE]);
            has_days(-90); // he has beaten him in time
            yield* sail_to(h, istanbul);
            const { gold } = g, [trade, famous] = fame();
            assert.match(yield* hears_guild(h), /^\|Old Guild Worker\| Wow! You really showed those pirates\. .*Here's your reward\./);
            assert.deepEqual([g.gold, ...fame()], [gold + payment, trade, famous! + points]);
            assert.ok(is_over());
            ended(DONE);
            assert.doesNotMatch(yield* hears_guild(h, "London"), /pirate/);
            assert.equal(g.gold, gold + payment, "only once");
            yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
            assert.equal(h.items, 3, "there are other jobs");
        });
    }
});

test("a battle that doesn't cost him his fleet, or one with another pirate, doesn't count, also not for the DOS game", () => {
    for (const how of ["enemy_left", "hero_left", "nightfall", "surrendered"] as const) {
        game(OPTION, function* (h) {
            yield* takes_job(h, 0);
            yield* goes_to_sea(h);
            const ships = ships_of_fleet(fleet_of_pirate()).length;
            assert.doesNotMatch(yield* battle(h, how), /Any Guild/);
            assert.deepEqual([job.chapter, job.amount, job.is_beaten_late, job_terms.now!.pirate!.beaten, ships], [Job.pirates, 1, false, Beaten.no, 2]);
            assert.ok(!is_waited_for(job_terms.now!, Building.guild));
            assert.match(yield* battle(h, "sunk"), /Any Guild will pay us 10000 gold/, "the next one does");
        });
    }
    game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        yield* goes_to_sea(h);
        const other = other_pirate();
        assert.doesNotMatch(yield* battle(h, "sunk", other), /Any Guild/);
        assert.equal(person_ptr(other).fleet, ID_NONE);
        assert.deepEqual([job.amount, job.is_beaten_late, job_terms.now!.pirate!.beaten], [1, false, Beaten.no], "the script has counted him");
        has_days(-1);
        yield* battle(h, "duel_won", other_pirate());
        assert.deepEqual([job.amount, job.is_beaten_late, job_terms.now!.pirate!.beaten], [1, false, Beaten.no]);
        has_days(5);
        assert.match(yield* battle(h, "sunk"), /Any Guild/);
        assert.doesNotMatch(yield* battle(h, "sunk", other_pirate()), /Any Guild/, "said only once");
        assert.deepEqual([job.amount, job.is_beaten_late, job_terms.now!.pirate!.beaten], [0, false, Beaten.in_time]);
    });
});

test("a battle with his few ships is an ordinary one: they are on the board with their flagship and all their men, and fight until the hero has fled", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        const fleet = fleet_of_pirate(), ships = ships_of_fleet(fleet), { target } = job;
        yield* goes_to_sea(h);
        ship_slot_ptr(0).durability = ship_slot_ptr(0).max_durability = 100 as u8;
        const enemies: number[] = [];
        let strongest = false;
        yield* fights(h, target as PersonId, (flagship) => {
            const side = [0, 1].map((n) => g.battle_sides(n)).find(({ commander }) => commander === target)!, units = [...ships_of(side)];
            enemies.push(...units.map(({ slot }) => slot.p));
            strongest = ships.every(({ max_durability }) => max_durability <= flagship.max_durability);
            assert.ok(units.every(({ slot, captain }) => slot.sailors > 0 && captain.p === person_ptr(target as PersonId).p));
            return Outcome.none;
        });
        assert.deepEqual(enemies.toSorted(), ships.map(({ p }) => p).toSorted());
        assert.ok(strongest);
        assert.equal(g.cur_port, ID_NONE);
        assert.deepEqual([g.battle_outcome, job.amount, fleet.admiral], [Outcome.hero_left, 1, target]);
    });
});

test("beaten too late: half of the gold and no fame", () => {
    game(WITH_JOURNAL, function* (h) {
        const istanbul = g.cur_port;
        yield* takes_job(h, fame_of(3));
        yield* goes_to_sea(h);
        has_days(-1);
        const own_story = (): number[] => Array.from({ length: 8 }, (_, i) => g.snr_hero_flags(i as u16)), flags = own_story();
        assert.match(yield* battle(h, "no_crew"), /Any Guild will pay us 40000 gold for him\./);
        assert.deepEqual(own_story(), flags, "only the story of the jobs knows about it");
        assert.deepEqual([job.amount, job.is_beaten_late, job_terms.now!.pirate!.beaten], [0, true, Beaten.late]);
        has_days(-90);
        yield* sail_to(h, istanbul);
        has_fame(0, 9);
        forgets_offers();
        const { gold } = g, before = fame();
        assert.match(yield* hears_guild(h), /finally got rid of those pirates for me\. .*half of the money\./);
        assert.ok(has_new_offers());
        assert.deepEqual([g.gold, fame()], [gold + 40_000, before]);
        assert.ok(is_over());
        ended(LATE);
    });
    game(OPTION, function* (h) { // on the last day it isn't too late
        yield* takes_job(h, fame_of(3));
        const { gold } = g;
        loses_fleet(true, 0);
        yield* hears_guild(h);
        assert.equal(g.gold, gold + 80_000);
    });
});

test("beaten by somebody else: neither gold nor a penalty, the Guild says so, and a guest in the Pub", () => {
    game(WITH_JOURNAL, function* (h) {
        yield* takes_job(h, fame_of(3));
        loses_fleet(false);
        assert.equal(job_terms.now!.pirate!.beaten, Beaten.by_others);
        assert.match(yield* treats(h, "Seville"), /The pirate you're after\? Somebody else was faster\. He has lost his fleet\./);
        const { gold } = g, before = fame();
        assert.match(yield* hears_guild(h), /\|Old Guild Worker\| Somebody else has beaten that pirate before you\. I can't pay you for that\./);
        assert.deepEqual([g.gold, fame()], [gold, before]);
        assert.ok(is_over());
        ended(FAILED);
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        assert.equal(h.items, 3);
    });
    game(OPTION, function* (h) { // in one of the battles that nobody sees
        yield* takes_job(h, 0);
        const fleet = fleet_of_pirate(), hunter = fleet_ptr(5 as FleetId), { target } = job;
        [hunter.x, hunter.y, fleet.x, fleet.y] = [1000 as u16, 500 as u16, 1000 as u16, 500 as u16];
        for (let day = 0; day < 200 && (fleet.flags & ACTIVE) !== 0; day++) {
            fleet.flags = ACTIVE as u8;
            hunter.power = 200 as u8;
            g.time_tick = 30 as u8;
            fleet_auto_battle(target as PersonId, hunter);
        }
        assert.deepEqual([fleet.admiral, job_terms.now!.pirate!.beaten], [ID_NONE, Beaten.by_others]);
        // the same man may get the same fleet again: it's still over
        [pirate().fleet, fleet.admiral, fleet.flags, pirate().nation_flags] = [id_of(fleet) as FleetId, target as PersonId, ACTIVE as u8, (pirate().nation_flags | EXISTS) as u8];
        assert.ok(is_waited_for(job_terms.now!, Building.guild));
        pirate_loses_fleet(target as PersonId, true);
        assert.equal(job_terms.now!.pirate!.beaten, Beaten.by_others, "and the hero gets nothing for beating him now");
        const hears = listen();
        pirate_hunt_after_battle([target as PersonId]);
        assert.deepEqual([hears(), job.amount], ["", 1]);
    });
});

test("somebody new in his record, a man without a fleet or with another one: it isn't he any more", () => {
    for (const change of [
        () => { pirate().portrait = (pirate().portrait ^ 1) as u16; }, () => { pirate().nation_flags = (pirate().nation_flags & ~EXISTS) as u8; }, () => { pirate().fleet = ID_NONE; }, () => { pirate().fleet = 3 as FleetId; },
    ]) {
        game(OPTION, function* (h) {
            yield* takes_job(h, 0);
            assert.ok(!is_waited_for(job_terms.now!, Building.guild));
            change();
            assert.ok(is_waited_for(job_terms.now!, Building.guild));
            pirate_loses_fleet(job.target as PersonId, true);
            assert.match(yield* hears_guild(h), /Somebody else has beaten that pirate/);
        });
    }
});

test("one who fights beside somebody else and loses his flagship is beaten, too", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        yield* goes_to_sea(h);
        const helper = fleet_of_pirate(), { target } = job;
        // he is beside the hero, so he helps the other pirate if his fleet is one of those that do
        [helper.x, helper.y] = [(g.hero_fleet.x + 1) as u16, (g.hero_fleet.y + 1) as u16];
        const other = other_pirate(), number = id_of(helper);
        let helps = false;
        const says = yield* fights(h, other, () => {
            const side = [0, 1, 2, 3].map((n) => g.battle_sides(n)).find(({ flagship, commander }) => flagship.p !== 0 && commander === target);
            helps = side !== undefined;
            if (side) {
                side.flagship.slot.sailors = 0 as u16;
            }
            return Outcome.enemy_left;
        });
        assert.equal(helps, number % 10 >= 5);
        assert.deepEqual([/Any Guild will pay us/.test(says), job_terms.now!.pirate!.beaten], [helps, helps ? Beaten.in_time : Beaten.no]);
    });
});

// ------------------------------------------------------------ where he is
test("Treat in any Pub: near which port he is", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        const name = names_of(pirate());
        for (const port of ["Seville", "Lisbon", "Calicut"]) {
            assert.match(yield* treats(h, port), new RegExp(`${name}\\? His fleet was seen near Athens\\. You'll find Athens around \\d+ ?@N \\d+ ?@E ?\\. 1522 `), port);
        }
        loses_fleet(true);
        for (const beaten of [Beaten.in_time, Beaten.late]) {
            job_terms.agree({ ...job_terms.now!, pirate: { ...job_terms.now!.pirate!, beaten } });
            assert.equal(guest_tells_of_pirate(), 0, "the hero knows best: the guest tells something else");
            assert.doesNotMatch(yield* treats(h, "Seville"), /His fleet|Somebody else/);
        }
        job_terms.agree({ ...job_terms.now!, pirate: { ...job_terms.now!.pirate!, beaten: Beaten.by_others } });
        assert.match(yield* treats(h, "Seville"), /Somebody else was faster\. He has lost his fleet\. 1522 /, "and nothing after it");
    });
});

// ------------------------------------------------------------ at sea while the job runs
/** So many nights, in the Lodge: then all fleets have had their days. */
function* sleeps(h: Hands, nights: number): Script {
    for (let night = 0; night < nights; night++) {
        g.gold = 50_000 as typeof g.gold;
        yield* into(h, Building.lodge);
        yield* sleep(h);
    }
}
const place_of = ({ x, y, mission, target, flags }: Fleet): readonly number[] => [x, y, mission, target, flags & (ACTIVE | IN_PORT)];
const GO_HOME = 0, LIES_IN_WAIT = 3, HUNT = 5; // fleet_t.mission
/** Where he lies in wait near this port. */
const roads = (name: string): readonly number[] => {
    const port = port_called(name), { x, y } = roads_of(port);
    return [x, y, LIES_IN_WAIT, port, ACTIVE];
};

test("from the moment when the hero agrees he lies in wait near the port, whether he was in it or at sea, and doesn't move; when the job is over he sails home as any other", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        const fleet = fleet_of_pirate(), others = ids(pirates_by_strength()).filter((id) => id !== id_of(fleet)).map((id) => fleet_ptr(id as FleetId));
        assert.deepEqual(place_of(fleet), roads("Athens"));
        assert.ok(others.every(({ mission, flags }) => mission === GO_HOME && flags === (ACTIVE | IN_PORT)), "only he");
        for (let night = 0; night < 40; night++) {
            yield* sleeps(h, 1);
            assert.deepEqual(place_of(fleet), roads("Athens"), `after ${night + 1} nights`);
        }
        assert.ok(others.every(({ mission }) => mission === GO_HOME));
        yield* asks_about_job(h, true);
        yield* sleeps(h, 1);
        assert.deepEqual([fleet.mission, fleet.target, fleet.flags & IN_PORT], [GO_HOME, fleet.home_port, 0]);
        let nights = 0;
        for (; (fleet.flags & IN_PORT) === 0; nights++) {
            yield* sleeps(h, 1);
            assert.ok(nights < 100);
        }
        const { x, y } = port_ptr(fleet.home_port);
        assert.deepEqual([fleet.x, fleet.y], [x, y]);
    });
    game(OPTION, function* (h) { // at sea near Candia
        yield* takes_job(h, 0, false);
        yield* h.back_to(GUILD_MENU);
        const { x, y } = roads_of(port_called("Candia"));
        assert.ok(is_sea(x + 9, y + 4));
        for (let id = FIRST; id < END; id++) {
            const at_sea = fleet_ptr(id as FleetId);
            [at_sea.x, at_sea.y, at_sea.flags] = [(x + 9) as u16, (y + 4) as u16, ACTIVE as u8];
        }
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        yield* h.answer({ item: 0 });
        yield* h.until(() => h.sees_yes_no);
        yield* h.say(true);
        const fleet = fleet_of_pirate();
        assert.deepEqual(place_of(fleet), roads("Candia"));
        yield* sleeps(h, 3);
        assert.deepEqual(place_of(fleet), roads("Candia"));
    });
});

test("however the job ends he is an ordinary pirate again the next day: also when it runs out, another job has taken its place, or he is somebody else by now; but not one of a story", () => {
    for (const ends of ["runs out", "exiled", "somebody new", "switched off"] as const) {
        game(OPTION, function* (h) {
            yield* takes_job(h, 0);
            const fleet = fleet_of_pirate();
            if (ends === "runs out") {
                has_days(-31);
            } else if (ends === "exiled") {
                g.snr_shared.section = 0;
            } else if (ends === "somebody new") {
                pirate().portrait = (pirate().portrait ^ 1) as u16;
            } else {
                setOption("guild_jobs", false);
                yield* sleeps(h, 2);
                assert.deepEqual(place_of(fleet), roads("Athens"), "the job goes on");
                has_days(-31);
            }
            yield* sleeps(h, 2);
            assert.deepEqual([fleet.mission, fleet.target], [GO_HOME, fleet.home_port], ends);
        });
    }
    game(OPTION, function* (h) {
        const [of_story, khan] = [fleet_ptr(63), fleet_ptr(60)];
        for (const fleet of [of_story, khan]) {
            [fleet.mission, fleet.flags] = [LIES_IN_WAIT as u8, (ACTIVE | (fleet === khan ? 0 : OF_STORY)) as u8];
            [fleet.dest_x, fleet.dest_y] = [fleet.x, fleet.y];
        }
        yield* sleeps(h, 2);
        assert.deepEqual([of_story.mission, khan.mission], [LIES_IN_WAIT, LIES_IN_WAIT]);
    });
    for (const [mission, options, then] of [[LIES_IN_WAIT, OPTION, GO_HOME], [HUNT, OPTION, HUNT], [LIES_IN_WAIT, [], LIES_IN_WAIT]] as const) {
        game(options, function* () {
            const anybody = fleet_ptr(FIRST);
            anybody.mission = mission as u8;
            wanted_day(anybody);
            assert.equal(anybody.mission, then, "without a job only who lies in wait goes home, and only with the option");
            yield* [];
        });
    }
});

test("whatever sends him home, he turns round the next day; also in a job from before he stayed at sea", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        const fleet = fleet_of_pirate();
        go_home(fleet);
        yield* sleeps(h, 1);
        assert.deepEqual(place_of(fleet), roads("Athens"));
        lie_in("Lisbon", id_of(fleet), id_of(fleet) + 1); // in the DOS game he has come home
        fleet.mission = GO_HOME as u8;
        yield* sleeps(h, 1);
        assert.deepEqual(place_of(fleet), roads("Lisbon"));
        yield* goes_to_sea(h);
        yield* battle(h, "surrendered");
        assert.equal(fleet.mission, GO_HOME, "the hero has given up, so he has what he wanted");
        const { x, y } = fleet;
        for (let steps = 0; fleet.mission === GO_HOME; steps++) {
            yield* (h.now.kind === "sea" ? h.answer(undefined) : h.interrupt(h));
            assert.ok(steps < 200);
        }
        const istanbul = port_called("Istanbul");
        assert.deepEqual([fleet.dest_x, fleet.dest_y, fleet.target], [roads_of(istanbul).x, roads_of(istanbul).y, istanbul], "now it's another port that is near");
        assert.ok(Math.max(Math.abs(fleet.x - x), Math.abs(fleet.y - y)) < 40, "the hero sees him, so he sails there");
    });
});

test("he is at his place at once, but where the hero can see him at sea he sails there", () => {
    game(OPTION, function* (h) {
        const fleet = fleet_ptr(FIRST), istanbul = g.cur_port, place = roads_of(istanbul), far = roads_of(port_called("Lisbon"));
        const is_there = (x: number, y: number, in_port: boolean): boolean => {
            [fleet.x, fleet.y, fleet.flags] = [x as u16, y as u16, (in_port ? ACTIVE | IN_PORT : ACTIVE) as u8];
            lie_in_wait(fleet, istanbul, place);
            assert.deepEqual([fleet.mission, fleet.target, fleet.dest_x, fleet.dest_y, fleet.flags & IN_PORT], [LIES_IN_WAIT, istanbul, place.x, place.y, 0]);
            return fleet.x === place.x && fleet.y === place.y;
        };
        const { x, y } = port_ptr(istanbul);
        assert.ok(is_there(x, y, false), "nobody sees him from a street");
        yield* goes_to_sea(h);
        assert.ok(!is_there(g.hero_fleet.x, g.hero_fleet.y, false), "in sight");
        assert.ok(is_there(x, y, true), "in port nobody sees him");
        assert.ok(is_there(far.x, far.y, false), "far away");
        g.cur_port = istanbul;
        assert.ok(is_there(g.hero_fleet.x, g.hero_fleet.y, false), "back in the port, with the same sea still loaded");
        g.cur_port = ID_NONE;
    });
});

const F4 = 0x3E00, NAVIGATION = 29, GOSSIP = 5, COMMODORES = 12, FIGHT_OR_FLEE = 54;
test("the hero sails to where he lies in wait, sees him and attacks him there; whoever talks to him is attacked", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        const fleet = fleet_of_pirate(), istanbul = g.cur_port, { x, y } = roads_of(istanbul);
        lie_in("Istanbul", id_of(fleet), id_of(fleet) + 1);
        fleet.mission = GO_HOME as u8;
        yield* sleeps(h, 1);
        yield* goes_to_sea(h);
        yield* sail_near(h, x, y, 1);
        assert.deepEqual(place_of(fleet).slice(0, 4), [x, y, LIES_IN_WAIT, istanbul]);
        for (let i = 0; i < 80; i++) { // a day and more beside him: he doesn't attack, nor does he move
            yield* (h.now.kind === "sea" ? h.answer(undefined) : h.interrupt(h));
        }
        assert.deepEqual([fleet.x, fleet.y, fleet.mission], [x, y, LIES_IN_WAIT]);
        yield* sail_near(h, x, y, 1);
        const hears = listen();
        yield* h.answer({ key: F4 });
        yield* h.choose(NAVIGATION, GOSSIP);
        assert.ok(yield* h.choose_in_list(COMMODORES, job.target));
        yield* h.until(() => h.sees_menu(FIGHT_OR_FLEE));
        assert.match(hears(), /Ohhh, I was waiting for you to sail by\. It's time to teach you a lesson\./);
        yield* h.answer({ item: 0 });
        yield* h.until(() => h.sees_menu(TURN));
        g.battle_outcome = Outcome.nightfall;
        yield* h.until((question) => question.kind === "sea");
        assert.match(yield* battle(h, "sunk"), /Any Guild will pay us 10000 gold/);
    });
});

test("saved while he lies in wait, and played on: he is still there", () => {
    const file = game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        yield* h.leave();
        yield* save(h, 1);
    });
    for (const options of [OPTION, []] as const) {
        game(options, function* (h) {
            const pirate_fleet = fleet_of_pirate();
            yield* sleeps(h, 5);
            assert.deepEqual(place_of(pirate_fleet), roads("Athens"));
            yield* asks_about_job(h, true);
            assert.equal(pirate_fleet.mission, GO_HOME, "given up: at once");
        }, { file, slot: 1 });
    }
});

test("for every port there is a place in the open sea near it, and nearer to it than to any other", () => {
    game([], function* () {
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            const { x, y } = roads_of(port), steps = way_to_port(port, 20)[y * WIDTH + x]!, name = port_name(port);
            assert.ok(is_sea(x, y) && steps >= 10 && steps <= 16, `${name}: ${x}, ${y}, ${steps}`);
            assert.equal(port_name(port_near({ x, y })), name);
        }
        assert.equal(port_name(nearest_by_sea(roads_of(0))), "Lisbon", "the first of all ports counts, too");
        assert.ok(nearest_by_sea(port_ptr(PORT_SUPPLY_FIRST)) < PORT_SUPPLY_FIRST, "a supply port doesn't count");
        for (const [x, y, on_the_map, by_sea] of [[1836, 590, "Panama", "Porto Velho"], [366, 446, "Cairo", "Alexandria"], [1782, 554, "Guatemala", "Havana"]] as const) {
            const place = { x: x as u16, y: y as u16 };
            assert.deepEqual([port_name(port_near(place)), port_name(nearest_by_sea(place))], [on_the_map, by_sea], "there is land between them");
        }
    });
});

// ------------------------------------------------------------ given up
test("given up in any Guild: a tenth of the piracy fame, after the deadline a fifth", () => {
    for (const [days, asks, piracy, how] of [
        [12, /You still haven't gotten rid of the pirates\? You've only got 12 days left\. Are you going to give up\?/, given_up(fame_of(3)), GIVEN_UP], [1, /You've only got 1 day left\./, given_up(fame_of(3)), GIVEN_UP],
        [0, /You've only got a few hours left\./, given_up(fame_of(3)), GIVEN_UP], [-1, /Your time for [\w' -]+ is up\. I could only pay you half for him now\. Are you giving up\?/, too_late(fame_of(3)), FAILED],
    ] as const) {
        game(WITH_JOURNAL, function* (h) {
            yield* takes_job(h, fame_of(3));
            has_fame(700, 9);
            has_days(days);
            yield* h.leave();
            move_to(port_called("Lisbon"));
            const { gold } = g, name = names_of(pirate()), says = yield* asks_about_job(h, false);
            assert.match(says, asks);
            assert.ok(says.includes(days >= 0 ? `${name} is still out there with his fleet. |Old Guild Worker| You still haven't` : `|Old Guild Worker| Your time for ${name} is up.`), says);
            assert.deepEqual([job.chapter, fame()], [Job.pirates, [700, fame_of(3)]]);
            yield* asks_about_job(h, true);
            assert.deepEqual([g.gold, fame()], [gold, [700, piracy]]);
            assert.ok(is_over());
            ended(how);
            yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
            assert.equal(h.items, 3, "there are other jobs");
        });
    }
});

test("a month after the deadline it is over by itself, in a street or at sea, but not when he has been beaten by the hero", () => {
    for (const at_sea of [false, true]) {
        for (const fate of ["free", "gone", "beaten"] as const) {
            game(WITH_JOURNAL, function* (h) {
                yield* takes_job(h, fame_of(3));
                yield* h.leave();
                if (at_sea) {
                    yield* goes_to_sea(h);
                }
                const name = names_of(pirate()), { gold } = g, hears = listen(), time_goes_on = function* (): Script {
                    if (at_sea) {
                        for (let i = 0; i < 6; i++) {
                            yield* h.answer(undefined);
                        }
                    } else {
                        yield* into(h, Building.church);
                        yield* h.leave();
                    }
                };
                if (fate !== "free") {
                    loses_fleet(fate === "beaten", -1);
                }
                has_days(-30);
                yield* time_goes_on();
                assert.equal(job.chapter, Job.pirates, "not yet");
                has_days(-31);
                if (at_sea) {
                    const { weather } = g;
                    for (let i = 0; i < 6; i++) {
                        g.weather = (weather & 0xF0 | Weather.fog) as u8; // it does no harm
                        yield* h.answer(undefined);
                    }
                    assert.equal(job.chapter, Job.pirates, "not in bad weather");
                    g.weather = weather;
                }
                hears();
                yield* time_goes_on();
                const says = hears();
                assert.equal(says.includes(`Commodore, the Guild isn't waiting for us to beat ${name} any longer. We've lost the job.`), fate === "free");
                assert.equal(says.includes("Commodore, somebody else has beaten the pirate we were after. We've lost the job."), fate === "gone");
                assert.deepEqual([is_over(), fame(), g.gold], [fate !== "beaten", [0, fate === "free" ? too_late(fame_of(3)) : fame_of(3)], gold]);
                if (fate !== "beaten") {
                    ended(FAILED);
                }
                yield* time_goes_on();
                assert.doesNotMatch(hears(), /We've lost the job/);
            });
        }
    }
});

// ------------------------------------------------------------ saved games
test("saved while he has his fleet and after he has lost it, also with the option switched off: the same job goes on, and is paid once", () => {
    const file = game(OPTION, function* (h) {
        yield* takes_job(h, TOP);
        yield* h.leave();
        yield* save(h, 1);
        loses_fleet(true);
        yield* save(h, 2);
        job_terms.agree({ ...job_terms.now!, pirate: { ...job_terms.now!.pirate!, beaten: Beaten.late } });
        yield* save(h, 3);
        job_terms.agree({ ...job_terms.now!, pirate: { ...job_terms.now!.pirate!, beaten: Beaten.by_others } });
        yield* save(h, 4);
    });
    for (const options of [OPTION, []] as const) {
        game(options, function* (h) {
            const { gold } = g;
            assert.match(yield* asks_about_job(h, false), /is still out there with his fleet/);
            yield* h.leave();
            yield* goes_to_sea(h);
            assert.match(yield* battle(h, "sunk"), /Any Guild will pay us 250000 gold/);
            assert.ok(g.gold >= gold);
        }, { file, slot: 1 });
        for (const [slot, gold] of [[2, 250_000], [3, 125_000], [4, 0]] as const) {
            game(options, function* (h) {
                const before = g.gold;
                yield* hears_guild(h);
                yield* hears_guild(h);
                assert.deepEqual([g.gold - before, is_over()], [gold, true]);
            }, { file, slot });
        }
    }
    game(OPTION, function* (h) {
        assert.equal(job_terms.now, undefined, "without our block");
        assert.deepEqual([job.chapter, job.amount], [Job.pirates, 1]);
        yield* goes_to_sea(h);
        yield* battle(h, "sunk", other_pirate());
        assert.equal(job.amount, 0, "the script's job: any pirate counts");
    }, { file: file.slice(0, start_file().length), slot: 1 });
});

test("pirates of the original go on as they are after switching on", () => {
    game([], function* (h) {
        has_piracy(TOP);
        yield* into_guild(h);
        has_offers([PIRATES, PIRATES, PIRATES]);
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        yield* h.answer({ item: 0 });
        yield* h.until(() => h.sees_yes_no);
        yield* h.say(true);
        assert.deepEqual([job.chapter, job_terms.now, job.amount], [Job.pirates, undefined, 1]);
        setOption("guild_jobs", true);
        yield* h.back_to(GUILD_MENU);
        yield* h.leave();
        assert.doesNotMatch(yield* treats(h, "Seville"), /His fleet/);
        yield* h.leave();
        move_to(port_called("Istanbul"));
        yield* goes_to_sea(h);
        has_days(-100);
        assert.doesNotMatch(yield* battle(h, "sunk", fleet_ptr(62).admiral), /Any Guild/);
        assert.deepEqual([job.chapter, job.amount, job.is_beaten_late], [Job.pirates, 0, true]);
        setOption("guild_jobs", false);
    });
});

test("only a pirate that looks right comes out of a file, and only for the job that the game has", () => {
    game(OPTION, function* (h) {
        yield* takes_job(h, 0);
        const good = job_terms_in_file.save() as { pirate: object };
        for (const bad of [
            { ...good, v: 2 }, { ...good, kind: Job.letter }, { ...good, about: 128 }, { ...good, pirate: undefined }, { ...good, pirate: 5 }, { ...good, payment: -1 }, { ...good, port: 5 },
            { ...good, pirate: { ...good.pirate, fleet: 70 } }, { ...good, pirate: { ...good.pirate, face: 0x10000 } }, { ...good, pirate: { ...good.pirate, beaten: 4 } }, { ...good, pirate: { ...good.pirate, beaten: undefined } },
        ]) {
            job_terms.forget();
            job_terms_in_file.load(bad);
            assert.equal(job_terms.now, undefined, JSON.stringify(bad));
        }
        for (const fits of [{ ...good, pirate: { ...good.pirate, fleet: 69, beaten: 3 } }, good]) {
            job_terms_in_file.load(fits);
            assert.deepEqual(job_terms_in_file.save(), fits);
        }
        const kept = job_terms.save();
        job_terms.forget();
        job_terms.restore(kept);
        assert.deepEqual(job_terms_in_file.save(), good, "a snapshot");
        job.set({ target: (job.target + 1) as u16 });
        assert.equal(job_terms.now, undefined, "terms of another job");
    });
});

/** So many lines the game makes of this text, breaking it between words. */
function lines_of(text: string, columns: number): number {
    let [lines, used] = [1, 0];
    for (const word of text.split(" ")) {
        const with_word = used === 0 ? word.length : used + 1 + word.length;
        [lines, used] = with_word > columns ? [lines + 1, word.length] : [lines, with_word];
    }
    return lines;
}
test("the longest texts fit: five lines under the name of who speaks, six in a mate's window", () => {
    game([], function* () {
        const too_long: string[] = [], names = Array.from({ length: PERSONS.count }, (_, id) => names_of(person_ptr(id as PersonId))), name = `${"N".repeat(8)} ${"N".repeat(8)}`;
        const ports = Array.from({ length: PORT_SUPPLY_FIRST }, (_, id) => port_name(id as PortId)), regions = Object.entries(OUR_TEXTS).filter(([key]) => key.startsWith("region_")).map(([, text]) => text);
        const fits = (text: string, most: number, who: string, last = ""): void => {
            const filled = text.replace("%s %s", who).replace("ship%s", "ships").replace("%d %s%s", "12 months").replace("%s", last).replace("%ld", "250000").replace("%d", "10");
            if (lines_of(filled, 25) > most) {
                too_long.push(filled);
            }
        };
        for (const who of [name, ...names]) {
            for (const region of regions) {
                fits(OUR_TEXTS.pirate_wanted, 5, who, region);
            }
            for (const port of ports) {
                fits(OUR_TEXTS.pirate_near, 5, who, port);
            }
            fits(OUR_TEXTS.pirate_payment, 5, who);
            fits(OUR_TEXTS.pirate_still_there, 5, who);
            fits(OUR_TEXTS.pirate_overdue, 5, who);
            fits(OUR_TEXTS.pirate_beaten, 6, who);
            fits(OUR_TEXTS.pirate_too_late, 6, who);
        }
        for (const text of ["pirate_gone", "pirate_gone_pub"] as const) {
            fits(OUR_TEXTS[text], 5, name);
        }
        fits(OUR_TEXTS.pirate_gone_mate, 6, name);
        assert.deepEqual(too_long, []);
    });
});
