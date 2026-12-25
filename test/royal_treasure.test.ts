// Option `royal_missions` (decomp repo, docs/port/royal_missions.md): the ruler's treasure. Which one he wants, to which two towns the hero is sent for it, and the fame that it brings.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { DiscoveryId, PersonId, PortId } from "../src/game/gen/ids.ts";
import { DISCOVERIES, ID_NONE, INVENTORY_SIZE, ITEM_MAP_FIRST, ITEM_TREASURE_COUNT, ITEM_TREASURE_FIRST, PERSONS } from "../src/game/gen/limits.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { discovery_ptr, fame_ptr, item_ptr, person_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { guild_royal_clue } from "../src/game/main_exe/port/guild.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { level_of_way } from "../src/game/main_exe/port/job_offers.ts";
import { palace_cmd_meet_ruler } from "../src/game/main_exe/port/palace.ts";
import { tavern_patron_sell_treasure_map } from "../src/game/main_exe/port/pub_guests.ts";
import { drawn_treasure, treasures_left } from "../src/game/main_exe/port/royal_treasure.ts";
import { royal } from "../src/game/main_exe/port/royal_terms.ts";
import { item_list_gift_items } from "../src/game/main_exe/port/waitress.ts";
import { shore_treasure_found } from "../src/game/main_exe/sea/ashore.ts";
import { ports_by_way, ways_by_sea, ways_from } from "../src/game/main_exe/world/sea_distance.ts";
import { royal_level, TREASURE_DETOUR, TREASURE_FAME } from "../src/game/shared/rules.ts";
import type { u16, u32, u8 } from "../src/game/x86/int.ts";
import { options_off, port_called, port_name, text_at } from "./bot_game.ts";
import { some_seeds } from "./guild_game.ts";
import { before_ruler, fame, has_fame, has_mission, NO, OFFER, scene, YES } from "./ruler_game.ts";

const TREASURE = Job.treasure, MISSING = 0x80, HAS_MAP = 0x20, DUG_UP = 0x10; // discovery_t.flags
const FAME = [4500, 3000, 20_000];
const PIETRO = 4, LAST_PORT = 96, FIRST_INFORMANT = 79, A_DAY = 10, ARCTIC_FIRST = 88;

afterEach(() => {
    options_off();
    setOption("royal_missions", false);
    setTextShown(undefined);
});

/** Treasures are left at these places, and nowhere else. */
function are_at(...places: readonly number[]): void {
    for (let id = 0; id < DISCOVERIES.count; id++) {
        const place = discovery_ptr(id as DiscoveryId), n = places.indexOf(id);
        [place.item, place.flags] = [(n < 0 ? 5 : ITEM_TREASURE_FIRST + n) as u8, MISSING as u8];
        if (n >= 0) {
            item_ptr(ITEM_MAP_FIRST + n as u8).stat = id as u8;
        }
    }
}
/** The hero before his ruler, who offers him a treasure. */
function before(title: number, hero = PIETRO, seed = 1): void {
    setOption("royal_missions", true);
    before_ruler(TREASURE, OFFER, hero as u8);
    royal.forget();
    has_fame(FAME);
    fame_ptr(g.hero_id).title = title as u8;
    g.set_snr_shared_vars(31 as u16, seed as u16);
}
const meets = (answers: readonly boolean[] = []): string => {
    const { questions, last_words } = scene(answers, palace_cmd_meet_ruler);
    return [...questions.map(({ words }) => words), last_words].join(" | ");
};
/** How far each place is from each port, in tenths of a day; 0xFFFF: there is no way. */
const from_places = new Map<number, ReadonlyMap<PortId, number>>(), from_ports = new Map<PortId, readonly number[]>();
function place_to(id: number, port: PortId): number {
    const ways = from_places.get(id) ?? new Map(ports_by_way(discovery_ptr(id as DiscoveryId)).map((one) => [one.port, one.way as number]));
    from_places.set(id, ways);
    return ways.get(port) ?? 0xFFFF;
}
function between(one: PortId, other: PortId): number {
    const ways = from_ports.get(one) ?? ways_from(one);
    from_ports.set(one, ways);
    return ways[other]!;
}
const wanted = (): number => Array.from({ length: DISCOVERIES.count }, (_, id) => id).find((id) => discovery_ptr(id as DiscoveryId).item === job.subject)!;
/** How much farther the way from here to the treasure is by way of this port. */
const detour = (port: PortId): number => between(g.cur_port, port) + place_to(wanted(), port) - place_to(wanted(), g.cur_port);
/** Of each level the places that are as far from here; those in the Arctic, 88 to 92, are special, and the last few are left out with them. */
function places_by_level(): number[][] {
    const places: number[][] = [[], [], [], [], [], []], ways = ways_by_sea();
    for (let id = 0; id < ARCTIC_FIRST; id++) {
        places[level_of_way(ways.to(discovery_ptr(id as DiscoveryId)))]!.push(id);
    }
    return places;
}

// ------------------------------------------------------------ which one
test("which treasure: as far away as his title asks, else the next nearer one, and a farther one last", () => {
    const names = [1, 2, 3, 4, 5, 6, 8].map((title) => [title, royal_level(title)] as const);
    for (const hero of [0, 2, 5]) {
        before(2, hero);
        const [, near, second, third, fourth, fifth] = places_by_level() as [number[], number[], number[], number[], number[], number[]];
        const all = [near, second, third, fourth, fifth].map((places) => places[0]!), of = (id: DiscoveryId | undefined): number => all.indexOf(id!) + 1;
        for (const [title, level] of names) {
            fame_ptr(g.hero_id).title = title as u8;
            are_at(...all);
            assert.equal(of(drawn_treasure(() => 0)), level, `${hero} ${title}`);
            are_at(...all.filter((_, i) => i + 1 !== level));
            assert.equal(of(drawn_treasure(() => 0)), level - 1);
            are_at(...all.filter((_, i) => i + 1 > level));
            assert.equal(of(drawn_treasure(() => 0)), level === 5 ? 0 : level + 1);
        }
        fame_ptr(g.hero_id).title = 2 as u8;
        are_at(...third.slice(0, 5), near[0]!, fifth[0]!);
        const among: number[] = [], any = [0, 1, 2, 3, 4].map((one) => drawn_treasure((n) => (among.push(n), one as u16)));
        assert.deepEqual([any, among], [third.slice(0, 5), [5, 5, 5, 5, 5]], "any of those that are right, and no other");
    }
});

test("only what can still be dug up for the ruler: not where the hero has the map or has dug, nor a discovery of this game, nor what belongs to a story", () => {
    before(5);
    are_at(10, 20, 30, 40, 50, 60, 70, 80);
    assert.deepEqual(treasures_left(), [10, 20, 30, 40, 50, 60, 70], "seven, the others belong to stories");
    discovery_ptr(10).flags = (MISSING | HAS_MAP) as u8;
    discovery_ptr(20).flags = (MISSING | HAS_MAP | DUG_UP) as u8;
    discovery_ptr(30).flags = 0 as u8;
    assert.deepEqual(treasures_left(), [40, 50, 60, 70]);
    are_at();
    assert.equal(drawn_treasure(() => 0), undefined);
    fame_ptr(g.hero_id).title = 8 as u8;
    are_at(88, 92, 0);
    assert.equal(drawn_treasure(() => 0), 0, "in the Arctic only the last ones");
    are_at(88);
    assert.equal(drawn_treasure(() => 0), 88);
});

// ------------------------------------------------------------ the mission
test("the offer: the script's words, the same treasure again after a free NO; YES: the Guild doesn't know any town yet", () => {
    before(5);
    are_at(...places_by_level()[4]!.slice(0, 7));
    const offer = meets([NO]), first = job.subject;
    assert.match(offer, /Hello there, Pietro.*find me a treasure called the ([A-Z][\w' ]+)\. I have complete confidence.*\| .*overlook/);
    assert.ok(offer.includes(text_at(item_ptr(first as u8).name)));
    assert.deepEqual([has_mission(), fame()], [false, FAME]);
    const drawn = new Set<number>();
    for (const seed of [1, ...some_seeds(20)]) {
        before(5, PIETRO, seed);
        are_at(...places_by_level()[4]!.slice(0, 7));
        job.set({ port: 3 as u16, target: 90 as u16 });
        assert.match(meets([YES]), /Do you want to try and find it\? \| .*new title/);
        assert.deepEqual([job.chapter, job.port, job.target, royal.mission], [TREASURE, ID_NONE, ID_NONE, undefined]);
        assert.ok(seed !== 1 || job.subject === first);
        drawn.add(job.subject);
    }
    assert.ok(drawn.size >= 4, `${drawn.size}`);
});

test("home with it: the gold and the title from the script, and adventure fame; without it nothing, and the fame isn't there with the option off", () => {
    for (const is_on of [true, false]) {
        before(5);
        are_at(places_by_level()[4]![0]!);
        meets([YES]);
        setOption("royal_missions", is_on);
        const gold = g.gold;
        assert.match(meets([NO]), /You still haven't found/);
        assert.deepEqual([fame(), g.gold], [FAME, gold]);
        g.set_inventory(3 as u16, job.subject as u8);
        assert.match(meets(), /so you've found the/);
        assert.deepEqual([fame(), g.gold - gold, fame_ptr(g.hero_id).title, has_mission()], [[4500, 3000, is_on ? 20_000 + TREASURE_FAME : 20_000], 100_000, 6, false]);
        assert.ok(!Array.from({ length: 20 }, (_, i) => g.inventory(i as u16)).includes(ITEM_TREASURE_FIRST));
    }
    before(5);
    are_at(places_by_level()[4]![0]!);
    fame_ptr(g.hero_id).adventure = 49_500 as u16;
    meets([YES]);
    g.set_inventory(3 as u16, job.subject as u8);
    meets();
    assert.equal(fame()[2], 50_000, "no more than there can be");
});

test("the treasure takes the place of its map, so there is always room for it; with 20 items the hero gets no map and pays nothing", () => {
    before(5);
    const id = places_by_level()[4]![0]!, place = discovery_ptr(id as DiscoveryId), items = (): number[] => Array.from({ length: INVENTORY_SIZE }, (_, i) => g.inventory(i as u16));
    are_at(id);
    meets([YES]);
    const map = ITEM_MAP_FIRST;
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        g.set_inventory(i as u16, 1 as u8);
    }
    const gold = g.gold = 5000 as u32;
    scene([YES], tavern_patron_sell_treasure_map);
    assert.deepEqual([items().includes(map), g.gold, place.flags], [false, gold, MISSING]);
    g.set_inventory(7 as u16, ID_NONE as u8);
    scene([YES], tavern_patron_sell_treasure_map);
    assert.deepEqual([items()[7], items().includes(ID_NONE), gold - g.gold, place.flags], [map, false, 1000, MISSING | HAS_MAP]);
    shore_treasure_found(place);
    assert.deepEqual([items()[7], items().includes(map)], [ITEM_TREASURE_FIRST, false]);
});

test("nobody takes the treasure or its map from the hero: the Item Shop buys neither, and they are no presents", () => {
    before(5);
    for (let i = 0; i < ITEM_TREASURE_COUNT; i++) {
        for (const item of [ITEM_MAP_FIRST + i, ITEM_TREASURE_FIRST + i]) {
            assert.equal(item_ptr(item as u8).price_div100, 0); // "Sorry, but I can't buy this item."
            g.set_inventory(0 as u16, item as u8);
            assert.equal(item_list_gift_items(), 0);
        }
    }
});

// ------------------------------------------------------------ the towns
/** In a Guild: what it says. */
const guild_says = (port: PortId): string => {
    g.cur_port = port;
    return scene([], guild_royal_clue).last_words;
};
/** The hero has the mission to find the treasure at this place. */
function looks_for(id: number, title: number, seed: number, hero = PIETRO): void {
    before(title, hero, seed);
    are_at(id);
    meets([YES]);
    g.rand_state = seed as u32;
}

test("the Guild sends him to one that is as far away as the jobs one or two levels lower, and that one to somebody no farther away; neither is much out of his way", () => {
    let as_far_as_allowed = 0;
    for (const hero of [0, 2, 5]) {
        for (const title of [2, 5, 7]) {
            const level = royal_level(title), guilds = new Set<PortId>(), towns = new Set<PortId>();
            before(title, hero);
            const places = places_by_level()[level]!;
            for (const [i, seed] of some_seeds(24).entries()) {
                looks_for(places[i % places.length]!, title, seed, hero);
                const here = `${hero} ${title} ${seed}, place ${wanted()}: `, home = g.cur_port, said = guild_says(home), guild = job.port as PortId;
                assert.match(said, new RegExp(`The guild in ${port_name(guild)} may be able`));
                assert.ok(guild !== home && guild <= LAST_PORT);
                const near = Array.from({ length: LAST_PORT + 1 }, (_, port) => port as PortId).filter((port) => port !== home && detour(port) <= TREASURE_DETOUR * A_DAY);
                const right = near.filter((port) => [level - 1, level - 2].includes(level_of_way(between(home, port) as u16)));
                assert.ok((right.length > 0 ? right : near).includes(guild), `${here}${port_name(guild)}`);
                assert.equal(guild_says(home), said, "always the same");
                guilds.add(guild);

                assert.match(guild_says(guild), /should know about the/);
                const person = person_ptr(job.target as PersonId), known = job.target;
                assert.ok(known >= FIRST_INFORMANT && person.port <= LAST_PORT && person.port !== guild, here);
                const people = Array.from({ length: PERSONS.count - FIRST_INFORMANT }, (_, one) => person_ptr(FIRST_INFORMANT + one as PersonId).port).filter((port) => port <= LAST_PORT && port !== guild);
                const some = people.filter((port) => detour(port) <= TREASURE_DETOUR * A_DAY && level_of_way(between(guild, port) as u16) < level);
                assert.ok(some.length > 0 ? some.includes(person.port) : detour(person.port) === Math.min(...people.map(detour)), `${here}${port_name(guild)}, ${port_name(person.port)}`);
                as_far_as_allowed += level_of_way(between(guild, person.port) as u16) === level - 1 ? 1 : 0;
                guild_says(guild);
                assert.equal(job.target, known);
                towns.add(person.port);
            }
            assert.ok(guilds.size >= 8 && towns.size >= 5, `${hero} ${title}: ${guilds.size} ${towns.size}`);
        }
    }
    assert.ok(as_far_as_allowed >= 5, `${as_far_as_allowed}`);
});

test("a hero who asks far from home, near the treasure, isn't sent back; and with the option off it is any town in Europe", () => {
    before(7);
    const macao = port_called("Macao"), near = Array.from({ length: DISCOVERIES.count }, (_, id) => id).filter((id) => place_to(id, macao) < 100);
    assert.ok(near.length > 2);
    for (const [i, seed] of some_seeds(12).entries()) {
        looks_for(near[i % near.length]!, 7, seed);
        guild_says(macao);
        assert.ok(between(macao, job.port as PortId) <= 200, `${port_name(job.port as PortId)}`);
    }
    const guilds = new Set<number>();
    for (const seed of some_seeds(12)) {
        looks_for(near[0]!, 7, seed);
        setOption("royal_missions", false);
        guild_says(macao);
        guilds.add(job.port);
    }
    assert.ok([...guilds].every((port) => port < 42) && guilds.size > 5);
});

test("nobody lives on the way: whoever is least out of it; no treasure in the world: the original's towns", () => {
    looks_for(75, 7, 5);
    const places = [port_called("Lisbon"), port_called("Havana"), port_called("London")];
    for (let id = FIRST_INFORMANT; id < PERSONS.count; id++) {
        person_ptr(id as PersonId).port = ID_NONE as PortId;
    }
    places.forEach((port, i) => (person_ptr(FIRST_INFORMANT + i as PersonId).port = port));
    job.port = g.cur_port = port_called("Goa");
    guild_says(g.cur_port);
    assert.equal(detour(person_ptr(job.target as PersonId).port), Math.min(...places.map(detour)));

    looks_for(75, 7, 5);
    are_at();
    guild_says(g.cur_port);
    assert.ok(job.port < 42);
    guild_says(job.port as PortId);
    assert.ok(job.target >= FIRST_INFORMANT);
});
