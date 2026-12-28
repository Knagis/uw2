// The shipyard and the harbor: the options for the original's bugs, what listeners hear, and what a screen reader says in the table of the supplies.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { ShipSlotId, ShipTypeId } from "../src/game/gen/ids.ts";
import { DOCK_SLOTS, FLEET_SHIPS, FLEETS_PER_NATION, ID_NONE, MATES_MOST, PORT_DOCK_FLAG, SHIP_TEMPLATE_FIRST, SLOT_DOCK_FIRST } from "../src/game/gen/limits.ts";
import { setStandIn } from "../src/game/machine/exit.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { plainText, setTextShown } from "../src/game/machine/text_trace.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { game_load_world_data } from "../src/game/main_exe/core/newgame.ts";
import { nation_ptr, person_ptr, port_economy_ptr, port_ptr, ship_ptr, ship_slot_ptr, supply_ptr, used_ships_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { harbor_cmd_rename_port, harbor_cmd_sail, harbor_main } from "../src/game/main_exe/port/harbor.ts";
import { harbor_cmd_supply } from "../src/game/main_exe/port/harbor_supply.ts";
import { harbor_dock_menu, harbor_moor_commission } from "../src/game/main_exe/port/moor.ts";
import { fleet_count_active_ships, is_being_built, is_free, is_ship, SHIP, SHIP_BEING_BUILT, ship_name, ship_remove } from "../src/game/main_exe/port/ships.ts";
import { shipyard_cmd_invest } from "../src/game/main_exe/port/shipyard.ts";
import { shipyard_cmd_new_ship, shipyard_cmd_used_ship } from "../src/game/main_exe/port/shipyard_buy.ts";
import { shipyard_cmd_sell } from "../src/game/main_exe/port/shipyard_trade_in.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { u8 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";
import { Typist } from "./typist.ts";

const [ENTER, ESC, DOWN, RIGHT] = [0x1C0D, 0x011B, 0x5000, 0x4D00] as const;
const [YES, NO, TALK] = [ENTER, ESC, ENTER];
const HERO = 3, HANS = 77, PORT = 5, CULVERIN = 4;
const NAO = 8, GALLEON = 10;
const OPTIONS: readonly OptionId[] = ["new_ship_full_slots", "ship_haggle_esc", "trade_in_guns", "trade_in_record", "trade_in_delivery", "rename_port_esc", "gift_ship_place", "defector_helpers"];

const typed = (text: string): number[] => [...text].map((c) => (c === "\r" ? ENTER : c.charCodeAt(0)));
const dock_slots: readonly ShipSlotId[] = Array.from({ length: DOCK_SLOTS.count }, (_, i) => SLOT_DOCK_FIRST + i);

let events: GameEvent[] = [];

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = HERO;
    game_set_hero_record_ptrs();
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, ID_NONE);
    }
    g.cur_port = PORT;
    g.cur_port_economy = port_economy_ptr(PORT);
    g.cur_port_economy.industry = 1000;
    g.cur_port_economy.shipyard_level = 1; // the first model is the Caravela Redonda, with 10 to 40 bunks
    g.cur_port_economy.build_days = ID_NONE;
    g.gold = 5_000_000 as typeof g.gold;
    setStandIn(() => 0);
    events = [];
    setGameListener((event) => events.push(event));
});
afterEach(() => {
    for (const option of OPTIONS) {
        setOption(option, false);
    }
    setStandIn(undefined);
    setGameListener(undefined);
    setFocusChanged(undefined);
});

/** Types these keys, and the test fails if the game wants more. */
function type(...keys: readonly (number | readonly number[])[]): void {
    const typist = new Typist(keys.flat());
    let [in_vain, retrace, countdown] = [0, 0, 0];
    host.attach({
        key: (ah) => {
            const key = typist.key(ah);
            in_vain = key === 0 ? in_vain + 1 : 0;
            assert.ok(in_vain < 5000, "the game waits for another key");
            return key;
        },
        sound: (ax, bx) => (countdown = ax & 0xFF ? bx : Math.max(0, countdown - 1)), // the timer runs in the sound driver
        io: () => (retrace ^= 8),
        mouse: () => ({ buttons: 0, x: 0, y: 0 }), // nobody touches it; only there if the game has found one
    });
}

let next_record = 0;
/** A ship with 20 sailors, 10 Culverins, 30 barrels of water and 7 of wine. */
function ship(slot: ShipSlotId, captain: number, name: string, status = SHIP, type_id: ShipTypeId = NAO): void {
    const record = next_record++;
    const [r, place, supply] = [ship_ptr(record), ship_slot_ptr(slot), supply_ptr(slot)];
    r.type = type_id;
    r.max_guns = 20;
    r.max_sailors = 50;
    r.max_cargo = 300;
    [...name, "\0"].forEach((c, i) => ds.wr8(r.name + i, c.charCodeAt(0) & 0xFF));
    place.ship = record;
    place.status = status | CULVERIN;
    place.sailors = 20;
    place.guns = 10;
    place.durability = place.max_durability = 40;
    supply.captain = captain;
    supply.water = 300;
    supply.food = supply.lumber = supply.shot = 0;
    for (let i = 0; i < 5; i++) {
        supply.set_cargo_goods(i, i === 2 ? 11 : ID_NONE);
        supply.set_cargo_qty(i, i === 2 ? 7 : 0);
    }
}
/** The hero's ship and another one under his only mate. */
function two_ships(): void {
    next_record = 0;
    mate(HANS, 0, Post.captain);
    ship(0, HERO, "Flag");
    ship(1, HANS, "Old");
}
function mate(person: number, place: number, post: number): void {
    g.set_mate_roster(place, person);
    person_ptr(person).post = post;
}
const kinds = (): string[] => events.map((event) => event.kind);
const ships = (): ShipSlotId[] => Array.from({ length: fleet_count_active_ships() }, (_, i) => g.list_result(i) & 0xFF);
const gun_kind = (slot: ShipSlotId): number => ship_slot_ptr(slot).status & 7;
const records_in_use = (): number => Array.from({ length: SHIP_TEMPLATE_FIRST }, (_, i) => ship_ptr(i)).filter((r) => r.type !== ID_NONE).length;

function buy_used(...price: readonly number[]): void {
    used_ships_ptr(0).set_types(0, GALLEON);
    type(ENTER, TALK, YES, price, typed("Nina\r"), ESC, YES);
    shipyard_cmd_used_ship();
}

test("Esc while haggling buys the ship, with the option it doesn't", () => {
    two_ships();
    mate(60, 1, Post.navigator);
    buy_used(NO, ESC);
    assert.deepEqual(kinds(), ["shipBought"]);
    const bought = events[0]!;
    assert.ok(bought.kind === "shipBought");
    assert.deepEqual([bought.port, bought.type, bought.name, bought.is_new, g.gold], [PORT, GALLEON, "Nina", false, 5_000_000 - bought.gold]);
    assert.equal(ships().length, 3);

    setOption("ship_haggle_esc", true);
    mate(61, 2, Post.navigator);
    const { gold } = g;
    buy_used(NO, ESC);
    assert.equal(g.gold, gold);
    assert.equal(ships().length, 3);
});

/** "Old" is given in part payment for a used ship. */
function trade_in_old(): void {
    two_ships();
    used_ships_ptr(0).set_types(0, GALLEON);
    type(TALK, TALK, DOWN, ENTER, YES, ENTER, TALK, YES, YES, typed("Nina\r"), ESC, YES);
    shipyard_cmd_used_ship();
    assert.deepEqual(kinds(), ["shipSold", "shipBought"]);
    const sold = events[0]!;
    assert.ok(sold.kind === "shipSold" && sold.name === "Old" && sold.gold > 0);
    assert.deepEqual([ship_name(1), ship_slot_ptr(1).guns, ship_slot_ptr(1).sailors], ["Nina", 10, 20]);
}

test("a ship in part payment: its guns keep their kind with the option", () => {
    trade_in_old();
    assert.equal(gun_kind(1), 0);
});
test("... with the option", () => {
    setOption("trade_in_guns", true);
    trade_in_old();
    assert.equal(gun_kind(1), CULVERIN);
});

test("a ship in part payment: its record is free again with the option", () => {
    const before = records_in_use();
    trade_in_old();
    assert.equal(records_in_use(), before + 3); // of two ships
});
test("... with the option, for the same number of ships", () => {
    const before = records_in_use();
    setOption("trade_in_record", true);
    trade_in_old();
    assert.equal(records_in_use(), before + 2);
});

/** The ordered ship is ready, behind a gap in the dock; a ship of the hero's lies in another one. "Old" is given for it. */
function take_delivery(): void {
    two_ships();
    ship(11, PORT | PORT_DOCK_FLAG, "New", SHIP_BEING_BUILT);
    ship_slot_ptr(11).sailors = ship_slot_ptr(11).guns = 0;
    supply_ptr(11).water = 0;
    supply_ptr(11).set_cargo_goods(2, ID_NONE);
    ship(12, 9 | PORT_DOCK_FLAG, "Moored");
    g.cur_port_economy.build_days = 0;
    type(TALK, YES, TALK, TALK, DOWN, ENTER, YES, ESC, YES);
    shipyard_cmd_new_ship();
    assert.deepEqual(kinds(), ["shipDelivered", "shipSold"]);
    assert.equal(ship_name(1), "New");
    assert.deepEqual([supply_ptr(1).captain, person_ptr(HANS).post], [HANS, Post.captain]);
}
const in_docks = (): string[] => dock_slots.filter((slot) => is_ship(ship_slot_ptr(slot))).map(ship_name);

test("a ship in exchange for the finished one: the original sells another ship, and everything is lost", () => {
    take_delivery();
    assert.deepEqual([ship_slot_ptr(1).sailors, ship_slot_ptr(1).guns, supply_ptr(1).water], [0, 0, 0]);
    assert.deepEqual(in_docks(), ["Old"]);
});
test("... with the option the right one, and the new ship gets what was on it", () => {
    setOption("trade_in_delivery", true);
    take_delivery();
    assert.deepEqual([ship_slot_ptr(1).sailors, ship_slot_ptr(1).guns, gun_kind(1), supply_ptr(1).water, supply_ptr(1).cargo_qty(2)], [20, 10, CULVERIN, 300, 7]);
    assert.deepEqual(in_docks(), ["Moored"]);
});

/** Ten ships in the fleet, the flagship first, and thirty in docks elsewhere. */
function all_places_taken(): void {
    next_record = 0;
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const captain = i === 0 ? HERO : 40 + i;
        if (i > 0) {
            mate(captain, i, Post.captain);
        }
        ship(i, captain, `F${i}`);
    }
    for (const slot of dock_slots) {
        ship(slot, (10 + slot) | PORT_DOCK_FLAG, `D${slot}`);
    }
    g.set_list_result(0, 0);
}
const ORDER = [ENTER, TALK, YES, ENTER, YES, YES, ...typed("New\r"), ESC, YES, TALK, ...typed("30\r5\r"), YES, TALK];

test("a new ship when all places are taken: the original refuses", () => {
    all_places_taken();
    type(TALK);
    shipyard_cmd_new_ship();
    assert.deepEqual(kinds(), []);
});
test("... with the option it takes the place of another one, and everybody keeps his ship", () => {
    setOption("new_ship_full_slots", true);
    all_places_taken();
    type(TALK, ENTER, YES, YES, ENTER, TALK, ORDER); // the flagship; the next one, F1, is the flagship from now on
    shipyard_cmd_new_ship();
    assert.deepEqual(kinds(), ["shipSold", "shipBought"]);
    assert.ok(is_being_built(ship_slot_ptr(0)));
    assert.deepEqual([supply_ptr(1).captain, person_ptr(41).post], [HERO, Post.navigator]);
    const names = [...ships(), ...dock_slots].map(ship_name);
    assert.deepEqual(names, [...Array.from({ length: 9 }, (_, i) => `F${i + 1}`), ...dock_slots.map((slot) => `D${slot}`)]);

    // a used ship meanwhile: all ten places are taken, so one must go, though there are only nine ships
    events = [];
    used_ships_ptr(0).set_types(0, GALLEON);
    type(TALK, ESC);
    shipyard_cmd_used_ship();
    assert.equal(g.shipyard_target_slot, ID_NONE);

    g.cur_port_economy.build_days = 0;
    type(TALK, YES, TALK);
    shipyard_cmd_new_ship();
    assert.deepEqual(kinds(), ["shipDelivered"]);
    assert.deepEqual([ship_name(0), supply_ptr(0).captain, ships().length], ["New", 41, 10]);
    assert.deepEqual(dock_slots.map(ship_name), dock_slots.map((slot) => `D${slot}`));
});

const ELSEWHERE = 20;
/** Nine ships, and in the last place of the fleet the ruler's gift, which waits in the Shipyard of another port. The hero has a ship in the dock here, and a mate for it. */
function gift_waits(): void {
    next_record = 0;
    for (let i = 0; i < FLEET_SHIPS - 1; i++) {
        const captain = i === 0 ? HERO : 40 + i;
        if (i > 0) {
            mate(captain, i, Post.captain);
        }
        ship(i, captain, `F${i}`);
    }
    ship(9, ELSEWHERE | PORT_DOCK_FLAG, "Gift", SHIP_BEING_BUILT);
    ship(11, PORT | PORT_DOCK_FLAG, "Moored");
    mate(60, 0, Post.navigator);
    port_economy_ptr(ELSEWHERE).build_days = 0;
}
function goes_to(port: number): void {
    g.cur_port = port;
    g.cur_port_economy = port_economy_ptr(port);
}
const at = (slot: ShipSlotId): readonly [string, number, boolean] => [ship_name(slot), supply_ptr(slot).captain, is_being_built(ship_slot_ptr(slot))];
const said = (id: number, run: () => void): boolean => {
    let heard = false;
    setTextShown(({ source }) => {
        heard ||= source?.kind === "message" && source.number === id;
    });
    run();
    setTextShown(undefined);
    return heard;
};

test("the place of the ruler's ship: a ship from the dock takes it, and the Shipyard hands over the flagship", () => {
    gift_waits();
    type(ENTER, ENTER, YES, TALK);
    harbor_dock_menu();
    harbor_moor_commission();
    assert.deepEqual([at(9), at(11)], [["Moored", 60, false], ["Gift", PORT | PORT_DOCK_FLAG, true]]);

    goes_to(ELSEWHERE);
    ship_remove(8); // its captain is free
    type(TALK, YES);
    shipyard_cmd_new_ship();
    assert.ok(events.some((event) => event.kind === "shipDelivered" && event.name === "F0"));
    assert.equal(port_economy_ptr(ELSEWHERE).build_days, ID_NONE);
    assert.equal(at(11)[0], "Gift");
    assert.deepEqual(at(7), ["F0", 48, false]); // F8's captain

    // with the option such a lost ship is found
    port_economy_ptr(ELSEWHERE).build_days = 0;
    mate(61, 9, Post.navigator);
    setOption("gift_ship_place", true);
    type(TALK, YES);
    shipyard_cmd_new_ship();
    assert.deepEqual(at(9), ["Gift", 61, false]);
    assert.equal(is_free(ship_slot_ptr(11)), true);
});
test("... with the option the harbor has no place, and the ruler's ship gets a captain", () => {
    setOption("gift_ship_place", true);
    gift_waits();
    type(TALK);
    harbor_dock_menu();
    harbor_moor_commission();
    assert.deepEqual([at(9)[0], at(11)[0]], ["Gift", "Moored"]);
    goes_to(ELSEWHERE);
    type(TALK, YES);
    shipyard_cmd_new_ship();
    assert.deepEqual([at(0), at(9)], [["F0", HERO, false], ["Gift", 60, false]]);

    // nobody has it any more: the Shipyard takes a new order
    port_economy_ptr(ELSEWHERE).build_days = 0;
    type(TALK, ESC);
    assert.ok(!said(250, shipyard_cmd_new_ship), "no ship is ready");
    assert.equal(port_economy_ptr(ELSEWHERE).build_days, ID_NONE);
});
test("selling ships is reported with their names and the gold", () => {
    two_ships();
    type(DOWN, ENTER, YES, YES, YES, YES, TALK);
    const before = g.gold;
    shipyard_cmd_sell();
    const [sold] = events;
    assert.ok(sold?.kind === "shipSold");
    assert.deepEqual([sold.name, sold.type, sold.gold, sold.port], ["Old", NAO, g.gold - before, PORT]);
});

test("investing in the shipyard is reported as for the market", () => {
    g.cur_port_economy.industry = 100;
    g.cur_port_economy.industry_invest = 0;
    g.cur_port_economy.set_support(g.hero.nation_flags & 15, 3);
    type(typed("400\r"), TALK);
    shipyard_cmd_invest();
    const [invested] = events;
    assert.ok(invested?.kind === "invested");
    assert.deepEqual([invested.port, invested.building, invested.gold, invested.support], [PORT, Building.shipyard, 400, 7]);
});

test("setting sail is reported with the days that the supplies last", () => {
    game_load_world_data(); // the sea is shown then
    two_ships();
    for (const slot of [0, 1]) {
        supply_ptr(slot).food = 300;
        supply_ptr(slot).helm = 50;
    }
    type(YES);
    assert.equal(harbor_cmd_sail(), 1);
    assert.deepEqual(events.map((e) => ({ ...e, time: undefined })), [{ kind: "portLeft", port: PORT, days: 15, time: undefined }]);
});

test("option defector_helpers: after Defect the guards at the Harbor go home by the ties with the hero's new nation", () => {
    const [OLD, NEW, OWNER, BLOCKADE, EARLY] = [0, 1, 2, 0x10, 16];
    port_ptr(PORT).flags = u8((port_ptr(PORT).flags & 0xF8) | OWNER);
    person_ptr(HERO).fleet = OLD * FLEETS_PER_NATION;
    g.hero.nation_flags = u8((g.hero.nation_flags & 0xF0) | NEW);
    g.time_tick = EARLY;
    const [waving_man, door] = [g.town_actors(4), g.building_entrances.e(Building.market)];
    /** Do they ever go home, in many visits, if the port's nation blockades this one? */
    const go_home = (blockaded: number): boolean => {
        for (const nation of [OLD, NEW]) {
            nation_ptr(OWNER).set_diplomacy(nation, nation === blockaded ? BLOCKADE : 0);
        }
        return Array.from({ length: 40 }).some(() => {
            Object.assign(waving_man, { x: ID_NONE, y: ID_NONE });
            type(ESC);
            harbor_main();
            return waving_man.x === u8(door.x + 2);
        });
    };
    assert.deepEqual([go_home(OLD), go_home(NEW)], [true, false]);
    setOption("defector_helpers", true);
    assert.deepEqual([go_home(OLD), go_home(NEW)], [false, true]);
});

test("a screen reader says whose supplies the cursor is on", () => {
    two_ships();
    const labels: (string | undefined)[] = [];
    setFocusChanged((focus) => labels.push(focus?.label?.text));
    type(RIGHT, DOWN, DOWN, ENTER, ESC);
    harbor_cmd_supply();
    assert.deepEqual(labels.slice(0, 4), ["Flag: Water", "Flag: Food", "Old: Food", "Load / Unload"]);
});

test("naming a supply port, after Esc and, with a mouse, after a good name: with the option the menu goes on", () => {
    g.cur_port = 105;
    const at = port_ptr(105).name, name = plainText(at), before = ds.readCopy(at, 16), x = 0x2D78;
    for (const mouse of [0, 1]) {
        for (const [renamed, keys] of [[false, [TALK, ESC]], [true, [TALK, x, ENTER, TALK]]] as const) {
            for (const fixed of [false, true]) {
                g.mouse_present = mouse as typeof g.mouse_present;
                setOption("rename_port_esc", fixed);
                type(...keys);
                assert.equal(harbor_cmd_rename_port() !== 0, !fixed && (!renamed || mouse === 1), `${JSON.stringify({ mouse, renamed, fixed })}`);
                assert.equal(plainText(at) === name, !renamed);
                ds.write(at, before);
            }
        }
    }
    g.mouse_present = 0;
});
