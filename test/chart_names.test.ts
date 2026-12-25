// Option `chart_port_names`: the map of a place in Info > Chart has the names of the ports that the hero knows. Without the option the chart is compared with the original in the
// decomp repo (tools/port/tests/maps.py, info_sessions.py).
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { g } from "../src/game/gen/globals.ts";
import { PORTS } from "../src/game/gen/limits.ts";
import { host } from "../src/game/machine/host.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { plainText, setTextShown, type TextShown } from "../src/game/machine/text_trace.ts";
import { GAME_Y, screen } from "../src/game/machine/vga.ts";
import { game_set_hero_record_ptrs } from "../src/game/main_exe/core/hero.ts";
import { game_init_runtime_state } from "../src/game/main_exe/core/newgame.ts";
import { port_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { town_load_entrances, town_load_map } from "../src/game/main_exe/port/town.ts";
import { chart_command, item_use_treasure_map, type MapScene } from "../src/game/main_exe/sea/map_views.ts";
import { startGame } from "./game-state.ts";
import { Player as LivePlayer } from "./live-player.ts";
import { Enough, gameAtSea, liveGame, STREET, toSea, toStreet } from "./live-walk.ts";
import { Player } from "./typist.ts";

const ENTER = 0x1C0D, ESC = 0x011B, UP = 0x4800, DOWN = 0x5000, LEFT = 0x4B00, RIGHT = 0x4D00;
const KNOWN = 0x10; // port_t.flags
/** The map of a place on the screen, in pixels of the game. */
const MAP = { left: 96, top: 8, right: 480, bottom: 392 } as const;
const WORLD_W = 2160;

afterEach(() => {
    setOption("chart_port_names", false);
    setOption("map_scroll", false);
    setSceneShown(undefined);
    setTextShown(undefined);
});

/** In Lisbon, as after the start of the program. The hero knows all ports but the last one of each ten, and the whole chart. */
beforeEach(() => {
    startGame();
    g.options &= ~1; // no animations
    game_set_hero_record_ptrs();
    game_init_runtime_state();
    g.cur_port = g.prev_port = 0;
    town_load_entrances();
    town_load_map();
    for (let id = 0; id < PORTS.count; id++) {
        port_ptr(id).flags = id % 10 === 9 ? port_ptr(id).flags & ~KNOWN : port_ptr(id).flags | KNOWN;
    }
    for (let row = 0; row < 45; row++) {
        for (let i = 0; i < 12; i++) {
            g.set_explored_grid(row, i, i < 11 ? 0xFF : 0xC0); // column 90 and the rest are never known
        }
    }
});

/** The frame of the overview begins at this block. */
function sail_to(column: number, row: number): void {
    g.hero_fleet.x = 24 * column;
    g.hero_fleet.y = 24 * row;
}

/** A rectangle on the screen; the right and the lower edge are outside. */
interface Box {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}
const overlap = (a: Box, b: Box): boolean => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

interface Shown {
    readonly scene: MapScene;
    /** The screen when the map was there. */
    readonly pixels: Uint8Array;
    /** The names on the map, with their frames. */
    readonly names: { readonly name: string; readonly box: Box }[];
    /** The known ports in the map, with their pictures. */
    readonly ports: { readonly name: string; readonly box: Box }[];
}

/** The frame of a name whose text begins at x, y of the game. */
const frame = (x: number, y: number, name: string): Box => ({ left: x - 2, top: y - 2, right: x + 8 * name.length + 2, bottom: y + 18 });

/** The known ports in the map of a place, with their pictures, 2 x 2 tiles of 8 x 8 pixels. Those in a part that the hero doesn't know are covered. */
function ports_in(scene: MapScene): { readonly name: string; readonly box: Box }[] {
    const ports = [];
    for (let id = 0; id < PORTS.count; id++) {
        const port = port_ptr(id);
        const [dx, dy] = [(port.x - scene.left + WORLD_W) % WORLD_W, port.y - scene.top];
        const known = scene.known[(dy >= 24 ? 2 : 0) + (dx >= 24 ? 1 : 0)];
        if ((port.flags & KNOWN) !== 0 && dx < 48 && dy >= 0 && dy < 48 && known) {
            const [x, y] = [MAP.left + 8 * dx, MAP.top + 8 * dy];
            ports.push({ name: plainText(port.name), box: { left: x, top: y, right: x + 16, bottom: y + 16 } });
        }
    }
    return ports;
}

/** Is this text in the map? */
const inside = ({ x, y }: TextShown): boolean => x >= MAP.left && x < MAP.right && y - GAME_Y >= MAP.top && y - GAME_Y < MAP.bottom;

/** Runs the chart with these keys, and says what each map of a place showed. */
function chart(keys: readonly number[], run: () => void = chart_command): Shown[] {
    const shown: Shown[] = [];
    let names: { name: string; box: Box }[] = [];
    host.attach(new Player(keys));
    setTextShown((text) => inside(text) && names.push({ name: text.text, box: frame(text.x, text.y - GAME_Y, text.text) }));
    setSceneShown((scene) => {
        if (scene.scene === "chart" || scene.scene === "treasure_map") {
            shown.push({ scene, pixels: screen.readCopy(), names, ports: ports_in(scene) });
        }
        names = [];
    });
    run();
    return shown;
}

/** What is wrong with the names on this map: one that covers another or a port, or isn't inside the map. */
function mistakes({ names, ports }: Shown): string[] {
    const wrong: string[] = [];
    for (const [i, { name, box }] of names.entries()) {
        if (box.left < MAP.left || box.top < MAP.top || box.right > MAP.right || box.bottom > MAP.bottom) {
            wrong.push(`${name} is outside`);
        }
        wrong.push(...names.slice(i + 1).filter((other) => overlap(box, other.box)).map((other) => `${name} covers ${other.name}`));
        wrong.push(...ports.filter((port) => overlap(box, port.box)).map((port) => `${name} covers the port ${port.name}`));
    }
    return wrong;
}

test("the names of the ports cover neither each other nor a port, and stay inside the map, all over Europe and the Mediterranean", () => {
    setOption("chart_port_names", true);
    setOption("map_scroll", true);
    // block by block, rows 9 to 17, columns 0 to 21
    sail_to(0, 9);
    const tour: number[] = [];
    for (let row = 9; row <= 17; row++) {
        tour.push(...Array<number>(21).fill(row % 2 === 1 ? RIGHT : LEFT), DOWN);
    }
    const maps = chart([ENTER, ...tour, ENTER, ESC]);
    assert.ok(maps.length > 150, `${maps.length} maps`);
    let [named, ports] = [0, 0];
    for (const map of maps) {
        assert.deepEqual(mistakes(map), [], `at ${map.scene.left}, ${map.scene.top}`);
        const names = map.names.map(({ name }) => name);
        assert.deepEqual(names.filter((name) => !map.ports.some((port) => port.name === name)), [], "only names of known ports in the map");
        [named, ports] = [named + names.length, ports + map.ports.length];
    }
    assert.ok(named > 0.95 * ports, `${named} names for ${ports} ports`);
});

test("all over the world every known port has its name, wherever it is in the map", () => {
    setOption("chart_port_names", true);
    setOption("map_scroll", true);
    const without: string[] = [];
    for (let id = 0; id < PORTS.count; id++) {
        if (id % 10 === 9) {
            continue;
        }
        const { x, y } = port_ptr(id);
        sail_to(Math.floor(x / 24), Math.min(Math.floor(y / 24), 43));
        const name = plainText(port_ptr(id).name);
        for (const map of chart([ENTER, LEFT, UP, RIGHT, ENTER, ESC])) {
            assert.deepEqual(mistakes(map), [], `at ${map.scene.left}, ${map.scene.top}`);
            if (map.ports.some((port) => port.name === name) && !map.names.some((shown) => shown.name === name)) {
                without.push(`${name} at ${map.scene.left}, ${map.scene.top}`);
            }
        }
    }
    assert.deepEqual(without, []);
});

test("without the option there are no names, and with it only the names and their frames are new", () => {
    sail_to(9, 13); // Italy
    const keys = [ENTER, ENTER, ESC];
    const [plain] = chart(keys) as [Shown];
    assert.deepEqual(plain.names, []);
    setOption("chart_port_names", true);
    const [named] = chart(keys) as [Shown];
    assert.deepEqual(named.names.map(({ name }) => name).sort(), ["Genoa", "Naples", "Venice"], "not Pisa, which he doesn't know");
    const changed: number[] = [];
    plain.pixels.forEach((color, at) => color !== named.pixels[at] && changed.push(at));
    const in_frame = (at: number): boolean => named.names.some(({ box }) => overlap(box, { left: at % 640, top: Math.floor(at / 640) - GAME_Y, right: at % 640 + 1, bottom: Math.floor(at / 640) - GAME_Y + 1 }));
    assert.ok(changed.length > 0);
    assert.deepEqual(changed.filter((at) => !in_frame(at)), []);
});

test("treasure maps and the overview have no names", () => {
    setOption("chart_port_names", true);
    const names: TextShown[] = [];
    setTextShown((text) => inside(text) && names.push(text));
    host.attach(new Player([ENTER, ENTER, ENTER, ENTER]));
    item_use_treasure_map(80);
    host.attach(new Player([ESC]));
    chart_command();
    assert.deepEqual(names, []);
});

test("in the game at sea near Lisbon: Info > Chart, and the map of the place there", () => {
    const [F3, AT_SEA] = [0x3D00, STREET + 12_000];
    const player = toSea(toStreet(new LivePlayer()), STREET + 1000);
    [F3, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER, ENTER].forEach((key, i) => player.plan({ at: AT_SEA + 1000 * i, input: { key } })); // windows open slowly
    const names: string[] = [];
    player.onPublish = () => {
        if (player.real > AT_SEA + 1000 * 11) {
            throw new Enough();
        }
    };
    const { game } = liveGame(player, gameAtSea());
    setOption("chart_port_names", true);
    setTextShown((text) => inside(text) && player.real > AT_SEA && names.push(text.text));
    assert.throws(() => game.start(), Enough);
    assert.deepEqual(names, ["Lisbon", "Seville"]);
});
