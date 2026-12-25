// Duels without a recording: their description as a scene, the events, the keys 1, 2 and 3, and the options.
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { G, g } from "../src/game/gen/globals.ts";
import { ID_NONE } from "../src/game/gen/limits.ts";
import { Person } from "../src/game/gen/types.ts";
import { file_close } from "../src/game/kl/fileio/file.ts";
import { ls11_decode_far, ls11_read_dict } from "../src/game/kl/ls11/ls11.ts";
import { type GameEvent, setGameListener } from "../src/game/machine/game_events.ts";
import { type DrawContext, gfxContext, setGfxTrace } from "../src/game/machine/gfx_trace.ts";
import { host } from "../src/game/machine/host.ts";
import { ds, ram } from "../src/game/machine/mem.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { withBuffer } from "../src/game/machine/stack.ts";
import { screen } from "../src/game/machine/vga.ts";
import { battle_load_hdat } from "../src/game/main_exe/battle/box.ts";
import { battle_duel, duel_scripted } from "../src/game/main_exe/battle/duel.ts";
import type { DuelFencer, DuelScene } from "../src/game/main_exe/battle/duel_scene.ts";
import { duel_pick_attack, duel_pick_defense } from "../src/game/main_exe/battle/duel_screen.ts";
import { hex_at } from "../src/game/main_exe/battle/hexes.ts";
import { Outcome, Role } from "../src/game/main_exe/battle/units.ts";
import { file_open_or_exit } from "../src/game/main_exe/core/files.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { fleet_ptr, person_ptr, ship_ptr } from "../src/game/main_exe/core/tables.ts";
import { type OptionId, setOption } from "../src/game/main_exe/options.ts";
import { type u16, u8 } from "../src/game/x86/int.ts";
import { take_part } from "./at_battle.ts";
import { startGame } from "./game-state.ts";
import { Typist } from "./typist.ts";

const ENTER = 0x1C0D, DOWN = 0x5000, UP = 0x4800;
const KHAN = 60, CATALINA = 1, OPTIONS: readonly OptionId[] = ["more_shortcuts", "duel_helper_free", "duel_hero_pictures"];
const CHAIN_MAIL = 17, SABER = 15, SCIMITAR = 7;

beforeEach(() => {
    startGame();
    newgame_init();
    g.cur_port = 0;
});
afterEach(() => {
    setSceneShown(undefined);
    setGfxTrace(undefined);
    setGameListener(undefined);
    OPTIONS.forEach((id) => setOption(id, false));
});

/** How good both are with the sword. */
function strength(hero: number, foe: number, opponent = KHAN): void {
    Object.assign(g.hero, { swordplay: u8(hero), battle_level: u8(hero >> 1) });
    Object.assign(person_ptr(u8(opponent)), { swordplay: u8(foe), battle_level: u8(foe >> 1), sea_level: 0 });
}

/** More keys than a duel needs: those that come too early get lost. */
const type = (...keys: readonly number[]): void => host.attach(new Typist(Array.from({ length: 40 }, () => keys).flat()));

// ------------------------------------------------------------ a renderer that knows only the scene and the archives
const STRIP = { w: 384, h: 120 }, FRONT = 72;
const POSES = ["stands", "thrust", "slash", "strike", "parry", "block", "dodge"] as const;
const STANDING: Readonly<Record<string, number>> = { "stands": 0, "is hit": 2, "is down": 3, "cheers": 4 };

/** All entries of an archive, unpacked. */
function entries(path: u16, count: number, limit: u16): Uint8Array[] {
    const seg = g.map_tiles >>> 16, fd = file_open_or_exit(path);
    const all = withBuffer(0x100, (dict) => {
        ls11_read_dict(fd, dict);
        return Array.from({ length: count }, (_, i) => {
            const size = ls11_decode_far(fd, seg, 0, limit, i, dict);
            return Uint8Array.from({ length: size }, (_byte, at) => ram.rd8(seg, at));
        });
    });
    file_close(fd);
    return all;
}

/** The pictures of a hero: IAP1 to 6.LZW. */
function own_pictures(person: number): Uint8Array[] {
    const digit = ds.rd8(G.str_iap_lzw + 5);
    ds.wr8(G.str_iap_lzw + 5, person + 0x31);
    const archive = entries(G.str_iap_lzw, 35, 0);
    ds.wr8(G.str_iap_lzw + 5, digit);
    return archive;
}

class Renderer {
    readonly #places = entries(G.str_data1_lzw, 4, 0x5A00);
    readonly #captain = entries(G.str_iae1_lzw, 35, 0);
    /** The archives are unpacked where the duel needs its memory, so before it. */
    readonly #heroes = new Map<number, Uint8Array[]>();

    /** `opponents`: heroes whose own pictures an opponent may have. */
    public constructor(opponents: readonly number[] = []) {
        for (const person of [g.hero_id, ...opponents]) {
            this.#heroes.set(person, own_pictures(person));
        }
    }

    /** The strip on which they fight, made only from the scene and the pictures. */
    public paint({ at_sea, strip, hero, foe }: DuelScene): Uint8Array {
        const picture = new Uint8Array(STRIP.w * STRIP.h);
        add(picture, at_place(this.#places[strip.entry]!, 0, STRIP.w));
        this.#fencer(picture, hero, false);
        this.#fencer(picture, foe, foe.pictures === "own");
        if (at_sea) {
            add(picture, at_place(this.#places[2]!, 0, FRONT));
            add(picture, at_place(this.#places[3]!, STRIP.w - FRONT, FRONT));
        }
        return picture;
    }

    /** `turned`: a hero's own pictures, mirrored, on the left. */
    #fencer(picture: Uint8Array, { person, pictures, doing, step, weapon_family, x, y }: DuelFencer, turned: boolean): void {
        const archive = pictures === "own" ? this.#heroes.get(person)! : this.#captain;
        const standing = STANDING[doing];
        const [pose, frame] = standing === undefined ? [POSES.indexOf(doing as typeof POSES[number]), step] : [0, standing + step];
        let layer = new_layer();
        for (const entry of [archive[5 * pose]!, archive[5 * pose + 1 + weapon_family]!]) {
            const [dx, dy, w, h, ...offset] = entry.slice(8 * frame, 8 * frame + 8);
            const column = turned ? WINDOW - dx! - w! : dx!;
            put(layer, entry, x + 8 * column, y + dy!, 8 * w!, h!, offset.reduce((sum, byte) => sum * 256 + byte, 0), turned);
            if (pose === 0) {
                add(picture, layer); // body and weapon one after the other; else they are put together first
                layer = new_layer();
            }
        }
        add(picture, layer);
    }
}

const TRANSPARENT = 8, WINDOW = 24;
function at_place(data: Uint8Array, x: number, w: number): Uint8Array {
    const layer = new_layer();
    put(layer, data, x, 0, w, STRIP.h, 0);
    return layer;
}
const new_layer = (): Uint8Array => new Uint8Array(STRIP.w * STRIP.h).fill(TRANSPARENT);
const add = (picture: Uint8Array, layer: Uint8Array): void => layer.forEach((color, i) => {
    picture[i] = color === TRANSPARENT ? picture[i]! : color;
});

/**
 * 4 bytes for 8 pixels: three bits of the colour and a mask. Where the mask has a 1, the colour of the layer shines through. A few places have a 1 and a colour all the same, mostly of the
 * opponent: it's drawn. `turned`: each row from right to left.
 */
function put(layer: Uint8Array, data: Uint8Array, x: number, y: number, w: number, h: number, from: number, turned = false): void {
    for (let row = Math.max(0, -y); row < h; row++) {
        for (let col = 0; col < w; col++) {
            const source = turned ? w - 1 - col : col;
            const bytes = data.subarray(from + (row * (w >> 3) + (source >> 3)) * 4), bit = 7 - (source & 7), at = (y + row) * STRIP.w + x + col;
            const color = [0, 1, 2].reduce((sum, plane) => sum | ((bytes[plane]! >> bit) & 1) << plane, 0);
            if (x + col >= 0 && x + col < STRIP.w) {
                layer[at] = (bytes[3]! >> bit) & 1 ? (layer[at]! & 7 | color) || TRANSPARENT : color;
            }
        }
    }
}

/** Plays a duel; each scene must give the picture that is on the screen then. */
function scenes_of(run: () => void, renderer = new Renderer()): DuelScene[] {
    const scenes: DuelScene[] = [];
    setSceneShown((scene) => {
        if (scene.scene !== "duel") {
            return; // the game goes on where the story is
        }
        const picture = renderer.paint(scene);
        const wrong = picture.findIndex((color, i) => color !== screen.get(scene.strip.x + (i % STRIP.w), scene.strip.y + Math.floor(i / STRIP.w)));
        assert.equal(wrong, -1, `scene ${scenes.length}, ${scene.hero.doing} and ${scene.foe.doing}: another colour at ${wrong % STRIP.w}, ${Math.floor(wrong / STRIP.w)}`);
        scenes.push(scene);
    });
    run();
    setSceneShown(undefined);
    return scenes;
}

test("pictures of the fight made from the scene alone are the original pictures: in a port and at sea, won and lost", () => {
    const seen = new Set<string>(), ends = new Set<string>();
    for (const [hero, foe, port, key] of [[100, 0, 0, UP], [0, 100, ID_NONE, DOWN], [100, 20, ID_NONE, UP], [0, 0, 0, DOWN]] as const) {
        g.cur_port = port;
        strength(hero, foe);
        g.rand_state = hero * 1000 + foe;
        type(key, ENTER, key, ENTER, ENTER, key, ENTER);
        const scenes = scenes_of(() => duel_scripted(1, person_ptr(KHAN), g.hero));
        assert.ok(scenes.length > 80);
        assert.ok(scenes.every(({ at_sea, strip }) => at_sea === (port === ID_NONE) && strip.entry === (at_sea ? 0 : 1)));
        const [first, last] = [scenes[0]!, scenes.at(-1)!];
        assert.deepEqual([first.hero.x - first.foe.x, first.hero.points, first.foe.points], [24 * 8 + 16, 100, 100], "they come from both sides");
        const { points } = last.hero;
        ends.add(points === 200 ? "won" : points === 0 ? "lost" : "undecided");
        assert.deepEqual([last.hero.doing, last.foe.doing], points === 200 ? ["cheers", "is down"] : points === 0 ? ["is down", "cheers"] : ["stands", "stands"]);
        scenes.flatMap((scene) => [scene.hero, scene.foe]).forEach(({ doing }) => seen.add(doing));
        const hit = scenes.filter(({ hero: { loses }, foe: { loses: foe_loses } }) => loses !== undefined || foe_loses !== undefined);
        assert.ok(hit.every(({ attacker, hero: { loses }, foe: { loses: foe_loses } }) => (attacker === "hero" ? loses : foe_loses) === undefined), "who attacks loses nothing");
    }
    assert.deepEqual([...ends].toSorted(), ["lost", "undecided", "won"]);
    assert.deepEqual([...seen].toSorted(), ["block", "cheers", "dodge", "is down", "is hit", "parry", "slash", "stands", "strike", "thrust"]);
});

test("what the scene says about a fencer", () => {
    strength(100, 10);
    type(ENTER);
    const [{ foe }] = scenes_of(() => duel_scripted(1, person_ptr(KHAN), g.hero)) as [DuelScene];
    assert.deepEqual(foe, {
        person: KHAN, pictures: "captain", weapon: SABER, armour: CHAIN_MAIL, weapon_family: 2, points: 100, doing: "stands", step: 0, x: -8, y: 0, loses: undefined,
    });
});

test("the context of everything that is drawn", () => {
    strength(100, 10);
    type(ENTER);
    const contexts: (DrawContext | undefined)[] = [];
    setGfxTrace(({ kind }) => void (kind !== "dacWrite" && contexts.push(gfxContext.current))); // the colours fade before and after it, too
    duel_scripted(1, person_ptr(KHAN), g.hero);
    assert.ok(contexts.length > 500 && contexts.every((context) => context?.scene === "duel" && context.at_sea === false));
    assert.equal(gfxContext.current, undefined);
});

test("a duel isn't sailing, also one that a story has at sea: the page's Speed counts there, not its Speed at sea", () => {
    strength(100, 10);
    g.cur_port = ID_NONE;
    const typist = new Typist(Array.from({ length: 40 }, () => [ENTER]).flat()), said: boolean[] = [];
    host.attach(Object.assign(typist, { sailing: (on: boolean) => void said.push(on) }));
    duel_scripted(1, person_ptr(KHAN), g.hero);
    assert.deepEqual(said, [false]);
});

// ------------------------------------------------------------ events
test("events: the duel begins, each attack, and how it ends", () => {
    strength(90, 30);
    type(DOWN, ENTER);
    const events: GameEvent[] = [];
    setGameListener((event) => void events.push(event));
    duel_scripted(1, person_ptr(KHAN), g.hero);
    const [began, ...strikes] = events, ended = strikes.pop();
    const { time, ...rest } = began!;
    assert.deepEqual(rest, {
        kind: "duelBegan", opponent: KHAN, challenged_by_hero: true, points: 100, weapon: ID_NONE, armour: ID_NONE, opponent_weapon: SCIMITAR, opponent_armour: CHAIN_MAIL,
    });
    let points = 100;
    strikes.forEach((event, i) => {
        assert.ok(event.kind === "duelStrike");
        assert.equal(event.by_hero, i % 2 === 0);
        assert.equal(event.by_hero ? event.attack : event.defence, 1, "he always takes the second move");
        points = Math.max(0, Math.min(200, points + (event.by_hero ? event.damage : -event.damage)));
        assert.equal(event.points, points);
    });
    assert.ok(strikes.length > 1 && strikes.length <= 20);
    assert.ok(ended?.kind === "duelEnded" && ended.points === points && ended.result === (points === 200 ? "won" : points === 0 ? "lost" : "undecided"));
});

// ------------------------------------------------------------ options
test("option more_shortcuts: 1, 2 and 3 above the letters take a move at once, those of the number pad don't", () => {
    const [ONE, TWO, THREE, FOUR] = [0x0231, 0x0332, 0x0433, 0x0534];
    const PAD = { one: 0x4F31, two: 0x5032, three: 0x5133, eight: 0x4838 };
    const AMPERSAND_AT_1 = 0x0226;
    const chosen = (...keys: readonly number[]): readonly number[] => [duel_pick_attack, duel_pick_defense].map((pick) => {
        host.attach(new Typist(keys));
        return pick(4);
    });
    const same = (n: number): readonly number[] => [n, n];
    for (const on of [true, false]) {
        setOption("more_shortcuts", on);
        assert.deepEqual(chosen(ONE, DOWN, ENTER), same(on ? 0 : 1));
        assert.deepEqual(chosen(TWO, TWO, ENTER), same(on ? 1 : 2), "in the original it moves the cursor down");
        assert.deepEqual(chosen(THREE, ENTER), same(on ? 2 : 0));
        assert.deepEqual(chosen(DOWN, DOWN, AMPERSAND_AT_1, ENTER), same(on ? 0 : 2), "another keyboard layout");
        assert.deepEqual(chosen(FOUR, ENTER), same(0));
        assert.deepEqual(chosen(PAD.two, ENTER), same(1));
        assert.deepEqual(chosen(PAD.one, PAD.three, ENTER), same(0));
        assert.deepEqual(chosen(PAD.eight, ENTER), same(2));
    }
});

/** The hero's flagship beside that of the enemy, role `role`, and a duel to which the hero has challenged him. `captain`: of the enemy's flagship. */
function duel_at_sea(role: number, captain = 38): { readonly outcome: number; readonly crew: number } {
    g.cur_port = ID_NONE;
    const own = take_part(0, g.hero_fleet, g.hero_id, 1, Role.hero), other = take_part(1, fleet_ptr(36), captain, 1, role);
    for (const [side, ship] of [[own, 0], [other, 9]] as const) {
        Object.assign(side.flagship.slot, { ship, sailors: 50, durability: 30, max_durability: 40, status: 0x10 });
        ship_ptr(u8(ship)).flags = 0x10;
    }
    other.flagship.pos = hex_at(20, 21);
    g.battle_cur_unit = own.flagship;
    g.battle_outcome = Outcome.none;
    g.duel_last_opponent = new Person(0);
    battle_load_hdat();
    type(DOWN, DOWN, ENTER); // without a weapon a Thrust takes next to nothing
    battle_duel(1, other.flagship);
    return { outcome: g.battle_outcome, crew: other.flagship.slot.sailors };
}

test("option duel_helper_free: who loses a duel against the enemy's helper has lost", () => {
    for (const on of [false, true]) {
        setOption("duel_helper_free", on);
        strength(0, 100, 38);
        assert.deepEqual(duel_at_sea(Role.helps_enemy), on ? { outcome: Outcome.duel_lost, crew: 50 } : { outcome: Outcome.none, crew: 0 });
        assert.deepEqual(duel_at_sea(Role.enemy), { outcome: Outcome.duel_lost, crew: 50 });
        strength(100, 0, 38);
        assert.deepEqual(duel_at_sea(Role.helps_enemy), { outcome: Outcome.none, crew: 0 });
        assert.deepEqual(duel_at_sea(Role.enemy), { outcome: Outcome.duel_won, crew: 50 });
    }
});

test("option duel_hero_pictures: Catalina as Joao's opponent has her own pictures, turned round, in every pose; without it those of the common captain", () => {
    assert.equal(g.hero_id, 0, "Joao");
    const renderer = new Renderer([CATALINA]), seen = new Set<string>(), families = new Set<number>();
    for (const [hero, foe, port, key] of [[100, 0, 0, UP], [0, 100, ID_NONE, DOWN], [100, 20, ID_NONE, UP], [0, 0, 0, DOWN]] as const) {
        for (const on of [true, false]) {
            setOption("duel_hero_pictures", on);
            g.cur_port = port;
            strength(hero, foe, CATALINA);
            g.rand_state = hero * 1000 + foe;
            type(key, ENTER, key, ENTER, ENTER, key, ENTER);
            const scenes = scenes_of(() => duel_scripted(1, person_ptr(CATALINA), g.hero), renderer);
            assert.ok(scenes.length > 80);
            assert.ok(scenes.every(({ hero: { pictures }, foe: { person, pictures: hers } }) => pictures === "own" && person === CATALINA && hers === (on ? "own" : "captain")));
            if (on) {
                scenes.forEach(({ foe: { doing, weapon_family } }) => void [seen.add(doing), families.add(weapon_family)]);
            }
            assert.equal(ds.rd8(G.str_iap_lzw + 5), 0x31, "the name of Joao's archive");
        }
    }
    assert.deepEqual([...seen].toSorted(), ["block", "cheers", "dodge", "is down", "is hit", "parry", "slash", "stands", "strike", "thrust"]);
    assert.ok(families.size > 1, "more than one weapon");
});

test("option duel_hero_pictures: not for those who aren't heroes, and in a battle, too", () => {
    setOption("duel_hero_pictures", true);
    strength(100, 10);
    type(ENTER);
    const khan = scenes_of(() => duel_scripted(1, person_ptr(KHAN), g.hero));
    assert.ok(khan.length > 0 && khan.every(({ foe }) => foe.person === KHAN && foe.pictures === "captain"));

    strength(100, 0, CATALINA);
    const boarded = scenes_of(() => void duel_at_sea(Role.enemy, CATALINA), new Renderer([CATALINA]));
    assert.ok(boarded.length > 0 && boarded.every(({ at_sea, foe }) => at_sea && foe.person === CATALINA && foe.pictures === "own"));
});
