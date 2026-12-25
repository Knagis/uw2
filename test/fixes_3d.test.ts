// The options of part 3d (sea, maps and stories) and of 3c's follow-up where the original can't be patched in a few bytes to do the same: what they change, on and off
// (decomp repo, docs/port/part3d.md).
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { DISCOVERIES, ID_NONE, INVENTORY_SIZE, LOG_SIZE } from "../src/game/gen/limits.ts";
import { mem_get_seg } from "../src/game/kl/mem/mem.ts";
import { gfxContext, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ram } from "../src/game/machine/mem.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { textsShownBy } from "../src/game/machine/text_trace.ts";
import { gameRow, GAME_H, SCREEN_H, SCREEN_W, screen } from "../src/game/machine/vga.ts";
import { snr_open_files } from "../src/game/main_exe/core/files.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { worn_instrument } from "../src/game/main_exe/core/instrument.ts";
import { game_init_runtime_state, newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { discovery_ptr, item_ptr, nation_ptr, person_ptr, port_ptr, ship_ptr, ship_slot_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { collector_cmd_rumor } from "../src/game/main_exe/port/collector.ts";
import { guild_cmd_job_assignment } from "../src/game/main_exe/port/guild.ts";
import { item_shop_cmd_sell } from "../src/game/main_exe/port/item_shop.ts";
import { item_draw_info, item_equip, item_use_instrument } from "../src/game/main_exe/port/items.ts";
import { Job, job } from "../src/game/main_exe/port/job.ts";
import { tavern_patron_gossip } from "../src/game/main_exe/port/pub_guests.ts";
import { tavern_rumor_nearby_port } from "../src/game/main_exe/port/pub_rumors.ts";
import { Building } from "../src/game/main_exe/port/town.ts";
import { waitress_job_info } from "../src/game/main_exe/port/waitress.ts";
import { chart_draw_blocks } from "../src/game/main_exe/sea/map_views.ts";
import { sea_load_fleet_sprites } from "../src/game/main_exe/sea/side_panels.ts";
import { sea_wheel_position, wheel_position_hide, wheel_reading } from "../src/game/main_exe/sea/wheel_position.ts";
import { snr_dispatch_shared } from "../src/game/main_exe/story/stories.ts";
import { ui_set_default_bar_colors } from "../src/game/main_exe/ui/bars.ts";
import { ui_list_fmt_item } from "../src/game/main_exe/ui/list_rows.ts";
import { nation_monthly_merchant_dest, nation_monthly_strategy } from "../src/game/main_exe/world/nations.ts";
import { startGame } from "./game-state.ts";
import { Player } from "./typist.ts";

const ENTER = 0x1C0D, RIGHT = 0x4D00, ESC = 0x011B;
const OPTIONS: readonly OptionId[] = ["rumor_fake_kept", "rumor_villages", "wheel_position", "equip_extra_key", "hidden_ports_unmentioned", "january_jobs", "treasure_map_crosses"];
const HERO = 3;

afterEach(() => {
    OPTIONS.forEach((option) => setOption(option, false));
});

// ------------------------------------------------------------ rumor_fake_kept
const SIGHTED = 0x40; // discovery_t.flags

/** A new game in May 1522; nobody has seen the discoveries 0 to 2, all others are seen. */
function collector(): void {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = HERO;
    game_set_hero_record_ptrs();
    game_init_runtime_state();
    Object.assign(g.date, { year: 21, month: 4, day: 10 });
    for (let i = 0; i < DISCOVERIES.count; i++) {
        const discovery = discovery_ptr(i);
        discovery.flags = i < 3 ? 0 : SIGHTED;
        Object.assign(discovery, { x: 300 + 97 * i, y: 200 + 41 * i });
    }
    g.snr_hero.spare = 0;
}

/** Rumor with this seed and Luck: what the collector says, and the random state afterwards. */
function rumor(seed: number, luck: number): { readonly said: string; readonly rand: number } {
    g.rand_state = seed;
    g.hero.luck = luck;
    host.attach(new Player([ENTER, ENTER]));
    const said = textsShownBy(() => collector_cmd_rumor()).map(({ text }) => text).join(" | ");
    return { said, rand: g.rand_state };
}

/** Seeds with which a hero of Luck 0 hears a wrong position, each another one. */
function fakes(count: number): number[] {
    const seeds: number[] = [];
    const places = new Set<string>();
    for (let seed = 1; seeds.length < count; seed += 7919) {
        const { said } = rumor(seed, 0);
        if (!places.has(said)) {
            places.add(said);
            seeds.push(seed);
        }
    }
    return seeds;
}

test("rumor_fake_kept: the wrong position comes back for the rest of the month; the random numbers are those of the original", () => {
    collector();
    const [first, second, third] = fakes(3);
    const original = [rumor(first!, 0), rumor(second!, 0), rumor(third!, 0)];
    assert.equal(g.snr_hero.spare, 0, "off: nothing is kept");
    assert.notEqual(original[0]!.said, original[1]!.said);

    setOption("rumor_fake_kept", true);
    const kept = [rumor(first!, 0), rumor(second!, 0), rumor(third!, 0)];
    assert.deepEqual(kept.map(({ rand }) => rand), original.map(({ rand }) => rand), "the same random numbers");
    assert.deepEqual(kept.map(({ said }) => said), [original[0]!.said, original[0]!.said, original[0]!.said]);
    assert.match(original[0]!.said, /\d+.*\d+/, "a place");

    g.date.month = 5;
    assert.equal(rumor(second!, 0).said, original[1]!.said, "a new month: a new answer");
    assert.equal(rumor(third!, 0).said, original[1]!.said, "which is kept");
    g.date.month = 4;
    assert.equal(rumor(third!, 0).said, original[2]!.said, "only the same month counts");
    g.date.year = 22;
    assert.equal(rumor(first!, 0).said, original[0]!.said, "nor May of another year");
});

test("rumor_fake_kept: the true place is kept too, until the hero has seen that village", () => {
    collector();
    const [fake] = fakes(1);
    const truth = rumor(fake!, 100).said; // with Luck 100 he always knows
    const made_up = rumor(fake!, 0).said;
    assert.notEqual(truth, made_up);

    setOption("rumor_fake_kept", true);
    assert.equal(rumor(fake!, 100).said, truth);
    assert.equal(rumor(fake!, 0).said, truth, "kept, though this time he would have made it up");
    discovery_ptr(0).flags |= SIGHTED;
    const next = rumor(fake!, 100).said;
    assert.notEqual(next, truth, "the hero has seen it: about the next village");
    setOption("rumor_fake_kept", false);
    assert.equal(rumor(fake!, 100).said, next, "the true place of the next village");
    setOption("rumor_fake_kept", true);
    discovery_ptr(1).flags |= SIGHTED;
    const original = rumor_off(fake!, 0);
    assert.equal(rumor(fake!, 0).said, original, "the third village, a wrong position as in the original");
});

/** What the original says with this seed and Luck. */
function rumor_off(seed: number, luck: number): string {
    setOption("rumor_fake_kept", false);
    const { said } = rumor(seed, luck);
    setOption("rumor_fake_kept", true);
    return said;
}

test("rumor_fake_kept: every place that he can say comes back the same", () => {
    collector();
    setOption("rumor_fake_kept", true);
    for (let seed = 3; seed < 3 + 400 * 104_729; seed += 104_729) {
        g.snr_hero.spare = 0;
        const { said } = rumor(seed, seed % 3 === 0 ? 100 : 0);
        assert.equal(rumor(seed + 1, 0).said, said, `seed ${seed}`);
        assert.equal(rumor(seed + 2, 100).said, said, `seed ${seed}`);
    }
});

// ------------------------------------------------------------ wheel_position
const QUADRANT = 20, SEXTANT = 21, THEODOLITE = 22, SABER = 7, POCKET_WATCH = 23, CELESTIAL_NAVIGATION = 0x10, WORN = 0x10, AT_SEA = 0xFF;
const said = (run: () => void, ...keys: number[]): string[] => {
    host.attach(new Player(keys));
    return textsShownBy(run).map(({ text }) => text);
};
const CANNOT = "You cannot equip yourself with this item.", NEEDS_SKILL = "You must know Celestial Navigation yourself to equip this.", PUT_ON = "Will you put it on?", TAKEN_OFF = "The item was taken off.";

/** The hero at sea with these items and Celestial Navigation, or without it; nothing worn. */
function at_sea(items: readonly number[], knows = true): void {
    startGame();
    g.options &= ~1; // no animations
    g.hero_id = HERO;
    game_set_hero_record_ptrs();
    game_init_runtime_state();
    for (let i = 0; i < INVENTORY_SIZE; i++) {
        g.set_inventory(i, items[i] ?? ID_NONE);
    }
    for (const item of [...items, QUADRANT, SEXTANT, THEODOLITE]) {
        item_ptr(item).kind &= ~WORN;
    }
    g.hero.skills = knows ? CELESTIAL_NAVIGATION : 0;
    g.snr_shared.spare = 0;
    g.cur_port = AT_SEA;
    wheel_position_hide();
}

/** What the list of items writes for this one: a star in front of what the hero wears. */
function row(item: number): boolean {
    return textsShownBy(() => ui_list_fmt_item(item)).map(({ text }) => text).join("").startsWith("*");
}

test("wheel_position: Equip puts an instrument on and takes it off, if the hero knows Celestial Navigation; without the option it can't be equipped", () => {
    const navigator = (items: readonly number[], knows = true): void => {
        at_sea(items, knows);
        g.cur_port = 33;
    };
    navigator([SEXTANT, SABER]);
    assert.deepEqual(said(() => item_equip(SEXTANT), ENTER), [CANNOT], "the original");
    setOption("wheel_position", true);
    navigator([SEXTANT, SABER], false);
    assert.deepEqual(said(() => item_equip(SEXTANT), ENTER), [NEEDS_SKILL], "only the hero's own skill counts");
    assert.equal(worn_instrument(), undefined);
    assert.deepEqual(said(() => item_equip(POCKET_WATCH), ENTER), [CANNOT], "any other item as in the original");
    navigator([SEXTANT, SABER]);
    assert.deepEqual(said(() => item_equip(SEXTANT), RIGHT, ENTER), [PUT_ON], "No");
    assert.equal(worn_instrument(), undefined);
    assert.deepEqual(said(() => item_equip(SEXTANT), ENTER, ENTER), [PUT_ON]);
    assert.equal(worn_instrument(), SEXTANT);
    assert.equal(g.snr_shared.spare, SEXTANT, "in the shared story's spare bytes");
    assert.equal(item_ptr(SEXTANT).kind & WORN, 0, "not with the worn bit, which the DOS game knows");
    assert.ok(row(SEXTANT) && !row(SABER), "the star in the list");

    assert.deepEqual(said(() => item_equip(SABER), ENTER, ENTER), [PUT_ON]);
    assert.equal(worn_instrument(), SEXTANT, "a weapon doesn't take it off");
    assert.ok(row(SEXTANT) && row(SABER));
    navigator([SEXTANT, THEODOLITE]);
    said(() => item_equip(SEXTANT), ENTER, ENTER);
    assert.deepEqual(said(() => item_equip(THEODOLITE), ENTER, ENTER), [PUT_ON]);
    assert.equal(worn_instrument(), THEODOLITE, "one instrument at a time");
    assert.ok(!row(SEXTANT) && row(THEODOLITE));
    assert.deepEqual(said(() => item_equip(THEODOLITE), ENTER), [TAKEN_OFF]);
    assert.equal(worn_instrument(), undefined);
    assert.equal(g.snr_shared.spare, 0);

    said(() => item_equip(THEODOLITE), ENTER, ENTER);
    setOption("wheel_position", false);
    assert.equal(worn_instrument(), undefined, "switched off: not worn");
    assert.ok(!row(THEODOLITE));
    assert.deepEqual(said(() => item_equip(THEODOLITE), ENTER), [CANNOT], "the original again");
    setOption("wheel_position", true);
    assert.equal(worn_instrument(), THEODOLITE, "switched on again: worn again");
    g.set_inventory(1, ID_NONE);
    assert.equal(worn_instrument(), undefined, "not in the bag: not worn");
});

test("wheel_position: the item's card says that it is worn, and the Item Shop doesn't buy it", () => {
    setOption("wheel_position", true);
    at_sea([QUADRANT]);
    g.cur_port = 33;
    const card = (): string => textsShownBy(() => item_draw_info(QUADRANT, 1)).map(({ text }) => text).join("|");
    const plain = card();
    said(() => item_equip(QUADRANT), ENTER, ENTER);
    const worn = card();
    assert.notEqual(worn, plain);
    assert.ok(worn.includes(plain.split("|")[0]!), worn);
    g.gold = 0;
    const selling = said(() => item_shop_cmd_sell(), ENTER, ENTER, ESC);
    assert.ok(selling.includes("You can't sell an item that you've equipped yourself with."), selling.join(" / "));
    assert.equal(g.inventory(0), QUADRANT);
    assert.equal(g.gold, 0);
});

/** The fleet is at this tile of the world. */
function at(x: number, y: number): void {
    g.hero_fleet.x = x;
    g.hero_fleet.y = y;
}

/** What stands under the wheel after this step at sea; undefined: nothing. Also checks that nothing else of the picture changes, and the band where it stands. */
function under_wheel(again = false): string | undefined {
    const before = screen.readCopy();
    const texts = textsShownBy(() => sea_wheel_position(again));
    const after = screen.readCopy();
    for (let i = 0; i < before.length; i++) {
        if (before[i] !== after[i]) {
            const [x, y] = [i % SCREEN_W, Math.floor(i / SCREEN_W)];
            assert.ok(y >= gameRow(GAME_H) && y < SCREEN_H && x >= 504 && x < 600, `pixel ${x}, ${y}`);
        }
    }
    const lit = after.subarray(SCREEN_W * gameRow(GAME_H)).some((color) => color !== 0);
    assert.equal(lit, wheel_reading.shown);
    return texts.length > 0 ? texts.map(({ text }) => text).join("") : wheel_reading.shown ? "unchanged" : undefined;
}

/** What Use says at this place with this instrument: "33@N 130@E." without the new line. */
function used(item: number): string {
    return said(() => item_use_instrument(item_ptr(item)), ENTER).join("").trim().replace(/\.$/, "");
}

test("wheel_position: at sea the position under the wheel, as exactly as Use says it, new only after the fleet has gone farther than the instrument's step", () => {
    at_sea([QUADRANT, SEXTANT, THEODOLITE]);
    at(1200, 380);
    assert.equal(under_wheel(true), undefined, "the original");
    setOption("wheel_position", true);
    assert.equal(under_wheel(true), undefined, "nothing worn");
    for (const [item, step] of [[QUADRANT, 5], [SEXTANT, 2], [THEODOLITE, 1]] as const) {
        at_sea([QUADRANT, SEXTANT, THEODOLITE]);
        for (const [x, y] of [[1200, 380], [1981, 640], [1980, 641], [100, 900], [2159, 0], [800, 1079]] as const) {
            at(x, y);
            wheel_position_hide();
            assert.deepEqual(said(() => item_equip(item), ENTER, ENTER), [PUT_ON, used(item)], `${item} at ${x}, ${y}`);
            assert.equal(under_wheel(true), used(item));
            said(() => item_equip(item), ENTER); // off again
            assert.equal(under_wheel(), undefined);
        }
        said(() => item_equip(item), ENTER, ENTER);
        at(1200, 380);
        under_wheel(true);
        const first = used(item);
        at(1200 + 6 * step, 380 + Math.floor((57 * step) / 8));
        assert.equal(under_wheel(), "unchanged", "not farther than the step: no new reading");
        assert.equal(under_wheel(true), first, "drawn again as it was");
        at(1200 + 6 * step + 1, 380);
        assert.equal(under_wheel(), used(item), "farther east");
        at(1200 + 6 * step + 1, 380 - Math.floor((57 * step) / 8) - 1);
        assert.equal(under_wheel(), used(item), "farther north");
        at(2159, 380);
        under_wheel();
        at(5, 380);
        assert.equal(under_wheel(), "unchanged", "around the world: 6 tiles are not farther than a degree");
        at(6, 380);
        assert.equal(under_wheel(), step === 1 ? used(item) : "unchanged", "7 tiles are");
    }
});

test("wheel_position: the reading goes away when the option is switched off, the instrument comes off, in port and without the skill", () => {
    setOption("wheel_position", true);
    at_sea([SEXTANT]);
    at(1500, 500);
    said(() => item_equip(SEXTANT), ENTER, ENTER);
    assert.notEqual(under_wheel(), undefined);
    setOption("wheel_position", false);
    assert.equal(under_wheel(), undefined, "switched off");
    assert.equal(under_wheel(), undefined, "and nothing more");
    setOption("wheel_position", true);
    assert.equal(under_wheel(), used(SEXTANT), "on again");
    g.cur_port = 33;
    assert.equal(under_wheel(), undefined, "in port");
    g.cur_port = AT_SEA;
    assert.equal(under_wheel(), used(SEXTANT));
    g.hero.skills = 0;
    assert.equal(under_wheel(), undefined, "without Celestial Navigation");
    g.hero.skills = CELESTIAL_NAVIGATION;
    assert.notEqual(under_wheel(), undefined);
    wheel_position_hide();
    assert.equal(wheel_reading.shown, false);
    assert.ok(screen.readCopy().subarray(SCREEN_W * gameRow(GAME_H)).every((color) => color === 0), "town_enter and battle_start take it away");
    said(() => item_equip(SEXTANT), ENTER);
    assert.equal(under_wheel(), undefined, "taken off");
});

// ------------------------------------------------------------ hidden_ports_unmentioned
const JOAO = 0, ERNST = 3, CHANGAN = 97, SAKAI = 98, NAGASAKI = 99, HIDDEN = 0x20, LISBON = 0;
const HIDDEN_NAMES = ["Changan", "Sakai", "Nagasaki"] as const;
const Offer = { transport: 0, letter: 2, debt: 4 } as const;

/** A new game of Joao or Ernst at the moment when his story hides Japan (SNR1 section 0, SNR4 section 0): those ports have the flag 0x20, as the scripts set it. */
function japan_hidden(hero: number): readonly number[] {
    startGame();
    host.attach(new Player([]));
    ui_set_default_bar_colors();
    g.hero_id = hero;
    newgame_init();
    g.options &= ~1; // no animations
    snr_open_files();
    ram.write(mem_get_seg(g.log_buffer_handle) << 4, new Uint8Array(LOG_SIZE).fill(0xFF));
    Object.assign(ship_slot_ptr(0), { sailors: 20, durability: 60, max_durability: 60, ship: 0, status: 0x10 });
    ship_ptr(0).max_cargo = 400;
    const hidden = hero === ERNST ? [CHANGAN, SAKAI, NAGASAKI] : [SAKAI, NAGASAKI];
    hidden.forEach((port) => (port_ptr(port).flags |= HIDDEN));
    return hidden;
}

/** Everything that is said while `run` runs, Enter (YES) to every question. */
function all_said(run: () => void, answer = ENTER): string {
    host.attach(new Player(Array<number>(400).fill(answer)));
    return textsShownBy(run).map(({ text }) => text).join(" ");
}
/** Which of the hidden ports' names these texts contain. */
const named = (texts: string, hidden: readonly number[]): string[] => hidden.map((port) => HIDDEN_NAMES[port - CHANGAN]!).filter((name) => texts.includes(name));

test("hidden_ports_unmentioned: the Pub's tip about an unknown port and the gossip about a port nearby, from the ports next to Japan", () => {
    for (const hero of [JOAO, ERNST]) {
        const found = { tip: new Set<string>(), gossip: new Set<string>() };
        for (const option of [false, true]) {
            const hidden = japan_hidden(hero);
            setOption("hidden_ports_unmentioned", option);
            for (let port = 88; port < CHANGAN; port++) {
                for (let n = 0; n < 40; n++) {
                    g.cur_port = port;
                    g.rand_state = 7919 * n + port;
                    const tip = named(all_said(tavern_rumor_nearby_port), hidden);
                    g.rand_state = 7919 * n + port;
                    g.tavern_patron_id = 0;
                    const gossip = named(all_said(tavern_patron_gossip), hidden);
                    if (option) {
                        assert.deepEqual([...tip, ...gossip], [], `hero ${hero} in port ${port}`);
                    }
                    tip.forEach((name) => found.tip.add(name));
                    gossip.forEach((name) => found.gossip.add(name));
                }
            }
        }
        assert.deepEqual([...found.tip].sort(), named(HIDDEN_NAMES.join(" "), hero === ERNST ? [CHANGAN, SAKAI, NAGASAKI] : [SAKAI, NAGASAKI]).sort(), `the original's tips, hero ${hero}`);
        assert.ok(found.gossip.size > 0, `the original's gossip, hero ${hero}`);
    }
});

test("hidden_ports_unmentioned: the Guild's jobs and the waitress's Job Info, from the ports below Japan; the job goes to another port then", () => {
    for (const hero of [JOAO, ERNST]) {
        let original = 0;
        for (const option of [false, true]) {
            let jobs = 0;
            for (let port = 70; port < CHANGAN; port++) {
                for (const offer of [Offer.transport, Offer.letter]) {
                    for (let seed = 0; seed < 12; seed++) {
                        const hidden = japan_hidden(hero);
                        setOption("hidden_ports_unmentioned", option);
                        g.cur_port = port;
                        g.set_snr_shared_vars(0, offer);
                        g.set_snr_shared_vars(3, 4099 * seed + 17); // the first offer's random numbers
                        const offered = all_said(guild_cmd_job_assignment);
                        const told = all_said(waitress_job_info);
                        const names = named(`${offered} ${told}`, hidden);
                        if (job.chapter === 0) {
                            continue;
                        }
                        jobs++;
                        if (option) {
                            assert.deepEqual(names, [], `hero ${hero} in port ${port}, ${offered}`);
                            assert.ok(!hidden.includes(job.target) && job.target !== job.port && job.target < 100, `to ${job.target}`);
                        } else {
                            original += names.length > 0 ? 1 : 0;
                        }
                    }
                }
            }
            assert.ok(jobs > 100, `${jobs} jobs`);
        }
        assert.ok(original > 0, `the original sends hero ${hero} to Japan`);
    }
});

test("hidden_ports_unmentioned: the Bank's debtor isn't one who lives in a hidden port (Jack Diffson in Nagasaki)", () => {
    const DIFFSON = 117, VENICE = 13;
    for (const hero of [JOAO, ERNST]) {
        let original = 0;
        for (const option of [false, true]) {
            let debts = 0;
            for (let n = 0; n < 150; n++) {
                const hidden = japan_hidden(hero);
                assert.equal(person_ptr(DIFFSON).port, NAGASAKI);
                setOption("hidden_ports_unmentioned", option);
                g.cur_port = LISBON;
                g.set_snr_shared_vars(0, Offer.debt);
                all_said(guild_cmd_job_assignment);
                Object.assign(g.date, { year: 21 + (n % 5), month: 1 + (n % 11), day: n % 30 });
                g.set_snr_shared_vars(23, 1 + (n % 2)); // a debtor overseas
                g.cur_port = VENICE;
                const asked = all_said(() => snr_dispatch_shared(VENICE, Building.bank));
                if (job.chapter === 0 || job.kind !== Job.debt) {
                    continue;
                }
                const told = all_said(waitress_job_info);
                debts++;
                if (option) {
                    assert.notEqual(job.target, DIFFSON, asked);
                    assert.deepEqual(named(told, hidden), []);
                } else {
                    original += job.target === DIFFSON ? 1 : 0;
                }
            }
            assert.ok(debts > 100, `${debts} debts`);
        }
        assert.ok(original > 0, `the original's Bank sends hero ${hero} to Jack Diffson`);
    }
});

/** A port's owner: port_t.flags, the low three bits; 6 is nobody. */
const OWNER = 0x07, NOBODY = 6;

test("hidden_ports_unmentioned: no nation sends its merchants to a hidden port, by any policy (the patched original in world_nations.py: all but 2 and 3), also a port from 75 to 92", () => {
    for (const hero of [JOAO, ERNST]) {
        const hidden = japan_hidden(hero);
        const heroNation = g.hero.nation_flags & 0x0F;
        let seed = 12345;
        const random = (n: number): number => { // xorshift
            seed ^= seed << 13;
            seed ^= seed >>> 17;
            seed ^= seed << 5;
            return (seed >>> 0) % n;
        };
        for (const option of [false, true]) {
            setOption("hidden_ports_unmentioned", option);
            const sent = [0, 0, 0, 0, 0, 0, 0];
            for (let n = 0; n < 400; n++) {
                const fewFree = random(2) === 0; // so that the merchants of policies 0 and 6 come to the end often; else those of the others
                for (let port = 0; port < 100; port++) {
                    const owner = hidden.includes(port) ? [NOBODY, heroNation, random(6)][random(3)]! : (random(10) === 0) === fewFree ? NOBODY : random(6);
                    port_ptr(port).flags = (port_ptr(port).flags & ~OWNER & 0xFF) | owner;
                }
                const hidesAt = random(2) === 0 ? [] : [75 + random(18)]; // policy 2 takes 75 to 92: one of them hidden as well, which no story does
                hidesAt.forEach((port) => (port_ptr(port).flags |= HIDDEN));
                for (let id = 0; id < 6; id++) {
                    nation_ptr(id).policy = random(7);
                    nation_ptr(id).enemy = random(3) === 0 ? 7 : random(6); // 7: the hero
                }
                nation_monthly_merchant_dest();
                for (let id = 0; id < 6; id++) {
                    const target = nation_ptr(id).target_port;
                    sent[nation_ptr(id).policy]! += [...hidden, ...hidesAt].includes(target) ? 1 : 0;
                }
                hidesAt.forEach((port) => (port_ptr(port).flags &= ~HIDDEN & 0xFF));
            }
            if (option) {
                assert.deepEqual(sent, [0, 0, 0, 0, 0, 0, 0], `hero ${hero}`);
            } else {
                assert.ok(sent.every((count) => count > 0), `the original sends them there by each policy, hero ${hero}: ${sent.join(" ")}`);
            }
        }
    }
});

test("hidden_ports_unmentioned: four years of the nations' plans in Joao's and Ernst's games while Japan is hidden: never to Japan", () => {
    for (const hero of [JOAO, ERNST]) {
        const hidden = japan_hidden(hero);
        setOption("hidden_ports_unmentioned", true);
        for (let month = 0; month < 48; month++) {
            nation_monthly_strategy();
            const targets = Array.from({ length: 6 }, (_, id) => nation_ptr(id).target_port);
            assert.ok(targets.every((port) => !hidden.includes(port)), `month ${month}: ${targets.join(" ")}`);
        }
    }
});

// ------------------------------------------------------------ january_jobs
/** The Guild of Lisbon offers its jobs on the 10th of this month of 1525, to a hero with this experience at sea; Esc to all. What is said, and the shared story's variables. */
function offers(month: number, experience: number, year = 24): string {
    japan_hidden(JOAO);
    Object.assign(g.date, { year, month, day: 9 });
    g.hero.sea_exp = experience;
    g.cur_port = LISBON;
    all_said(() => snr_dispatch_shared(LISBON, Building.guild), ESC); // he comes in: the jobs of the day are drawn
    host.attach(new Player(Array<number>(40).fill(ESC)));
    const said = textsShownBy(guild_cmd_job_assignment).map(({ text }) => text).filter((text) => !/\d\d:\d\d|A\.M|P\.M|15\d\d/.test(text));
    const vars = Array.from({ length: 64 }, (_, i) => g.snr_shared_vars(i));
    return `${said.join(" ")} | ${vars.join(",")}`;
}

test("january_jobs: in January the jobs depend on the experience and the year, too; in the other months nothing changes", () => {
    const original = Array.from({ length: 12 }, (_, month) => [offers(month, 300), offers(month, 4000), offers(month, 300, 30)]);
    assert.equal(original[0]![0], original[0]![1], "the original: in January only the day counts");
    assert.equal(original[0]![0], original[0]![2]);
    assert.ok(original.slice(1).every(([a, b]) => a !== b), "in the other months the experience counts");
    setOption("january_jobs", true);
    const fixed = Array.from({ length: 12 }, (_, month) => [offers(month, 300), offers(month, 4000), offers(month, 300, 30)]);
    assert.deepEqual(fixed.slice(1), original.slice(1), "February to December as in the original");
    assert.notEqual(fixed[0]![0], fixed[0]![1], "January: the experience counts");
    assert.notEqual(fixed[0]![0], fixed[0]![2], "and the year");
    assert.notEqual(fixed[0]![0], original[0]![0]);
});

// ------------------------------------------------------------ treasure_map_crosses
test("treasure_map_crosses: the six maps that show a second village have only their own cross", () => {
    const VILLAGE = 0x7C, TREASURE_MAP = 1; // upper left tile of a village, where the cross is drawn; Show.treasure
    startGame();
    host.attach(new Player([]));
    newgame_init();
    sea_load_fleet_sprites();
    g.map_part = 0xFF;
    /** The villages that the map of this discovery shows: the places of the tiles with a cross. */
    const crosses = (discovery: number): string[] => {
        const { x, y } = discovery_ptr(discovery);
        let [column, row] = [Math.floor(x / 24), Math.floor(y / 24)];
        column += x % 24 < 12 ? 89 : 0; // as item_use_treasure_map
        row -= y % 24 < 12 && row !== 0 ? 1 : 0;
        const seen = new Set<string>();
        setGfxTrace(() => {
            const cell = gfxContext.current?.["cell"] as { column: number; row: number; tile: number } | undefined;
            if (cell?.tile === VILLAGE) {
                seen.add(`${cell.column % 2160},${cell.row}`);
            }
        });
        withBuffer(0x80 * 32, (tiles) => {
            for (const [i, [x_col, top]] of ([[12, 8], [36, 8], [12, 200], [36, 200]] as const).entries()) {
                chart_draw_blocks(x_col, top, column + (i & 1), row + (i >> 1), tiles, TREASURE_MAP, discovery);
            }
        });
        setGfxTrace(undefined);
        return [...seen].sort();
    };
    for (const discovery of [27, 35, 49, 50, 64, 68]) {
        const { x, y } = discovery_ptr(discovery);
        const original = crosses(discovery);
        assert.equal(original.length, 2, `the original shows two crosses for ${discovery}`);
        assert.ok(original.includes(`${x},${y}`));
        setOption("treasure_map_crosses", true);
        assert.deepEqual(crosses(discovery), [`${x},${y}`], `only the cross of ${discovery}`);
        setOption("treasure_map_crosses", false);
    }
});
