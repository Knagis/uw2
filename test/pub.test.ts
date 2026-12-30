// The Pub: options, events, and who says what in a scene for two. Everything else is compared with the original (decomp repo, tools/port/tests/pub.py,
// pub_rules.py, pub_sessions.py).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import type { PortId } from "../src/game/gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, INVENTORY_SIZE, ITEM_TREASURE_COUNT, MATES_MOST, PORT_SUPPLY_FIRST } from "../src/game/gen/limits.ts";
import { text_puts, text_set_pos } from "../src/game/kl/text/console.ts";
import { type Happening, setGameListener } from "../src/game/machine/game_events.ts";
import { gfxContext, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ds } from "../src/game/machine/mem.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { plainText, textsShownBy } from "../src/game/machine/text_trace.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import {
    discovery_ptr, fame_ptr, item_ptr, person_ptr, port_economy_ptr, port_ptr, region_prices_ptr, ship_ptr, ship_slot_ptr, supply_ptr, waitress_ptr,
} from "../src/game/main_exe/core/tables.ts";
import { game_load_world_data } from "../src/game/main_exe/core/newgame.ts";
import { opt, type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { tavern_cmd_dismiss_crew, tavern_cmd_recruit_crew, tavern_recruit_crew_prompt } from "../src/game/main_exe/port/pub_crew.ts";
import { tavern_patron_gossip, tavern_patron_hire, tavern_patron_sell_treasure_map, tavern_patron_treat } from "../src/game/main_exe/port/pub_guests.ts";
import { tavern_treat_informant, tavern_treat_rumor } from "../src/game/main_exe/port/pub_rumors.ts";
import { waitress_cmd_give_gift, waitress_cmd_tell_stories, waitress_job_info } from "../src/game/main_exe/port/waitress.ts";
import { ui_person_say } from "../src/game/main_exe/ui/talk.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const [ENTER, ESC] = [0x1C0D, 0x011B] as const;
const typed = (text: string): number[] => [...text].map((c) => (c === "\r" ? ENTER : c.charCodeAt(0)));
const HERO = 3, GUEST = 109, PORT = 33, MELANIE = 13;
const OPTIONS: readonly OptionId[] = ["recruit_rich", "hire_high_rank", "treat_rumor_wrap", "waitress_job_texts", "text_first_letter", "debtor_named_first", "treasure_map_once", "waitress_far_goods", "hidden_ports_unmentioned"];

let happened: Happening[] = [];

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
    for (let i = 0; i < FLEET_SHIPS; i++) {
        ship_slot_ptr(i).status = 0;
    }
    const ship = ship_slot_ptr(0);
    [ship.status, ship.ship, ship.sailors] = [0x10, 0, 10];
    [ship_ptr(0).max_sailors, supply_ptr(0).captain] = [400, HERO];
    for (let i = 0; i < 5; i++) {
        supply_ptr(0).set_cargo_goods(i, 22);
    }
    g.cur_port = PORT;
    g.cur_port_economy = port_economy_ptr(PORT);
    g.cur_port_display = port_ptr(PORT);
    g.cur_region_prices = region_prices_ptr(g.cur_port_economy.price_zone);
    g.gold = 1_000_000;
    g.snr_shared.section = 0;
    g.tavern_patron_id = GUEST;
    g.tavern_patron = person_ptr(GUEST);
    g.pub_attendant = waitress_ptr(MELANIE);
    g.pub_enthusiasm = 100;
    happened = [];
    setGameListener(({ time: _, ...what }) => happened.push(what as Happening));
});
afterEach(() => {
    OPTIONS.forEach((option) => setOption(option, false));
    setGameListener(undefined);
    setGfxTrace(undefined);
});

function type(...keys: readonly number[]): void {
    host.attach(new Player(keys));
}
/** What is written while `run` runs and these keys are typed. */
function texts(keys: readonly number[], run: () => void): string[] {
    type(...keys);
    return textsShownBy(run).map(({ text }) => text);
}
/** The same once without the option and once with it. */
function without_and_with<T>(option: OptionId, run: () => T): [T, T] {
    assert.equal(opt[option], false);
    const without = run();
    setOption(option, true);
    return [without, run()];
}

test("option: a very rich hero recruits everybody who wants to come", () => {
    const price = 5 + Math.floor(g.cur_port_economy.commerce / 20);
    fame_ptr(HERO).title = 9;
    const recruits = (): number => withBuffer(2 * FLEET_SHIPS, (free) => {
        for (let i = 0; i < FLEET_SHIPS; i++) {
            ds.wr16(free + 2 * i, 100);
        }
        g.gold = (65536 + 3) * price;
        type(ENTER, ENTER, ...typed("?\r"));
        return tavern_recruit_crew_prompt(free);
    });
    assert.deepEqual(without_and_with("recruit_rich", recruits), [3, Math.floor(100 * g.cur_port_economy.commerce / 500)]);
});

/** A guest with this worth, who could be hired. */
function somebody_free(level: number, ability: number): void {
    const guest = person_ptr(GUEST);
    [guest.post, guest.fleet, guest.port, guest.loyalty, guest.traits] = [0, ID_NONE, PORT, 50, 0x10];
    [guest.leadership, guest.seamanship, guest.knowledge, guest.intuition, guest.courage, guest.swordplay, guest.charm] = [ability, 1, 1, 1, 1, 1, 1];
    [guest.sea_level, guest.battle_level] = [level, level];
}

test("option: a Duke with high levels can hire good mates", () => {
    [g.hero.sea_level, g.hero.battle_level, g.hero.leadership] = [25, 20, 90];
    fame_ptr(HERO).title = 9; // 45 * 90 * 9 = 36,450
    somebody_free(10, 80); // worth 1600; without a title the hero's 4050 are enough
    const is_interested = (): boolean => texts([ENTER, ESC, ENTER], () => tavern_patron_hire(1)) // ESC: not for these wages
        .some((text) => text.startsWith("I'll work for you"));
    assert.deepEqual(without_and_with("hire_high_rank", is_interested), [false, true]);
});

test("option: in a poor port a very large round leads to news about goods", () => {
    for (let port: PortId = 0; port < PORT_SUPPLY_FIRST; port++) {
        port_ptr(port).flags &= ~0x10; // all unknown, so there is always one to tell about
    }
    g.hero.luck = 0;
    g.cur_port_economy.commerce = 40;
    const about_goods = (): boolean => texts([ENTER, ENTER, ENTER], () => tavern_treat_rumor(250)).some((text) => text.startsWith("If you have"));
    assert.deepEqual(without_and_with("treat_rumor_wrap", about_goods), [false, true]);
});

/** The hero has this job. */
function have_job(kind: number, target: number, subject = 0): void {
    g.snr_shared.section = g.snr_shared.subsection = 1;
    g.set_snr_shared_vars(6, kind);
    g.set_snr_shared_vars(17, target);
    job.subject = subject;
}

test("option: a waitress names the port of a letter, and leaves no space out", () => {
    const athens = 16;
    const info = (): string => texts([ENTER], waitress_job_info).join("");
    have_job(Job.letter, athens);
    const [without, with_name] = without_and_with("waitress_job_texts", info);
    assert.match(without, /^If you are looking for , I believe/);
    assert.ok(with_name.startsWith(`If you are looking for ${plainText(port_ptr(athens).name)}, I believe`), with_name);

    have_job(Job.transport, athens);
    [g.hero.charm, g.pub_attendant.affection] = [100, 100];
    setOption("waitress_job_texts", false);
    const [together, apart] = without_and_with("waitress_job_texts", info);
    assert.match(together, /the area ofThe Medi/);
    assert.match(apart, /the area of The Medi/);
});

test("option: a text that begins with a word too long for the line keeps its first letter", () => {
    const letters = (): number => withBuffer(20, (text) => {
        [..."the area\0"].forEach((c, i) => ds.wr8(text + i, c.charCodeAt(0)));
        [g.text_left, g.text_right] = [10, 30];
        const places = new Set<string>();
        setGfxTrace((op) => op.kind === "glyph" && places.add(`${op.x}, ${op.y}`));
        text_set_pos(29, 100);
        text_puts(text);
        assert.equal(g.text_y, 100 + g.text_line_height);
        return places.size;
    });
    const all = "the area".length;
    assert.deepEqual(without_and_with("text_first_letter", letters), [all - 1, all]);
    text_set_pos(10, 100); // at the start of a line nothing changes
    text_puts(G.str_black_jack);
    assert.equal(g.text_y, 100);
});

test("who comes and who goes is reported", () => {
    type(ENTER, ENTER, ...typed("20\r"), ENTER, ...typed("25\r"), ENTER, ESC, ENTER); // 15 more on board, 5 get their gold back
    tavern_cmd_recruit_crew();
    const price = 5 + Math.floor(g.cur_port_economy.commerce / 20);
    assert.deepEqual(happened, [{ kind: "sailorsHired", port: PORT, sailors: 15, gold: 15 * price }]);
    happened = [];
    type(ENTER, ...typed("5\r"), ENTER, ESC);
    tavern_cmd_dismiss_crew();
    assert.deepEqual(happened, [{ kind: "sailorsDismissed", sailors: 20 }]);

    happened = [];
    [g.hero.sea_level, g.hero.battle_level, g.hero.leadership] = [30, 30, 90];
    somebody_free(1, 50);
    type(ENTER, ENTER, ENTER);
    assert.equal(tavern_patron_hire(1), 0);
    const [hired] = happened;
    assert.ok(hired?.kind === "mateHired" && hired.mate === GUEST && hired.wage === 10 * g.mate_wages(0), JSON.stringify(hired));
});

test("what the waitress gets is reported", () => {
    const [waitress, VELVET_COAT] = [g.pub_attendant, 50];
    [waitress.flags, waitress.affection] = [0x38, 20]; // she likes everything
    discovery_ptr(5).flags = 0x21;
    discovery_ptr(5).value = 40;
    type(ENTER, ENTER, ENTER);
    waitress_cmd_tell_stories();
    g.set_inventory(7, VELVET_COAT);
    type(ENTER, ENTER, ENTER);
    waitress_cmd_give_gift();
    assert.deepEqual(happened.map((event) => event.kind), ["storyTold", "giftGiven"]);
    const [story, gift] = happened;
    assert.ok(story?.kind === "storyTold" && story.waitress === MELANIE && story.discovery === 5 && story.affection === 30, JSON.stringify(story));
    assert.ok(gift?.kind === "giftGiven" && gift.item === VELVET_COAT && gift.affection === waitress.affection && gift.affection > 30, JSON.stringify(gift));
    assert.equal(g.inventory(7), ID_NONE);
});

test("the debtor answers in his own window while the hero's is open above it", () => {
    g.hero.luck = 100;
    have_job(Job.debt, GUEST, 1);
    g.set_snr_shared_vars(19, 2);
    ui_person_say(GUEST);
    type(ENTER, ENTER, ENTER);
    const spoken: [string, unknown][] = [];
    setGfxTrace((op) => {
        const speaker = gfxContext.current?.speaker;
        const in_a_window = op.kind === "glyph" && op.x > 100 && op.x < 480; // not the panels at the sides
        if (in_a_window && speaker && "person" in speaker && spoken.at(-1)?.[0] !== speaker.who) {
            spoken.push([speaker.who, speaker.person]);
        }
    });
    tavern_patron_treat();
    assert.deepEqual(spoken, [["hero", HERO], ["person", GUEST], ["hero", HERO]]);
    assert.deepEqual(happened, [{ kind: "debtorMet", port: PORT, debtor: GUEST, gold: 100_000 }]);
});

test("option: who has the number of the last port isn't the debtor before the Bank has named him", () => {
    g.hero.luck = 100;
    have_job(Job.debt, GUEST, PORT);
    [g.snr_shared.section, g.snr_shared.subsection] = [Job.debt, 0];
    g.set_snr_shared_vars(19, 60); // the lots of his last job
    person_ptr(GUEST).port = 5;
    const NEAR = GUEST % 3;
    const asked = (): boolean[] => {
        const { gold } = g;
        g.cur_port = PORT;
        type(ENTER, ENTER, ENTER);
        tavern_patron_gossip();
        g.cur_port = NEAR;
        type(ENTER, ENTER);
        return [g.gold === gold + 60 * 50_000, tavern_treat_informant() !== 0];
    };
    const before = ds.readCopy(0, 0xC000);
    assert.deepEqual(asked(), [true, true]);
    ds.write(0, before);
    setOption("debtor_named_first", true);
    assert.deepEqual(asked(), [false, false]);
    g.snr_shared.subsection = 1; // now he is named
    assert.deepEqual(asked(), [true, true]);
});

test("option: the map of a treasure that the hero has dug up isn't sold again", () => {
    const TREASURE = 95, MAP = TREASURE - ITEM_TREASURE_COUNT, place = discovery_ptr(item_ptr(MAP).stat), [MAP_BOUGHT, DUG_UP] = [0x20, 0x10];
    const offers = (flags: number, ...carries: number[]): boolean => {
        for (let i = 0; i < INVENTORY_SIZE; i++) {
            g.set_inventory(i, carries[i] ?? ID_NONE);
        }
        place.flags = 0x80 | flags;
        const [says] = [texts([ESC, ESC, ESC], tavern_patron_sell_treasure_map).join("")];
        assert.notEqual(/Aren't you done/.test(says), /you can have this map/.test(says));
        return /you can have this map/.test(says);
    };
    have_job(Job.treasure, GUEST, TREASURE);
    const all = (): boolean[] => [offers(0), offers(MAP_BOUGHT, MAP), offers(MAP_BOUGHT), offers(MAP_BOUGHT | DUG_UP, TREASURE)];
    assert.deepEqual(without_and_with("treasure_map_once", all), [[true, false, true, true], [true, false, true, false]], "a map that he has lost he can buy again");
});

/** What a waitress says about where these goods are sold: in a port or in a region. */
const place_named = (goods: number): string | undefined => {
    have_job(Job.buy_goods, 0, goods);
    return /sold in\s+(.*?)\s*\./.exec(texts([ENTER], waitress_job_info).join(""))?.[1];
};

test("option waitress_far_goods: in Europe a waitress names the region of the goods that only ports overseas are known for", () => {
    game_load_world_data();
    [g.hero.charm, g.pub_attendant.affection] = [100, 100];
    /** All goods about which a Guild or a ruler can ask, and what she says about them. */
    const told = (): Record<string, string> => Object.fromEntries([...Array(10).keys(), ...Array.from({ length: 12 }, (_, i) => 26 + i)].map((goods) => {
        have_job(Job.buy_goods, 0, goods);
        return [plainText(g.goods_names(goods)), texts([ENTER], waitress_job_info).join("")];
    }));
    const [without, all] = without_and_with("waitress_far_goods", told);
    const unknown = Object.keys(without).filter((goods) => /Sorry, I don't know/.test(without[goods]!));
    assert.deepEqual(unknown, ["Cinnamon", "Nutmeg", "Tobacco", "Ivory"]);
    assert.deepEqual(unknown.map((goods) => /^If you are looking for (.*), I heard some traders saying it's sold in\s+(.*?)\s*\.$/.exec(all[goods]!)?.slice(1)),
        [["Cinnamon", "India"], ["Nutmeg", "Southeast Asia"], ["Tobacco", "South America"], ["Ivory", "West Africa"]]);
    assert.deepEqual({ ...all, ...Object.fromEntries(unknown.map((goods) => [goods, ""])) }, { ...without, ...Object.fromEntries(unknown.map((goods) => [goods, ""])) }, "nothing else changes");

    // a port that the story hides now
    const CEYLON = 83, HIDDEN = 0x20, CINNAMON = 1;
    port_ptr(CEYLON).flags |= HIDDEN;
    assert.equal(place_named(CINNAMON), "India");
    setOption("hidden_ports_unmentioned", true);
    assert.equal(place_named(CINNAMON), "Southeast Asia", "Malacca");
});

test("option waitress_far_goods: elsewhere she names her own port first, and a port of her own region", () => {
    game_load_world_data();
    [g.hero.charm, g.pub_attendant.affection] = [100, 100];
    const [AMSTERDAM, ISTANBUL, HAVANA, MARGARITA, SAN_JORGE, ARGIN, SOFALA, CAIRO, GOA, MALACCA, BANDA, CHANGAN, NAGASAKI] = [33, 2, 44, 45, 59, 62, 66, 75, 85, 86, 88, 97, 99];
    const CINNAMON = 1, NUTMEG = 3, TOBACCO = 6, IVORY = 28, SILVER = 32, ART = 36, CARPET = 37, NO = undefined;
    const places: readonly (readonly [port: number, goods: number, original: string | undefined, fixed: string])[] = [
        // her own port
        [HAVANA, TOBACCO, NO, "Havana"], [MALACCA, CINNAMON, NO, "Malacca"], [BANDA, NUTMEG, NO, "Banda"], [SAN_JORGE, IVORY, NO, "San Jorge"], [SOFALA, IVORY, NO, "Sofala"],
        [CAIRO, ART, "Athens", "Cairo"], [NAGASAKI, SILVER, "Genoa", "Nagasaki"], [ISTANBUL, CARPET, "Istanbul", "Istanbul"],
        // another port of her region
        [GOA, CINNAMON, NO, "Ceylon"], [GOA, NUTMEG, NO, "Calicut"], [BANDA, CINNAMON, NO, "Malacca"], [MALACCA, NUTMEG, NO, "Banda"], [MARGARITA, TOBACCO, NO, "Caracas"], [ARGIN, IVORY, NO, "San Jorge"],
        // the region
        [HAVANA, IVORY, NO, "West Africa"], [CHANGAN, NUTMEG, NO, "Southeast Asia"], [AMSTERDAM, TOBACCO, NO, "South America"],
        // as in the original
        [AMSTERDAM, CARPET, "Istanbul", "Istanbul"], [MALACCA, CARPET, "Istanbul", "Istanbul"],
    ];
    const named = (port: number, goods: number): (string | undefined)[] => {
        g.cur_port = port as PortId;
        setOption("waitress_far_goods", false);
        return without_and_with("waitress_far_goods", () => place_named(goods));
    };
    for (const [port, goods, original, fixed] of places) {
        assert.deepEqual(named(port, goods), [original, fixed], `${port}, ${goods}`);
    }
    port_economy_ptr(HAVANA as PortId).commerce = 199; // too little for its Tobacco
    assert.deepEqual(named(HAVANA, TOBACCO), [undefined, "South America"]);
});
