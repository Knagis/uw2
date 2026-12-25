// Option `royal_missions` (decomp repo, docs/port/royal_missions.md): which missions a ruler has, what a refusal costs, and those of the port's own: goods, allied ports, discoveries.
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import type { DiscoveryId, GoodsId, NationId, PortId, ShipSlotId } from "../src/game/gen/ids.ts";
import { DISCOVERIES, FLEET_SHIPS, PORT_SUPPLY_FIRST, SHIP_TEMPLATE_FIRST } from "../src/game/gen/limits.ts";
import { setTextShown } from "../src/game/machine/text_trace.ts";
import { discovery_ptr, fame_ptr, nation_ptr, port_economy_ptr, port_ptr, ship_slot_ptr, supply_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { drawn_mission } from "../src/game/main_exe/port/adventure_missions.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { type Wanted, wanted_goods } from "../src/game/main_exe/port/job_offers.ts";
import { palace_cmd_meet_ruler } from "../src/game/main_exe/port/palace.ts";
import { ARCTIC } from "../src/game/main_exe/port/royal_discovery.ts";
import { goods_for_ruler, room_for_goods } from "../src/game/main_exe/port/royal_goods.ts";
import { ports_of_nation } from "../src/game/main_exe/port/royal_missions.ts";
import { ruler_has_told_all } from "../src/game/main_exe/port/royal_talks.ts";
import { type GoodsWanted, royal } from "../src/game/main_exe/port/royal_terms.ts";
import { ways_to_ports } from "../src/game/main_exe/world/sea_distance.ts";
import { SHIPS } from "../src/game/shared/rules.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { text_at } from "./bot_game.ts";
import { some_seeds } from "./guild_game.ts";
import { before_ruler, fame, GOES_ON, has_fame, has_mission, MISSIONS, NO, OFFER, scene, YES } from "./ruler_game.ts";

const FAME = [4500, 3000, 20_000] as const, HALF = [2250, 1500, 20_000] as const;
const FOUND = 0x20, REPORTED = 0x10, MISSING = 0x80; // discovery_t.flags

afterEach(() => {
    setOption("royal_missions", false);
    setTextShown(undefined);
});

/** The hero stands before his ruler with the option on: with this title, FAME, and a fleet that can carry goods. */
function before(kind: number, part: number, title = 0, seed = 1): void {
    setOption("royal_missions", true);
    before_ruler(kind, part);
    royal.forget();
    has_fame(FAME);
    fame_ptr(g.hero_id).title = title as u8;
    g.set_snr_shared_vars(23 as u16, Math.floor(Math.min(title, 6) / 3) as u16); // as the script does it when he enters the Palace
    g.set_snr_shared_vars(31 as u16, seed as u16);
    has_ships("Nao", 3);
    g.cur_port_economy = port_economy_ptr(g.cur_port);
}
function has_ships(name: string, count: number): void {
    const type = SHIPS.findIndex((ship) => ship.name === name);
    assert.ok(type >= 0);
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const slot = ship_slot_ptr(i as ShipSlotId), supply = supply_ptr(i as ShipSlotId);
        slot.status = (i < count ? 0x10 : 0) as u8;
        slot.ship = SHIP_TEMPLATE_FIRST + type as u8;
        for (let place = 0; place < 5; place++) {
            supply.set_cargo_goods(place as u16, 0xFF as GoodsId);
            supply.set_cargo_qty(place as u16, 0 as u16);
        }
    }
}
/** So many of the goods that the ruler wants are on board. */
function has_goods(amount: number): void {
    supply_ptr(0).set_cargo_goods(0, job.subject as GoodsId);
    supply_ptr(0).set_cargo_qty(0, amount as u16);
}
const meets = (answers: readonly boolean[]): ReturnType<typeof scene> => scene(answers, palace_cmd_meet_ruler);
const words = ({ questions, last_words }: ReturnType<typeof scene>): string => [...questions.map((question) => question.words), last_words].join(" | ");
const title = (): number => fame_ptr(g.hero_id).title;

// ------------------------------------------------------------ which kind
/** How often each kind is drawn, in percent. */
function chances(title_now: number, greatest: number, trade_piracy_adventure: readonly number[]): Record<number, number> {
    has_fame(trade_piracy_adventure);
    fame_ptr(g.hero_id).title = title_now as u8;
    g.set_snr_shared_vars(9 as u16, greatest as u16);
    g.set_snr_shared_vars(29 as u16, title_now as u16);
    const count: Record<number, number> = {}, seeds = some_seeds(8000);
    for (const seed of seeds) {
        g.set_snr_shared_vars(31 as u16, seed);
        const kind = drawn_mission(Job.fleet as u16);
        count[kind] = (count[kind] ?? 0) + 100 / seeds.length;
    }
    return count;
}
function are_about(actual: Record<number, number>, expected: Record<number, number>): void {
    assert.deepEqual(Object.keys(actual), Object.keys(expected), JSON.stringify(actual));
    for (const [kind, percent] of Object.entries(expected)) {
        assert.ok(Math.abs(actual[Number(kind)]! - percent) < 2, `${kind}: ${actual[Number(kind)]} for ${percent}`);
    }
}
const { royal_trade: GOODS, royal_letter: LETTER, treaty: TREATY, allied_ports: PORTS, discoveries: DISCOVER, treasure: TREASURE, fleet: FLEET } = Job;

test("the kind goes by the greatest fame, one time in five by another one that is at least a quarter of what the title needs; a letter and a treaty have 10 % each", () => {
    before(GOODS, OFFER);
    const [TRADE, PIRACY, ADVENTURE] = [0, 1, 2];
    are_about(chances(0, TRADE!, [500, 0, 0]), { [GOODS]: 50, [PORTS]: 50 });
    are_about(chances(0, PIRACY!, [0, 500, 124]), { [FLEET]: 100 });
    are_about(chances(0, PIRACY!, [0, 500, 125]), { [DISCOVER]: 20, [FLEET]: 80 });
    are_about(chances(0, ADVENTURE!, [0, 0, 500]), { [DISCOVER]: 100 });
    are_about(chances(1, ADVENTURE!, [0, 0, 2000]), { [LETTER]: 10, [TREATY]: 10, [DISCOVER]: 80 });
    are_about(chances(2, ADVENTURE!, [0, 0, 4500]), { [LETTER]: 10, [TREATY]: 10, [DISCOVER]: 40, [TREASURE]: 40 });
    are_about(chances(4, TRADE!, [12_500, 3124, 0]), { [GOODS]: 40, [LETTER]: 10, [TREATY]: 10, [PORTS]: 40 });
    are_about(chances(4, TRADE!, [12_500, 3125, 3125]), { [GOODS]: 32, [LETTER]: 10, [TREATY]: 10, [PORTS]: 32, [DISCOVER]: 4, [TREASURE]: 4, [FLEET]: 8 });
    are_about(chances(8, PIRACY!, [10_125, 50_000, 10_124]), { [GOODS]: 8, [LETTER]: 10, [TREATY]: 10, [PORTS]: 8, [FLEET]: 64 });
    setOption("royal_missions", false);
    assert.equal(drawn_mission(Job.allied_ports as u16), Job.allied_ports);
});

test("at the offer: a treasure in place of discoveries when none is left and the other way round, and goods when there is no port left to win", () => {
    const all_found = (): void => {
        for (let id = 0; id < DISCOVERIES.count; id++) {
            discovery_ptr(id as DiscoveryId).flags = (FOUND | REPORTED) as u8;
        }
    };
    for (const [title_now, left, neither] of [[0, 50, LETTER], [3, 100, TREATY], [4, 1, TREATY], [8, 1, TREATY]] as const) {
        for (const [kind, has_treasure, points, expected] of [
            [DISCOVER, true, left - 1, TREASURE], [DISCOVER, false, left - 1, neither], [DISCOVER, true, left, DISCOVER], [TREASURE, false, left, DISCOVER], [TREASURE, false, left - 1, neither], [TREASURE, true, left, TREASURE],
        ] as const) {
            before(kind, OFFER, title_now);
            all_found();
            discovery_ptr(50).flags = (has_treasure ? MISSING : MISSING | FOUND) as u8;
            if (points > 0) {
                discovery_ptr(7).flags = 0 as u8;
                discovery_ptr(7).value = points as u8;
            }
            meets([YES]);
            assert.deepEqual([job.chapter, job.kind], [expected, expected], `${title_now} ${kind} ${has_treasure} ${points}`);
        }
    }
    for (const left of [1, 0]) {
        before(PORTS, OFFER, 2);
        const own = g.hero.nation_flags & 7, capitals = [0, 1, 2, 3, 4, 5].map((nation) => nation_ptr(nation as NationId).capital_port);
        const others = Array.from({ length: PORT_SUPPLY_FIRST }, (_, id) => id).filter((id) => !capitals.includes(id as PortId));
        for (const port of others.slice(left)) { // nobody can win a capital
            port_ptr(port as PortId).flags = (port_ptr(port as PortId).flags & ~7 | own) as u8;
        }
        port_ptr(others[0] as PortId).flags = (port_ptr(others[0] as PortId).flags & ~7 | (left === 1 ? 7 : own)) as u8;
        assert.match(words(meets([YES])), left === 1 ? /alliances with 1 ports/ : /Please bring me/);
        assert.equal(job.chapter, left === 1 ? PORTS : GOODS);
    }
});

// ------------------------------------------------------------ a refusal
const OVERLOOKED = /You refuse\? Very well, I will overlook it this once/, ANGRY = /You refuse to do my bidding\?!/;
test("the first refusal in a calendar year costs nothing, for each kind; the next one costs half of the trade and piracy fame, after a warning", () => {
    for (const title_now of [1, 5]) {
        for (const kind of MISSIONS) {
            before(kind, OFFER, title_now);
            discovery_ptr(3).flags = 0 as u8; // one is left
            discovery_ptr(3).value = 200 as u8;
            const { questions, last_words } = meets([NO]);
            assert.match(last_words, OVERLOOKED, `${kind}`);
            assert.doesNotMatch(last_words, ANGRY);
            assert.deepEqual([fame(), has_mission(), questions.length], [[...FAME], false, 1]);
            assert.deepEqual(royal.overlooked, { year: g.date.year, month: g.date.month });

            const again = (answers: boolean[]): ReturnType<typeof scene> => {
                g.snr_shared.section = kind as u8;
                g.snr_shared.subsection = OFFER as u8;
                return meets(answers);
            };
            const kept = again([NO, NO, YES]);
            assert.match(kept.questions[1]!.words, /Commodore, if you refuse, you will lose half of your fame: trade 4500 to 2250, piracy 3000 to 1500\. Do you accept that\?/);
            assert.deepEqual([fame(), g.snr_shared.section, g.snr_shared.subsection], [[...FAME], kind, GOES_ON]);
            assert.match(again([NO, YES]).last_words, ANGRY);
            assert.deepEqual([fame(), has_mission()], [[...HALF], false]);
            has_fame(FAME);
            g.date.year = g.date.year + 1 as u8;
            assert.match(again([NO]).last_words, OVERLOOKED);
            assert.deepEqual([fame(), has_mission()], [[...FAME], false]);
        }
    }
});

test("giving up is never free: half of the trade and piracy fame, after a warning", () => {
    for (const kind of MISSIONS) {
        for (const title_now of [1, 5]) {
            before(kind, GOES_ON, title_now);
            discovery_ptr(3).flags = 0 as u8; // one is left
            assert.equal(words(meets([YES, NO])).includes("overlook"), false);
            assert.deepEqual([fame(), has_mission()], [[...FAME], true], `${kind}`);
            const { questions, last_words } = meets([YES, YES]);
            assert.match(questions[1]!.words, /Commodore, if you give up, you will lose half of your fame/);
            assert.match(last_words, /I no longer wish to see your face/);
            assert.deepEqual([fame(), has_mission(), royal.overlooked], [[...HALF], false, undefined]);
        }
    }
});

// ------------------------------------------------------------ goods
test("goods: the offer names them, how many, and a part of the world where they are; each part that he brings is paid at once", () => {
    before(GOODS, OFFER, 4);
    const offer = meets([YES]), { mission } = royal;
    assert.ok(mission?.kind === GOODS);
    const wanted = job.amount, name = text_at(g.goods_names(mission.about));
    assert.match(words(offer), new RegExp(`Hello there.*Please bring me ${wanted} lots of ${name}\\. You will find some in [A-Z].*\\. Bring it all at once or in parts, as you like\\. I pay half of what it costs there\\. What do you say\\?`));
    assert.deepEqual([job.chapter, g.snr_shared.subsection, job.subject], [GOODS, GOES_ON, mission.about]);
    assert.match(offer.last_words, /complete this task, I will/);

    g.gold = 1000 as typeof g.gold;
    assert.match(meets([NO]).questions[0]!.words, new RegExp(`You haven't got ${wanted} lots of ${name} yet`));
    has_goods(100);
    const half = Math.floor(100 * mission.price / 2), part = meets([]);
    assert.match(part.last_words, new RegExp(`Good work! But you still need to get ${wanted - 100} more.*Here is my half of what they cost: ${half} gold\\.`));
    assert.deepEqual([g.gold, job.amount, title(), supply_ptr(0).cargo_qty(0)], [1000 + half, wanted - 100, 4, 0]);
    has_goods(wanted);
    const last = Math.floor((wanted - 100) * mission.price / 2), all = meets([]);
    assert.match(all.last_words, new RegExp(`Oh, nice work!.*Here is my half of what they cost: ${last} gold\\..*From this day forth`));
    assert.deepEqual([g.gold, title(), has_mission(), supply_ptr(0).cargo_qty(0), royal.mission], [1000 + half + last, 5, false, 100, undefined]);
    assert.deepEqual(fame(), [...FAME]);
});

test("goods: 80 to 100 % of what the fleet can carry beside food for ten days, or one ship more; never more than ten ships can; at least so many by the title; within the costs of the level", () => {
    const LEAST = [200, 200, 250, 250, 350, 350, 500, 500, 500], COSTS = [50_000, 50_000, 100_000, 100_000, 200_000, 200_000, 300_000, 300_000, 300_000];
    for (const [ship, count] of [["Caravela Latina", 1], ["Nao", 3], ["Brigantine", 10], ["Galleon", 10], ["Balsa", 1]] as const) {
        let more = 0, offers = 0, least = 0;
        for (const title_now of [0, 2, 4, 8]) {
            for (const seed of some_seeds(20)) {
                before(GOODS, OFFER, title_now, seed);
                has_ships(ship, count);
                const { ships, room } = room_for_goods();
                assert.equal(ships, count);
                meets([YES]);
                const { mission } = royal, { amount } = job, enough = LEAST[title_now]!;
                assert.ok(mission?.kind === GOODS);
                assert.ok(amount % 10 === 0 && amount * mission.price <= COSTS[title_now]!, `${amount} for ${mission.price}`);
                assert.ok(amount >= enough || (amount + 10) * mission.price > COSTS[title_now]!, `${amount} for ${mission.price}: only fewer because of the costs`);
                assert.ok(amount <= Math.max(enough, room * (count + (count < FLEET_SHIPS ? 1 : 0)) / count));
                least += amount === enough ? 1 : 0;
                more += amount > room ? 1 : 0;
                offers++;
            }
        }
        assert.ok(ship === "Balsa" || ship === "Caravela Latina" ? least > offers * 0.7 : least < offers / 3, `${ship}: ${least} of ${offers} times the least`);
        if (ship === "Nao") {
            assert.ok(more > offers / 25 && more < offers / 3, `${more} of ${offers}`);
        }
    }
});

test("the room: 10 days of water and food for the smallest crew are off; of a port's specialty no more than three ships carry", () => {
    for (const [ship, count, room] of [["Caravela Latina", 1, 60], ["Nao", 3, 870], ["Brigantine", 10, 900], ["Galleon", 10, 4600]] as const) {
        before(GOODS, OFFER);
        has_ships(ship, count);
        assert.deepEqual(room_for_goods(), { ships: count, room });
    }
    const all = wanted_goods(ways_to_ports()), found = (name: string): Wanted => all.find(({ goods }) => text_at(g.goods_names(goods)) === name)!;
    assert.deepEqual(["Ivory", "Pearl"].map((name) => port_economy_ptr(found(name).seller.port).specialty === found(name).goods), [true, false]);
    const amount = (name: string, percent: number): number => goods_for_ruler(found(name), 5, percent as u16).amount;
    assert.deepEqual([amount("Ivory", 100), amount("Pearl", 100), amount("Pearl", 80)], [1380, 4600, 3680]);
});

test("goods: the same offer until the script draws another mission; after a NO never the same goods", () => {
    before(GOODS, OFFER, 4, 77);
    meets([YES]);
    const first = [royal.mission, job.amount];
    before(GOODS, OFFER, 4, 77);
    meets([YES]);
    assert.deepEqual([royal.mission, job.amount], first);
    before(GOODS, OFFER, 4, 77);
    meets([NO]);
    g.snr_shared.section = GOODS;
    g.snr_shared.subsection = OFFER as u8;
    meets([YES]);
    assert.notEqual(royal.mission!.about, (first[0] as GoodsWanted).about);
});

// ------------------------------------------------------------ allied ports
test("2, 3 or 5 more allied ports, and the script goes on with them", () => {
    for (const [title_now, asked] of [[0, 2], [2, 2], [3, 3], [5, 3], [6, 5], [8, 5]] as const) {
        before(PORTS, OFFER, title_now);
        const { own } = ports_of_nation();
        assert.match(words(meets([YES])), new RegExp(`alliances with ${asked} ports`));
        assert.deepEqual([job.ports_asked, job.amount, g.snr_shared.subsection], [asked, own + asked, GOES_ON]);
        const nation = g.hero.nation_flags & 7, others = Array.from({ length: PORT_SUPPLY_FIRST }, (_, id) => port_ptr(id as PortId)).filter((port) => (port.flags & 7) !== nation);
        for (const [i, port] of others.slice(0, asked).entries()) {
            meets([NO]);
            assert.equal(title(), title_now, `${i}`);
            port.flags = (port.flags & ~7 | nation) as u8;
        }
        meets([]);
        assert.deepEqual([title(), has_mission(), fame()], [title_now + 1, false, [...FAME]]);
    }
});

// ------------------------------------------------------------ discoveries
/** These are worth so much, and found; the others aren't in this game. */
function has_found(...values: readonly number[]): void {
    for (let id = 0; id < DISCOVERIES.count; id++) {
        discovery_ptr(id as DiscoveryId).flags = (id < values.length ? FOUND : MISSING) as u8;
        discovery_ptr(id as DiscoveryId).value = (values[id] ?? 40) as u8;
    }
}
const is_reported = (id: number): boolean => (discovery_ptr(id as DiscoveryId).flags & REPORTED) !== 0;

test("discoveries by points: all at one visit, no more than are needed, with the fame that a collector gives", () => {
    before(DISCOVER, OFFER, 1);
    has_found(20, 20, 20, 20);
    meets([YES]);
    assert.deepEqual([job.amount, royal.mission], [50, undefined]);
    const done = meets([]);
    assert.equal(done.last_words.match(/You discovered/g)?.length, 3);
    assert.deepEqual([0, 1, 2, 3].map(is_reported), [true, true, true, false]);
    assert.deepEqual([fame(), title(), has_mission()], [[4500, 3000, 20_000 + 3 * 160], 2, false]);

    before(DISCOVER, OFFER, 0);
    has_found(20, 30, 10); // exactly enough
    meets([YES]);
    meets([]);
    assert.deepEqual([title(), [0, 1, 2].map(is_reported)], [1, [true, true, false]]);

    before(DISCOVER, OFFER, 3);
    has_found(20, 30);
    discovery_ptr(5).flags = 0 as u8;
    discovery_ptr(5).value = 100 as u8;
    meets([YES]);
    const part = meets([]);
    assert.match(part.last_words, /You discovered.*Nice work!.*You discovered.*Nice work!.*the world is still full of marvelous things/);
    assert.deepEqual([job.amount, title(), fame()[2]], [50, 3, 20_400]);
    assert.match(meets([NO]).questions[0]!.words, /You still haven't brought me anything/);
    discovery_ptr(5).flags = FOUND as u8;
    assert.match(meets([]).last_words, /That's fantastic! Please accept this title\..*From this day forth/);
    assert.deepEqual([title(), fame()[2]], [4, 20_400 + 1500]); // the best one: 15 a point
});

/** Every second one is in this game, none of them found. */
function is_new_world(): void {
    for (let id = 0; id < DISCOVERIES.count; id++) {
        discovery_ptr(id as DiscoveryId).flags = (id % 2 === 0 && id < 98 ? 0 : MISSING) as u8; // the last two of the table aren't real ones
    }
}
test("one certain discovery from Baronet on: any that isn't found; the Arctic ones last", () => {
    const seen = new Set<number>();
    for (const seed of some_seeds(250)) {
        before(DISCOVER, OFFER, 4, seed);
        is_new_world();
        meets([YES]);
        assert.ok(royal.mission?.kind === DISCOVER);
        const { about } = royal.mission;
        assert.ok(about % 2 === 0 && !ARCTIC.includes(about));
        assert.equal(job.amount, discovery_ptr(about).value);
        seen.add(about);
    }
    assert.ok(seen.size > 35, `${seen.size}`);
    for (const id of ARCTIC) {
        before(DISCOVER, OFFER, 8, id * 17);
        has_found();
        discovery_ptr(id).flags = 0 as u8;
        meets([YES]);
        assert.equal(royal.mission?.about, id);
    }
});

test("what the hero has found already isn't asked for, nor what is reported", () => {
    for (const seed of some_seeds(40)) {
        before(DISCOVER, OFFER, 4, seed);
        is_new_world();
        for (let id = 0; id < 98; id += 4) {
            discovery_ptr(id as DiscoveryId).flags = (id % 8 === 0 ? FOUND : FOUND | REPORTED) as u8;
        }
        meets([YES]);
        assert.equal(royal.mission!.about % 4, 2);
    }
});

test("the terms count only for the mission to which they belong", () => {
    before(GOODS, OFFER, 4);
    meets([YES]);
    const { mission } = royal;
    assert.ok(mission?.kind === GOODS);
    job.set({ subject: (mission.about + 1) as u16 }); // the DOS game has gone on with this slot
    assert.equal(royal.mission, undefined);

    before(DISCOVER, OFFER, 4);
    is_new_world();
    meets([YES]);
    const { about } = royal.mission!;
    discovery_ptr(about as DiscoveryId).flags = (FOUND | REPORTED) as u8;
    assert.equal(royal.save().mission?.about, about);
    assert.equal(royal.mission, undefined);

    royal.agree(mission);
    setOption("royal_missions", false); // and an old one is forgotten when the ruler has something else
    before_ruler(GOODS, OFFER);
    meets([YES]);
    assert.equal(royal.save().mission, null);
});

test("a job of the Guild, and another ruler, aren't touched", () => {
    before(GOODS, OFFER, 4);
    meets([YES]);
    has_goods(500);
    const home = g.cur_port;
    g.cur_port = nation_ptr(((g.hero.nation_flags & 7) === 1 ? 2 : 1) as NationId).capital_port;
    assert.equal(ruler_has_told_all(), false);
    g.cur_port = home;
    for (const part of [1, 2]) {
        g.snr_shared.section = Job.buy_goods as u8;
        g.snr_shared.subsection = part as u8;
        job.set({ ruler_face: 77 as u16 });
        assert.deepEqual([ruler_has_told_all(), job.ruler_face], [false, 77]);
    }
    assert.equal(supply_ptr(0).cargo_qty(0), 500);
});

test("the certain discovery: only this one counts; found, it brings the title and its fame", () => {
    before(DISCOVER, OFFER, 6, 5);
    is_new_world();
    const offer = meets([YES]), id = royal.mission!.about as DiscoveryId;
    assert.match(words(offer), /quite an adventurer.*I want you to find (the )?[A-Z].*! A collector may know where to look\. But it is for me only, so don't sell it to him!/);
    const other = Array.from({ length: 98 }, (_, one) => one).find((one) => one % 2 === 0 && one !== id)! as DiscoveryId;
    discovery_ptr(other).flags = FOUND as u8;
    assert.match(meets([NO]).questions[0]!.words, /You still haven't found (the )?[A-Z].*\? I hope you haven't decided to quit\?/);
    assert.deepEqual([is_reported(other), title()], [false, 6]);
    discovery_ptr(id).flags = FOUND as u8;
    const { value } = discovery_ptr(id);
    assert.match(meets([]).last_words, /You discovered (the )?.*\?! That's fantastic! Please accept this title\..*From this day forth/);
    assert.deepEqual([title(), fame()[2], is_reported(id), is_reported(other), has_mission()], [7, 20_000 + (value === 100 ? 15 : 8) * value, true, false, false]);
});
