// The Palace, the Guild, the residences and the two games of the Pub: the options for the original's bugs, what listeners hear, who says what, and the names of the
// dice for a screen reader.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { NobleId, PortId } from "../src/game/gen/ids.ts";
import { DOCK_SLOTS, ID_NONE, INVENTORY_SIZE, MATES_MOST, NOBLE_KING_FIRST, PORT_DOCK_FLAG, SLOT_DOCK_FIRST } from "../src/game/gen/limits.ts";
import { Fleet } from "../src/game/gen/types.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { gfxContext } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { setFocusChanged } from "../src/game/machine/menu_trace.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { discovery_ptr, fame_ptr, nation_ptr, noble_ptr, person_ptr, port_economy_ptr, port_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { bank_balance, set_bank_balance } from "../src/game/main_exe/port/bank.ts";
import { gamble_bj_play_hands } from "../src/game/main_exe/port/blackjack.ts";
import { collector_cmd_contract, collector_cmd_discovery, collector_cmd_rumor } from "../src/game/main_exe/port/collector.ts";
import { gamble_dice_throw } from "../src/game/main_exe/port/dice.ts";
import { guild_cmd_job_assignment } from "../src/game/main_exe/port/guild.ts";
import { Aid, palace_arrest, palace_cmd_defect, palace_cmd_gold_aid, palace_cmd_ship_aid, palace_cmd_tax_free_permit } from "../src/game/main_exe/port/palace.ts";
import { palace_report_region_value } from "../src/game/main_exe/port/palace_sphere.ts";
import { lesson_price, residence_gunnery_lesson } from "../src/game/main_exe/port/residence.ts";
import { SHIP_BEING_BUILT } from "../src/game/main_exe/port/ships.ts";
import { u16 } from "../src/game/x86/int.ts";
import { startGame } from "./game-state.ts";
import { Typist } from "./typist.ts";

const [ENTER, ESC, RIGHT] = [0x1C0D, 0x011B, 0x4D00] as const;
const YES = ENTER;
const HERO = 3, PORT: PortId = 33, HOLLAND = 5, ENGLAND = 3;
const OPTIONS: readonly OptionId[] = ["arrest_fine", "earned_ships", "gift_ship_place", "lesson_price_wrap", "false_rumor_south"];

const typed = (text: string): number[] => [...text].map((c) => (c === "\r" ? ENTER : c.charCodeAt(0)));

let events: GameEvent[] = [];
const kinds = (): string[] => events.map(({ kind }) => kind);
/** The events without their time. */
const happened = (): object[] => events.map(({ time: _, ...rest }) => rest);

beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = HERO;
    game_set_hero_record_ptrs();
    for (let i = 0; i < MATES_MOST; i++) {
        g.set_mate_roster(i, ID_NONE);
    }
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        g.set_inventory(i, ID_NONE);
    }
    g.cur_port = PORT;
    port_ptr(PORT).flags = HOLLAND;
    g.hero.nation_flags = HOLLAND;
    g.palace_ruler = noble_ptr(NOBLE_KING_FIRST + HOLLAND);
    g.gold = 1_000_000 as typeof g.gold;
    events = [];
    setGameListener((event) => events.push(event));
});
afterEach(() => {
    for (const option of OPTIONS) {
        setOption(option, false);
    }
    setGameListener(undefined);
    setFocusChanged(undefined);
    setTextShown(undefined);
});

/** Types these keys, and the test fails if the game wants more. */
function type(...keys: readonly number[]): void {
    const typist = new Typist(keys);
    let [in_vain, countdown] = [0, 0];
    host.attach({
        key: (ah) => {
            const key = typist.key(ah);
            in_vain = key === 0 ? in_vain + 1 : 0;
            assert.ok(in_vain < 5000, "the game waits for another key");
            return key;
        },
        sound: (ax, bx) => (countdown = ax & 0xFF ? bx : Math.max(0, countdown - 1)),
        io: () => 0,
    });
}
const enter = (times: number): number[] => Array<number>(times).fill(ENTER);

function live_here(who: NobleId): void {
    g.residence_noble = noble_ptr(who);
    g.residence_noble.port = PORT;
}

test("the fine of a hostile ruler: too much gold and small debts, with the option always four fifths", () => {
    const arrested = (gold: number, account: number): [number, number] => {
        g.gold = gold as typeof g.gold;
        set_bank_balance(account as ReturnType<typeof bank_balance>);
        g.hero.swordplay = g.hero.battle_level = 0;
        g.rand_state = 1 as typeof g.rand_state; // he doesn't escape
        type(...enter(6));
        palace_arrest(HOLLAND);
        return [g.gold, bank_balance()];
    };
    assert.deepEqual(arrested(1004, 500), [201, 100]);
    assert.deepEqual(arrested(600_000_000, -950), [600_000_000 + 378_993_459, 66]);
    assert.equal(fame_ptr(HERO).nation_fame(HOLLAND), 100);
    setOption("arrest_fine", true);
    assert.deepEqual(arrested(1004, 500), [201, 100]);
    assert.deepEqual(arrested(600_000_000, -950), [120_000_000, -190]);
    assert.deepEqual(happened().at(-1), { kind: "arrested", port: PORT, nation: HOLLAND, escaped: false, gold: 480_000_000 });
});

test("a lesson costs 60,000 gold without Charm only with the option", () => {
    const prices = (): number[] => [0, 5, 45, 49, 59, 60, 100].map((charm) => {
        g.hero.charm = charm;
        return lesson_price();
    });
    assert.deepEqual(prices(), [60_000, 7_856, 4_464, 4_464, 60_000, 58_400, 43_800]);
    setOption("lesson_price_wrap", true);
    assert.deepEqual(prices(), [60_000, 60_000, 60_000, 60_000, 60_000, 58_400, 43_800]);
});

test("false rumours are always about the south, with the option also about the north", () => {
    live_here(0);
    g.hero.luck = 0;
    discovery_ptr(0).flags = 0;
    discovery_ptr(0).y = 900; // in the south, in case he does tell the truth once
    const directions = (): Set<string> => {
        const heard = new Set<string>();
        setTextShown(({ text }) => {
            const found = text.match(/@([NS])/);
            if (found) {
                heard.add(found[1]!);
            }
        });
        for (let i = 0; i < 12; i++) {
            type(ENTER, ENTER);
            collector_cmd_rumor();
        }
        return heard;
    };
    assert.deepEqual([...directions()], ["S"]);
    setOption("false_rumor_south", true);
    assert.deepEqual([...directions()].sort(), ["N", "S"]);
});

test("what happens in the palace", () => {
    nation_ptr(HOLLAND).set_aid(0, 5);
    fame_ptr(HERO).title = 3;
    g.date.month = 4;
    type(ENTER, YES, ENTER, ENTER, YES, ENTER);
    palace_cmd_tax_free_permit();
    type(...enter(2));
    palace_cmd_gold_aid();
    port_ptr(PORT).flags = ENGLAND;
    type(ENTER, YES, ENTER);
    palace_cmd_defect();
    assert.deepEqual(happened(), [
        { kind: "taxFreePermit", port: PORT, nation: HOLLAND, item: 40, price: 40_000 },
        { kind: "goldFromRuler", port: PORT, nation: HOLLAND, gold: 5000 },
        { kind: "defected", port: PORT, from: HOLLAND, to: ENGLAND },
    ]);
    assert.equal(g.inventory(INVENTORY_SIZE - 1), 40); // the last free place
});

test("the ruler gives a ship as before when bigger ships must be earned", () => {
    const FULL_RIGGED = 16;
    const given = (): readonly [object[], number] => {
        g.set_mate_roster(0, 77);
        nation_ptr(HOLLAND).set_aid(Aid.ships, 1);
        nation_ptr(HOLLAND).set_aid(Aid.ship_type, FULL_RIGGED);
        for (let i = 0; i < DOCK_SLOTS.count; i++) {
            ship_slot_ptr(SLOT_DOCK_FIRST + i).status = 0;
        }
        g.cur_port_economy = port_economy_ptr(PORT);
        g.cur_port_economy.build_days = ID_NONE;
        const before = ds.readCopy(0, 0xC000);
        type(ENTER, ENTER, ...typed("Nina\r"), YES, ENTER, ENTER);
        palace_cmd_ship_aid();
        const [told, days] = [happened(), g.cur_port_economy.build_days];
        ds.write(0, before);
        events = [];
        return [told, days];
    };
    const as_before = given();
    assert.deepEqual(as_before, [[{ kind: "shipFromRuler", port: PORT, nation: HOLLAND, type: FULL_RIGGED, name: "Nina" }], 0]);
    setOption("earned_ships", true);
    assert.deepEqual(given(), as_before);
});

test("option gift_ship_place: the ruler gives no ship when the last place is that of one that waits elsewhere", () => {
    const next_fleet = u16(g.hero_fleet.p + Fleet.size), SHIP = 0x10;
    g.set_mate_roster(0, 77);
    person_ptr(77).post = Post.navigator;
    nation_ptr(HOLLAND).set_aid(Aid.ships, 1);
    nation_ptr(HOLLAND).set_aid(Aid.ship_type, 16);
    for (let i = 0; i < SLOT_DOCK_FIRST; i++) {
        ship_slot_ptr(i).status = i < 9 ? SHIP : SHIP_BEING_BUILT;
        supply_ptr(i).captain = i < 9 ? HERO : 20 | PORT_DOCK_FLAG;
    }
    for (let i = 0; i < DOCK_SLOTS.count; i++) {
        ship_slot_ptr(SLOT_DOCK_FIRST + i).status = 0;
    }
    g.cur_port_economy = port_economy_ptr(PORT);
    g.cur_port_economy.build_days = ID_NONE;
    const before = ds.readCopy(0, 0xC000), fleet_behind = ds.readCopy(next_fleet, Fleet.size);
    type(ENTER, ENTER, ENTER, ENTER);
    palace_cmd_ship_aid();
    assert.equal(nation_ptr(HOLLAND).aid(Aid.ships), 0);
    assert.notDeepEqual(ds.readCopy(next_fleet, Fleet.size), fleet_behind, "written over the next fleet");
    ds.write(0, before);
    setOption("gift_ship_place", true);
    type(ENTER);
    palace_cmd_ship_aid();
    assert.equal(nation_ptr(HOLLAND).aid(Aid.ships), 1);
    assert.deepEqual(ds.readCopy(next_fleet, Fleet.size), fleet_behind);
});

test("jobs, contracts, discoveries and lessons", () => {
    g.snr_shared.section = 0;
    g.set_snr_shared_flags(2, 0);
    g.set_snr_shared_vars(0, 3);
    snr_open_files();
    const asks = [ENTER, ENTER]; // about the first job: pirates
    type(...asks, RIGHT, ENTER, ...asks, YES, ENTER);
    guild_cmd_job_assignment();
    live_here(0);
    for (let i = 0; i < 100; i++) { // not a table size
        discovery_ptr(i).flags = i === 7 ? 0x60 : 0;
    }
    discovery_ptr(7).value = 60;
    g.residence_noble.contract = 1;
    type(ENTER, YES, ENTER);
    collector_cmd_contract();
    type(...enter(3));
    collector_cmd_discovery();
    Object.assign(g.hero, { leadership: 75, knowledge: 65, courage: 80, skills: 0, charm: 100 });
    live_here(19);
    type(YES, YES, ENTER);
    residence_gunnery_lesson();
    assert.deepEqual(happened(), [
        { kind: "jobTaken", port: PORT, job: 4 },
        { kind: "contractSigned", port: PORT, with: "collector" },
        { kind: "discoverySold", port: PORT, discovery: 7, gold: 4 * 60 * 50, fame: 480 },
        { kind: "skillLearned", port: PORT, skill: 4, price: 43_800 },
    ]);
});

test("a round of Black Jack: the bet, and what it brought", () => {
    type(...typed("50\r"), 0x5000, ENTER, ENTER);
    g.gamble_gfx = 0x9000;
    const { gold } = g;
    gamble_bj_play_hands();
    assert.deepEqual(kinds(), ["gambled"]);
    const round = events[0]!;
    assert.ok(round.kind === "gambled" && round.game === "blackjack" && round.bet === 50);
    assert.equal(g.gold, gold + round.won);
});

test("a screen reader says how many pips a die has, and whether it is held", () => {
    const labels: (string | undefined)[] = [];
    setFocusChanged((focus) => labels.push(focus?.label?.text));
    g.gamble_gfx = 0x9000;
    g.rand_state = 5 as typeof g.rand_state;
    const dice: number[] = [];
    type(RIGHT, ENTER, RIGHT, ENTER, ENTER, ESC, YES);
    gamble_dice_throw(2, 14, 336, dice);
    const pips = labels.filter((label) => label !== undefined && label !== "Yes" && label !== "No");
    assert.match(pips[0]!, /^[1-6]$/);
    assert.match(pips[1]!, /^[1-6]$/);
    assert.equal(pips[2], pips[0]); // back at the first die, after the second one was chosen
    assert.equal(pips[3], `${pips[0]}, held`);
    assert.equal(dice.length, 5);
});

test("the ruler's sentence is his to the end", () => {
    const said: [string, string | undefined][] = [];
    setTextShown(({ text }) => said.push([text.trim(), gfxContext.current?.speaker?.who]));
    type(ENTER);
    palace_report_region_value(0, 12);
    assert.deepEqual(said, [["Our economic power rating in", "ruler"], ["Europe", "ruler"], ["is 12.", "ruler"]]);
});
