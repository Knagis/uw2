// What the comparison with the original can't show of battles: what listeners are told, and the options. The rest: decomp repo, tools/port/tests/battle_*.py.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { PersonId, ShipSlotId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, INVENTORY_SIZE, MATES_MOST, NATION_NONE, PORT_DOCK_FLAG, SHIP_TEMPLATE_FIRST } from "../src/game/gen/limits.ts";
import type { BattleSide } from "../src/game/gen/types.ts";
import { dos } from "../src/game/machine/dos.ts";
import { setGameListener } from "../src/game/machine/game_events.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { speakers } from "../src/game/machine/speakers.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { battle_end_sequence, battle_show_ending, battle_talk_opponent } from "../src/game/main_exe/battle/ending.ts";
import { battle_diplomatic_class, battle_friendship_update, Privateer } from "../src/game/main_exe/battle/friendship.ts";
import { sailor_add_battle_exp, sailor_dismiss } from "../src/game/main_exe/battle/officers.ts";
import { battle_capture_ships } from "../src/game/main_exe/battle/spoils.ts";
import { Outcome, Role, UnitOrder } from "../src/game/main_exe/battle/units.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { fame_ptr, fleet_ptr, nation_ptr, person_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { opt, type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { refusal } from "../src/game/main_exe/port/ship_steps.ts";
import { Panel, snr_panels_close_all } from "../src/game/main_exe/story/panels.ts";
import { take_part } from "./at_battle.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const ENTER = 0x1C0D, ESC = 0x011B;
const SHIP = 0x10;
const CAPTAIN: PersonId = 81, FREE: readonly PersonId[] = [82, 83, 84];
const ENGLISH = 36, ENGLAND = 3, PORTUGAL = 0;
const NAO = 8, LATINA = 5;

/** Joao with two ships against a fleet of England with three, which are in sight. */
let enemy: BattleSide;
beforeEach(() => {
    startGame();
    g.hero_id = 0;
    newgame_init();
    snr_open_files();
    g.rand_state = 4711;
    g.cur_port = ID_NONE;
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, [CAPTAIN, ...FREE][i] ?? ID_NONE);
    }
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        Object.assign(ship_slot_ptr(slot), { status: slot < 2 ? SHIP : 0, ship: slot, sailors: 50, durability: 30, max_durability: 30 });
        Object.assign(supply_ptr(slot), { captain: [0, CAPTAIN][slot] ?? ID_NONE });
    }
    Object.assign(ship_ptr(0), { type: NAO });
    Object.assign(ship_ptr(1), { type: LATINA });
    ds.write(ship_ptr(1).name, Buffer.from("Dora\0"));
    Object.assign(person_ptr(CAPTAIN), { post: Post.captain, loyalty: 90 });
    for (const mate of FREE) {
        Object.assign(person_ptr(mate), { post: Post.navigator });
    }
    const fleet = fleet_ptr(ENGLISH);
    for (let i = 0; i < FLEET_SHIPS; i++) {
        Object.assign(fleet.ships(i), { status: i < 3 ? SHIP : 0, ship: SHIP_TEMPLATE_FIRST + NAO, sailors: 60, durability: 30, max_durability: 30 });
    }
    Object.assign(fleet, { money: 9, cargo_goods: 12, cargo_qty: 30, flags: 1 });
    fleet.set_items(0, 52);
    take_part(0, g.hero_fleet, g.hero_id, 2, Role.hero);
    enemy = take_part(1, fleet, fleet.admiral, 3, Role.enemy);
    person_ptr(fleet.admiral).fleet = ENGLISH;
    g.battle_view_col = g.battle_view_row = 15;
    g.battle_player_attacks = 1;
});
afterEach(() => {
    for (const id of Object.keys(opt) as OptionId[]) {
        setOption(id, false);
    }
    setGameListener(undefined);
    setTextShown(undefined);
});

/** What listeners are told meanwhile, and the texts that appear while somebody presses these keys. */
function watch(run: () => void, ...keys: number[]): { readonly told: object[]; readonly text: string } {
    const told: object[] = [], texts: string[] = [];
    host.attach(new Player(keys));
    setGameListener(({ time: _, ...event }) => told.push(event));
    setTextShown(({ text }) => texts.push(text));
    run();
    setGameListener(undefined);
    setTextShown(undefined);
    return { told, text: texts.join("") };
}

const NAME = [0x41, ENTER]; // "A"
const TAKES_ONE = [ENTER, ENTER, ...NAME], ENOUGH = [ESC, ENTER], LEAVES_THE_GOODS = [ESC, ENTER];

test("events: spoils, a ship, and goods", () => {
    g.battle_outcome = Outcome.victory;
    const { told, text } = watch(() => battle_show_ending(enemy.commander), ENTER, ENTER, ...TAKES_ONE, ...ENOUGH, ...LEAVES_THE_GOODS);
    assert.match(text, /1000 gold pieces/);
    const [spoils, ship, goods, ...others] = told;
    assert.deepEqual(spoils, { kind: "spoils", gold: 1000, item: 52 });
    assert.deepEqual(ship, { kind: "shipCaptured", type: NAO, name: "A", captain: FREE[0] });
    assert.deepEqual({ ...goods, water: 0, food: 0, lumber: 0 }, { kind: "goodsTaken", water: 0, food: 0, lumber: 0, shot: 30, goods: 12, amount: 30 });
    assert.deepEqual(others, []);
    assert.equal(ship_slot_ptr(2).sailors, 6);
});

test("events: what the nations think, a job that is over, exile and the lost title", () => {
    g.battle_outcome = Outcome.enemy_left;
    const fame = fame_ptr(g.hero_id);
    fame.set_nation_fame(PORTUGAL, 100);
    fame.set_nation_fame(ENGLAND, 100);
    const { told } = watch(battle_friendship_update);
    assert.deepEqual(told, [{ kind: "friendshipChanged", nation: ENGLAND, by: fame.nation_fame(ENGLAND) - 100 }, { kind: "friendshipChanged", nation: PORTUGAL, by: fame.nation_fame(PORTUGAL) - 100 }]);

    const against_own = (friendship: number): object[] => {
        person_ptr(enemy.commander).fleet = 6; // a fleet of Portugal
        fame.set_nation_fame(PORTUGAL, friendship);
        fame.title = 3;
        g.snr_shared.section = 4;
        const events = watch(battle_friendship_update, ENTER).told;
        assert.equal(fame.title, 0);
        assert.deepEqual(events[0], { kind: "friendshipChanged", nation: PORTUGAL, by: fame.nation_fame(PORTUGAL) - friendship });
        return events.slice(1);
    };
    assert.deepEqual(against_own(80), [{ kind: "titleLost", nation: PORTUGAL, title: 3 }, { kind: "jobEnded", job: 4 }]);
    assert.deepEqual(against_own(50), [{ kind: "exiled", nation: PORTUGAL }, { kind: "jobEnded", job: 4 }]);
    assert.equal(g.hero.nation_flags & 0x0F, NATION_NONE);
});

test("events: the end of a battle for ships, captains and commanders", () => {
    g.battle_outcome = Outcome.nightfall;
    g.battle_units(1).slot.status = 0; // sunk
    enemy.flagship.slot.sailors = 0;
    const commander = enemy.commander;
    const { told } = watch(() => battle_end_sequence(100, commander), ENTER);
    assert.deepEqual(told, [
        { kind: "shipLost", cause: "sunk", captain_lost: false, captain: CAPTAIN, name: "Dora", type: LATINA }, { kind: "commanderBeaten", commander, fleet: ENGLISH },
    ]);
    assert.equal(fleet_ptr(ENGLISH).admiral, ID_NONE);

    Object.assign(ship_slot_ptr(1), { status: SHIP, ship: 1 });
    supply_ptr(1).captain = CAPTAIN;
    ship_ptr(1).type = LATINA;
    assert.deepEqual(watch(() => sailor_dismiss(1)).told, [{ kind: "shipLost", cause: "deserted", captain_lost: true, captain: CAPTAIN, name: "Dora", type: LATINA }]);
    Object.assign(g.hero, { battle_level: 1, battle_exp: 0 });
    assert.deepEqual(watch(() => sailor_add_battle_exp(g.hero, 30)).told, [{ kind: "levelGained", person: g.hero_id, skill: "battle", level: 2 }]);
    assert.deepEqual(watch(() => sailor_add_battle_exp(g.hero, 1)).told, []);
});

test("who speaks at the end is known", () => {
    battle_talk_opponent(Panel.upper, person_ptr(enemy.commander));
    assert.deepEqual(speakers.current, { who: "person", person: enemy.commander });
    watch(snr_panels_close_all);
});

test("option captured_count: how many ships are left", () => {
    const capture = (): string => watch(() => battle_capture_ships(enemy), ...TAKES_ONE, ...TAKES_ONE, ...ENOUGH, ...LEAVES_THE_GOODS).text;
    const counts = (text: string): (string | undefined)[] => [...text.matchAll(/captured\s+(\d+)\s+enemy/g)].map(([, n]) => n);
    const again = ds.readCopy(0, 0xC000);
    assert.deepEqual(counts(capture()), ["3", "3", "3"]);
    ds.write(0, again);
    setOption("captured_count", true);
    assert.deepEqual(counts(capture()), ["3", "2", "1"]);
});

test("option escaped_not_captured: a ship that has left the battle can't be taken", () => {
    const captured = (): string | undefined => /captured\s+(\d+)\s+enemy/.exec(watch(() => battle_capture_ships(enemy), ...TAKES_ONE, ...ENOUGH, ...LEAVES_THE_GOODS).text)?.[1];
    enemy.flagship.next.orders |= UnitOrder.left;
    const again = ds.readCopy(0, 0xC000);
    assert.equal(captured(), "3");
    ds.write(0, again);
    setOption("escaped_not_captured", true);
    assert.equal(captured(), "2");
});

test("option gift_ship_place: a captured ship can't take the place of the ship that waits in a Shipyard, nor one behind the tenth", () => {
    const DOCK: ShipSlotId = 10, WAITING = 0x20, ELSEWHERE = 20 | PORT_DOCK_FLAG;
    for (let slot = 2; slot < FLEET_SHIPS - 1; slot++) {
        Object.assign(ship_slot_ptr(slot), { status: slot < 8 ? SHIP : 0, ship: slot }); // eight ships and one free place
        Object.assign(supply_ptr(slot), { captain: slot < 8 ? CAPTAIN : ID_NONE });
    }
    Object.assign(ship_slot_ptr(9), { status: WAITING, ship: 9 });
    supply_ptr(9).captain = ELSEWHERE;
    Object.assign(ship_slot_ptr(DOCK), { status: SHIP, ship: 10 });
    supply_ptr(DOCK).captain = ELSEWHERE;
    const again = ds.readCopy(0, 0xC000);
    watch(() => battle_capture_ships(enemy), ...TAKES_ONE, ...TAKES_ONE, ...LEAVES_THE_GOODS);
    assert.deepEqual([8, 9, DOCK].map((slot: ShipSlotId) => supply_ptr(slot).captain), [FREE[0], ELSEWHERE, FREE[1]], "the ship in the dock is gone");
    ds.write(0, again);
    setOption("gift_ship_place", true);
    watch(() => battle_capture_ships(enemy), ...TAKES_ONE, ...LEAVES_THE_GOODS);
    assert.deepEqual([8, 9, DOCK].map((slot: ShipSlotId) => supply_ptr(slot).captain), [FREE[0], ELSEWHERE, ELSEWHERE]);
});

test("captured ships join the fleet as before when bigger ships must be earned", () => {
    setOption("earned_ships", true);
    assert.notEqual(refusal(NAO), undefined, "no Shipyard would sell him one");
    watch(() => battle_capture_ships(enemy), ...TAKES_ONE, ...TAKES_ONE, ...ENOUGH, ...LEAVES_THE_GOODS);
    const fleet = Array.from({ length: FLEET_SHIPS }, (_, i) => ship_slot_ptr(i)).filter((slot) => slot.status !== 0);
    assert.deepEqual(fleet.map((slot) => ship_ptr(slot.ship).type), [NAO, LATINA, NAO, NAO]);
});

test("option duel_beats_all: who helped the hero keeps his fleet", () => {
    const friend = take_part(2, fleet_ptr(1), fleet_ptr(1).admiral, 1, Role.helps_hero); // a fleet of Portugal
    Object.assign(friend.flagship.slot, { status: SHIP, sailors: 40, durability: 30 });
    Object.assign(friend.flagship.captain, { fleet: 1, nation_flags: 0x20 });
    Object.assign(person_ptr(enemy.commander), { nation_flags: 0x20 | ENGLAND });
    enemy.flagship.pos = enemy.flagship.next.pos = enemy.flagship.next.next.pos = 0; // out of sight: nothing to take
    const { commander } = enemy;
    const beaten = (): object[] => {
        g.battle_outcome = Outcome.duel_won;
        return watch(() => battle_end_sequence(100, commander), ENTER, ENTER, ENTER).told.filter((event) => (event as { kind: string }).kind === "commanderBeaten");
    };
    const again = ds.readCopy(0, 0xC000);
    assert.deepEqual(beaten(), [{ kind: "commanderBeaten", commander, fleet: ENGLISH }, { kind: "commanderBeaten", commander: friend.commander, fleet: 1 }]);
    ds.write(0, again);
    setOption("duel_beats_all", true);
    assert.deepEqual(beaten(), [{ kind: "commanderBeaten", commander, fleet: ENGLISH }]);
});

test("option permit_as_marque: a pirate has no letter of marque", () => {
    g.hero.nation_flags = g.hero.nation_flags & 0xF0 | NATION_NONE;
    nation_ptr(NATION_NONE).set_friendship(ENGLAND, 50);
    nation_ptr(NATION_NONE).enemy = ENGLAND;
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        g.set_inventory(i, ID_NONE);
    }
    assert.equal(battle_diplomatic_class(), Privateer.no_letter);
    g.set_inventory(3, 35); // Portugal's Tax Free Permit
    assert.equal(battle_diplomatic_class(), Privateer.enemy);
    setOption("permit_as_marque", true);
    assert.equal(battle_diplomatic_class(), Privateer.no_letter);
});

test("option catalina_ending_pirates: the last part of Catalina's story ends only after a pirate has lost his fleet", () => {
    const CATALINA = 1, PIRATE = 61, HAS_MET_PIRATE = 0x04;
    const ships = Array.from({ length: 2 }, (_, i) => ({ status: SHIP, ship: i, sailors: 50, durability: 30, max_durability: 30 }));
    g.hero_id = CATALINA;
    game_set_hero_record_ptrs();
    snr_open_files();
    ships.forEach((ship, slot) => {
        Object.assign(ship_slot_ptr(slot), ship);
        supply_ptr(slot).captain = [CATALINA, CAPTAIN][slot]!;
    });
    take_part(0, g.hero_fleet, CATALINA, 2, Role.hero);
    [g.snr_hero.section, g.snr_hero.subsection] = [7, 7];
    for (let i = 0; i < 4; i++) {
        g.set_snr_hero_flags(i, i === 0 ? HAS_MET_PIRATE : 0);
    }
    const again = ds.readCopy(0, 0xC000), files = dos.save();
    /** Her enemy has this fleet, and loses it if `is_beaten`. Is that the end of her story? */
    const ends = (id: number, is_beaten: boolean): boolean => {
        ds.write(0, again);
        dos.restore(files); // one is left open when her story ends
        const fleet = fleet_ptr(id);
        for (let i = 0; i < 3; i++) {
            Object.assign(fleet.ships(i), { status: SHIP, ship: SHIP_TEMPLATE_FIRST + NAO, sailors: is_beaten ? 0 : 60, durability: 30, max_durability: 30 });
        }
        const side = take_part(1, fleet, fleet.admiral, 3, Role.enemy);
        g.battle_outcome = Outcome.nightfall;
        g.set_snr_hero_vars(60, side.commander);
        g.set_snr_shared_vars(60, side.commander);
        const the_end = new Error("Martinez has said his last words");
        host.attach(new Player(Array<number>(80).fill(ENTER)));
        setTextShown(({ text }) => {
            if (text.includes("my fleet, my dream")) {
                throw the_end;
            }
        });
        try {
            battle_end_sequence(100, side.commander);
            return false;
        } catch (error) {
            assert.equal(error, the_end);
            return true;
        }
    };
    assert.deepEqual([ends(ENGLISH, true), ends(PIRATE, true), ends(ENGLISH, false)], [true, true, false]);
    setOption("catalina_ending_pirates", true);
    assert.deepEqual([ends(ENGLISH, true), ends(PIRATE, true), ends(PIRATE, false)], [false, true, false]);
});
