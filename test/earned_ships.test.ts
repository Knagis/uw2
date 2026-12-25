// Option `earned_ships` (decomp repo, docs/port/earned_ships.md, 3): Shipyards sell the bigger ships only to a hero who has earned them, by fame, by a level of his own or by the ship's title.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf, save } from "../scripts/bot/hands.ts";
import { active_ships } from "../scripts/bot/fleet.ts";
import { buy_used, collect, order } from "../scripts/bot/shipyard.ts";
import { G, g } from "../src/game/gen/globals.ts";
import type { ItemId, NationId, ShipTypeId } from "../src/game/gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE, SHIP_TEMPLATE_FIRST, SHIP_TYPES } from "../src/game/gen/limits.ts";
import { ds } from "../src/game/machine/mem.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { game_load_world_data } from "../src/game/main_exe/core/newgame.ts";
import { OUR_TEXTS } from "../src/game/main_exe/core/our_texts.ts";
import { fame_ptr, port_ptr, ship_ptr, ship_slot_ptr, used_ships_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { port_is_capital, port_nation } from "../src/game/main_exe/port/controller.ts";
import { LETTERS_OF_MARQUE } from "../src/game/main_exe/core/documents.ts";
import { port_notes } from "../src/game/main_exe/port/port_notes.ts";
import { own_steps, refusal } from "../src/game/main_exe/port/ship_steps.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { snr_commission_ship, snr_create_pending_ship } from "../src/game/main_exe/story/effects.ts";
import { List } from "../src/game/main_exe/ui/list.ts";
import { PATRON_GOLD, SHIPS, STEPS, TITLES, type Track, TRACKS } from "../src/game/shared/rules.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import { type u16, type u32, u8 } from "../src/game/x86/int.ts";
import { game, listen, move_to, options_off, port_called, text_at } from "./bot_game.ts";
import { startGame } from "./game-state.ts";
import { into } from "./guild_game.ts";

afterEach(options_off);
const ON = ["earned_ships"] as const, FILE = 319_591;
const PORTUGAL: NationId = 0, TURKEY: NationId = 2, ENGLAND: NationId = 3, NOBODY: NationId = 6;
const PERMIT_OF_PORTUGAL = LETTERS_OF_MARQUE + 6;
const TYPES = SHIPS.map((_, type) => type as ShipTypeId), TOP = STEPS.length;
const type_of = (name: string): ShipTypeId => {
    const type = SHIPS.findIndex((ship) => ship.name === name);
    assert.notEqual(type, -1, name);
    return type as ShipTypeId;
};
const [CARAVEL, NAO, FULL_RIGGED] = [type_of("Caravela Latina"), type_of("Nao"), type_of("Full-rigged Ship")];

interface Merits {
    readonly trade?: number;
    readonly piracy?: number;
    readonly adventure?: number;
    readonly title?: number;
    readonly sea?: number;
    readonly battle?: number;
}
/** The hero has this and nothing else. */
function hero_has({ trade = 0, piracy = 0, adventure = 0, title = 0, sea = 1, battle = 1 }: Merits = {}): void {
    const fame = fame_ptr(g.hero_id);
    [fame.trade, fame.piracy, fame.adventure, fame.title] = [trade as u16, piracy as u16, adventure as u16, title as u8];
    [g.hero.sea_level, g.hero.battle_level] = [sea as u8, battle as u8];
}
const FAME_OF = { trade: "trade", war: "piracy", adventure: "adventure" } as const satisfies Record<Track, keyof Merits>;
/** Fame for this step on this track, and only there. */
const stands = (track: Track, step: number): Merits => ({ [FAME_OF[track]]: STEPS[step - 1]!.fame });
function carries(...items: readonly number[]): void {
    for (let i: u8 = 0; i < INVENTORY_SIZE; i++) {
        g.set_inventory(i, (items[i] ?? ID_NONE) as ItemId);
    }
}
function port_of(nation: NationId): void {
    const port = port_ptr(g.cur_port);
    port.flags = (port.flags & ~7 | nation) as u8;
    assert.equal(port_nation(), nation);
}
const serves = (nation: NationId): void => {
    g.hero.nation_flags = (g.hero.nation_flags & 0xF0 | nation) as u8;
};
const names = (types: readonly ShipTypeId[]): string[] => types.map((type) => SHIPS[type]!.name);
const sold = (): string[] => names(TYPES.filter((type) => refusal(type) === undefined));
/** What somebody on these steps may have, by the table. */
const open_at = (own: Readonly<Record<Track, number>>): string[] => names(TYPES.filter((type) => TRACKS.some((track) => {
    const from = SHIPS[type]![track];
    return from !== undefined && from <= own[track];
})));

// ------------------------------------------------------------ the rule
test("the names of ships and titles are the game's, also Ali's titles; each step asks for more than the one before", () => {
    const titles = (): string[] => TITLES.slice(1).map((_, i) => text_at(g.title_names(u8(i + 1))));
    startGame();
    assert.equal(SHIPS.length, SHIP_TYPES.count);
    assert.deepEqual(TYPES.map((type) => text_at(ship_ptr(u8(type + SHIP_TEMPLATE_FIRST)).name)), SHIPS.map(({ name }) => name));
    for (let hero = 0; hero < 6; hero++) {
        g.hero_id = hero;
        TITLES.slice(1).forEach((_, i) => ds.wr8(g.title_names(u8(i + 1)), 0));
        game_load_world_data();
        assert.deepEqual(titles(), TITLES.slice(1), `hero ${hero}`);
    }
    for (const { trade, war, adventure } of SHIPS) {
        for (const step of [trade, war, adventure]) {
            assert.ok(step === undefined || (step >= 1 && step <= TOP));
        }
    }
    STEPS.slice(1).forEach((step, i) => assert.ok(step.fame > STEPS[i]!.fame && step.title > STEPS[i]!.title && step.level > STEPS[i]!.level));
    assert.deepEqual([STEPS[0], TITLES.length > STEPS.at(-1)!.title], [{ fame: 0, title: 0, level: 0 }, true]);
});

test("the hero's step: by the fame of the track or by his own levels, whichever is higher; a title doesn't count, and they don't add up", () => {
    game([], function* () {
        const steps = (merits: Merits): number[] => {
            hero_has(merits);
            const own = own_steps();
            return [own.trade, own.war, own.adventure];
        };
        for (const [i, { fame, level }] of STEPS.entries()) {
            const [now, before] = [i + 1, Math.max(i, 1)];
            const at = (value: number, step: number, less: number): void => {
                assert.deepEqual(steps({ trade: value }), [step, 1, 1], `trade fame ${value}`);
                assert.deepEqual(steps({ piracy: value }), [1, step, 1], `piracy fame ${value}`);
                assert.deepEqual(steps({ adventure: value }), [1, 1, step], `adventure fame ${value}`);
                assert.deepEqual(steps({ sea: level - less }), [step, 1, step], `Navigation Level ${level - less}`);
                assert.deepEqual(steps({ battle: level - less }), [1, step, 1], `Battle Level ${level - less}`);
            };
            at(fame, now, 0);
            if (i > 0) {
                at(fame - 1, before, 1);
            }
        }
        const [, second, , fourth] = STEPS;
        assert.deepEqual(steps({ trade: fourth!.fame, battle: second!.level }), [4, 2, 1]);
        assert.deepEqual(steps({ title: 9 }), [1, 1, 1]);
        assert.deepEqual(steps({ trade: 50_000, piracy: 50_000, adventure: 50_000, title: 9, sea: 99, battle: 99 }), [TOP, TOP, TOP]);
    });
});

test("a ship is sold to who has reached its step on one track, or has its title", () => {
    game([], function* () {
        move_to(port_called("Athens"));
        carries();
        for (let step = 1; step <= TOP; step++) {
            for (const track of TRACKS) {
                hero_has(stands(track, step));
                assert.deepEqual(sold(), open_at({ trade: 1, war: 1, adventure: 1, [track]: step }), `${track} ${step}`);
            }
        }
        // what each title opens, as agreed
        const by_title = [["Buss", "Junk"], ["Sloop", "Atakabune"], ["Nao", "Xebec"], ["Carrack", "Flemish Galleon", "La Reale"], ["Galleon"], ["Venetian Galeass"], ["Frigate"], ["Barge", "Tekkousen"], ["Full-rigged Ship"]];
        hero_has({});
        const open = sold();
        assert.equal(open.length, 10);
        for (const [i, ships] of by_title.entries()) {
            open.push(...ships);
            hero_has({ title: i + 1 });
            assert.deepEqual(sold().toSorted(), open.toSorted(), TITLES[i + 1]);
        }
        assert.equal(sold().length, SHIPS.length, "a Duke may have all of them");
        // a title and steps together: an explorer who is a Baron gets a Galleon, but no step more on any track
        hero_has({ ...stands("adventure", 4), title: 5 });
        assert.deepEqual(sold().toSorted(), [...new Set([...open_at({ trade: 1, war: 1, adventure: 4 }), ...names(TYPES.filter((type) => SHIPS[type]!.title <= 5))])].toSorted());
        // the Nao comes to a merchant sooner than to others; the Xebec, the only bigger ship from Arabia to South East Asia, to him and to a warrior together with the Carrack
        for (const [ship, track, step] of [["Nao", "trade", 2], ["Nao", "war", 3], ["Nao", "adventure", 3], ["Xebec", "trade", 3], ["Xebec", "war", 3], ["Xebec", "adventure", 4]] as const) {
            for (const less of [0, 1]) {
                hero_has(stands(track, step - less));
                assert.equal(sold().includes(ship), less === 0, `${ship}, ${track} ${step - less}`);
            }
        }
    });
});

test("what each hero may buy when he starts", () => {
    startGame();
    const steps: Record<string, number[]> = {};
    for (let hero = 0; hero < 6; hero++) {
        g.hero_id = hero;
        game_set_hero_record_ptrs();
        const own = own_steps(), by_level = (level: number): number => STEPS.filter((step) => level >= step.level).length;
        steps[text_at(g.hero.given_name)] = [g.hero.sea_level, g.hero.battle_level];
        assert.deepEqual([own.trade, own.war, own.adventure], [by_level(g.hero.sea_level), by_level(g.hero.battle_level), by_level(g.hero.sea_level)], "nobody starts with fame or a title");
    }
    assert.deepEqual(steps, { Joao: [1, 1], Catalina: [8, 10], Otto: [10, 12], Ernst: [11, 1], Pietro: [4, 1], Ali: [1, 1] });
});

// ------------------------------------------------------------ one step more
test("a patron of this Shipyard is one step higher on each track, in this port only, whoever owns it", () => {
    game([], function* () {
        move_to(port_called("Athens"));
        carries();
        const merits = { trade: STEPS[2]!.fame, piracy: STEPS[1]!.fame }; // steps 3, 2, 1
        hero_has(merits);
        const [second, third, fourth, fifth] = PATRON_GOLD;
        assert.deepEqual([second! < third!, third! < fourth!, fourth! < fifth!, PATRON_GOLD.length], [true, true, true, TOP - 1]);
        // the higher the step that it opens, the more gold it takes, on each track by itself
        for (const [gold, own] of [[second!, [3, 2, 2]], [third!, [3, 3, 2]], [fourth!, [4, 3, 2]]] as const) {
            const before = sold();
            port_notes.puts_gold(g.cur_port, (gold - port_notes.gold_in(g.cur_port) - 1) as u32);
            assert.deepEqual(sold(), before, `${gold - 1}`);
            port_notes.puts_gold(g.cur_port, 1 as u32);
            assert.deepEqual(sold(), open_at({ trade: own[0], war: own[1], adventure: own[2] }), String(gold));
        }
        for (const nation of [port_nation(), PORTUGAL, NOBODY]) {
            port_of(nation);
            assert.deepEqual(sold(), open_at({ trade: 4, war: 3, adventure: 2 }));
        }
        for (let month = 0; month < 7; month++) {
            port_notes.puts_gold(g.cur_port, 50_000 as u32);
        }
        assert.equal(port_notes.gold_in(g.cur_port), fifth, "more doesn't count");
        assert.deepEqual(sold(), open_at({ trade: 4, war: 3, adventure: 2 }), "one step is all that a patron gets");
        hero_has(stands("war", 4));
        assert.deepEqual(sold(), open_at({ trade: 2, war: 5, adventure: 2 }));
        hero_has(stands("war", 5));
        assert.deepEqual(sold(), open_at({ trade: 2, war: 5, adventure: 2 }));
        hero_has(merits);
        move_to(port_called("Naples"));
        assert.deepEqual(sold(), open_at({ trade: 3, war: 2, adventure: 1 }));
    });
});

test("a Letter of Marque is one step more for war, in the ports of its nation; with the patron's together still one", () => {
    game([], function* () {
        move_to(port_called("Athens"));
        hero_has({ battle: STEPS[1]!.level }); // 1, 2, 1
        const [without, with_it] = [open_at({ trade: 1, war: 2, adventure: 1 }), open_at({ trade: 1, war: 3, adventure: 1 })];
        assert.notDeepEqual(without, with_it);
        for (const letter of [0, 1, 2, 3, 4, 5]) {
            carries(1, LETTERS_OF_MARQUE + letter);
            for (const nation of [0, 1, 2, 3, 4, 5, NOBODY] as const) {
                port_of(nation);
                assert.deepEqual(sold(), nation === letter ? with_it : without, `letter ${letter} in a port of ${nation}`);
            }
        }
        hero_has({ trade: STEPS[2]!.fame });
        port_of(5);
        assert.deepEqual(sold(), open_at({ trade: 3, war: 2, adventure: 1 }), "nothing for trade");
        hero_has({ battle: STEPS[1]!.level });
        // the port is lost to another nation and comes back
        carries(LETTERS_OF_MARQUE + ENGLAND);
        for (const [nation, ships] of [[ENGLAND, with_it], [PORTUGAL, without], [ENGLAND, with_it]] as const) {
            port_of(nation);
            assert.deepEqual(sold(), ships);
        }
        // whoever has all letters in a port that is nobody's, and a pirate with Portugal's Tax Free Permit, the item behind the letters
        carries(...[0, 1, 2, 3, 4, 5].map((nation) => LETTERS_OF_MARQUE + nation), PERMIT_OF_PORTUGAL);
        serves(NOBODY);
        port_of(NOBODY);
        assert.deepEqual(sold(), without);
        port_of(ENGLAND);
        port_notes.puts_gold(g.cur_port, PATRON_GOLD.at(-1)!);
        assert.deepEqual(sold(), open_at({ trade: 2, war: 3, adventure: 2 }), "two steps are never given");
    });
});

test("Otto, made a Page, with England's letter", () => {
    game([], function* () {
        move_to(port_called("Athens"));
        serves(ENGLAND);
        port_of(ENGLAND);
        hero_has({ title: 1, sea: 10, battle: 12 });
        carries();
        const own = own_steps();
        assert.ok(Math.min(own.trade, own.war, own.adventure) >= 2);
        assert.deepEqual(sold(), open_at(own));
        carries(LETTERS_OF_MARQUE + ENGLAND);
        assert.deepEqual(sold(), open_at({ ...own, war: own.war + 1 }));
    });
});

// ------------------------------------------------------------ the hint
test("the hint names the tracks on which the hero is nearest, and the letter or the patron if that would be enough", () => {
    game([], function* () {
        /** A type that is `more` steps away on exactly these tracks, and what the hero needs to stand there. */
        const cases: [string, Refusal_, Merits][] = [];
        for (const type of TYPES) {
            for (const [i, merits] of [{}, ...TRACKS.map((track) => stands(track, 2)), ...TRACKS.map((track) => stands(track, 3)), ...TRACKS.map((track) => stands(track, 4))].entries()) {
                hero_has(merits);
                const own = own_steps(), ship = SHIPS[type]!, away = TRACKS.map((track) => (ship[track] ?? 99) - own[track]), least = Math.min(...away);
                if (least > 0) {
                    cases.push([`${ship.name} ${i}`, { type, tracks: TRACKS.filter((_, t) => away[t] === least), one_step: away.includes(1), war_is_one: away[1] === 1 }, merits]);
                }
            }
        }
        assert.ok(cases.length > 60);
        move_to(port_called("Athens"));
        carries();
        for (const [what, { type, tracks, one_step, war_is_one }, merits] of cases) {
            hero_has(merits);
            const why = (): unknown => refusal(type);
            serves(TURKEY);
            port_of(ENGLAND);
            assert.deepEqual(why(), { tracks, or: one_step ? "patron" : undefined }, what);
            port_of(TURKEY); // his own nation's: its ruler gives a letter, but only to a pirate with fame
            const deserves = (merits.piracy ?? 0) >= 1000;
            assert.deepEqual(why(), { tracks, or: war_is_one && deserves ? "letter" : one_step ? "patron" : undefined }, what);
            serves(NOBODY);
            port_of(NOBODY);
            assert.deepEqual(why(), { tracks, or: one_step ? "patron" : undefined }, what);
        }
        // whoever is a patron or has the letter hears nothing about it, and in a capital nobody can become a patron
        serves(TURKEY);
        port_of(TURKEY);
        hero_has({ piracy: STEPS[2]!.fame });
        const at = (step: number): ShipTypeId => TYPES.find((type) => SHIPS[type]!.war === step && (["trade", "adventure"] as const).every((track) => (SHIPS[type]![track] ?? 9) >= step))!;
        const [open, near, far] = [at(3), at(4), at(5)];
        assert.deepEqual([refusal(open), refusal(near)?.or, refusal(far)?.or], [undefined, "letter", undefined]);
        for (const other of ["trade", "adventure"]) { // more fame in something else: his ruler gives him none
            hero_has({ piracy: STEPS[2]!.fame, [other]: STEPS[2]!.fame + 1 });
            assert.equal(refusal(near)?.or, "patron");
        }
        hero_has({ piracy: STEPS[2]!.fame });
        carries(LETTERS_OF_MARQUE + TURKEY);
        assert.deepEqual([refusal(near), refusal(far)], [undefined, { tracks: ["war"], or: undefined }]);
        carries();
        port_notes.puts_gold(g.cur_port, PATRON_GOLD[1]!);
        assert.equal(refusal(near)?.or, "letter", "a patron, but not for this step");
        port_notes.puts_gold(g.cur_port, PATRON_GOLD[2]!);
        assert.deepEqual([refusal(near), refusal(far)], [undefined, { tracks: ["war"], or: undefined }]);
        move_to(port_called("Istanbul"));
        hero_has(stands("war", 2));
        assert.deepEqual([port_is_capital() !== 0, refusal(open)?.or, refusal(near)?.or], [true, undefined, undefined]);
    });
});
interface Refusal_ {
    readonly type: ShipTypeId;
    readonly tracks: readonly Track[];
    readonly one_step: boolean;
    readonly war_is_one: boolean;
}

/** So many lines the game makes of this text, breaking it between words. */
function lines_of(text: string, columns: number): number {
    let [lines, used] = [1, 0];
    for (const word of text.split(" ")) {
        const with_word = used === 0 ? word.length : used + 1 + word.length;
        [lines, used] = with_word > columns ? [lines + 1, word.length] : [lines, with_word];
    }
    return lines;
}
test("each hint fits into the six lines of the window, with the name of every ship", () => {
    const hints = Object.entries(OUR_TEXTS).filter(([key]) => key.startsWith("ship_for_")).map(([, text]) => text);
    assert.equal(hints.length, 7);
    for (const { name } of SHIPS) {
        for (const hint of hints) {
            for (const more of ["", OUR_TEXTS.ship_or_letter, OUR_TEXTS.ship_or_patron]) {
                const text = hint.replace("%s", name) + more;
                assert.ok(lines_of(text, 25) <= 6, text);
            }
        }
    }
});

// ------------------------------------------------------------ in the Shipyard
const USED = 1, NEW = 0, INVEST = 5; // in its menu
/** In the Shipyard of Athens, which can build everything and has these used ships. */
function* in_shipyard(h: Hands, ...used: readonly ShipTypeId[]): Script {
    yield* into(h, Building.shipyard);
    move_to(port_called("Athens"));
    g.gold = 5_000_000 as u32;
    g.cur_port_economy.industry = 1000 as u16;
    g.cur_port_economy.build_days = ID_NONE;
    for (let i: u8 = 0; i < 5; i++) {
        used_ships_ptr(0).set_types(i, used[i] ?? ID_NONE);
    }
}
/** Which models New Ship lists. */
const listed = (h: Hands): ShipTypeId[] => Array.from({ length: h.items }, (_, i) => (g.list_result(i as u16) - SHIP_TEMPLATE_FIRST) as ShipTypeId);

test("Used Ship and New Ship: he praises the ship and refuses it, and the list comes again; what the hero has earned he gets", () => {
    game(ON, function* (h) {
        yield* in_shipyard(h, NAO, CARAVEL);
        hero_has();
        carries();
        const { gold } = g, ships = active_ships().length;
        for (const command of [USED, NEW]) {
            yield* h.choose(MenuOf.shipyard, command);
            const all = listed(h), refused = command === USED ? NAO : all.find((type) => refusal(type) !== undefined)!;
            assert.ok(h.sees_list(List.ship_model) && refused !== undefined);
            for (let again = 0; again < 2; again++) {
                const heard = listen();
                yield* h.choose_in_list(List.ship_model, refused + SHIP_TEMPLATE_FIRST);
                const said = heard();
                assert.ok(h.sees_list(List.ship_model), "no question, but the list");
                assert.ok(said.includes(`The ${SHIPS[refused]!.name}? I keep that for`), said);
                assert.deepEqual(listed(h), all, "all of them stay in it");
            }
            yield* h.choose_in_list(List.ship_model, (command === USED ? CARAVEL : all.find((type) => refusal(type) === undefined)!) + SHIP_TEMPLATE_FIRST);
            assert.ok(h.sees_yes_no, "one that he may have");
            yield* h.say(false);
            yield* h.back_to(MenuOf.shipyard);
        }
        assert.deepEqual([g.gold, active_ships().length], [gold, ships]);

        hero_has({ title: SHIPS[NAO]!.title });
        assert.notEqual(yield* buy_used(h, NAO, { name: "Nina" }), undefined);
        assert.notEqual(yield* order(h, { type: NAO, name: "Pinta", hull: 0, bunks: 60, guns: 0 }), undefined);
        assert.ok(g.gold < gold);
    });
});

test("with a ship in part payment the same; without the option everything is sold to everybody", () => {
    for (const [options, bought] of [[ON, false], [[], true]] as const) {
        game(options, function* (h) {
            yield* in_shipyard(h, FULL_RIGGED);
            hero_has();
            for (let place = 0; place < 10; place++) { // no mate is free: a ship must be given
                g.set_mate_roster(place, ID_NONE);
            }
            const flagship = active_ships()[0]!, { gold } = g;
            yield* h.choose(MenuOf.shipyard, USED);
            assert.ok(h.sees_list(List.ship));
            yield* h.choose_in_list(List.ship, flagship);
            while (h.sees_yes_no) {
                yield* h.say(true);
            }
            const heard = listen();
            yield* h.choose_in_list(List.ship_model, FULL_RIGGED + SHIP_TEMPLATE_FIRST);
            assert.equal(heard().includes("I keep that for"), !bought);
            assert.equal(h.sees_yes_no, bought);
            if (bought) {
                yield* h.say(true); // this one
                yield* h.say(true); // for this price
                yield* h.answer({ name: "Nina" });
            }
            while (!h.sees_menu(MenuOf.shipyard)) {
                yield* h.sees_yes_no ? h.say(true) : h.answer({ key: 0x011B });
            }
            assert.equal(g.gold !== gold, bought);
            assert.equal(ship_ptr(ship_slot_ptr(flagship).ship).type === FULL_RIGGED, bought);
        });
    }
});

test("no step is asked for a ship that is being built already, nor for one from a story", () => {
    game([], function* (h) {
        yield* in_shipyard(h);
        hero_has();
        yield* h.choose(MenuOf.shipyard, NEW);
        const big = listed(h).find((type) => refusal(type) !== undefined)!;
        yield* h.back_to(MenuOf.shipyard);
        assert.notEqual(yield* order(h, { type: big, name: "Pinta", hull: 0, bunks: 200, guns: 0 }), undefined);
        setOption("earned_ships", true);
        g.cur_port_economy.build_days = 0 as u8;
        const place = yield* collect(h);
        assert.equal(ship_ptr(ship_slot_ptr(place!).ship).type, big);
        setOption("earned_ships", false);
    });
    game(ON, function* (h) {
        yield* in_shipyard(h);
        hero_has();
        [..."Nina\0"].forEach((c, i) => ds.wr8(G.snr_text_buf + i, c.charCodeAt(0) as u8)); // its name
        snr_create_pending_ship(FULL_RIGGED);
        snr_commission_ship();
        assert.ok(active_ships().some((slot) => ship_ptr(ship_slot_ptr(slot).ship).type === FULL_RIGGED));
    });
});

// ------------------------------------------------------------ the patron's gold
function* invests(h: Hands, gold: number): Script {
    yield* h.choose(MenuOf.shipyard, INVEST);
    if (h.sees_number) {
        yield* h.enter_number(gold);
    }
    yield* h.back_to(MenuOf.shipyard);
}
/** What two gifts are worth together. */
const GIVEN = 50_000, HERE = 1234;
/** In slot 3: a game in which the hero has put gold into the Shipyards of Athens, twice, and of Naples. */
const patron_saved = (options: readonly OptionId[] = ON): Uint8Array => game(options, function* (h) {
    yield* in_shipyard(h);
    yield* invests(h, 20_000);
    yield* invests(h, 30_000);
    assert.equal(port_notes.gold_in(g.cur_port), options.includes("earned_ships") ? GIVEN : 0);
    move_to(port_called("Naples"));
    yield* invests(h, HERE);
    yield* h.leave();
    yield* save(h, 2);
});
const gold_in = (name: string): number => port_notes.gold_in(port_called(name));

test("what is put into a Shipyard counts together and is kept in a saved game; with the option off nothing is noted or written", () => {
    const file = patron_saved();
    game(ON, function* () {
        assert.deepEqual([gold_in("Athens"), gold_in("Naples"), gold_in("Lisbon")], [GIVEN, HERE, 0]);
    }, { file, slot: 2 });
    game(ON, function* () {
        assert.equal(gold_in("Athens"), 0, "the game in slot 1 is from before");
    }, { file });
    assert.equal(patron_saved([]).length, FILE);
    const off_for_a_while = game([], function* (h) {
        assert.equal(gold_in("Athens"), GIVEN);
        yield* save(h, 4);
    }, { file, slot: 2 });
    game(ON, function* () {
        assert.equal(gold_in("Athens"), 0, "a game saved with the option off has forgotten it");
    }, { file: off_for_a_while, slot: 4 });
});

test("a wrong block is left out", () => {
    const file = patron_saved(), slots = file.subarray(0, FILE), extras = readExtras(file.subarray(FILE))!, { gold } = extras[3]!.earned_ships as { gold: Record<string, number> };
    const [athens, naples] = Object.keys(gold).sort((a, b) => gold[b]! - gold[a]!);
    assert.deepEqual(extras[3]!.earned_ships, { v: 1, gold: { [athens!]: GIVEN, [naples!]: HERE } });
    for (const [nonsense, now] of [
        [{ v: 1, gold: { [athens!]: 400_000, [naples!]: 7, 100: 5, x: 5 } }, [PATRON_GOLD.at(-1)!, 7]], [{ v: 1, gold: { [athens!]: 150_000, [naples!]: 65_537 } }, [150_000, 65_537]], [{ v: 1, gold: { [athens!]: "5", [naples!]: -1 } }, [0, 0]], [{ v: 1, gold: { [athens!]: 1.5, [naples!]: 2 ** 32 + 5 } }, [0, 0]],
        [{ v: 2, gold }, [0, 0]], [{ v: 1 }, [0, 0]], [{ v: 1, gold: [50_000] }, [0, 0]], [null, [0, 0]], [7, [0, 0]],
    ] as const) {
        game(ON, function* () {
            assert.deepEqual([gold_in("Athens"), gold_in("Naples")], now, JSON.stringify(nonsense));
        }, { file: Uint8Array.from([...slots, ...writeExtras({ 3: { ...extras[3]!, earned_ships: nonsense } })]), slot: 2 });
    }
});

test("both options together write their own block each, and a new game forgets all", () => {
    const file = game(["earned_ships", "dearer_ports"], function* (h) {
        yield* in_shipyard(h);
        port_notes.wins(g.cur_port);
        yield* invests(h, 50_000);
        yield* h.leave();
        yield* save(h, 2);
    });
    const { earned_ships, dearer_ports } = readExtras(file.subarray(FILE))![3]!;
    assert.deepEqual([Object.keys(earned_ships as object), Object.keys(dearer_ports as object)], [["v", "gold"], ["v", "won"]]);
    port_notes.forget();
    assert.deepEqual(port_notes.save(), { won: [], gold: [] });
});
