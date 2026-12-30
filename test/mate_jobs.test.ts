// Option `mate_jobs` (decomp repo, docs/port/mate_roles.md): what each of the three jobs is good for, with the option and as in the original. With the option off everything here is
// compared with the original elsewhere (decomp repo, tools/port/tests).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { PersonId, ShipSlotId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, MATES_MOST } from "../src/game/gen/limits.ts";
import { type Person, WorldPos } from "../src/game/gen/types.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { textsShownBy } from "../src/game/machine/text_trace.ts";
import { battle_has_gunnery, battle_pooled_attribute, battle_pooled_battle_level, Ability } from "../src/game/main_exe/battle/officers.ts";
import { reward_attack } from "../src/game/main_exe/battle/losses.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { care_of, sailing_level } from "../src/game/main_exe/core/mate_jobs.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { market_buy_negotiate } from "../src/game/main_exe/port/market_buy.ts";
import { market_buy_price } from "../src/game/main_exe/port/market_prices.ts";
import { ship_nominal_speed } from "../src/game/main_exe/port/ships.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { port_townsperson_lines } from "../src/game/main_exe/port/townspeople.ts";
import { sea_storm_effect } from "../src/game/main_exe/sea/bad_weather.ts";
import { cmd_nav_delegate } from "../src/game/main_exe/sea/destination.ts";
import { sea_rats_check, sea_scurvy_check, sea_scurvy_crew_loss } from "../src/game/main_exe/sea/illness.ts";
import { port_arrive } from "../src/game/main_exe/sea/port_call.ts";
import { sea_fleet_speed } from "../src/game/main_exe/sea/sailing.ts";
import { STAYS_TODAY, Weather } from "../src/game/main_exe/sea/sea_state.ts";
import { sea_weather_observer, sea_weather_update } from "../src/game/main_exe/sea/weather.ts";
import { wind_region_lookup } from "../src/game/main_exe/sea/wind.ts";
import { LEVELS_ABOVE } from "../src/game/shared/rules.ts";
import { u16, type u8 } from "../src/game/x86/int.ts";
import { small_battle } from "./at_battle.ts";
import { startGame } from "./game-state.ts";
import { DOWN, ENTER, ESC, giveShip, type Step, visit } from "./in_town.ts";
import { Player } from "./typist.ts";

const OPTION: OptionId = "mate_jobs";
const HERO = 0, FIRST_MATE = 100, NAVIGATOR = 101, BOOKKEEPER = 102, CAPTAIN = 103;
const NEGOTIATION = 1, GUNNERY = 4, CELESTIAL_NAVIGATION = 0x10; // person_t.skills
const typed = (text: string): number[] => [...text].map((c) => (c === "\r" ? ENTER : c.charCodeAt(0)));
const SHIP = 0x10, HAS_SAILS = 0x10, NAO = 8;
const PLAIN = { skills: 0, sea_level: 1, sea_exp: 0, battle_level: 1, battle_exp: 0, leadership: 50, seamanship: 75, knowledge: 50, intuition: 50, swordplay: 50, luck: 50 };

/** His three officers and a captain; nobody is good at anything. */
function crew(): void {
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, [FIRST_MATE, NAVIGATOR, BOOKKEEPER, CAPTAIN][i] ?? ID_NONE);
    }
    for (const [id, post] of [[HERO, Post.commodore], [FIRST_MATE, Post.first_mate], [NAVIGATOR, Post.chief_navigator], [BOOKKEEPER, Post.bookkeeper], [CAPTAIN, Post.captain]] as const) {
        Object.assign(person_ptr(id), { ...PLAIN, post });
    }
}
const is = (id: PersonId, what: Partial<Person>): void => {
    Object.assign(person_ptr(id), what);
};

/** At sea with two ships, the hero's own and the captain's. */
beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = HERO;
    newgame_init();
    game_set_hero_record_ptrs();
    crew();
    g.cur_port = ID_NONE;
    Object.assign(g.hero_fleet, { x: 60, y: 320 });
    const type = ship_type_ptr(NAO);
    for (let slot: ShipSlotId = 0; slot < FLEET_SHIPS; slot++) {
        Object.assign(ship_slot_ptr(slot), { status: slot < 2 ? SHIP : 0, ship: slot + 1, sailors: type.min_sailors, durability: 100, max_durability: 100, power: type.power, turn: type.turn });
        Object.assign(supply_ptr(slot), { captain: [HERO, CAPTAIN][slot] ?? ID_NONE, helm: 100, load: Math.floor(type.capacity / 2) });
        Object.assign(ship_ptr(slot + 1), { type: NAO, flags: HAS_SAILS });
    }
    g.rand_state = 4711;
});
afterEach(() => {
    ([OPTION, "haggle_hero_skill"] as const).forEach((id) => setOption(id, false));
});

/** What `run` gives in the original and with the option, each from the same state of the random numbers. */
function both<T>(run: () => T): readonly [original: T, option: T] {
    const seed = g.rand_state;
    return [false, true].map((on) => {
        setOption(OPTION, on);
        g.rand_state = seed;
        return run();
    }) as unknown as readonly [T, T];
}
/** How often it happens in 500 tries, the same ones each time. */
function times(happens: () => boolean): number {
    let count = 0;
    g.rand_state = 4711;
    for (let i = 0; i < 500; i++) {
        count += happens() ? 1 : 0;
    }
    return count;
}
const texts = (keys: readonly number[], run: () => void): string => {
    host.attach(new Player(keys));
    return textsShownBy(run).map(({ text }) => text).join(" ");
};

// ------------------------------------------------------------ the chief navigator
test("the chief navigator's Navigation Level counts on the hero's own ship, up to five levels above the hero's", () => {
    const level = (hero: number, navigator: number): readonly [number, number] => {
        is(HERO, { sea_level: hero as u8 });
        is(NAVIGATOR, { sea_level: navigator as u8 });
        return both(() => sailing_level(HERO));
    };
    is(FIRST_MATE, { sea_level: 40 });
    assert.deepEqual([level(1, 30), level(10, 12), level(10, 8), level(100, 100)], [[1, 1 + LEVELS_ABOVE], [10, 12], [10, 10], [100, 100]]);
    is(HERO, { sea_level: 1 });
    is(NAVIGATOR, { sea_level: 30 });
    is(CAPTAIN, { sea_level: 3 });
    assert.deepEqual(both(() => sailing_level(CAPTAIN)), [3, 3], "no other captain");
    is(NAVIGATOR, { post: Post.navigator });
    assert.deepEqual(both(() => sailing_level(HERO)), [1, 1], "only with the job");
});

test("that makes the hero's ship faster, and storms do it less harm; the fleet still waits for its slowest ship", () => {
    is(NAVIGATOR, { sea_level: 30 });
    is(CAPTAIN, { sea_level: 20 });
    [0, 1].forEach((slot) => Object.assign(ship_slot_ptr(slot), { power: 40 })); // so that nobody reaches the highest speed
    const speed = (): number => sea_fleet_speed(0, 1, 3, 0, 0);
    for (const run of [speed, () => ship_nominal_speed(0)]) {
        const [original, option] = both(run);
        assert.ok(option > original, `${original} ${option}`);
        setOption(OPTION, false);
        is(HERO, { sea_level: 1 + LEVELS_ABOVE as u8 });
        assert.equal(run(), option, "as with a hero of that level");
        is(HERO, { sea_level: 1 });
    }
    is(CAPTAIN, { sea_level: 1 });
    assert.equal(...both(speed));

    const left = both(() => {
        g.weather = Weather.storm | STAYS_TODAY;
        [0, 1].forEach((slot) => Object.assign(ship_slot_ptr(slot), { durability: 100, max_durability: 100 }));
        texts([ENTER, ENTER], sea_storm_effect);
        return [0, 1].map((slot) => ship_slot_ptr(slot).durability) as [number, number];
    });
    assert.ok(left[1][0] > left[0][0], `${left.join(" ")}`);
    assert.equal(left[1][1], left[0][1]);
});

test("only the chief navigator watches the sky, and only his Luck counts beside the hero's", () => {
    is(FIRST_MATE, { intuition: 90 });
    assert.deepEqual(both(sea_weather_observer), [FIRST_MATE, NAVIGATOR]);
    is(NAVIGATOR, { post: Post.navigator });
    assert.deepEqual(both(sea_weather_observer), [FIRST_MATE, -1]);

    // somewhere with bad weather
    is(NAVIGATOR, { post: Post.chief_navigator });
    is(HERO, { luck: 0 });
    const storms = (first_mate: number, navigator: number): readonly [number, number] => {
        is(FIRST_MATE, { luck: first_mate as u8 });
        is(NAVIGATOR, { luck: navigator as u8 });
        [FIRST_MATE, NAVIGATOR].forEach((id) => is(id, { intuition: 0 }));
        return both(() => times(() => {
            [g.weather, g.balm_days] = [0, 0];
            host.attach(new Player([ENTER, ENTER, ENTER]));
            sea_weather_update();
            return g.weather !== 0;
        }));
    };
    const STORMY_AREA = 0x80, KIND = 0xC0, STORMS = 0x40;
    const place = Array.from({ length: 2000 }, (_, i) => ({ x: 40 * (i % 50), y: 25 * Math.floor(i / 50) })).find((at) => {
        Object.assign(g.hero_fleet, at);
        return withBuffer(2, (p) => {
            wind_region_lookup(p, u16(p + 1), new WorldPos(g.hero_fleet.p));
            return (ds.rd8(p) & (STORMY_AREA | 0x40)) === STORMY_AREA && (ds.rd8(p + 1) & KIND) === STORMS;
        });
    });
    assert.ok(place);
    g.wind = 0;
    const [neither, lucky_mate, lucky_navigator] = [storms(0, 0), storms(100, 0), storms(0, 100)];
    assert.ok(neither[0] > 0, "there is bad weather here");
    assert.ok(lucky_mate[0] < neither[0] && lucky_mate[1] === neither[1], `${neither.join()} ${lucky_mate.join()}`);
    assert.equal(lucky_navigator[1], lucky_navigator[0]);
    assert.ok(lucky_navigator[1] < neither[1]);
});

test("in place of the first mate the chief navigator learns navigation twice as fast", () => {
    g.days_at_sea = 5;
    const people = [HERO, FIRST_MATE, NAVIGATOR, BOOKKEEPER, CAPTAIN];
    const learned = both(() => {
        people.forEach((id) => is(id, { sea_level: 20, sea_exp: 0 }));
        g.cur_port = 0;
        port_arrive();
        return people.map((id) => person_ptr(id).sea_exp);
    });
    assert.deepEqual(learned, [[50, 50, 25, 25, 50], [50, 25, 50, 25, 50]]);
});

test("Auto Sail: with the chief navigator's Celestial Navigation, not with the hero's, and else a text that says so", () => {
    const knows = (id: PersonId): readonly [boolean, boolean] => {
        [HERO, FIRST_MATE, NAVIGATOR].forEach((who) => is(who, { skills: who === id ? CELESTIAL_NAVIGATION : 0 }));
        port_ptr(0).flags |= 0x10; // known
        return both(() => {
            host.attach(new Player([ENTER, ENTER, ENTER]));
            return cmd_nav_delegate();
        });
    };
    assert.deepEqual([knows(HERO), knows(FIRST_MATE), knows(NAVIGATOR), knows(ID_NONE)], [[false, false], [true, false], [false, true], [false, false]]);
    const [original, option] = both(() => texts([ENTER, ENTER], cmd_nav_delegate));
    assert.match(original, /you need a first mate who has/);
    assert.match(option, /you need a chief navigator with the skill of Celestial Navigation/);
});

/** The man at the Pub, the one at the Lodge, and the one who waves. */
const GIVE_ADVICE = [2, 4, 5];

test("the people in the streets name him, too, on the day of that hint", () => {
    g.cur_port = 0;
    const said = (): string[] => GIVE_ADVICE.flatMap((who) => Array.from({ length: 10 }, (_, day) => {
        g.day = day;
        return texts([ENTER, ENTER], () => port_townsperson_lines(who));
    }));
    const [original, option] = both(said);
    const changed = original.flatMap((text, i) => text === option[i] ? [] : [[text, option[i]]] as const);
    assert.equal(changed.length, 1);
    assert.match(changed[0]![0], /a first mate with the skill of 'Celestial Navigation'/);
    assert.match(changed[0]![1]!, /a chief navigator with the skill of 'Celestial Navigation'/);
});

// ------------------------------------------------------------ the first mate
test("rats and scurvy: the first mate's Luck counts beside the hero's, his Navigation Level for rats, his Knowledge for the sailors who die on the hero's ship", () => {
    is(HERO, { luck: 20 });
    is(FIRST_MATE, { luck: 0 });
    const come = (check: () => void): readonly [number, number] => both(() => times(() => {
        [g.weather, g.days_at_sea] = [0, 100];
        host.attach(new Player([ENTER, ENTER]));
        check();
        return g.weather !== 0;
    }));
    const fewer = ([original, option]: readonly [number, number]): boolean => option < original * 0.8;
    is(NAVIGATOR, { luck: 90, sea_level: 60 });
    assert.equal(...come(sea_rats_check), "the chief navigator doesn't help");
    assert.equal(...come(sea_scurvy_check));
    is(FIRST_MATE, { sea_level: 60 });
    assert.ok(fewer(come(sea_rats_check)));
    is(FIRST_MATE, { sea_level: 1, luck: 90 });
    assert.ok(fewer(come(sea_rats_check)));
    assert.ok(fewer(come(sea_scurvy_check)));

    is(FIRST_MATE, { knowledge: 100 });
    is(NAVIGATOR, { knowledge: 100 });
    const [original, option] = both(() => {
        [0, 1].forEach((slot) => Object.assign(ship_slot_ptr(slot), { sailors: 100 }));
        sea_scurvy_crew_loss();
        return [0, 1].map((slot) => 100 - ship_slot_ptr(slot).sailors);
    });
    assert.deepEqual([original[0]! >= 10, option[0]! <= 1, option[1]], [true, true, original[1]]);
    assert.deepEqual(both(() => care_of(CAPTAIN, (person) => person.knowledge)), [50, 50]);
});

test("in battles only the first mate helps on the hero's ship, and he learns from them what the hero does", () => {
    const { his } = small_battle(2, 1);
    crew();
    his[1]!.captain = person_ptr(CAPTAIN);
    is(NAVIGATOR, { skills: GUNNERY, leadership: 90, swordplay: 90, battle_level: 30 });
    is(FIRST_MATE, { leadership: 70, swordplay: 70, battle_level: 10 });
    const helped = (ship: number): readonly unknown[] => both(() => [battle_has_gunnery(his[ship]!), battle_pooled_attribute(Ability.leadership, his[ship]!), battle_pooled_attribute(Ability.swordplay, his[ship]!), battle_pooled_battle_level(his[ship]!)]);
    assert.deepEqual(helped(0), [[1, 90, 90, 30], [0, 70, 70, 10]]);
    assert.deepEqual(helped(1), [[0, 50, 50, 1], [0, 50, 50, 1]]);
    is(FIRST_MATE, { skills: GUNNERY });
    assert.equal(battle_has_gunnery(his[0]!), 1);

    const learned = (ship: number): readonly (readonly number[])[] => both(() => {
        const people = [HERO, FIRST_MATE, NAVIGATOR, CAPTAIN];
        people.forEach((id) => is(id, { battle_level: 20, battle_exp: 0 }));
        [g.battle_cur_unit, g.battle_cur_side] = [his[ship]!, g.battle_sides(0)];
        reward_attack();
        return people.map((id) => person_ptr(id).battle_exp);
    });
    assert.deepEqual(learned(0), [[10, 0, 0, 0], [10, 10, 0, 0]]);
    assert.deepEqual(learned(1), [[0, 0, 0, 10], [0, 0, 0, 10]]);
});

// ------------------------------------------------------------ the bookkeeper
test("in the Market the bookkeeper's Negotiation is as good as the hero's, also when only the hero's own would count", () => {
    is(BOOKKEEPER, { skills: NEGOTIATION });
    g.cur_port = 49; // its specialty is Gold
    g.cur_port_economy = port_economy_ptr(g.cur_port);
    g.cur_port_display = port_ptr(g.cur_port);
    g.cur_region_prices = region_prices_ptr(g.cur_port_economy.price_zone);
    setOption("haggle_hero_skill", true);
    const price = market_buy_price(9);
    const [original, option] = both(() => {
        g.gold = 1_000_000;
        for (let i = 0; i < 5; i++) {
            supply_ptr(0).set_cargo_goods(i, ID_NONE);
        }
        supply_ptr(0).load = 0;
        ship_ptr(1).max_cargo = 500;
        texts([...typed("1\r"), ENTER, ENTER, ENTER, ENTER, ...typed("1\r"), ESC, ESC, ESC, ESC], () => market_buy_negotiate(9, g.cur_port_economy.specialty));
        return 1_000_000 - g.gold;
    });
    assert.equal(original, 0);
    assert.ok(option > 0 && option < price, `${option} of ${price}`);
});

/** Lisbon's used Balsas cost 1,200 gold. Joao, with Charm 89, goes as low as 1,200 x (500 - 89) / 500. */
const PRICE = 1200, CHARM = 89;
/** He offers that much for one, with a bookkeeper who has these skills and himself with those: does the Shipyard accept it, as we expect it to? */
function balsa(option: boolean, offer: number, hero: number, bookkeeper: number, accepts: boolean): void {
    const keys = [...String(offer)].map((c) => c.charCodeAt(0));
    const steps: Step[] = [["Invest", DOWN, ENTER], ["Ship Model", ENTER], ["This one was popular", ENTER], ["Will ye buy this one?", ENTER], ["I'd sell this ship for", ESC], ["I think he'll accept", ENTER],
        ["Then how much", ...keys, ENTER], ...(accepts ? [["OK, I give in", ENTER], ["Ship name?", 0x42, ENTER]] as Step[] : [])];
    const { seen, texts: said } = visit(Building.shipyard, steps, {
        setup: () => {
            giveShip();
            g.gold = 100_000;
            [BOOKKEEPER, CAPTAIN].forEach((id, i) => {
                g.set_mate_roster(i, id);
                is(id, { fleet: 0, post: i === 0 ? Post.bookkeeper : Post.navigator, skills: bookkeeper as u8 });
            });
            g.hero.skills = hero as u8;
        },
        look: () => 100_000 - g.gold,
        options: option ? [OPTION] : [],
    });
    assert.equal(seen, accepts ? offer : 0);
    assert.equal(said.some((text) => text === "I can't accept that price." || text.startsWith("Get out of here")), !accepts);
}

test("somebody with Negotiation, the hero or his bookkeeper, haggles a ship down by another 5 % of its price", () => {
    const lowest = Math.floor(PRICE * (500 - CHARM) / 500), lower = Math.floor(PRICE * (500 - CHARM - 25) / 500);
    assert.deepEqual([lowest, lower], [986, 926]);
    balsa(false, lowest, NEGOTIATION, NEGOTIATION, true);
    balsa(false, lowest - 1, NEGOTIATION, NEGOTIATION, false);
    balsa(true, lowest - 1, 0, 0, false);
    balsa(true, lower, NEGOTIATION, 0, true);
    balsa(true, lower, 0, NEGOTIATION, true);
    balsa(true, lower - 1, NEGOTIATION, NEGOTIATION, false); // not twice
});
