// Options `story_gifts` and `duchess_gold` (decomp repo, docs/port/story_gifts.md): with the real scripts, what the stories give, and whether they take something for it.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { Keys } from "../scripts/bot/device.ts";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf } from "../scripts/bot/hands.ts";
import { stand_before } from "../scripts/bot/street.ts";
import { G, g } from "../src/game/gen/globals.ts";
import type { HeroId, ItemId, PortId } from "../src/game/gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE, ITEM_MAP_FIRST, ITEM_TREASURE_FIRST } from "../src/game/gen/limits.ts";
import { LETTERS_OF_MARQUE, TAX_FREE_PERMITS } from "../src/game/main_exe/core/documents.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { discovery_ptr, item_ptr, person_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import type { OptionId } from "../src/game/main_exe/options.ts";
import { shop_offer } from "../src/game/main_exe/port/item_shop.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { goes_to } from "../src/game/main_exe/story/gifts.ts";
import { s16, type u16, u32, u8 } from "../src/game/x86/int.ts";
import { agree, game, listen, move_to, options_off } from "./bot_game.ts";
import { NOON } from "./guild_game.ts";

afterEach(options_off);

const JOAO: HeroId = 0, CATALINA: HeroId = 1, OTTO: HeroId = 2, ERNST: HeroId = 3, PIETRO: HeroId = 4, ALI: HeroId = 5;
const LISBON: PortId = 0, SEVILLE: PortId = 1, ISTANBUL: PortId = 2, LONDON: PortId = 29, AMSTERDAM: PortId = 33, MASSAWA: PortId = 74;
const SHORT_SWORD: ItemId = 1, RAPIER: ItemId = 3, SABER: ItemId = 15, LEATHER_ARMOR: ItemId = 16, PLATE_MAIL: ItemId = 19, SEXTANT: ItemId = 21, TELESCOPE: ItemId = 24, CAT: ItemId = 25;
const MARQUE_OF_ENGLAND: ItemId = 32, BALM: ItemId = 42, AQUA_TIARA: ItemId = 52, STAFF: ItemId = 98;
const WORN = 0x10; // item_t.kind
const DUG_UP = 0x10; // discovery_t.flags
const NIGHT = 67; // 22:20

/** The hero is somebody else, with the fleet of the bot's Ali, at this place of his story, in the street of this port. */
function be(hero: HeroId, port: PortId, [section, part]: readonly [number, number], flags = 0): void {
    const { fleet } = g.hero;
    g.hero_id = hero;
    person_ptr(hero).fleet = fleet;
    supply_ptr(0).captain = hero;
    game_set_hero_record_ptrs();
    snr_open_files();
    move_to(port);
    [g.snr_hero.section, g.snr_hero.subsection] = [u8(section), u8(part)];
    for (let i: u16 = 0; i < 4; i++) {
        g.set_snr_hero_flags(i, i === 0 ? u8(flags) : 0);
    }
}

/** He carries these, on his first places. */
function carries(items: readonly ItemId[]): void {
    for (let place: u16 = 0; place < INVENTORY_SIZE; place++) {
        g.set_inventory(place, items[place] ?? ID_NONE);
    }
}
const bag = (): number[] => Array.from({ length: INVENTORY_SIZE }, (_, place) => g.inventory(place as u16));
const items = (): number[] => bag().filter((item) => item !== ID_NONE);

function* into(h: Hands, building: number, tick = NOON): Script<{ readonly is_in: boolean; readonly says: string }> {
    yield* h.leave();
    g.time_tick = u8(tick);
    const hears = listen(), is_in = yield* h.enter(building);
    return { is_in, says: hears() };
}

// ------------------------------------------------------------ gifts onto fixed places
interface Gift {
    readonly name: string;
    readonly hero: HeroId;
    readonly port: PortId;
    readonly place: readonly [number, number];
    readonly flags: number;
    readonly building: number;
    readonly tick?: number;
    readonly gives: readonly ItemId[];
    /** The first place where the original puts them. */
    readonly at: number;
}
const SCENES: readonly Gift[] = [
    { name: "Joao's mother gives him her tiara", hero: JOAO, port: LISBON, place: [0, 0], flags: 0x21, building: Building.residence, tick: NIGHT, gives: [AQUA_TIARA], at: 0 },
    { name: "Marco has bought Joao a rapier", hero: JOAO, port: LISBON, place: [0, 0], flags: 0x21, building: Building.item_shop, gives: [RAPIER], at: 1 },
    { name: "Catalina gets her brother's saber", hero: CATALINA, port: SEVILLE, place: [0, 0], flags: 0x09, building: Building.residence, gives: [SABER], at: 0 },
    { name: "the king sends Otto out", hero: OTTO, port: LONDON, place: [0, 0], flags: 0, building: Building.palace, gives: [SHORT_SWORD, LEATHER_ARMOR, MARQUE_OF_ENGLAND], at: 0 },
    { name: "the Duchess hires Pietro", hero: PIETRO, port: LISBON, place: [0, 1], flags: 0, building: Building.residence, gives: [SEXTANT, TELESCOPE], at: 0 },
];

for (const { name, hero, port, place, flags, building, tick, gives, at } of SCENES) {
    /** What he carries after the scene, with this before it. */
    const after = (options: readonly OptionId[], before: readonly ItemId[]): number[] => {
        let now: number[] = [];
        game(options, function* (h) {
            yield* h.leave();
            be(hero, port, place, flags);
            carries(before);
            yield* into(h, building, tick);
            now = bag();
        });
        return now;
    };
    const filled = (list: readonly number[]): number[] => Array.from({ length: INVENTORY_SIZE }, (_, i) => list[i] ?? ID_NONE);

    test(`${name}: something else is on that place`, () => {
        const others: ItemId[] = [BALM, 41, 43, PLATE_MAIL];
        const lost = [...others];
        lost.splice(at, gives.length, ...gives);
        assert.deepEqual(after([], others), filled(lost));
        assert.deepEqual(after(["story_gifts"], others), filled([...others, ...gives]));
    });

    test(`${name}: nothing is there, or no place is free`, () => {
        const alone = Array.from({ length: INVENTORY_SIZE }, (_, i) => gives[i - at] ?? ID_NONE);
        const all: ItemId[] = Array.from({ length: INVENTORY_SIZE }, () => BALM);
        for (const options of [[], ["story_gifts"]] as const satisfies readonly (readonly OptionId[])[]) {
            assert.deepEqual(after(options, []), alone);
        }
        assert.deepEqual(after(["story_gifts"], all), all);
    });
}

test("Ali doesn't take the innkeeper's money, and gets a cat", () => {
    const REFUSE = 1;
    for (const [options, cat, balm] of [[[], 0, -1], [["story_gifts"], 1, 0]] as const satisfies readonly (readonly [readonly OptionId[], number, number])[]) {
        game(options, function* (h) {
            yield* h.leave();
            be(ALI, ISTANBUL, [0, 1]);
            carries([BALM]);
            g.time_tick = u8(NOON);
            stand_before(Building.lodge);
            yield* h.answer({ key: Keys.up });
            yield* h.answer({ item: REFUSE });
            yield* h.until(() => h.sees_menu(MenuOf.lodge));
            assert.deepEqual([bag().indexOf(CAT), bag().indexOf(BALM), items().length], [cat, balm, cat + 1]);
        });
    }
});

test("a weapon or a telescope that the hero has already", () => {
    game(["story_gifts"], function* (h) {
        yield* h.leave();
        const at = (place: number): u16 => G.inventory + place as u16;
        carries([RAPIER, BALM, TELESCOPE]);
        assert.equal(goes_to(at(1), RAPIER), undefined);
        assert.equal(goes_to(at(0), RAPIER), undefined);
        assert.equal(goes_to(at(2), TELESCOPE), at(3));
        assert.equal(goes_to(at(0), STAFF), at(0), "not one of the gifts: the script has looked for this place");
        assert.equal(goes_to(at(0), ID_NONE), at(0));
        assert.equal(goes_to(G.gold, RAPIER), G.gold);
        assert.equal(goes_to(at(INVENTORY_SIZE), RAPIER), at(INVENTORY_SIZE));
    });
});

// ------------------------------------------------------------ Poseidon's Staff
const MASSAWA_WAITS = [3, 12] as const, STAFF_IS_THERE = 13;
const HELLO = /Hey, Joao, sorry to keep you waiting/, EXCHANGE = /why don't we make an exchange, the Staff for the/i, WAITS = /You're stowing quite a bit of luggage there/;
const twenty = (item: ItemId): ItemId[] => Array.from({ length: INVENTORY_SIZE }, () => item);

function in_massawa(options: readonly OptionId[], script: (h: Hands) => Script): void {
    game(options, function* (h) {
        yield* h.leave();
        be(JOAO, MASSAWA, MASSAWA_WAITS);
        yield* script(h);
    });
}

test("with 20 items Pietro waits until the hero has sold something, in every building", () => {
    in_massawa(["story_gifts"], function* (h) {
        const all: ItemId[] = [...twenty(BALM).slice(1), PLATE_MAIL];
        carries(all);
        item_ptr(PLATE_MAIL).kind |= WORN;
        for (const building of [Building.market, Building.pub, Building.harbor, Building.guild, Building.item_shop]) {
            const { is_in, says } = yield* into(h, building);
            assert.ok(WAITS.test(says) && !HELLO.test(says), says);
            assert.ok(is_in);
            assert.deepEqual([bag(), g.snr_hero.subsection], [all, MASSAWA_WAITS[1]]);
        }
        const taphali = yield* into(h, Building.residence);
        assert.ok(!taphali.is_in && !WAITS.test(taphali.says) && /without Poseidon's Staff/.test(taphali.says), taphali.says);

        yield* into(h, Building.item_shop);
        agree(true);
        const [gold, MENU, SELL] = [g.gold, 5, 1];
        yield* h.choose(MENU, SELL);
        yield* h.answer({ item: 0 });
        yield* h.say(true);
        assert.ok(g.gold > gold && items().length === INVENTORY_SIZE - 1);
        const { is_in, says } = yield* into(h, Building.market);
        assert.ok(is_in && HELLO.test(says) && !EXCHANGE.test(says) && !WAITS.test(says), says);
        assert.deepEqual([g.snr_hero.subsection, bag().filter((item) => item === STAFF).length, items().length], [STAFF_IS_THERE, 1, INVENTORY_SIZE]);
        assert.ok(bag().includes(PLATE_MAIL));
    });
});

test("without the option, or with a free place, everything is as in the original", () => {
    for (const [options, count] of [[[], INVENTORY_SIZE], [[], 5], [["story_gifts"], 5]] as const satisfies readonly (readonly [readonly OptionId[], number])[]) {
        in_massawa(options, function* (h) {
            carries(twenty(BALM).slice(0, count));
            const { says } = yield* into(h, Building.market);
            assert.equal(EXCHANGE.test(says), count === INVENTORY_SIZE);
            assert.ok(HELLO.test(says) && !WAITS.test(says));
            assert.deepEqual([g.snr_hero.subsection, bag().indexOf(STAFF)], [STAFF_IS_THERE, Math.min(count, INVENTORY_SIZE - 1)]);
        });
    }
});

test("somebody who can't get rid of anything makes the exchange, but for what he needs least", () => {
    const TREASURES = 7, PORTUGAL = 0;
    const letters = Array.from({ length: 6 }, (_, nation) => LETTERS_OF_MARQUE + nation);
    const maps = Array.from({ length: TREASURES }, (_, n) => ITEM_MAP_FIRST + n), treasures = maps.map((map) => map - ITEM_MAP_FIRST + ITEM_TREASURE_FIRST);
    const most = [...letters, ...maps, ...treasures]; // exactly 20
    assert.equal(most.length, INVENTORY_SIZE);
    const permit = TAX_FREE_PERMITS + 2;
    // what he carries, how many of the treasures are dug up, and what Pietro takes
    for (const [all, dug_up, taken] of [
        [[permit, ...most.slice(1)], TREASURES, permit],
        [most, TREASURES, maps[0]!],
        [most, 0, letters[1]!], // not that of his own nation
        [[...letters.slice(0, 1), ...maps, ...treasures, ...Array.from({ length: 5 }, () => letters[0]!)], 0, letters[0]!],
    ] as const satisfies readonly (readonly [readonly ItemId[], number, ItemId])[]) {
        in_massawa(["story_gifts"], function* (h) {
            assert.equal(g.hero.nation_flags & 7, PORTUGAL);
            for (const [n, map] of maps.entries()) {
                const place = discovery_ptr(item_ptr(map).stat);
                place.flags = u8(n < dug_up ? place.flags | DUG_UP : place.flags & ~DUG_UP);
            }
            assert.ok(all.every((item) => shop_offer(item_ptr(item)) === 0));
            carries(all);
            const { is_in, says } = yield* into(h, Building.market);
            assert.ok(is_in && EXCHANGE.test(says), says);
            const left: number[] = [...all, STAFF];
            left.splice(left.indexOf(taken), 1);
            assert.deepEqual(bag().sort(), left.sort());
            assert.equal(g.snr_hero.subsection, STAFF_IS_THERE);
        });
    }
});

// ------------------------------------------------------------ the Duchess
test("the Duchess pays Pietro, and Mercator Ernst", () => {
    const PROMISED = 5000, DEBT = -10;
    for (const [hero, port, place, building] of [[PIETRO, LISBON, [0, 1], Building.residence], [ERNST, AMSTERDAM, [0, 0], Building.residence]] as const) {
        for (const [gold, account] of [[0, DEBT], [300, 25], [PROMISED, 0], [7777, DEBT], [80_000, 25]] as const) {
            for (const options of [[], ["duchess_gold"]] as const satisfies readonly (readonly OptionId[])[]) {
                game(options, function* (h) {
                    yield* h.leave();
                    be(hero, port, place);
                    carries([]);
                    [g.gold, g.bank_hundreds] = [u32(gold), s16(account)];
                    yield* into(h, building);
                    const on = options.length > 0, is_paid_off = hero === PIETRO && !(on && account > 0);
                    assert.deepEqual([g.gold, g.bank_hundreds], [on ? Math.max(gold, PROMISED) : PROMISED, is_paid_off ? 0 : account], `${hero} ${gold} ${account} ${options}`);
                });
            }
        }
    }
});
