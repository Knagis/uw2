// Option `guild_jobs` (decomp repo, docs/port/guild_debts.md): debts that a wandering sailor or the commander of a fleet owes the bank, by how far away he is; any bank takes the money.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { TURN } from "../scripts/bot/battle.ts";
import { treat } from "../scripts/bot/crew.ts";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf, save } from "../scripts/bot/hands.ts";
import { g } from "../src/game/gen/globals.ts";
import type { FleetId, NationId, PersonId, PortId } from "../src/game/gen/ids.ts";
import { ID_NONE, PERSONS, PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import type { Fleet, Person } from "../src/game/gen/types.ts";
import { rand_n } from "../src/game/kl/math.ts";
import { setTextShown, textShown } from "../src/game/machine/text_trace.ts";
import { Outcome } from "../src/game/main_exe/battle/units.ts";
import { is_hidden } from "../src/game/main_exe/core/hidden_ports.ts";
import { LogKind } from "../src/game/main_exe/core/journal.ts";
import { fame_ptr, fleet_ptr, person_ptr, port_economy_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { bank_balance, set_bank_balance } from "../src/game/main_exe/port/bank.ts";
import { type Debt, debt_terms, drawn_debt, port_near, port_to_run_to } from "../src/game/main_exe/port/debt_offers.ts";
import { day_in_months, Job, job } from "../src/game/main_exe/port/job.ts";
import { hero_level, level_of_way, port_level } from "../src/game/main_exe/port/job_offers.ts";
import { is_waited_for, own_offers } from "../src/game/main_exe/port/job_talks.ts";
import { is_quiet } from "../src/game/main_exe/port/job_steps.ts";
import { job_terms, job_terms_in_file } from "../src/game/main_exe/port/job_terms.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { Weather } from "../src/game/main_exe/sea/sea_state.ts";
import { Order } from "../src/game/main_exe/world/fleets.ts";
import { ways_by_sea, ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import type { s32, u16, u32, u8 } from "../src/game/x86/int.ts";
import { agree, game, journal_entries, listen, move_to, options_off, port_called, port_name, text_at } from "./bot_game.ts";
import { fame_of, fights, goes_to_sea, GUILD_MENU, has_fame, has_offers, into, into_guild, JOB_ASSIGNMENT, NOON, some_seeds, TOP } from "./guild_game.ts";

afterEach(options_off);
const OPTION = ["guild_jobs"] as const, WITH_JOURNAL = [...OPTION, "journal_jobs"] as const;
const GIVEN_UP = 19, DONE = 20, LATE = 21, FAILED = 22, SPENT = 23; // in the journal
const DEBT = Job.debt - 1; // in the list of offers
const INGOT = 10_000, VENICE = 13, NOT_PAID = 0xFF;
const EXISTS = 0x20, STAYS = 0x40, IN_PUB = 0x10; // person_t.nation_flags, and in traits: he drinks
const IN_PORT = 0x10, ARRIVED = 0x20; // fleet_t.flags

const fame = (): readonly number[] => [fame_ptr(g.hero_id).trade, fame_ptr(g.hero_id).piracy];
const debtor = (): Person => person_ptr(job.target as PersonId);
const debt = (): number => job_terms.now!.debt!.ingots * INGOT;
const ended = (how: number): void => assert.deepEqual(journal_entries().at(-1), [LogKind.job_over, how, Job.debt, 0, 0]);
const names_of = ({ given_name, family_name }: Person): string => `${text_at(given_name)} ${text_at(family_name)}`;
const is_over = (): boolean => job.chapter === 0 && job_terms.now === undefined;

/** The seed of a line of the list whose debtor is ashore, on the highest level that the hero and the port have. */
function ashore(): number {
    const ways = ways_by_sea(), wanted = [5, 10, 30, 50, 100][Math.min(hero_level(), port_level()) - 1];
    return Array.from({ length: 1000 }, (_, i) => i).find((seed) => {
        const one = drawn_debt(seed as u16, ways, [])!;
        return one.ingots === wanted && person_ptr(one.debtor).fleet === ID_NONE;
    })!;
}
/** Asks the Guild about the first debt in the list and says YES or NO. Returns what the Guild has said; the hero is still there. */
function* takes_debt(h: Hands, says_yes = true, piracy = 5000, seed?: number): Script<string> {
    fame_ptr(g.hero_id).piracy = piracy as u16;
    yield* into_guild(h);
    has_offers([DEBT, DEBT, DEBT], [seed ?? ashore(), 2, 3]);
    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
    const hears = listen();
    yield* h.answer({ item: 0 });
    yield* h.until(() => h.sees_yes_no);
    const says = hears();
    yield* h.say(says_yes);
    return says;
}
/** The debtor has paid; the hero carries so much gold. */
function has_paid(gold: number): void {
    job.set({ subject: 0 });
    g.gold = gold as u32;
}
/** Below 0 the deadline is over. */
const has_days = (days: number): void => job.set({ deadline: (day_in_months(0) + days) as u16 });

/** Does this when the hero has said to the debtor what he wants. */
function when_asked(act: () => void): void {
    const before = textShown;
    setTextShown((shown) => {
        before?.(shown);
        if (/has sent me here/.test(shown.text)) {
            act();
        }
    });
}
/** The game's next random numbers are such that `is_wanted` is true. */
function dice_show(is_wanted: () => boolean): void {
    let seed = 0;
    do {
        g.rand_state = ++seed as u32;
    } while (!is_wanted());
    g.rand_state = seed as u32;
}
const Does = { runs: 0, draws_sword: 1, pays: 2 } as const;
/** When the hero has said what he wants, the debtor will do this. */
const debtor_will = (does: number): void => when_asked(() => dice_show(() => rand_n(100) > g.hero.luck && rand_n(3) === does));
/** Before each attack the debtor has so many of the 200 points again: with 1 or 199 the next hit ends the duel, with 100 nobody can win it. */
function duel_goes(points: number): void {
    const before = textShown;
    setTextShown((shown) => {
        before?.(shown);
        if (/Attack|Defense/.test(shown.text)) {
            g.duel_balance = points as u8;
        }
    });
}
/** Goes to the port of the debtor and speaks to him in the Pub or in the Lodge. Returns what is said. */
const GUEST = 12; // Treat, Gossip, Hire
let guest_is_there = false;
function* meets(h: Hands, building: number = Building.pub, port = debtor().port): Script<string> {
    yield* h.leave();
    move_to(port);
    debtor().traits = (building === Building.pub ? debtor().traits | IN_PUB : debtor().traits & ~IN_PUB) as u8;
    yield* into(h, building);
    const [menu, item, gossip] = building === Building.pub ? [MenuOf.pub, 3, 1] : [MenuOf.lodge, 1, 0], is_pirate_in_lodge = building === Building.lodge && debtor().fleet >= 60 && debtor().fleet < 70;
    yield* h.choose(menu!, item!);
    const list = h.now.kind === "menu" ? h.now.list : undefined;
    assert.ok(yield* h.choose_in_list(list!, job.target));
    const hears = listen();
    if (!is_pirate_in_lodge) { // he has no menu, and is asked at once
        yield* h.answer({ item: gossip! });
    }
    yield* h.until((question) => question.kind === "menu" && (question.menu === menu || question.menu === GUEST || question.list !== undefined)); // after the duel
    guest_is_there = h.sees_menu(GUEST);
    yield* h.back_to(menu!);
    return hears();
}

test("who owes something: somebody ashore as far away as the level says, or one who has fled so far, never to a port that the story hides", () => {
    game(OPTION, function* () {
        has_fame(TOP);
        let fled = 0, found = 0;
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            move_to(port);
            const ways = ways_by_sea(), debtors: PersonId[] = [];
            for (let seed = 0; seed < 30; seed++) {
                const others = debtors.slice(-2), one = drawn_debt((seed * 977) as u16, ways, others)!;
                const { debtor: id, port: there, ingots, payment, fame: trade, piracy, months } = one, { nation_flags, fleet, port: from } = person_ptr(id);
                assert.ok((nation_flags & EXISTS) !== 0 && !others.includes(id) && !is_hidden(there));
                const paid = [5, 10, 30, 50, 100].indexOf(ingots) + 1, way = fleet === ID_NONE ? ways.to_ports[there]! : ways.to(fleet_ptr(fleet)), level = level_of_way(way);
                assert.ok(paid >= 1 && paid <= port_level() && (level === paid || (level > paid && paid === port_level())), `${port_name(port)}: ${level} ${paid}`);
                assert.deepEqual({ ingots, payment, fame: trade, piracy, months }, debt_terms(way, paid as u16, fleet !== ID_NONE));
                assert.ok(months * 30 >= 3 * way / 10, "three times the way at 10 cells a day");
                debtors.push(id);
                if (fleet !== ID_NONE) {
                    continue;
                }
                assert.ok(id >= 79 && id < PERSONS.count && there !== port);
                if (there === from) {
                    found++;
                } else {
                    fled++;
                    assert.equal(nation_flags & STAYS, 0, "he never leaves his port");
                }
            }
        }
        assert.ok(found > 5 * fled && fled > 0, `${found} ${fled}`);
    });
});

/** Nobody owes anything but this one, who wanders and has no fleet. */
function only_one(id: number, port: PortId): Person {
    for (let other = 6; other < PERSONS.count; other++) {
        person_ptr(other as PersonId).nation_flags = (person_ptr(other as PersonId).nation_flags & ~EXISTS) as u8;
    }
    const person = person_ptr(id as PersonId);
    person.nation_flags = EXISTS as u8;
    person.fleet = ID_NONE;
    person.port = port;
    return person;
}

test("whom the bank counts on: persons from 79 on, ashore in a port with a Market that isn't hidden; he flees when the hero agrees", () => {
    game(OPTION, function* (h) {
        const istanbul = g.cur_port, draws = (): Debt | undefined => drawn_debt(5, ways_by_sea(), []);
        for (const [id, is_one] of [[78, false], [79, true], [PERSONS.count - 1, true]] as const) {
            only_one(id, istanbul);
            assert.equal(draws()?.debtor, is_one ? id : undefined);
        }
        const person = only_one(80, istanbul), { port } = draws()!;
        assert.ok(port !== istanbul && person.port === istanbul);
        assert.equal(drawn_debt(5, ways_by_sea(), [80]), undefined, "he owes something in another line of the list");
        person.nation_flags = (EXISTS | STAYS) as u8;
        assert.equal(draws(), undefined);
        person.port = port;
        assert.equal(draws()?.port, port, "he is there already");
        person.nation_flags = EXISTS as u8;
        for (const nowhere of [PORT_SUPPLY_FIRST, ID_NONE]) {
            person.port = nowhere as PortId;
            assert.equal(draws(), undefined);
        }
        person.port = istanbul;
        person.fleet = 61;
        assert.equal(draws(), undefined, "on a ship");
        person.fleet = ID_NONE;
        port_ptr(istanbul).flags = (port_ptr(istanbul).flags | 0x20) as u8;
        assert.equal(draws(), undefined, "nobody can find him in a hidden port");
        port_ptr(istanbul).flags = (port_ptr(istanbul).flags & ~0x20) as u8;
        yield* takes_debt(h);
        assert.ok(job.target === 80 && person.port !== istanbul);
        assert.equal(level_of_way(ways_to_ports()[person.port]!), 1);
    });
});

/** No fleet is at sea but this one, which is just off the port. Returns its commander. */
function only_captain(fleet_id: number, port: PortId): PersonId {
    for (let id = 1; id < 70; id++) {
        const fleet = fleet_ptr(id as FleetId);
        fleet.flags = (id === fleet_id ? 1 : 0) as u8;
        if (id === fleet_id) {
            [fleet.x, fleet.y] = [port_ptr(port).x, port_ptr(port).y];
        }
    }
    return fleet_ptr(fleet_id as FleetId).admiral;
}

test("captains: from the second level on, merchants of the six nations, from the fourth also pirates; no convoys, rivals, or fleets that a story needs", () => {
    game(OPTION, function* () {
        move_to(port_called("Lisbon"));
        const ways = ways_by_sea(), off = (level: number): PortId => ways.to_ports.findIndex((_, id) => level_of_way(ways.to(port_ptr(id as PortId))) === level) as PortId;
        const FAME = [1, 2, 3, 4].map(fame_of);
        const drawn = (fleet: number, level: 1 | 2 | 3 | 4, change?: () => void): number => {
            has_fame(FAME[level - 1]!);
            const captain = only_captain(fleet, off(level));
            change?.();
            return Array.from({ length: 1000 }, (_, seed) => drawn_debt((seed * 61) as u16, ways, [])!.debtor).filter((id) => id === captain).length;
        };
        const share = (count: number, least: number, most: number): void => assert.ok(count >= least && count <= most, `${count}`);
        assert.equal(drawn(1, 1), 0, "the first level: never");
        share(drawn(1, 2), 235, 300); // 80 % have this level, of which one in three
        share(drawn(14, 3), 235, 300);
        assert.equal(drawn(61, 2) + drawn(61, 3), 0, "no pirates yet");
        for (const fleet of [1, 54, 61, 69]) {
            share(drawn(fleet, 4), 360, 440); // one in two
        }
        for (const other of [5, 9, 10, 60]) {
            assert.equal(drawn(other, 4), 0, `fleet ${other}`);
        }
        assert.equal(drawn(1, 4, () => void (fleet_ptr(1).flags = 0x41 as u8)), 0, "a story needs it");
        const captain = person_ptr(fleet_ptr(1).admiral);
        assert.equal(drawn(1, 4, () => void (captain.nation_flags = 0 as u8)), 0, "nobody commands it");
        captain.nation_flags = EXISTS as u8;
        port_ptr(off(4)).flags = (port_ptr(off(4)).flags | 0x20) as u8;
        share(drawn(1, 4), 360, 440); // at sea he can be found
        assert.equal(drawn(1, 4, () => void (fleet_ptr(1).flags = (1 | IN_PORT) as u8)), 0, "in a hidden port he can't");
        port_ptr(off(4)).flags = (port_ptr(off(4)).flags & ~0x20) as u8;
        share(drawn(1, 4, () => void (fleet_ptr(1).flags = (1 | IN_PORT) as u8)), 360, 440);
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            assert.equal(port_near(port_ptr(port)), port, port_name(port));
            assert.ok(Math.abs(ways.to(port_ptr(port)) - ways.to_ports[port]!) <= 1, port_name(port));
        }
        const { y } = port_ptr(port_called("Lisbon"));
        assert.equal(port_near({ x: 2159, y }), port_near({ x: 0, y }), "the world is round");
    });
});

test("what a debt brings: at least as much as the original's, and gold for each day of the way", () => {
    assert.deepEqual([[5, 1], [80, 1], [90, 2], [160, 3], [300, 4], [359, 5], [450, 5]].map(([way, level]) => debt_terms(way as u16, level as u16)), [
        { ingots: 5, payment: 5000, fame: 100, piracy: 100, months: 1 }, { ingots: 5, payment: 8000, fame: 100, piracy: 100, months: 1 },
        { ingots: 10, payment: 18_000, fame: 200, piracy: 200, months: 1 }, { ingots: 30, payment: 48_000, fame: 350, piracy: 350, months: 2 },
        { ingots: 50, payment: 180_000, fame: 600, piracy: 600, months: 3 }, { ingots: 100, payment: 287_200, fame: 1000, piracy: 1000, months: 4 },
        { ingots: 100, payment: 360_000, fame: 1000, piracy: 1000, months: 5 },
    ]);
    assert.deepEqual([1, 2, 3, 4, 5].map((level) => debt_terms(1000, level as u16).payment), [100_000, 200_000, 300_000, 600_000, 800_000]);
    assert.deepEqual([2, 3, 4, 5].map((level) => debt_terms(1000, level as u16, true)).map(({ payment, fame: trade, piracy }) => [payment, trade, piracy]), [
        [300_000, 200, 400], [450_000, 350, 700], [900_000, 600, 1200], [1_200_000, 1000, 2000],
    ]);
});

test("taken: what the Guild says, and what the DOS game finds; NO leaves everybody where he is", () => {
    game(WITH_JOURNAL, function* (h) {
        has_fame(9000, 9);
        const before = Array.from({ length: PERSONS.count }, (_, id) => person_ptr(id as PersonId).port);
        yield* takes_debt(h, false);
        assert.deepEqual([job.chapter, job_terms.now, before.filter((port, id) => person_ptr(id as PersonId).port !== port)], [0, undefined, []]);

        const says = yield* takes_debt(h), { target, months } = job, names = names_of(debtor()), { payment, debt: { ingots, face } } = job_terms.now as Required<NonNullable<typeof job_terms.now>>;
        assert.match(says, new RegExp(`\\|Old Guild Worker\\| ${names} owes the Marco Polo Bank ${ingots} gold ingots\\. I've heard he is in [^.]+\\. \\|Old Guild Worker\\| If you collect them within ${months} months?, any branch of the bank will pay you ${payment} gold\\. Will you do it\\?$`));
        assert.ok(ingots === 100 && payment > 32_767 && face === debtor().portrait);
        assert.deepEqual([job.chapter, g.snr_shared.subsection, job.port, job.subject, job.amount, g.snr_shared_vars(21 as u16), job.fame, job.deadline],
            [Job.debt, 1, VENICE, NOT_PAID, 3, 32_767, 1000, day_in_months(months as u16)]);
        assert.deepEqual(journal_entries().at(-1), [LogKind.job_debt, target, target, months, 0]);
    });
    for (const [level, ingots, units] of [[1, 5, 1], [2, 10, 2], [3, 30, 3], [4, 50, 3]] as const) {
        game(OPTION, function* (h) {
            has_fame(fame_of(level));
            const says = yield* takes_debt(h), { months } = job;
            assert.ok(says.includes(` within ${months} month${months > 1 ? "s" : ""}, `), says);
            assert.deepEqual([job_terms.now!.debt!.ingots, job.amount], [ingots, units]);
        });
    }
});

test("the debtor pays in the Pub; a lucky hero always gets his money", () => {
    game(OPTION, function* (h) {
        has_fame(1000, 1);
        yield* takes_debt(h);
        const gold = g.gold, { port } = debtor();
        debtor_will(Does.pays);
        assert.match(yield* meets(h), new RegExp(`Marco Polo Bank has sent me here to collect your debt\\. .*Here are ${job_terms.now!.debt!.ingots} gold ingots\\. .*Very well\\. I like customers like you\\.`));
        assert.deepEqual([g.gold - gold, job.subject, debtor().port], [debt(), 0, port]);
        assert.doesNotMatch(yield* meets(h), /Marco Polo Bank/, "nothing more to say about it");
        assert.equal(g.gold - gold, debt());
    });
    for (let state = 0; state < 12; state++) {
        game(OPTION, function* (h) {
            yield* takes_debt(h);
            g.hero.luck = 100 as u8;
            g.rand_state = (state * 7919) as u32;
            yield* meets(h);
            assert.equal(job.subject, 0);
        });
    }
});

test("he runs to a port within ten days, as often as the hero finds him, also with the option switched off", () => {
    game(OPTION, function* (h) {
        yield* takes_debt(h);
        setOption("guild_jobs", false);
        for (let i = 0; i < 4; i++) {
            const { port } = debtor(), gold = g.gold;
            debtor_will(Does.runs);
            assert.match(yield* meets(h, i % 2 === 0 ? Building.pub : Building.lodge), /I must be going, NOW! Curses!\s+Foiled again!/);
            const way = ways_to_ports()[debtor().port]!;
            assert.ok(debtor().port !== port && way <= 100 && !is_hidden(debtor().port));
            assert.deepEqual([job.subject, g.gold], [NOT_PAID, gold]);
        }
    });
    game(OPTION, function* () {
        let farthest = 0;
        for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
            move_to(port);
            const ways = ways_to_ports(), nearest = Math.min(...ways.filter((_, id) => id !== port)), to = port_to_run_to(), way = ways[to]!;
            assert.ok(to !== port && way <= Math.max(100, nearest), port_name(port));
            farthest = way <= 100 ? Math.max(farthest, way) : farthest;
        }
        assert.ok(farthest > 95, `${farthest}`);
        move_to(port_called("Istanbul"));
        const ways = ways_to_ports();
        for (const [id, way] of ways.entries()) {
            if (way <= 100) {
                port_ptr(id as PortId).flags = (port_ptr(id as PortId).flags | 0x20) as u8;
            }
        }
        assert.equal(ways[port_to_run_to()], Math.min(...ways.filter((way) => way > 100)), "everything near by is hidden");
    });
});

test("Luck decides: with 50 he pays if the dice show 50 or less", () => {
    for (const [shown, pays] of [[50, true], [51, false]] as const) {
        game(OPTION, function* (h) {
            yield* takes_debt(h);
            g.hero.luck = 50 as u8;
            when_asked(() => dice_show(() => rand_n(100) === shown && rand_n(3) === Does.runs));
            yield* meets(h);
            assert.deepEqual([job.subject === 0, guest_is_there], [pays, pays]);
        });
    }
});

test("he draws his sword: if he loses he pays, if he wins or nobody does he runs; the hero loses nothing and gets experience", () => {
    for (const [points, building, wins] of [[1, Building.pub, true], [1, Building.lodge, true], [199, Building.pub, false], [100, Building.lodge, false]] as const) {
        game(OPTION, function* (h) {
            yield* takes_debt(h);
            const { gold } = g, { port, battle_level } = debtor(), { battle_exp } = g.hero;
            g.hero.swordplay = 100 as u8;
            g.hero.battle_level = 30 as u8; // else he can't hurt anybody in a chain mail, and the next level is near
            debtor_will(Does.draws_sword);
            duel_goes(points);
            const says = yield* meets(h, building);
            assert.match(says, /So the bank has sent you\? Then draw your sword!.*Defense/);
            assert.match(says, wins ? /We defeated the opponent\. .*Gasp, OK, I'll pay\. Here are \d+ gold ingots\. Very well\./ : /Curses!\s+Foiled again!/);
            assert.deepEqual([g.gold - gold, job.subject === 0, debtor().port === port], wins ? [debt(), true, true] : [0, false, false]);
            assert.equal(g.hero.battle_exp - battle_exp, battle_level * (wins ? 10 : 3));
        });
    }
});

test("where he is: in every Pub of his part of the world, and nobody needs to know it when he has paid", () => {
    game(OPTION, function* (h) {
        yield* takes_debt(h);
        const { port } = debtor(), zone = port_economy_ptr(port).price_zone, named = new RegExp(` is in ${port_name(port)}\\. `);
        const ports = Array.from({ length: PORT_SUPPLY_FIRST }, (_, id) => id as PortId);
        const near = ports.find((id) => port_economy_ptr(id).price_zone === zone && id % 3 !== job.target % 3)!;
        const far = ports.find((id) => port_economy_ptr(id).price_zone !== zone && id % 3 !== job.target % 3)!, third = ports.find((id) => port_economy_ptr(id).price_zone !== zone && id % 3 === job.target % 3)!;
        for (const [where, paid, tells] of [[near, false, true], [far, false, false], [third, false, true], [near, true, false], [third, true, false]] as const) {
            yield* h.leave();
            job.set({ subject: paid ? 0 : NOT_PAID });
            move_to(where);
            yield* into(h, Building.pub);
            const hears = listen();
            yield* treat(h);
            assert.equal(named.test(hears()), tells, `${port_name(where)} ${paid}`);
        }
    });
});

/** The Guild has a job for the hero whose debtor commands a merchant fleet, or a pirate one. Returns what it has said. */
function* takes_captains_debt(h: Hands, pirate = false): Script<string> {
    const ways = ways_by_sea(), is_wanted = (seed: number): boolean => {
        const { fleet } = person_ptr(drawn_debt(seed as u16, ways, [])!.debtor);
        return fleet !== ID_NONE && (fleet >= 60) === pirate;
    };
    const seed = Array.from({ length: 1000 }, (_, i) => i).find(is_wanted)!;
    return yield* takes_debt(h, true, 5000, seed);
}
const fleet_of_debtor = (): Fleet => fleet_ptr(debtor().fleet);

test("a captain in a port is met like anybody else; if he runs he is on his ship and sails home, or from home to another port", () => {
    for (const pirate of [false, true]) {
        for (const at_home of [false, true]) {
            game(OPTION, function* (h) {
                has_fame(9000, 9);
                const says = yield* takes_captains_debt(h, pirate), fleet = fleet_of_debtor(), nation = text_at(g.nation_names(Math.floor(debtor().fleet / 10) as NationId));
                assert.match(says, new RegExp(`${names_of(debtor())} owes the bank 100 gold ingots\\. He leads ${pirate ? "a pirate fleet" : `a merchant fleet of ${nation}`}, last seen in [^.]+\\. `));
                assert.deepEqual([job_terms.now!.debt!.piracy, job.fame, debtor().port], [2000, 1000, ID_NONE]);
                const port = at_home ? fleet.home_port : port_called("Calicut");
                const lies_there = (): void => {
                    [fleet.x, fleet.y, fleet.flags] = [port_ptr(port).x, port_ptr(port).y, (1 | IN_PORT | ARRIVED) as u8];
                };
                lies_there();
                debtor_will(Does.runs);
                assert.match(yield* meets(h, Building.pub, port), /I must be going, NOW! Curses!\s+Foiled again!/);
                assert.equal(guest_is_there, false, "he is on his ship");
                assert.deepEqual([fleet.flags, debtor().port, job.subject, job_terms.now!.debt!.refused], [1, ID_NONE, NOT_PAID, 0]);
                assert.equal(fleet.mission, at_home ? Order.trade : Order.go_home);
                assert.ok(at_home ? fleet.target !== port : fleet.target === fleet.home_port);
                assert.deepEqual([fleet.dest_x, fleet.dest_y], [port_ptr(fleet.target as PortId).x, port_ptr(fleet.target as PortId).y]);
                lies_there();
                debtor_will(Does.pays);
                yield* meets(h, Building.lodge, port);
                assert.deepEqual([job.subject, fleet.flags], [0, 1 | IN_PORT | ARRIVED]);
            });
        }
    }
});

const F4 = 0x3E00, ESC = 0x011B, NAVIGATION = 29, GOSSIP = 5, COMMODORES = 12;
/** After Gossip the hero was at sea at once, and hadn't his list of commanders any more. */
let menu_is_gone = false;
/** Navigation > Gossip with the debtor, whose fleet is beside that of the hero. Returns what is said; he is at sea again. */
function* gossips(h: Hands, whom = job.target as PersonId): Script<string> {
    const fleet = fleet_ptr(person_ptr(whom).fleet), hears = listen();
    [fleet.x, fleet.y] = [(g.hero_fleet.x + 1) as u16, g.hero_fleet.y];
    yield* h.answer({ key: F4 });
    assert.ok(h.sees_menu(NAVIGATION));
    yield* h.choose(NAVIGATION, GOSSIP);
    assert.ok(yield* h.choose_in_list(COMMODORES, whom));
    yield* h.until((question) => question.kind === "sea" || (question.kind === "menu" && question.list === COMMODORES));
    menu_is_gone = h.now.kind === "sea";
    if (!menu_is_gone) {
        yield* h.answer({ key: ESC });
        yield* h.until((question) => question.kind === "sea");
    }
    return hears();
}
/** The commander of another merchant fleet at sea. */
const somebody_else = (): PersonId => [1, 2, 3].map((id) => fleet_ptr(id as FleetId)).find(({ admiral, flags }) => admiral !== job.target && (flags & 1) !== 0)!.admiral;

test("a captain at sea pays, refuses, or draws his sword; after that he won't talk about it at sea any more", () => {
    for (const [does, points, pays] of [[Does.pays, 0, true], [Does.runs, 0, false], [Does.draws_sword, 1, true], [Does.draws_sword, 199, false]] as const) {
        game(OPTION, function* (h) {
            has_fame(9000, 9);
            yield* takes_captains_debt(h, does === Does.runs);
            yield* goes_to_sea(h);
            g.hero.swordplay = 100 as u8;
            g.hero.battle_level = 30 as u8;
            const { gold } = g, { flags } = fleet_of_debtor(), { fleet } = debtor();
            debtor_will(does);
            duel_goes(points);
            const says = yield* gossips(h);
            assert.match(says, new RegExp(`${names_of(debtor())}\\? How do you do\\? Marco Polo Bank has sent me`));
            assert.match(says, pays ? /Here are 100 gold ingots\..*Very well\. I like customers/ : /Curses!\s+Foiled again!/);
            assert.deepEqual([g.gold - gold, job.subject === 0, job_terms.now!.debt!.refused, menu_is_gone], [pays ? debt() : 0, pays, pays ? 0 : 1, does === Does.draws_sword]);
            assert.deepEqual([fleet_of_debtor().flags, debtor().fleet, g.cur_port], [flags, fleet, ID_NONE]);
            assert.doesNotMatch(yield* gossips(h), /Marco Polo Bank/);
        });
    }
    game(OPTION, function* (h) {
        has_fame(9000, 9);
        yield* takes_captains_debt(h);
        yield* goes_to_sea(h);
        assert.doesNotMatch(yield* gossips(h, somebody_else()), /Marco Polo Bank/);
        assert.deepEqual([job.subject, job_terms.now!.debt!.refused], [NOT_PAID, 0]);
    });
});

test("whoever loses his fleet to the hero pays, also after he has refused; somebody else doesn't", () => {
    for (const [refused, beaten, is_debtor] of [[false, true, true], [true, true, true], [false, false, true], [true, false, true], [false, true, false]] as const) {
        game(OPTION, function* (h) {
            has_fame(9000, 9);
            yield* takes_captains_debt(h);
            yield* goes_to_sea(h);
            if (refused) {
                debtor_will(Does.runs);
                yield* gossips(h);
            }
            const enemy = is_debtor ? job.target as PersonId : somebody_else(), fleet = fleet_ptr(person_ptr(enemy).fleet), { gold } = g, pays = beaten && is_debtor;
            const says = yield* fights(h, enemy, (flagship) => {
                flagship.sailors = beaten ? 0 : flagship.sailors;
                return beaten ? Outcome.victory : Outcome.enemy_left;
            });
            assert.equal(/Gasp, OK, I'll pay\. Here are 100 gold ingots\./.test(says), pays);
            assert.deepEqual([job.subject === 0, g.gold - gold >= debt(), fleet.admiral === ID_NONE], [pays, pays, beaten]);
        });
    }
});

test("where a captain is: his port, or where his fleet is heading and where it is, in every Pub of that part of the world", () => {
    game(OPTION, function* (h) {
        has_fame(9000, 9);
        yield* takes_captains_debt(h);
        const fleet = fleet_of_debtor(), family_name = text_at(debtor().family_name), calicut = port_ptr(port_called("Calicut"));
        const elsewhere = (names: readonly string[]): PortId => names.map(port_called).find((id) => id % 3 !== job.target % 3)!;
        const near = elsewhere(["Goa", "Diu", "Ceylon"]), far = elsewhere(["Lisbon", "Seville", "Ceuta"]);
        [fleet.x, fleet.y] = [calicut.x, calicut.y];
        const treats = function* (port: PortId): Script<string> {
            yield* h.leave();
            move_to(port);
            yield* into(h, Building.pub);
            const hears = listen();
            yield* treat(h);
            return hears();
        };
        assert.match(yield* treats(near), new RegExp(`${names_of(debtor())}\\.\\.\\. He's leading \\w+'s Merchant Fleet\\. Commodore ${family_name}'s fleet is heading toward [\\w ]+\\. .*position of that fleet is around \\d+ ?@N 7\\d ?@E`));
        assert.doesNotMatch(yield* treats(far), new RegExp(family_name));
        fleet.flags = (fleet.flags | IN_PORT) as u8;
        assert.match(yield* treats(near), new RegExp(`${names_of(debtor())} is in Calicut\\. You'll find Calicut around`));
        job.set({ subject: 0 });
        assert.doesNotMatch(yield* treats(near), new RegExp(family_name));
    });
});

test("any bank takes the money and pays, and then serves the hero as always", () => {
    game(WITH_JOURNAL, function* (h) {
        has_fame(9000, 9);
        yield* takes_debt(h);
        const { payment } = job_terms.now!;
        yield* h.leave();
        move_to(port_called("Lisbon"));
        has_paid(debt() + 123);
        has_days(0); // the last day is not too late
        const hears = listen();
        yield* into(h, Building.bank);
        assert.match(hears(), /\|Banker\| Wow! I have to admit, .* all of it\. \|Banker\| And here is your payment\. .*Deposit/);
        assert.deepEqual([g.gold, fame()], [payment + 123, [10_000, 6000]]);
        assert.ok(is_over() && h.sees_menu(MenuOf.bank));
        ended(DONE);
    });
    game(OPTION, function* (h) {
        has_fame(9000, 9);
        yield* takes_captains_debt(h);
        yield* h.leave();
        has_paid(debt());
        yield* into(h, Building.bank);
        assert.deepEqual(fame(), [10_000, 7000], "a captain: twice the piracy fame");
    });
    game(WITH_JOURNAL, function* (h) {
        has_fame(1000, 1);
        yield* takes_debt(h);
        const { payment } = job_terms.now!;
        yield* h.leave();
        has_paid(debt());
        has_days(-1);
        const hears = listen();
        yield* into(h, Building.bank);
        assert.match(hears(), /it was past the deadline\. So I'm afraid I can only pay you half of what I promised\./);
        assert.deepEqual([g.gold, fame()], [Math.floor(payment / 2), [1000, 5000]]);
        assert.ok(is_over() && h.sees_menu(MenuOf.bank));
        ended(LATE);
    });
});

test("what he doesn't carry of the money comes from his account, and he gets his reward all the same, late the half of it", () => {
    for (const [gold, account, days, gold_left, account_left, taken] of [
        [1_000_000, 0, 20, 0, 0, 0], [1_000_005, -900_000, 20, 5, -900_000, 0], [400_000, 700_000, 20, 0, 100_000, 600_000], [999_999, 1, 20, 0, 0, 1], [0, 1_000_000, 20, 0, 0, 1_000_000],
        [400_000, 600_000, 0, 0, 0, 600_000], [400_000, 600_000, -1, 0, 0, 600_000],
    ] as const) {
        game(WITH_JOURNAL, function* (h) {
            has_fame(9000, 9);
            yield* takes_debt(h);
            const { payment } = job_terms.now!, is_late = days < 0;
            assert.equal(debt(), 1_000_000);
            yield* h.leave();
            has_paid(gold);
            set_bank_balance(account as s32);
            has_days(days);
            const hears = listen();
            yield* into(h, Building.bank);
            const heard = hears();
            assert.match(heard, new RegExp(`\\|Banker\\| Wow! I have to admit, .* all of it\\. ${taken > 0 ? `\\|Banker\\| I have taken the missing ${taken} gold from your account\\. ` : ""}\\|Banker\\| ${is_late ? "Well, you did bring the money, but it was past the deadline" : "And here is your payment"}\\.`));
            assert.equal(heard.includes("your account"), taken > 0);
            assert.deepEqual([g.gold, bank_balance(), fame()], [gold_left + (is_late ? Math.floor(payment / 2) : payment), account_left, is_late ? [9000, 5000] : [10_000, 6000]]);
            assert.ok(is_over() && h.sees_menu(MenuOf.bank));
            ended(is_late ? LATE : DONE);
        });
    }
});

test("the money is spent, and gold and account together aren't enough: the bank takes both, and the rest is a loan, up to a million", () => {
    for (const [gold, account, loan] of [[400_000, 599_999, 1], [999_999, 0, 1], [999_999, -1, 2], [400_000, 100_000, 500_000], [1000, -900_000, 1_000_000]] as const) {
        game(WITH_JOURNAL, function* (h) {
            has_fame(9000, 9);
            yield* takes_debt(h);
            assert.equal(debt(), 1_000_000);
            yield* h.leave();
            has_paid(gold);
            set_bank_balance(account as s32);
            const hears = listen();
            agree(true);
            yield* into(h, Building.bank);
            assert.match(hears(), new RegExp(`will lose half of your trade fame: 9000 to 4500\\. Do you accept that\\? \\|Banker\\| It doesn't look like you have the money with you\\. \\|Banker\\| I was a fool to trust you\\. You owe us ${loan} gold now, at 10% interest a month\\.`));
            assert.deepEqual([g.gold, bank_balance(), fame()], [0, -loan, [4500, 5000]]);
            assert.ok(is_over() && h.sees_menu(MenuOf.bank));
            ended(SPENT);
        });
    }
});

test("before the bank hears that money is missing the first mate asks, if there is trade fame worth it; after NO nothing happens, and the hero can still bring all of it", () => {
    for (const [trade, kept] of [[1000, 500], [4567, 2280], [50_000, 25_000]] as const) {
        game(OPTION, function* (h) {
            has_fame(9000, 9);
            yield* takes_debt(h);
            has_fame(trade, 9);
            has_paid(debt() - 1);
            const hears = listen(), before = fame();
            for (let i = 0; i < 2; i++) {
                yield* into(h, Building.bank); // NO
                const says = hears();
                assert.match(says, new RegExp(`Commodore, some of the bank's money is gone\\. If we say so now, you will lose half of your trade fame: ${trade} to ${kept}\\. Do you accept that\\?`));
                assert.doesNotMatch(says, /Banker/);
                assert.deepEqual([g.gold, bank_balance(), fame(), job.chapter], [debt() - 1, 0, before, Job.debt]);
                assert.ok(h.sees_menu(MenuOf.bank));
            }
            g.gold = debt() as u32;
            yield* into(h, Building.bank);
            assert.match(hears(), /And here is your payment/);
            assert.ok(is_over());
        });
        game(OPTION, function* (h) {
            has_fame(9000, 9);
            yield* takes_debt(h);
            has_fame(trade, 9);
            has_paid(0);
            agree(true);
            yield* into(h, Building.bank);
            assert.equal(fame()[0], kept, "as he was told");
        });
    }
    game(OPTION, function* (h) {
        has_fame(9000, 9);
        yield* takes_debt(h);
        has_fame(999, 9); // the piracy fame isn't at stake
        has_paid(0);
        const hears = listen();
        yield* into(h, Building.bank);
        assert.doesNotMatch(hears(), /Do you accept that/);
        assert.ok(is_over());
        assert.deepEqual(fame(), [490, 5000]);
    });
});

test("given up, in any Guild or bank: a tenth of both kinds of fame, after the deadline a fifth", () => {
    for (const [building, port] of [[Building.guild, "Istanbul"], [Building.guild, "Calicut"], [Building.bank, "Istanbul"], [Building.bank, "Venice"]] as const) {
        for (const [days, words, trade, how] of [
            [15, /haven't collected NAME's outstanding loan yet\. .*You still have 15 days till the deadline\. .*Are you giving up\?/, 900, GIVEN_UP], [1, /outstanding loan yet\. .*1 day/, 900, GIVEN_UP],
            [0, /outstanding loan yet\. .*hours/, 900, GIVEN_UP], [-1, /The deadline for NAME's debt has passed\. The bank will only pay you half now\. Are you giving up\?/, 800, FAILED],
        ] as const) {
            game(WITH_JOURNAL, function* (h) {
                has_fame(1000, 1);
                yield* takes_debt(h, true, 500);
                yield* h.leave();
                move_to(port_called(port));
                has_days(days);
                has_offers([9, 9, 9]);
                const speaker = building === Building.guild ? "Old Guild Worker" : "Banker";
                for (const says_yes of [false, true]) {
                    const hears = listen();
                    if (building === Building.guild) {
                        yield* into_guild(h);
                        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
                        yield* h.until(() => h.sees_yes_no);
                        yield* h.say(says_yes);
                        assert.ok(h.sees_menu(GUILD_MENU));
                    } else {
                        agree(says_yes);
                        yield* into(h, Building.bank);
                        assert.ok(h.sees_menu(MenuOf.bank));
                    }
                    const heard = hears();
                    assert.match(heard.replace(names_of(debtor()), "NAME"), words);
                    assert.ok(heard.includes(`|${speaker}| `) && !heard.includes("on a mission"));
                    assert.deepEqual([is_over(), fame()], says_yes ? [true, [trade, trade / 2]] : [false, [1000, 500]]);
                }
                ended(how);
                if (building === Building.guild) {
                    assert.ok([0, 1, 2].every((i) => job.offer(i) < 5), "drawn for this Guild");
                    yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
                    assert.equal(h.items, 3, "there are jobs again");
                }
            });
        }
    }
});

test("the Guild knows that he has the money, and takes it for granted that he brings it", () => {
    game(OPTION, function* (h) {
        yield* takes_debt(h);
        has_paid(debt());
        const hears = listen();
        yield* h.choose(GUILD_MENU, JOB_ASSIGNMENT);
        assert.match(hears(), /\|Old Guild Worker\| So you've got the money\? Bring it to any branch of the bank, or half of your trade fame is gone\./);
        assert.ok(h.sees_menu(GUILD_MENU) && job.chapter === Job.debt);
    });
});

test("a month after the deadline it is over by itself, in a street or at sea; earlier when nobody will find him any more", () => {
    const gone = (): void => {
        debtor().nation_flags = (debtor().nation_flags & ~EXISTS) as u8;
    };
    for (const [what, paid, happens, words, gold, account, reputation, how] of [
        ["not collected", false, () => has_days(-31), /isn't waiting for \w+ \w+'s money any longer/, 5000, 0, [7200, 4000], FAILED],
        ["kept", true, () => has_days(-31), /got tired of waiting for its money and has fetched it from us\. The job is lost, and half of your trade fame\./, 0, -995_000, [4500, 5000], SPENT],
        ["lost at sea", false, gone, /was lost at sea\. The bank has written off his debt/, 5000, 0, [9000, 5000], FAILED],
        ["somebody else in his place", false, () => debtor().portrait = (debtor().portrait ^ 1) as u16, /has written off his debt/, 5000, 0, [9000, 5000], FAILED],
    ] as const) {
        for (const at_sea of [false, true]) {
            game(WITH_JOURNAL, function* (h) {
                has_fame(9000, 9);
                yield* takes_debt(h);
                if (at_sea) {
                    yield* goes_to_sea(h);
                } else {
                    yield* h.leave();
                    g.weather = (g.weather & 0xF0 | 1) as u8; // matters only at sea
                }
                has_days(-30);
                g.gold = 5000 as u32;
                if (paid) {
                    has_paid(5000);
                }
                const hears = listen();
                const time_goes_on = function* (): Script {
                    if (at_sea) {
                        for (let i = 0; i < 6; i++) {
                            yield* h.answer(undefined);
                        }
                    } else {
                        yield* into(h, Building.church);
                        yield* h.leave();
                    }
                };
                yield* time_goes_on();
                assert.ok(!hears().includes("Marco Polo Bank") && job.chapter === Job.debt, "not yet");
                happens();
                if (at_sea) {
                    const { weather } = g;
                    for (let i = 0; i < 6; i++) {
                        g.weather = (weather & 0xF0 | Weather.fog) as u8; // it does no harm
                        yield* h.answer(undefined);
                    }
                    assert.ok(!hears().includes("Marco Polo Bank"), "not in bad weather");
                    g.weather = weather;
                }
                yield* time_goes_on();
                const heard = hears();
                assert.match(heard, words, what);
                assert.ok(!heard.includes("isn't waiting") || heard.includes(`${names_of(debtor())}'s money`));
                assert.deepEqual([g.gold, bank_balance(), fame()], [gold, account, reputation], what);
                assert.ok(is_over());
                ended(how);
                yield* time_goes_on();
                assert.ok(!hears().includes("Marco Polo Bank"), "only once");
            });
        }
    }
    game(OPTION, function* (h) {
        yield* takes_debt(h);
        has_paid(debt());
        gone();
        yield* h.leave();
        yield* into(h, Building.church);
        yield* h.leave();
        assert.equal(job.chapter, Job.debt, "when he has paid it doesn't matter what becomes of him");
    });
});

test("saved and loaded, with the option switched off, too", () => {
    let expected = 0, ingots = 0;
    const file = game(OPTION, function* (h) {
        has_fame(9000, 9);
        yield* takes_debt(h);
        ({ payment: expected } = job_terms.now!);
        ({ ingots } = job_terms.now!.debt!);
        yield* h.leave();
        yield* save(h, 1);
    });
    game([], function* (h) {
        const gold = g.gold;
        debtor_will(Does.pays);
        yield* meets(h);
        assert.equal(g.gold - gold, ingots * INGOT);
        yield* into(h, Building.bank);
        assert.deepEqual([g.gold, job.chapter], [gold + expected, 0]);
    }, { file, slot: 1 });
});

test("without our block the original goes on with it: at most 15 ingots, Venice pays, and the hero keeps his other gold", () => {
    const file = game(OPTION, function* (h) {
        has_fame(9000, 9);
        yield* takes_debt(h);
        yield* h.leave();
        yield* save(h, 1);
    });
    const dos_file = file.slice(0, file.lastIndexOf(0x7B));
    game([], function* (h) {
        g.gold = 2_000_000 as u32;
        assert.equal(job_terms.now, undefined);
        debtor_will(Does.pays);
        assert.match(yield* meets(h), /Here are 15 gold ingots\./);
        yield* h.leave();
        move_to(VENICE);
        g.time_tick = NOON as u8;
        assert.equal(yield* h.enter(Building.bank), false, "the script sends him out");
        assert.deepEqual([g.gold, job.chapter], [2_000_000 + 32_767, 0]);
    }, { file: dos_file, slot: 1 });
});

test("who waits for the hero: a bank for a debt, one Guild for a letter, one Market for goods", () => {
    game([], function* () {
        const waits = (kind: number, port: number, building: number): boolean => {
            move_to(port as PortId);
            return is_waited_for({ kind: kind as u16, port: 5, about: 7, payment: 1 as s32 }, building as u8);
        };
        assert.ok(waits(Job.debt, 1, Building.bank) && !waits(Job.debt, VENICE, Building.guild));
        assert.ok(waits(Job.letter, 7, Building.guild) && !waits(Job.letter, 7, Building.market) && !waits(Job.letter, 5, Building.guild));
        assert.ok(waits(Job.buy_goods, 5, Building.market) && !waits(Job.buy_goods, 5, Building.guild) && !waits(Job.buy_goods, 7, Building.market));
    });
});

test("only a debt that looks right comes out of a file", () => {
    game(OPTION, function* (h) {
        yield* takes_debt(h);
        const good = job_terms_in_file.save() as { debt: object };
        assert.deepEqual(good, { v: 1, kind: Job.debt, port: VENICE, about: job.target, payment: job_terms.now!.payment, debt: job_terms.now!.debt });
        for (const bad of [{ ...good, about: PERSONS.count }, { ...good, debt: undefined }, { ...good, debt: 5 }, { ...good, debt: { ...good.debt, ingots: 101 } }, { ...good, debt: { ...good.debt, face: -1 } }, { ...good, payment: -1 },
            { ...good, debt: { ...good.debt, face: 0x10000 } }, { ...good, debt: { ...good.debt, refused: 2 } }, { ...good, debt: { ...good.debt, piracy: 50_001 } }]) {
            job_terms.forget();
            job_terms_in_file.load(bad);
            assert.equal(job_terms.now, undefined, JSON.stringify(bad));
        }
        for (const fits of [{ ...good, debt: { ...good.debt, face: 0xFFFF, refused: 1 } }, { ...good, debt: { ...good.debt, face: 0 } }, good]) {
            job_terms_in_file.load(fits);
            assert.deepEqual(job_terms_in_file.save(), fits);
        }
        const kept = job_terms.save();
        job_terms.forget();
        job_terms.restore(kept);
        assert.deepEqual(job_terms_in_file.save(), good, "a snapshot");
        job.set({ target: job.target === 80 ? 81 : 80 });
        assert.equal(job_terms.now, undefined, "terms of another job");
    });
});

test("a mate can always speak in the street, and at sea only in ordinary weather", () => {
    game([], function* () {
        const { weather, cur_port } = g, quiet = [cur_port, ID_NONE].map((port) => Object.values(Weather).map((kind) => {
            g.cur_port = port as PortId;
            g.weather = (0xF0 | kind) as u8;
            return is_quiet();
        }));
        assert.deepEqual(quiet, [[true, true, true, true], [true, false, false, false]]);
        [g.weather, g.cur_port] = [weather, cur_port];
    });
});
