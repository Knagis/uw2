// The exact rules that the settings show behind "Details" (decomp repo, docs/port/earned_ships.md, 4): their numbers against the rules, by asking the game itself.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { DiscoveryId, ShipTypeId } from "../src/game/gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { discovery_ptr, fame_ptr, nation_ptr, port_economy_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { OPTION_TEXTS, type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { CONTROLS, port_is_capital, port_refresh_controller, shift_support } from "../src/game/main_exe/port/controller.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { hero_level, level_of_fame, level_of_way, LEVELS, port_level, wanted_goods } from "../src/game/main_exe/port/job_offers.ts";
import { palace_cmd_meet_ruler } from "../src/game/main_exe/port/palace.ts";
import { port_notes } from "../src/game/main_exe/port/port_notes.ts";
import { drawn_captain } from "../src/game/main_exe/port/royal_fleet.ts";
import { royal } from "../src/game/main_exe/port/royal_terms.ts";
import { ruler_ships } from "../src/game/main_exe/port/ruler_ships.ts";
import { refusal } from "../src/game/main_exe/port/ship_steps.ts";
import { ways_from, ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import { DAYS_THERE, ERRAND_HALVES, FAR_PERCENT, PATRON_GOLD, SHIPS, STEPS, SUPPORT_COSTS, TITLES, TRACKS } from "../src/game/shared/rules.ts";
import type { u16, u32, u8 } from "../src/game/x86/int.ts";
import { type Block, DETAILS, type Table } from "../src/shell/details.ts";
import { startGame } from "./game-state.ts";
import { some_seeds } from "./guild_game.ts";
import { before_ruler, OFFER, scene, YES } from "./ruler_game.ts";

afterEach(() => {
    port_notes.forget();
    setOption("dearer_ports", false);
    setOption("royal_missions", false);
});

const of = (id: OptionId): readonly Block[] => DETAILS[id]!;
const tables = (id: OptionId): Table[] => of(id).filter((block): block is Table => typeof block === "object" && "head" in block);
const words = (id: OptionId): string => of(id).filter((block) => !(typeof block === "object" && "head" in block)).flat().join(" ");
const value = (cell: string): number => Number(cell.replaceAll(",", ""));

/** In a port that is no capital, with nothing that counts. */
function begin(): void {
    startGame();
    g.hero_id = 5;
    for (let port = 0; port < PORT_SUPPLY_FIRST; port++) {
        g.cur_port = port;
        if (port_is_capital() === 0) {
            break;
        }
    }
    g.cur_port_economy = port_economy_ptr(g.cur_port);
    has({});
}
function has({ trade = 0, piracy = 0, adventure = 0, title = 0, sea = 0, battle = 0 }): void {
    Object.assign(fame_ptr(g.hero_id), { trade, piracy, adventure, title });
    [g.hero.sea_level, g.hero.battle_level] = [sea as u8, battle as u8];
}
const sells = (name: string): boolean => refusal(SHIPS.findIndex((ship) => ship.name === name) as ShipTypeId) === undefined;

test("only options that the settings show have details, all of them under Balance; every table is as wide as its head", () => {
    const ids = Object.keys(DETAILS) as OptionId[];
    assert.deepEqual(ids.toSorted(), ["dearer_ports", "earned_ships", "guild_jobs", "livelier_seas", "mate_jobs", "navigator_routes", "royal_missions", "ruler_ships"]);
    for (const id of ids) {
        assert.equal(OPTION_TEXTS[id].kind, "balance");
        for (const { head, rows } of tables(id)) {
            assert.ok(rows.length > 0 && rows.every((row) => row.length === head.length && row.every((cell) => cell !== "" && !/NaN|undefined/.test(cell))));
        }
        assert.doesNotMatch(words(id), /undefined|NaN|\d{5}/);
    }
});

test("ships: whoever has what the tables say gets the ship in the game, and with a little less he doesn't", () => {
    begin();
    const [steps, ships, patron] = tables("earned_ships") as [Table, Table, Table];
    assert.deepEqual(ships.head.slice(1, -1).map((track) => track.toLowerCase()), TRACKS);
    let checked = 0;
    for (const [name, ...cells] of ships.rows) {
        const from = cells.slice(0, -1), title = TITLES.indexOf(cells.at(-1)!);
        assert.ok(title > 0);
        for (const less of [0, 1]) {
            has({ title: title - less });
            assert.equal(sells(name!), less === 0, `${name}: title ${title - less}`);
        }
        has({});
        assert.equal(sells(name!), false, `${name} isn't for everybody`);
        for (const [i, cell] of from.entries()) {
            const row = steps.rows.find(([step]) => step === cell);
            if (!row) {
                assert.equal(cell, "–");
                has({ [["trade", "piracy", "adventure"][i]!]: 50_000 });
                assert.equal(sells(name!), false, `${name} never on this track`);
                continue;
            }
            const [fame, level] = [value(row[1]!), value(row[2]!)];
            for (const less of [0, 1]) {
                has({ [["trade", "piracy", "adventure"][i]!]: fame - less });
                assert.equal(sells(name!), less === 0, `${name}: ${TRACKS[i]} fame ${fame - less}`);
                has({ [i === 1 ? "battle" : "sea"]: level - less });
                assert.equal(sells(name!), i === 1 ? less === 0 : level - less >= Math.min(...[from[0]!, from[2]!].filter((one) => one !== "–").map((one) => value(steps.rows.find(([step]) => step === one)![2]!))), `${name}: level`);
                checked += 2;
            }
        }
    }
    assert.ok(checked > 150);
    has({});
    const said = /Everybody can buy the (.*?)\./.exec(words("earned_ships"))![1]!.split(/, | and /);
    assert.deepEqual([...said, ...ships.rows.map(([name]) => name)].toSorted(), SHIPS.map(({ name }) => name).toSorted(), "each ship is there once");
    assert.ok(said.every(sells));

    // the patron's gold from each step to the next: whoever is one step lower gets its warships with it
    assert.deepEqual(patron.rows.map(([step]) => step), ["1 → 2", "2 → 3", "3 → 4", "4 → 5"]);
    assert.deepEqual(patron.rows.map((row) => value(row[1]!)), PATRON_GOLD);
    for (const [i, row] of patron.rows.entries()) {
        const only = SHIPS.find((ship) => ship.war === i + 2 && TRACKS.every((track) => (ship[track] ?? 9) >= i + 2))!;
        has({ piracy: i === 0 ? 0 : value(steps.rows[i - 1]![1]!) });
        port_notes.forget();
        port_notes.puts_gold(g.cur_port, (value(row[1]!) - 1) as u32);
        assert.equal(sells(only.name), false, `${only.name}: a little less gold`);
        port_notes.puts_gold(g.cur_port, 1 as u32);
        assert.equal(sells(only.name), true, `${only.name}: patron`);
    }
});

test("ports: so much gold gives 1 % and the whole port", () => {
    begin();
    setOption("dearer_ports", true);
    const [table] = tables("dearer_ports");
    assert.equal(table !== undefined, SUPPORT_COSTS > 1);
    const own = (g.hero.nation_flags & 7) as 0 | 1 | 2 | 3 | 4 | 5;
    for (const [level, one, all] of table?.rows.map((row) => row.map(value)) ?? []) {
        const wins = (...gold: readonly number[]): number => {
            for (let nation = 0; nation < 6; nation++) {
                g.cur_port_economy.set_support(nation, 0 as u8);
            }
            port_ptr(g.cur_port).flags = (port_ptr(g.cur_port).flags | 7) as u8;
            for (const part of gold) {
                shift_support(part as u16, level as u16);
            }
            port_refresh_controller();
            return g.cur_port_economy.support(own);
        };
        assert.deepEqual([wins(one! - 1), wins(one!)], [0, 1]);
        const parts = Array.from({ length: CONTROLS }, () => one!);
        assert.equal(parts.reduce((sum, part) => sum + part), all);
        assert.deepEqual([wins(...parts), port_ptr(g.cur_port).flags & 7], [CONTROLS, own]);
        assert.notEqual((wins(...parts.slice(1)), port_ptr(g.cur_port).flags & 7), own);
    }
});

test("Guild: the levels by fame, title and Economy, and how far they send the hero", () => {
    begin();
    const [table] = tables("guild_jobs") as [Table];
    assert.equal(table.rows.length, LEVELS);
    assert.match(words("guild_jobs"), / enough of them: 200 on level 2, 250 on level 3, 350 on level 4 and 500 on level 5\. /);
    for (const [cell, fame, title, economy, days] of table.rows) {
        const level = value(cell!), rank = Math.max(TITLES.indexOf(title!), 0);
        const levels = (less: number): number[] => {
            has({ trade: value(fame!) - less });
            const by_fame = hero_level();
            has({ title: rank - less });
            g.cur_port_economy.commerce = (value(economy!) - less) as u16;
            return [by_fame, hero_level(), port_level()];
        };
        assert.deepEqual(levels(0), [level, level, level]);
        if (level > 1) {
            assert.deepEqual(levels(1), [level - 1, level - 1, level - 1]);
        }
        const [, how, number] = /^(up to|over) (\d+)$/.exec(days!)!, cells = Number(number) * 10;
        assert.deepEqual(how === "over" ? [level_of_way((cells + 5) as u16), level] : [level_of_way(cells as u16), level_of_way((cells + 10) as u16)], how === "over" ? [level, LEVELS] : [level, level + 1]);
    }
});

test("the ruler's missions: for each title what he asks for in the game", () => {
    const [table] = tables("royal_missions") as [Table], ANYWHERE = 1000;
    assert.deepEqual(table.rows.map(([title]) => title), ["none", ...TITLES.slice(1, -1)]);
    assert.match(words("royal_missions"), / but at least 200 to 500, by your title\./);
    setOption("royal_missions", true);
    for (const [title, [, days, cost, ports, discoveries]] of table.rows.entries()) {
        /** What he asks for with such a mission and these random numbers. */
        const asks = (kind: number, seed: number): void => {
            before_ruler(kind, OFFER);
            g.cur_port_economy = port_economy_ptr(g.cur_port);
            fame_ptr(g.hero_id).title = title as u8;
            g.set_snr_shared_vars(23 as u16, Math.floor(Math.min(title, 6) / 3) as u16);
            g.set_snr_shared_vars(31 as u16, seed as u16);
            for (let id = 0; id < 98; id++) {
                discovery_ptr(id as DiscoveryId).flags = 0 as u8;
            }
            scene([YES], palace_cmd_meet_ruler);
        };
        asks(Job.allied_ports, 1);
        assert.equal(job.ports_asked, Number(ports));
        asks(Job.discoveries, 1);
        assert.deepEqual([royal.mission === undefined, discoveries], royal.mission ? [false, "by name"] : [true, `${job.amount} points`]);
        const farthest = days === "any" ? ANYWHERE : Number(days), most = value(cost!);
        let far = 0;
        for (const seed of some_seeds(30)) {
            asks(Job.royal_trade, seed);
            const { mission } = royal;
            assert.ok(mission?.kind === Job.royal_trade);
            const { way } = wanted_goods(ways_to_ports()).find(({ goods }) => goods === mission.about)!.seller;
            assert.ok(way <= farthest * 10 && (job.amount === 30 || job.amount * mission.price <= most), `${title}: ${way} ${job.amount} ${mission.price}`);
            far = Math.max(far, way);
        }
        assert.ok(far > 50, `${title}`);
        const whole = days === "any" ? ANYWHERE : Math.floor(farthest * ERRAND_HALVES / 2);
        for (const seed of some_seeds(12)) {
            asks(Job.royal_letter, seed);
            const { town, about } = royal.errand!, abroad = nation_ptr(about).capital_port, home = ways_from(g.cur_port), way = home[town!]!;
            assert.ok(way < farthest * 10 + 5 && way + ways_from(abroad)[town!]! + home[abroad]! < whole * 10 + 10, `${title}: ${way}`);
        }
    }
    setOption("royal_missions", false);
});

test("the ruler's captains: the higher the piracy fame, the farther away they can be", () => {
    const far = FAR_PERCENT.flatMap((percent, i) => (percent > 0 ? [[STEPS[i]!.fame, percent, DAYS_THERE[i - 2]!]] : []));
    assert.equal(far.length, 3);
    const PIETRO = 4; // the nearest captains are always near his home, others far away
    before_ruler(Job.fleet, OFFER, PIETRO);
    const ways = ways_to_ports();
    for (const [i, [fame, percent, days]] of far.entries()) {
        const { piracy } = Object.assign(fame_ptr(g.hero_id), { piracy: fame as u16 });
        assert.equal(level_of_fame(piracy), i + 3);
        const drawn = Array.from({ length: 100 }, (_, one) => {
            const numbers = [one, 0];
            return ways[drawn_captain(() => numbers.shift() as u16)!.port]!;
        });
        assert.equal(drawn.filter((way) => way >= days! * 10 + 5).length, percent, `${fame}`);
        assert.deepEqual([level_of_way(days! * 10 as u16), level_of_way(days! * 10 + 10 as u16)], [i + 1, i + 2]);
    }
});

test("the ruler's ships: for each title what he gives in the game", () => {
    begin();
    setOption("ruler_ships", true);
    const [{ head, rows }] = tables("ruler_ships") as [Table];
    assert.deepEqual(head, ["Title", "Tier", "Trade fame", "Piracy fame", "Adventure fame"]);
    assert.deepEqual(rows.flatMap(([titles]) => titles!.split(", ")), TITLES.slice(2));
    for (const [titles, tier, ...models] of rows) {
        for (const title of titles!.split(", ").map((name) => TITLES.indexOf(name))) {
            const gets = [{ trade: 1 }, { piracy: 1 }, { adventure: 1 }].map((fame) => {
                has({ ...fame, title });
                ruler_ships.forget();
                const { type, tier: of } = ruler_ships.next!;
                assert.equal(String(of), tier);
                return SHIPS[type]!.name;
            });
            assert.deepEqual(gets, models, TITLES[title]);
        }
    }
    setOption("ruler_ships", false);
    ruler_ships.forget();
});
