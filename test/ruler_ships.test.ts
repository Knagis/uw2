// Option `ruler_ships` (decomp repo, docs/port/ruler_ships.md): the ruler has a ship for each new title from Squire on. Which one, when, and that it's an ordinary ship in the dock of the Harbor.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { active_ships } from "../scripts/bot/fleet.ts";
import type { Script } from "../scripts/bot/game.ts";
import { type Hands, MenuOf, save } from "../scripts/bot/hands.ts";
import { capital } from "../scripts/bot/palace.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, NationId, PersonId, PortId, ShipSlotId, ShipTypeId } from "../src/game/gen/ids.ts";
import { CARGO_PLACES, DOCK_SLOTS, FLEET_SHIPS, ID_NONE, NATION_NONE, PORT_DOCK_FLAG, PORT_SUPPLY_FIRST, SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, SAVE_SLOTS, SHIP_TEMPLATE_FIRST, SLOT_DOCK_FIRST } from "../src/game/gen/limits.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { OUR_TEXTS } from "../src/game/main_exe/core/our_texts.ts";
import { fame_ptr, nation_ptr, person_ptr, port_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { own_nation, port_nation } from "../src/game/main_exe/port/controller.ts";
import { Job } from "../src/game/main_exe/port/job.ts";
import { Aid, palace_cmd_meet_ruler } from "../src/game/main_exe/port/palace.ts";
import { ruler_ships } from "../src/game/main_exe/port/ruler_ships.ts";
import { is_free, is_ship, SHIP, SHIP_BEING_BUILT } from "../src/game/main_exe/port/ships.ts";
import { HULL, resale_value } from "../src/game/main_exe/port/shipyard_trade_in.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { List } from "../src/game/main_exe/ui/list.ts";
import { nation_monthly_royal_aid } from "../src/game/main_exe/world/nations.ts";
import { SHIPS, TITLES } from "../src/game/shared/rules.ts";
import { readExtras, writeExtras } from "../src/game/shared/save_extras.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { game, listen, move_to, options_off, text_at } from "./bot_game.ts";
import { startGame } from "./game-state.ts";
import { into } from "./guild_game.ts";
import { before_ruler, GOES_ON, OFFER, scene, YES } from "./ruler_game.ts";

afterEach(options_off);
const ON: readonly OptionId[] = ["ruler_ships"], FILE = SAVE_HEADER_SIZE + SAVE_SLOTS * SAVE_SLOT_SIZE;
const [SQUIRE, KNIGHT, BARONET, BARON, VISCOUNT, EARL, MARQUIS, DUKE] = [2, 3, 4, 5, 6, 7, 8, 9] as const;
const SHIP_AID = 3, MOOR = 2, MOOR_MENU = 8, STORE = 0, COMMISSION = 1, EXCHANGE = 2;
const STORIES = 0x42; // g.options: the end for a Duke, and the hero's own story, which wouldn't let him into the palace
const NOTHING = "His Majesty thinks you can make it on your own this time.";
const LIKED = 150, HATED = 69;
const type_of = (name: string): ShipTypeId => SHIPS.findIndex((ship) => ship.name === name) as ShipTypeId;

type Merits = readonly [title: number, trade?: number, piracy?: number, adventure?: number];
/** The hero has this title and this fame, and his nation likes him. */
function is(...[title, trade = 1000, piracy = 0, adventure = 0]: Merits): void {
    const fame = Object.assign(fame_ptr(g.hero_id), { trade, piracy, adventure, title });
    fame.set_nation_fame(own_nation(), LIKED as u8);
    g.options = (g.options & ~STORIES) as u8;
}
/** His fleet has these ships, all with a captain; the docks are empty. */
function has_fleet(...names: readonly string[]): void {
    for (let slot = 0; slot < FLEET_SHIPS + DOCK_SLOTS.count; slot++) {
        const place = ship_slot_ptr(slot as ShipSlotId), name = names[slot];
        place.status = (name === undefined ? 0 : SHIP) as u8;
        place.ship = slot as u8;
        ship_ptr(slot as u8).type = name === undefined ? ID_NONE : type_of(name);
        supply_ptr(slot as ShipSlotId).captain = (name === undefined ? ID_NONE : slot === 0 ? g.hero_id : 70 + slot) as PersonId;
    }
}
const docked = (): ShipSlotId[] => Array.from({ length: DOCK_SLOTS.count }, (_, i) => (SLOT_DOCK_FIRST + i) as ShipSlotId).filter((slot) => is_ship(ship_slot_ptr(slot)));

interface Given {
    readonly model: string;
    readonly hull: string;
    readonly durability: number;
    readonly slot: ShipSlotId;
}
/** What is in this place, as the test wants to read it. */
function given_in(slot: ShipSlotId): Given {
    const place = ship_slot_ptr(slot), ship = ship_ptr(place.ship);
    assert.equal(place.durability, place.max_durability);
    return { model: SHIPS[ship.type]!.name, hull: text_at(g.hull_material_names(ship.flags & HULL)), durability: place.durability, slot };
}
/** In the palace: Ship. Undefined: he gets none. `said`: all that he hears. */
function* asks(h: Hands, name = "Nina"): Script<{ readonly ship: Given | undefined; readonly said: string }> {
    const before = docked(), said = listen();
    yield* h.choose(MenuOf.palace, SHIP_AID);
    if (h.sees_name) {
        yield* h.answer({ name });
    }
    assert.ok(h.sees_menu(MenuOf.palace));
    const added = docked().filter((slot) => !before.includes(slot));
    assert.ok(added.length <= 1);
    return { ship: added.length > 0 ? given_in(added[0]!) : undefined, said: said() };
}
/** The models and hulls that he gets until there is no more. */
function* asks_for_all(h: Hands): Script<string[]> {
    const all: string[] = [];
    for (;;) {
        const { ship, said } = yield* asks(h);
        if (!ship) {
            assert.equal(said.includes(NOTHING), true, said);
            return all;
        }
        all.push(`${ship.model}, ${ship.hull}`);
    }
}
/** A game with the option on from its beginning, in the palace of his own ruler, before he has any title. */
const in_palace = (script: (h: Hands) => Script, options: readonly OptionId[] = ON): Uint8Array => game(options, function* (h) {
    move_to(capital() as PortId);
    is(1);
    ruler_ships.forget();
    yield* into(h, Building.palace);
    assert.equal(port_nation(), own_nation());
    yield* script(h);
});

// ------------------------------------------------------------ which ship
const TABLE = [
    [SQUIRE, "Beech", ["Nao", 50], ["Sloop", 50], ["Sloop", 50]], [KNIGHT, "Copper", ["Nao", 60], ["Sloop", 60], ["Sloop", 60]],
    [BARONET, "Beech", ["Carrack", 50], ["Flemish Galleon", 80], ["La Reale", 60]], [BARON, "Copper", ["Carrack", 60], ["Flemish Galleon", 96], ["La Reale", 72]],
    [VISCOUNT, "Beech", ["Galleon", 80], ["Venetian Galeass", 90], ["Venetian Galeass", 90]], [EARL, "Copper", ["Galleon", 96], ["Venetian Galeass", 100], ["Venetian Galeass", 100]],
    [MARQUIS, "Beech", ["Barge", 90], ["Full-rigged Ship", 90], ["Frigate", 80]], [DUKE, "Copper", ["Barge", 100], ["Full-rigged Ship", 100], ["Frigate", 96]],
] as const;

test("each title from Squire on brings the ship of the plan's table, by the greatest fame, with its hull and durability; Page and no title bring none", () => {
    in_palace(function* (h) {
        for (const [i, fame] of [[1000, 999, 999], [999, 1000, 999], [999, 999, 1000]].entries()) {
            ruler_ships.forget();
            for (const [title, hull, ...ships] of TABLE) {
                has_fleet("Hansa Cog");
                is(title, ...(fame as [number, number, number]));
                const { ship, said } = yield* asks(h), [model, durability] = ships[i]!;
                assert.deepEqual(ship, { model, hull, durability, slot: SLOT_DOCK_FIRST }, `${TITLES[title]}, fame ${i}`);
                const talk = [`His Majesty provides a ${model}.`, "Name your ship.", "Ship name?", `${OUR_TEXTS.ruler_ship_in_dock} Serve well for the glory of our country.`].map((text) => said.indexOf(text));
                assert.ok(talk.every((at, n) => at > (talk[n - 1] ?? -1)), said);
                assert.equal((yield* asks(h)).ship, undefined, "only one");
            }
        }
        for (const title of [0, 1]) {
            is(title);
            ruler_ships.forget();
            assert.deepEqual(yield* asks_for_all(h), []);
        }
        for (const [fame, model] of [[[5, 5, 5], "Nao"], [[4, 5, 5], "Sloop"]] as const) { // of equal ones the first
            is(1);
            ruler_ships.forget();
            has_fleet("Hansa Cog");
            is(SQUIRE, ...fame);
            assert.equal((yield* asks(h)).ship?.model, model);
        }
    });
});

test("nothing worse than the worst ship of the fleet, but at most tier 4, and the hull stays that of the title", () => {
    in_palace(function* (h) {
        const gets = function* (title: number, fame: readonly [number, number, number], ...fleet: readonly string[]): Script<string> {
            is(title, ...fame);
            ruler_ships.forget();
            has_fleet(...fleet);
            const { ship } = yield* asks(h);
            return `${ship?.model}, ${ship?.hull}`;
        };
        const TRADE = [9, 0, 0] as const, PIRACY = [0, 9, 0] as const, ADVENTURE = [0, 0, 9] as const;
        for (const [title, fame, fleet, ship] of [
            [SQUIRE, TRADE, ["Carrack"], "Carrack, Beech"], [KNIGHT, TRADE, ["Carrack", "Galleon", "Barge"], "Carrack, Copper"], [KNIGHT, TRADE, ["Galleon", "Galleon"], "Galleon, Copper"],
            [KNIGHT, TRADE, ["Galleon", "Hansa Cog", "Galleon"], "Nao, Copper"], [SQUIRE, TRADE, ["Nao"], "Nao, Beech"], [BARONET, TRADE, ["Nao"], "Carrack, Beech"], [BARON, TRADE, ["Galleon"], "Galleon, Copper"],
            [SQUIRE, TRADE, ["Barge", "Full-rigged Ship"], "Galleon, Beech"], [EARL, TRADE, ["Barge"], "Galleon, Copper"], [MARQUIS, TRADE, ["Barge"], "Barge, Beech"], [DUKE, TRADE, ["Hansa Cog"], "Barge, Copper"],
            [SQUIRE, PIRACY, ["Full-rigged Ship"], "Venetian Galeass, Beech"], [SQUIRE, PIRACY, ["La Reale"], "Flemish Galleon, Beech"], [SQUIRE, TRADE, ["La Reale"], "Galleon, Beech"],
            // never on the track of adventure in the table: they count with the lowest tier that they have on another one
            [SQUIRE, ADVENTURE, ["Buss"], "Sloop, Beech"], [SQUIRE, ADVENTURE, ["Barge"], "Venetian Galeass, Beech"], [SQUIRE, ADVENTURE, ["Barge", "Buss"], "Sloop, Beech"], [SQUIRE, ADVENTURE, ["Nao"], "La Reale, Beech"],
            [SQUIRE, TRADE, [], "Nao, Beech"],
        ] as const) {
            assert.equal(yield* gets(title, fame, ...fleet), ship, `${TITLES[title]} with ${fleet.join(", ")}`);
        }
        // ships in the docks, and one that is still being built, don't count
        is(1);
        ruler_ships.forget();
        has_fleet("Galleon", "Hansa Cog", "Galleon");
        ship_slot_ptr(1 as ShipSlotId).status = SHIP_BEING_BUILT as u8;
        is(SQUIRE);
        assert.equal((yield* asks(h)).ship?.model, "Galleon");
        is(1);
        ruler_ships.forget(); // or the ship before would keep the next one from being smaller
        has_fleet(...Array.from({ length: FLEET_SHIPS }, () => "Galleon"));
        Object.assign(ship_slot_ptr(SLOT_DOCK_FIRST), { status: SHIP, ship: 30 });
        ship_ptr(30 as u8).type = type_of("Hansa Cog");
        is(KNIGHT);
        assert.equal((yield* asks(h)).ship?.model, "Galleon");
    });
});

/** He has fetched them all. */
const clear_docks = (): void => docked().forEach((slot) => {
    ship_ptr(ship_slot_ptr(slot).ship).type = ID_NONE;
    ship_slot_ptr(slot).status = 0 as u8;
});

test("several waiting: the lowest title first, by the fame and the fleet of the day, and never a lower tier than the last one", () => {
    in_palace(function* (h) {
        const five = function* (): Script<string[]> {
            const all: string[] = [];
            while (all.length < 5) {
                const { ship } = yield* asks(h);
                if (!ship) {
                    break;
                }
                all.push(`${ship.model}, ${ship.hull}`);
            }
            clear_docks();
            return all;
        };
        has_fleet("Hansa Cog");
        is(DUKE);
        assert.deepEqual(yield* five(), ["Nao, Beech", "Nao, Copper", "Carrack, Beech", "Carrack, Copper", "Galleon, Beech"]);
        assert.deepEqual(yield* five(), ["Galleon, Copper", "Barge, Beech", "Barge, Copper"]);

        is(1);
        ruler_ships.forget();
        has_fleet("Full-rigged Ship");
        is(BARONET);
        assert.equal((yield* asks(h)).ship?.model, "Galleon");
        has_fleet("Hansa Cog"); // and a small one again
        assert.deepEqual((yield* asks(h)).ship, { model: "Galleon", hull: "Copper", durability: 96, slot: SLOT_DOCK_FIRST });
        is(BARONET, 1, 1000);
        assert.equal((yield* asks(h)).ship?.model, "Venetian Galeass");
        clear_docks();
        is(DUKE, 1, 1, 1000);
        assert.deepEqual(yield* five(), ["Venetian Galeass, Copper", "Venetian Galeass, Beech", "Venetian Galeass, Copper", "Frigate, Beech", "Frigate, Copper"]);
    });
});

// ------------------------------------------------------------ when
test("each title only once, also after it was lost, and whichever ruler gives it", () => {
    in_palace(function* (h) {
        has_fleet("Hansa Cog");
        is(KNIGHT);
        assert.equal((yield* asks_for_all(h)).length, 2);
        for (const title of [0, 1, SQUIRE, KNIGHT]) { // he is nobody again, and rises once more
            is(title);
            assert.deepEqual(yield* asks_for_all(h), []);
        }
        is(BARON);
        clear_docks();
        assert.equal((yield* asks(h)).ship?.model, "Carrack");
        // now he serves another nation, whose ruler has the ship that still waits, and none for the titles from before
        const abroad = nation_of_a_capital(own_nation());
        g.hero.nation_flags = (g.hero.nation_flags & 0xF0 | abroad.nation) as u8;
        is(BARON);
        assert.deepEqual(ruler_ships.save().waiting, [BARON]);
        port_ptr(g.cur_port).flags = (port_ptr(g.cur_port).flags & ~7 | abroad.nation) as u8; // this palace is his now
        assert.deepEqual(yield* asks_for_all(h), ["Carrack, Copper"]);
        is(VISCOUNT);
        assert.deepEqual(yield* asks_for_all(h), ["Galleon, Beech"]);
    });
});
/** Another nation than this one, and its capital. */
function nation_of_a_capital(own: NationId): { readonly nation: NationId; readonly port: PortId } {
    const nation = (own === 0 ? 1 : 0) as NationId;
    return { nation, port: nation_ptr(nation).capital_port };
}

test("only his own ruler has ships; abroad the item is grey", () => {
    in_palace(function* (h) {
        has_fleet("Hansa Cog");
        is(SQUIRE);
        port_ptr(g.cur_port).flags = (port_ptr(g.cur_port).flags & ~7 | nation_of_a_capital(own_nation()).nation) as u8;
        yield* h.leave();
        yield* into(h, Building.palace);
        const said = listen();
        yield* h.choose(MenuOf.palace, SHIP_AID);
        assert.deepEqual([docked().length, h.sees_name, said().includes("His Majesty")], [0, false, false]);
    });
});

/** The ruler gives the next title for ports that have changed sides, by the original's story script or, with option `royal_missions`, by the port's own code. */
function gets_title(from: number): void {
    before_ruler(Job.allied_ports, OFFER);
    fame_ptr(g.hero_id).title = from as u8;
    ruler_ships.forget();
    scene([YES], palace_cmd_meet_ruler);
    assert.equal(g.snr_shared.subsection, GOES_ON);
    const nation = own_nation();
    for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
        port_ptr(port as PortId).flags = (port_ptr(port as PortId).flags & ~7 | nation) as u8;
    }
    scene([], palace_cmd_meet_ruler);
    assert.equal(fame_ptr(g.hero_id).title, from + 1);
}
test("whoever gives the title, the story script or the port: the ship waits from then on, with the option off none", () => {
    for (const options of [[], ["royal_missions"]] as const satisfies readonly OptionId[][]) {
        for (const [from, waiting] of [[0, []], [1, [SQUIRE]], [2, [SQUIRE, KNIGHT]], [8, [MARQUIS, DUKE]]] as const) {
            options.forEach((id) => setOption(id, true));
            setOption("ruler_ships", true);
            gets_title(from);
            assert.deepEqual(ruler_ships.save().waiting, waiting);
            setOption("ruler_ships", false);
            gets_title(from);
            assert.deepEqual(ruler_ships.save(), { counted: 0, since: from + 1, waiting: [], last: 0 });
            setOption("ruler_ships", true); // now he has only the present title
            assert.equal(ruler_ships.next?.title, from + 1 >= SQUIRE ? from + 1 : undefined);
            ["ruler_ships" as const, ...options].forEach((id) => setOption(id, false));
        }
    }
});

test("at the end of a month those not asked for are gone if his nation likes him less than 70, or if he has none; one in the dock stays", () => {
    in_palace(function* (h) {
        const month = (friendship: number, nation: NationId): readonly u8[] => {
            is(1);
            g.hero.nation_flags = (g.hero.nation_flags & 0xF0 | home) as u8;
            ruler_ships.forget();
            is(KNIGHT);
            assert.equal(ruler_ships.next?.title, SQUIRE);
            fame_ptr(g.hero_id).set_nation_fame(home, friendship as u8);
            g.hero.nation_flags = (g.hero.nation_flags & 0xF0 | nation) as u8;
            nation_monthly_royal_aid();
            g.hero.nation_flags = (g.hero.nation_flags & 0xF0 | home) as u8;
            return ruler_ships.save().waiting;
        }, home = own_nation();
        assert.deepEqual([month(LIKED, home), month(HATED + 1, home), month(HATED, home), month(0, home), month(LIKED, NATION_NONE)], [[SQUIRE, KNIGHT], [SQUIRE, KNIGHT], [], [], []]);
        has_fleet("Hansa Cog");
        is(KNIGHT);
        assert.equal(ruler_ships.next, undefined, "gone for good");
        ruler_ships.forget(); // switched on just now: nobody has asked yet
        fame_ptr(g.hero_id).set_nation_fame(home, HATED as u8);
        nation_monthly_royal_aid();
        assert.equal(ruler_ships.next, undefined, "nor does it come later");
        is(BARONET);
        assert.equal((yield* asks(h)).ship?.model, "Carrack");
        fame_ptr(g.hero_id).set_nation_fame(home, 0 as u8);
        nation_monthly_royal_aid();
        assert.equal(docked().length, 1);
    });
});

test("the original's ships are counted every month as ever, but only handed out while the option is off; switched off and on again nothing is lost", () => {
    const aid = (): number[] => Array.from({ length: 6 }, (_, nation) => [Aid.gold, Aid.unused, Aid.ship_type, Aid.ships].map((what) => nation_ptr(nation as NationId).aid(what))).flat();
    in_palace(function* (h) {
        const months: number[][] = [];
        for (const on of [false, true]) {
            setOption("ruler_ships", on);
            for (let nation = 0; nation < 6; nation++) {
                Object.assign(nation_ptr(nation as NationId), { power: 1000 * (nation + 1) });
                [5, 5, 0, 7].forEach((many, what) => nation_ptr(nation as NationId).set_aid(what as u8, many as u8));
                fame_ptr(g.hero_id).set_nation_fame(nation, [150, 130, 129, 70, 69, 0][nation] as u8);
            }
            fame_ptr(g.hero_id).title = KNIGHT;
            nation_monthly_royal_aid();
            months.push(aid());
        }
        assert.deepEqual(months[0], months[1]);

        const own = nation_ptr(own_nation()), wait = (): number[] => [own.aid(Aid.ship_type), own.aid(Aid.ships)];
        has_fleet("Hansa Cog");
        is(1);
        ruler_ships.forget();
        own.set_aid(Aid.ship_type, 7 as u8);
        own.set_aid(Aid.ships, 2 as u8);
        is(KNIGHT);
        assert.deepEqual(yield* asks_for_all(h), ["Nao, Beech", "Nao, Copper"]);
        assert.deepEqual(wait(), [7, 2]);
        is(BARONET);
        ruler_ships.count();
        setOption("ruler_ships", false);
        g.set_mate_roster(0 as u16, 77 as PersonId);
        person_ptr(77 as PersonId).post = 3 as u8;
        const said = listen();
        yield* h.choose(MenuOf.palace, SHIP_AID);
        yield* h.answer({ name: "Pinta" });
        assert.match(said(), /provides a Brigantine\. .*I'll make the arrangements for you at the shipyard\. Serve well/);
        assert.deepEqual([wait(), docked().length], [[7, 1], 2]);
        setOption("ruler_ships", true);
        assert.deepEqual(yield* asks_for_all(h), ["Carrack, Beech"]);
        assert.deepEqual(wait(), [7, 1]);
    });
});

test("switched on in the middle of a game: one for the present title, none for those before it", () => {
    game([], function* (h) {
        move_to(capital() as PortId);
        is(BARON);
        has_fleet("Hansa Cog");
        setOption("ruler_ships", true);
        ruler_ships.forget(); // as when the game is loaded
        yield* into(h, Building.palace);
        assert.deepEqual(yield* asks_for_all(h), ["Carrack, Copper"]);
        is(VISCOUNT);
        assert.deepEqual(yield* asks_for_all(h), ["Galleon, Beech"]);
        setOption("ruler_ships", false);
        setOption("ruler_ships", true);
        assert.deepEqual(yield* asks_for_all(h), []);
        is(SQUIRE);
        ruler_ships.forget();
        is(BARONET); // a snapshot knows from which title on they count, also when nobody has counted them yet
        ruler_ships.restore(ruler_ships.save());
        assert.deepEqual(yield* asks_for_all(h), ["Nao, Beech", "Nao, Copper", "Carrack, Beech"]);
    });
    setOption("ruler_ships", false);
});

// ------------------------------------------------------------ the dock
test("no mate, a full fleet and an order at the Shipyard are not in the way", () => {
    in_palace(function* (h) {
        has_fleet(...Array.from({ length: 10 }, () => "Hansa Cog"));
        for (let i = 0; i < 30; i++) {
            g.set_mate_roster(i as u16, ID_NONE);
        }
        g.cur_port_economy.build_days = 5 as u8;
        is(SQUIRE);
        assert.equal((yield* asks(h)).ship?.slot, SLOT_DOCK_FIRST);
        assert.deepEqual([g.cur_port_economy.build_days, active_ships().length], [5, 10]);
    });
});

test("without room the minister says so, and the ship goes on waiting: five in this dock, 30 in all docks, 40 ships", () => {
    in_palace(function* (h) {
        const here = g.cur_port | PORT_DOCK_FLAG, moored = (places: number, port: number): void => {
            for (let i = 0; i < DOCK_SLOTS.count; i++) {
                const slot = (SLOT_DOCK_FIRST + i) as ShipSlotId;
                Object.assign(ship_slot_ptr(slot), { status: i < places ? SHIP : 0, ship: 10 + i });
                supply_ptr(slot).captain = (i < places ? port : ID_NONE) as PersonId;
                ship_ptr((10 + i) as u8).type = i < places ? type_of("Nao") : ID_NONE;
            }
        };
        const full = function* (): Script {
            const before = docked().length, { ship, said } = yield* asks(h);
            assert.equal(ship, undefined);
            assert.ok(said.includes(OUR_TEXTS.ruler_ship_no_room) && !said.includes("provides"), said);
            assert.deepEqual([docked().length, ruler_ships.save().waiting], [before, [SQUIRE]]);
        };
        has_fleet("Hansa Cog");
        is(SQUIRE);
        moored(5, here);
        yield* full();
        moored(DOCK_SLOTS.count, 100 | PORT_DOCK_FLAG); // all somewhere else
        yield* full();
        moored(0, 0);
        for (let ship = 0; ship < SHIP_TEMPLATE_FIRST; ship++) {
            ship_ptr(ship as u8).type = 1 as ShipTypeId;
        }
        const template = ship_ptr(SHIP_TEMPLATE_FIRST as u8).name;
        yield* full();
        assert.equal(text_at(template), "Balsa");
        moored(5, here);
        ship_slot_ptr((SLOT_DOCK_FIRST + 2) as ShipSlotId).status = 0 as u8; // one is fetched
        ship_ptr(12 as u8).type = ID_NONE;
        const { ship } = yield* asks(h, "Pinta");
        assert.equal(ship?.slot, SLOT_DOCK_FIRST + 2);
        assert.equal(ship_slot_ptr(ship.slot).ship, 12);
        assert.equal(text_at(ship_ptr(12 as u8).name), "Pinta");
        moored(DOCK_SLOTS.count - 1, 100 | PORT_DOCK_FLAG); // the last place of all
        is(KNIGHT);
        assert.equal((yield* asks(h)).ship?.slot, SLOT_DOCK_FIRST + DOCK_SLOTS.count - 1);
    });
});

test("Moor hands it over like any stored ship: Commission without sailors, Exchange also for the flagship, Store; and the Shipyard buys it", () => {
    in_palace(function* (h) {
        const [mate] = [g.mate_roster(0 as u16)];
        assert.notEqual(mate, ID_NONE);
        has_fleet("Hansa Cog");
        supply_ptr(0 as ShipSlotId).captain = g.hero_id;
        Object.assign(ship_slot_ptr(0 as ShipSlotId), { sailors: 7, durability: 30, max_durability: 30 });
        ship_ptr(0 as u8).max_sailors = 20 as u16;
        for (let i = 0; i < DOCK_SLOTS.count; i++) { // left there by the ships before
            const left = Object.assign(supply_ptr((SLOT_DOCK_FIRST + i) as ShipSlotId), { water: 9, food: 9, lumber: 9, shot: 9, load: 99, morale: 9, figurehead: 3 });
            for (let place = 0; place < CARGO_PLACES; place++) {
                left.set_cargo_goods(place, 5 as GoodsId);
                left.set_cargo_qty(place, 9 as u16);
            }
        }
        is(BARON);
        assert.deepEqual([(yield* asks(h, "Nina")).ship?.model, (yield* asks(h, "Pinta")).ship?.model], ["Nao", "Nao"]);
        const told: GameEvent[] = [];
        setGameListener((event) => told.push(event));
        const { ship } = yield* asks(h, "Maria");
        setGameListener(undefined);
        assert.deepEqual(told.filter(({ kind }) => kind === "shipFromRuler").map(({ time: _, ...event }) => event), [{ kind: "shipFromRuler", port: g.cur_port, nation: own_nation(), type: type_of("Carrack"), name: "Maria" }]);
        const place = ship_slot_ptr(ship!.slot), supply = supply_ptr(ship!.slot), record = ship_ptr(place.ship), type = ship_type_ptr(record.type), template = ship_ptr((SHIP_TEMPLATE_FIRST + record.type) as u8);
        assert.deepEqual([place.sailors, place.guns, place.status, place.turn, place.power], [0, 0, SHIP, type.turn, type.power]);
        assert.deepEqual([supply.water, supply.food, supply.lumber, supply.shot, supply.lookout, supply.helm, supply.load, supply.captain, supply.morale, supply.figurehead], [0, 0, 0, 0, 25, 50, 0, g.cur_port | PORT_DOCK_FLAG, 0, 0]);
        assert.ok(Array.from({ length: CARGO_PLACES }, (_, i) => supply.cargo_goods(i) === ID_NONE && supply.cargo_qty(i) === 0).every(Boolean));
        assert.deepEqual([record.max_guns, record.max_sailors, record.max_cargo, record.flags & ~HULL], [template.max_guns, template.max_sailors, type.capacity - template.max_guns - template.max_sailors, template.flags & ~HULL]);

        yield* into(h, Building.harbor);
        yield* h.choose(MenuOf.harbor, MOOR);
        yield* h.choose(MOOR_MENU, COMMISSION);
        yield* h.choose_in_grid(2, 1);
        yield* h.say(true);
        const at_sea = active_ships();
        assert.deepEqual(at_sea.map((slot) => text_at(ship_ptr(ship_slot_ptr(slot).ship).name)).slice(1), ["Maria"]);
        assert.deepEqual([ship_slot_ptr(at_sea[1]!).sailors, supply_ptr(at_sea[1]!).captain, given_in(at_sea[1]!)], [0, mate, { model: "Carrack", hull: "Beech", durability: 50, slot: at_sea[1]! }]);
        yield* h.choose(MOOR_MENU, EXCHANGE);
        assert.ok(yield* h.choose_in_list(List.ship, 0)); // the flagship
        yield* h.choose_in_grid(0, 1);
        yield* h.say(true);
        assert.deepEqual([given_in(0 as ShipSlotId), ship_slot_ptr(0 as ShipSlotId).sailors, supply_ptr(0 as ShipSlotId).captain], [{ model: "Nao", hull: "Beech", durability: 50, slot: 0 }, 7, g.hero_id]);
        yield* h.choose(MOOR_MENU, STORE);
        assert.ok(yield* h.choose_in_list(List.ship, at_sea[1]!));
        yield* h.say(true);
        assert.deepEqual([active_ships().length, docked().length], [1, 3]);
        assert.ok(resale_value(0 as ShipSlotId) > 0);
        assert.ok(docked().every((slot) => !is_free(ship_slot_ptr(slot))));
    });
});

test("the limits of option `earned_ships` don't count for it", () => {
    in_palace(function* (h) {
        has_fleet("Hansa Cog");
        is(1, 1);
        ruler_ships.forget();
        is(MARQUIS, 1);
        clear_docks();
        assert.equal((yield* asks(h)).ship?.model, "Nao");
        is(1, 1);
        ruler_ships.restore({ counted: EARL as u8, since: 0 as u8, waiting: [], last: 0 as u8 });
        is(MARQUIS, 1);
        assert.equal((yield* asks(h)).ship?.model, "Barge");
    }, ["ruler_ships", "earned_ships"]);
});

// ------------------------------------------------------------ saved games
/** Slot 3: a Baronet who has got the ship of a Squire, a Galleon because his fleet is good; two still wait. */
const saved_in_3 = (options: readonly OptionId[] = ON): Uint8Array => in_palace(function* (h) {
    has_fleet("Galleon");
    is(BARONET);
    assert.equal((yield* asks(h)).ship?.model, "Galleon");
    yield* h.leave();
    yield* save(h, 2);
}, options);
const kept = (file: Uint8Array, slot: number): unknown => readExtras(file.subarray(FILE))?.[slot]?.ruler_ships;
const BLOCK = { v: 1, counted: BARONET, waiting: [KNIGHT, BARONET], last: 4 };

test("a saved game keeps for which titles a ship waits, with the option off, too, and the ship in the dock; without anything to keep the file is the original's", () => {
    const file = saved_in_3();
    assert.deepEqual(kept(file, 3), BLOCK);
    for (const options of [[], ON]) {
        const later = game(options, function* (h) {
            assert.deepEqual(docked().map(given_in), [{ model: "Galleon", hull: "Beech", durability: 80, slot: SLOT_DOCK_FIRST }]);
            yield* save(h, 4);
        }, { file, slot: 2 });
        assert.deepEqual([kept(later, 3), kept(later, 5)], [BLOCK, BLOCK]);
        game(ON, function* (h) {
            has_fleet("Hansa Cog");
            yield* into(h, Building.palace);
            assert.deepEqual(yield* asks_for_all(h), ["Galleon, Copper", "Galleon, Beech"]);
        }, { file: later, slot: 4 });
    }
    for (const title of [1, KNIGHT]) {
        const off = game([], function* (h) {
            is(title);
            yield* save(h, 2);
        });
        assert.equal(off.length, FILE);
    }
    const page = game(ON, function* (h) {
        is(1);
        yield* save(h, 2);
    });
    assert.equal(page.length, FILE);
});

test("a title that he got just before saving is in the file; an older game without a block: one for its title; and a game knows nothing of the one before", () => {
    const file = game(ON, function* (h) {
        move_to(capital() as PortId);
        is(SQUIRE);
        yield* save(h, 0);
        assert.deepEqual(ruler_ships.save().waiting, [SQUIRE]);
    }), off = game([], function* (h) {
        move_to(capital() as PortId);
        is(BARONET);
        yield* save(h, 1);
    });
    assert.deepEqual([kept(file, 1), off.length], [{ v: 1, counted: SQUIRE, waiting: [SQUIRE], last: 0 }, FILE]);
    game(ON, function* () {
        assert.deepEqual(ruler_ships.save(), { counted: 0, since: BARONET, waiting: [], last: 0 });
        assert.deepEqual([ruler_ships.next?.title, ruler_ships.save().waiting], [BARONET, [BARONET]]);
    }, { file: off, slot: 1 });
    startGame();
    ruler_ships.restore({ counted: DUKE as u8, since: 3 as u8, waiting: [DUKE], last: 5 as u8 });
    g.hero_id = 0;
    fame_ptr(0).title = 0 as u8;
    ruler_ships.forget();
    assert.deepEqual(ruler_ships.save(), { counted: 0, since: 0, waiting: [], last: 0 });
});

test("a wrong block is left out, or what is wrong in it", () => {
    const file = saved_in_3(), slots = file.subarray(0, FILE), extras = readExtras(file.subarray(FILE))!, none = { counted: 0, since: BARONET, waiting: [], last: 0 };
    const right = { counted: BARONET, since: BARONET, waiting: [KNIGHT, BARONET], last: 4 };
    for (const [nonsense, read] of [
        [BLOCK, right], [{ ...BLOCK, waiting: [BARONET, 1, 0, 9, 10, "3", null, 3.5, KNIGHT, KNIGHT] }, right], [{ ...BLOCK, last: 1 }, { ...right, last: 0 }], [{ ...BLOCK, last: 6 }, { ...right, last: 0 }],
        [{ ...BLOCK, waiting: 3 }, { ...right, waiting: [] }], [{ v: 1, counted: 9 }, { counted: 9, since: BARONET, waiting: [], last: 0 }],
        [{ ...BLOCK, counted: 1 }, none], [{ ...BLOCK, counted: 10 }, none], [{ ...BLOCK, counted: "4" }, none], [{ ...BLOCK, v: 2 }, none], [null, none], [[BLOCK], none], [{ v: 1 }, none],
    ] as const) {
        game(ON, function* () {
            assert.deepEqual(ruler_ships.save(), read, JSON.stringify(nonsense));
        }, { file: Uint8Array.from([...slots, ...writeExtras({ 3: { ...extras[3]!, ruler_ships: nonsense } })]), slot: 2 });
    }
});
