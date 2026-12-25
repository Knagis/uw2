// The bookkeeper's advice for two ports (options `bookkeeper_two_ports` and `market_purse`; decomp repo, docs/port/market_purse.md), and the ways by sea on which it depends.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, test } from "node:test";
import { gunzipSync } from "node:zlib";
import { Keys } from "../scripts/bot/device.ts";
import { play, type Script } from "../scripts/bot/game.ts";
import { Hands } from "../scripts/bot/hands.ts";
import { handle_interrupts } from "../scripts/bot/interrupts.ts";
import { START } from "../scripts/bot/make_start.ts";
import { g } from "../src/game/gen/globals.ts";
import type { GoodsId, PersonId, PortId } from "../src/game/gen/ids.ts";
import { ID_NONE, PORT_SUPPLY_FIRST, PORTS } from "../src/game/gen/limits.ts";
import { ds } from "../src/game/machine/mem.ts";
import { setTextShown, textShown } from "../src/game/machine/text_trace.ts";
import { Post } from "../src/game/main_exe/core/crew.ts";
import { person_ptr, port_economy_ptr, port_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { best_ports_for, VISITED } from "../src/game/main_exe/port/port_advice.ts";
import { market_month } from "../src/game/main_exe/port/market_month.ts";
import { ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import type { s32, u16, u8 } from "../src/game/x86/int.ts";

const text_at = (address: number): string => {
    let text = "";
    for (let at = address; ds.rd8(at) !== 0; at++) {
        text += String.fromCharCode(ds.rd8(at));
    }
    return text;
};
const port_name = (port: PortId): string => text_at(port_ptr(port).name);
const port_called = (name: string): PortId => {
    const port = Array.from({ length: PORT_SUPPLY_FIRST }, (_, id) => id).find((id) => port_name(id) === name);
    assert.ok(port !== undefined, name);
    return port;
};
const Goods = { pepper: 2, nutmeg: 3, tobacco: 6, sugar: 10, rock_salt: 16, silk: 17, ivory: 28, gold: 31 } as const satisfies Record<string, GoodsId>;

afterEach(() => {
    setOption("market_purse", false);
    setOption("bookkeeper_two_ports", false);
});

/** Plays from the bot's saved game, in the street of Istanbul. */
function game(options: readonly OptionId[], script: (h: Hands) => Script): void {
    for (const id of options) {
        setOption(id, true);
    }
    const h = new Hands(handle_interrupts);
    let is_done = false;
    play(new Uint8Array(readFileSync(START)), (function* (): Script {
        yield* h.load();
        yield* script(h);
        is_done = true;
    })());
    assert.ok(is_done);
}
/** The hero has been in these ports only, or in all. */
function has_visited(names?: readonly string[]): void {
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        const record = port_ptr(port), is_known = !names || names.includes(port_name(port));
        record.flags = (record.flags & ~VISITED | (is_known ? VISITED : 0)) as u8;
    }
}

// ------------------------------------------------------------ the ways
test("the ways by sea are as long as on the exact map, around Africa and South America, too", () => {
    const CELL = 3, EXACT = resolve(import.meta.dirname, "../scripts/bot/start/ways.json.gz");
    const ways = JSON.parse(gunzipSync(readFileSync(EXACT)).toString("utf8")) as ([steps: number, ...unknown[]] | null)[];
    game([], function* () {
        let [worst, sum] = [0, 0];
        for (let from: PortId = 0; from < PORT_SUPPLY_FIRST; from++) {
            g.cur_port = from as typeof g.cur_port;
            for (const [to, cells] of ways_to_ports().entries()) {
                const exact = from === to ? 0 : ways[Math.min(from, to) * PORTS.count + Math.max(from, to)]![0], off = Math.abs(cells * CELL - exact);
                sum += off;
                worst = Math.max(worst, off);
            }
        }
        assert.ok(worst <= 50, `${worst} steps off: two days`);
        assert.ok(sum / PORT_SUPPLY_FIRST ** 2 < 10, `${sum / PORT_SUPPLY_FIRST ** 2} on average`);
    });
});

test("at sea the way begins at the fleet, also across the edge of the map", () => {
    game([], function* () {
        const lisbon = port_ptr(port_called("Lisbon"));
        g.cur_port = ID_NONE as typeof g.cur_port;
        [g.hero_fleet.x, g.hero_fleet.y] = [(lisbon.x - 60) as u16, lisbon.y];
        assert.ok(Math.abs(ways_to_ports()[port_called("Lisbon")]! - 20) <= 2);
        // west and east of the place where the map begins, in the Pacific or wherever it is sea there
        const [row, last] = [600, 2159];
        [g.hero_fleet.x, g.hero_fleet.y] = [0 as u16, row as u16];
        const west = ways_to_ports();
        assert.ok(west.every((way) => way < 1000), "it is sea there");
        g.hero_fleet.x = last as u16;
        assert.ok(ways_to_ports().every((way, port) => Math.abs(way - west[port]!) <= 1));
    });
});

// ------------------------------------------------------------ the ports
const CELLS_A_DAY = 8;
/** In the west and north of Europe, or in the Mediterranean: from Asia around Africa. */
const EUROPE = ["Lisbon", "Seville", "Nantes", "Dublin", "Bristol", "Amsterdam", "Antwerp", "Bordeaux", "London"];

test("the cases by which the constant was chosen: far away only for goods that are worth it", () => {
    for (const options of [["bookkeeper_two_ports"], ["market_purse"]] as const) {
        game(options, function* () {
            has_visited();
            for (const amount of [100, 900]) {
                /** Both ports for a hero in this port are so many days away at most; undefined: in Europe. */
                const goes = (from: string, goods: GoodsId, days?: number): void => {
                    g.cur_port = port_called(from) as typeof g.cur_port;
                    const ways = ways_to_ports(), best = best_ports_for(goods, amount as s32);
                    assert.equal(best.length, 2);
                    for (const { port } of best) {
                        const name = port_name(port), away = ways[port]! / CELLS_A_DAY;
                        assert.ok(days === undefined ? EUROPE.includes(name) : away <= days, `goods ${goods} from ${from} to ${name}, ${away} days, with ${options[0]}`);
                    }
                };
                goes("Macao", Goods.silk);
                goes("Calicut", Goods.pepper);
                goes("Banda", Goods.nutmeg);
                goes("Macao", Goods.gold, 10);
                goes("Istanbul", Goods.tobacco, 10);
                goes("Barcelona", Goods.rock_salt, 2);
            }
        });
    }
});

test("he counts only what the purses still pay for", () => {
    game(["market_purse"], function* () {
        has_visited(["Istanbul", "Athens"]);
        const [istanbul, athens] = [port_called("Istanbul"), port_called("Athens")], GEM = 5 as u16;
        const pays = (port: PortId, gold: number): void => market_month.pays(port_economy_ptr(port), GEM, gold as s32);
        const full = (port: PortId): number => 200 * port_economy_ptr(port).commerce;
        g.cur_port = istanbul as typeof g.cur_port;
        const [here, there] = best_ports_for(Goods.ivory, 900 as s32);
        assert.deepEqual([here!.port, there!.port], [istanbul, athens]);
        assert.ok(here!.amount < 900 && here!.amount > there!.amount);
        pays(istanbul, full(istanbul) - 1000);
        assert.deepEqual(best_ports_for(Goods.ivory, 900 as s32).map(({ port }) => port), [athens, istanbul]);
        pays(istanbul, 1000);
        assert.deepEqual(best_ports_for(Goods.ivory, 900 as s32).map(({ port }) => port), [athens]);
        pays(athens, full(athens));
        assert.deepEqual(best_ports_for(Goods.ivory, 900 as s32), []);
    });
});

test("a purse is full again if he arrives only after the month's end", () => {
    game(["market_purse"], function* () {
        has_visited(["Athens", "Lisbon"]);
        g.cur_port = port_called("Istanbul") as typeof g.cur_port;
        const GEM = 5 as u16, lisbon = port_called("Lisbon"), days = Math.trunc(ways_to_ports()[lisbon]! / CELLS_A_DAY), all = 900 as s32;
        const ports = (): readonly PortId[] => best_ports_for(Goods.ivory, all).map(({ port }) => port).toSorted((a, b) => a - b);
        const athens = port_called("Athens");
        for (const port of [athens, lisbon]) {
            market_month.pays(port_economy_ptr(port), GEM, (200 * port_economy_ptr(port).commerce) as s32);
        }
        g.date.month = 4 as u8; // May: 31 days, the last one is 30
        assert.ok(days >= 5);
        g.date.day = (30 - days) as u8;
        assert.deepEqual(ports(), []);
        g.date.day = (31 - days) as u8;
        assert.deepEqual(ports(), [lisbon]);
        assert.ok(best_ports_for(Goods.ivory, all)[0]!.amount > 0);
        g.date.day = 30 as u8;
        assert.deepEqual(ports(), [lisbon, athens].toSorted((a, b) => a - b));
        g.date.month = 5 as u8; // June has 30
        g.date.day = (30 - days) as u8;
        assert.deepEqual(ports(), [lisbon]);
    });
});

// ------------------------------------------------------------ the words
const FLEET_LOG_OF_GOODS = 5, ACCOUNTING = 2;

/** How low on the screen the last advice went: where its lowest text began. */
let lowest = 0;

/** Asks for the first goods in the Log of Goods and returns what is said. */
function* asks(h: Hands): Script<string> {
    yield* h.answer({ key: Keys.f1 });
    let said: string[] = [];
    const before = textShown;
    setTextShown((shown) => {
        said.push(shown.text);
        lowest = Math.max(lowest, shown.text.startsWith("But") ? g.text_y : 0);
        before?.(shown);
    });
    yield* h.answer({ item: FLEET_LOG_OF_GOODS });
    [said, lowest] = [[], 0];
    yield* h.answer({ item: 0 });
    const all = said.join(" ").replace(/\s+/g, " ").replace(/ Fleet Info .*/, "").trim(); // the menu comes back
    setTextShown(before);
    yield* h.until(({ kind }) => kind === "street");
    return all;
}
/** 900 Ivory on the first ship. `who` has the skill: the hero, or a mate who is the bookkeeper, or a bookkeeper without it, or nobody. */
function prepare(who: "hero" | "bookkeeper" | "bad bookkeeper" | "nobody"): void {
    for (let place = 0; place < 5; place++) {
        supply_ptr(0).set_cargo_goods(place, place === 0 ? Goods.ivory : ID_NONE as GoodsId);
        supply_ptr(0).set_cargo_qty(place, place === 0 ? 900 : 0);
    }
    const hero = person_ptr(g.hero_id), mate = person_ptr(g.mate_roster(0) as PersonId);
    hero.skills = (who === "hero" ? hero.skills | ACCOUNTING : hero.skills & ~ACCOUNTING) as typeof hero.skills;
    mate.post = (who === "bookkeeper" || who === "bad bookkeeper" ? Post.bookkeeper : 0) as typeof mate.post;
    mate.skills = (who === "bookkeeper" ? mate.skills | ACCOUNTING : mate.skills & ~ACCOUNTING) as typeof mate.skills;
}
/** What `who` says when the hero has been in these ports. */
function advice(options: readonly OptionId[], who: Parameters<typeof prepare>[0], ports: readonly string[], more?: () => void): string {
    let said = "";
    game(options, function* (h) {
        prepare(who);
        has_visited(ports);
        more?.();
        said = yield* asks(h);
    });
    return said;
}
const THREE = ["Istanbul", "Athens", "Lisbon"];

test("the hero names two ports, or his bookkeeper; the others talk as before", () => {
    const on = ["bookkeeper_two_ports"] as const;
    assert.match(advice(on, "hero", THREE), /I remember Istanbul will give you a good price for Ivory, and so will Athens\.$/);
    assert.match(advice(on, "bookkeeper", THREE), /As far as I remember, Istanbul will pay you plenty for Ivory, and so will Athens\.$/);
    assert.match(advice(on, "bad bookkeeper", THREE), /Good place to sell Ivory\.\.\. Well, you know I'm not good at numbers\.$/);
    assert.match(advice(on, "nobody", THREE), /Where should I sell Ivory\.\.\.\? I wish I had a reliable bookkeeper\.$/);
});

test("with one port that he knows it is the original's sentence", () => {
    assert.match(advice(["bookkeeper_two_ports"], "hero", ["Athens"]), /I remember Athens will give you a good price for Ivory\.$/);
});

test("he says so when the best port can't pay for all, or none has any gold left", () => {
    const poor = (): void => {
        port_economy_ptr(port_called("Athens")).commerce = 100 as u16;
    };
    assert.match(advice(["market_purse"], "bookkeeper", ["Athens"], poor), /As far as I remember, Athens will pay you plenty for Ivory\. But Athens only has gold for \d+ lots\.$/);
    assert.match(advice(["market_purse", "bookkeeper_two_ports"], "hero", THREE), /and so will \w+\. But \w+ only has gold for \d+ lots\.$/);
    assert.match(advice(["market_purse"], "hero", ["Athens"], () => {
        port_economy_ptr(port_called("Athens")).commerce = 0 as u16;
    }), /I don't know any port that would pay for Ivory now\.$/);
});

test("with long names the second sentence comes in a window of its own, with short ones below the first", () => {
    const FIRST_LINE = 208, options = ["market_purse", "bookkeeper_two_ports"] as const;
    const poor = (): void => {
        for (const name of ["Santo Domingo", "Rio de Janeiro", "Goa", "Athens"]) {
            port_economy_ptr(port_called(name)).commerce = 100 as u16;
        }
    };
    assert.match(advice(options, "bookkeeper", ["Santo Domingo", "Rio de Janeiro"], poor), /But [\w ]+ only has gold for \d+ lots\.$/);
    const long = lowest;
    assert.match(advice(options, "hero", ["Goa", "Athens"], poor), /But [\w ]+ only has gold for \d+ lots\.$/);
    assert.ok(long < lowest, `${long}, ${lowest}`);
    assert.ok(long >= FIRST_LINE && lowest <= FIRST_LINE + 5 * 18, `${long}, ${lowest}`);
});

test("with both options off it is the port with the highest price of all, as in the original", () => {
    assert.match(advice([], "hero", THREE), /I remember (Istanbul|Athens|Lisbon) will give you a good price for Ivory\.$/);
});
