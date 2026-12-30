// Snapshots (main_exe/snapshot.ts): a session goes on from a saved moment in another process as if nothing had happened.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { host } from "../src/game/machine/host.ts";
import { restoreSnapshot, takeSnapshot } from "../src/game/main_exe/snapshot.ts";
import { playOn } from "./fresh-process.ts";
import { loadGolden } from "./golden.ts";
import { type Moment, playGolden } from "./play-golden.ts";

const SESSIONS = [
    // walks through Lisbon after a new game and with a loaded one, by day and at night
    ["sail", 160], ["streets", 60], ["night", 60],
    // out of the harbour of Amsterdam; the way to London, and into the port; a storm in which ships sink; other fleets; the end of a month
    ["ernst_sail", 50], ["auto_sail", 70], ["storm_ships_lost", 25], ["fleets_meet", 60], ["voyage_month", 100],
    // battles: in the turns of the flagship. The player attacks; Gossip; a fleet of the computer attacks, and beats him; four fleets; captured ships; Info and other menus between two
    ["fight_hunted", 2, "battle"], ["fight_hunted_away", 1, "battle"], ["fight_ten", 1, "battle"], ["end_attacked_sunk", 1, "battle"], ["fight_four_sides", 3, "battle"],
    ["end_capture_goods", 1, "battle"], ["turn_info", 1, "battle"],
    // with a mouse: menus in a town; at sea, where the pointer moves all the time; a battle
    ["mouse_menus", 10], ["mouse_sail", 90], ["mouse_battle_attacked", 1, "battle"],
] as const;
/** What is different in two moments: the parts, and the first addresses in memory. (assert.deepEqual would need all memory of the PC to say it.) */
function differences(a: Moment, b: Moment): string[] {
    const [one, other] = [a, b].map(({ snapshot: { parts, ...rest }, writes }) => ({ ...parts, ...rest, writes }) as unknown as Record<string, unknown>) as [Record<string, unknown>, Record<string, unknown>];
    const [memory, other_memory] = [a.snapshot.parts.memory, b.snapshot.parts.memory];
    const places = isDeepStrictEqual(memory, other_memory) ? [] : [...memory.keys()].filter((at) => memory[at] !== other_memory[at]).slice(0, 20).map((at) => at.toString(16));
    return [...Object.keys(other).filter((key) => !isDeepStrictEqual(one[key], other[key])), ...places];
}

for (const [name, every, where] of SESSIONS) {
    const golden = loadGolden(name);
    test(`the recorded session "${name}" goes on from snapshots in other processes`, { skip: !golden && "not recorded on this PC (see golden.ts)" }, () => {
        let points = 0;
        playGolden(name, golden!, { onResumable: () => points++ });
        const moments: [n: number, moment: Moment][] = [];
        let last: Moment | undefined;
        let places = 0;
        const { checkpoints, end } = playGolden(name, golden!, {
            onResumable: (n, take, place) => {
                if ((where === undefined || where === place) && places++ % every === Math.min(1, every - 1)) {
                    moments.push([n, take()]);
                }
                if (n === points - 1) {
                    last = take();
                }
            },
        });
        assert.ok(moments.length >= 2, `${moments.length} snapshots`);
        for (const [n, moment] of moments) {
            const before = golden!.recording.checkpoints.filter(({ pos }) => pos.key <= moment.snapshot.device.key && pos.fm <= moment.snapshot.device.fm).length;
            const again = playOn<{ checkpoints: number[]; end: string; last: Moment }>("golden", name, moment, points - 1 - n);
            assert.deepEqual(again.checkpoints, checkpoints.slice(checkpoints.length - again.checkpoints.length));
            assert.ok(checkpoints.length - again.checkpoints.length <= before, "it reaches all later checkpoints");
            assert.equal(again.end, end.message);
            assert.deepEqual(differences(again.last, last!), []);
        }
    });
}

test("every part comes back, also what the game seldom leaves behind", () => {
    const none = { save: () => 0, restore: () => {} };
    playGolden("title", { recording: { key: [], fm: [], io: [], async: [], checkpoints: [] }, manifest: {} as never, files: [] }); // only a loaded program
    const strange = structuredClone(takeSnapshot("town", none, none));
    const { parts } = strange;
    parts.memory.fill(0x5A);
    parts.screen.fill(9);
    parts.palette.fill(33);
    Object.assign(parts, {
        vga: { op: 3, bitMask: 1, fixedColor: 5, byteIsColor: true, planes: 7, readPlane: 2, border: 4, chosen: 5, latch: 0x12345678 },
        dos: { nextHandle: 77, readOnly: true, open: [[9, { name: "KAO.LZW", position: 12, changed: true }]], written: [["X", Uint8Array.of(1, 2)]] },
        dosMemory: { start: 0x1234, blocks: [[0x2000, 7]] },
        ems: { handles: [[3, [{ data: new Uint8Array(0x4000).fill(3), assets: [] }]]], mapped: [null, [3, 0], null, null] },
        locals: { days_in_month: 28, tick: 4, walk: 3, looks: 1, battle_base: 300, battle_turns: 2, battle_round: 9, attacking_fleet: 63 },
        assets: [{ at: 5, size: 6, asset: { kind: "file", file: "X" }, from: 1, modified: true }],
        text_pen: [3, 4, 5],
        shown_sprites: { hero: 0x280, actors: [undefined, 0x500] },
        shown_on_map: { ships: [[10, { hex: 1025, facing: 4, has_crew: true }]], markers: [[1026, 2]] },
        gfxContext: [{ scene: "town" }],
        itemLabels: [{ names: ["Load"] }],
        speakers: {
            windows: [{ top: 0x5A5A, speaker: { who: "mate", person: 77 } }], ruler: { who: "ruler", face: 100, name: undefined },
            panel: { number: 2, top: 0x6B6B }, in_panels: { 2: { who: "vendor" } },
        },
        shown_pictures: Uint32Array.from({ length: 24 * 24 }, (_, i) => 7 * i),
        slot_memory: { slot: 6 },
        wheel_reading: {
            reading: { x: 1200, y: 400, item: 21, latitude: { text: "30@N", source: { kind: "message", number: 126 } }, longitude: { text: "4@W", source: { kind: "message", number: 129 } } },
            shown: true,
        },
        chart_cursor: { cell: 2024 },
        market_month: { deals: [[0x5B5B, { paid: [1, 2], sold: [3] }]], levels: [[0x5B5B, [40, 60]]] },
        job_terms: { kind: 2, port: 0, about: 28, payment: 620_000 },
        port_notes: { won: [2, 17], gold: [[17, 40_000]] },
        recent_jobs: [{ kind: 2, about: 28 }, { kind: 3, about: 5 }, { kind: 6, about: 17 }],
        royal: { mission: { kind: 10, about: 72, near: 81 }, overlooked: { year: 22, month: 4 } },
        ruler_ships: { counted: 5, since: 1, waiting: [4, 5], last: 3 },
        merchants_given_up: { year: 22, month: 5, fleets: [3, 17] },
        head_start: { left: 40, from: 65 },
        hero_course: { port: 5, way: [7000, 7001, 7721], passed: 1, by_wind: true },
        fleet_courses: {
            courses: [[17, { way: [7000, 7001], added: 1, passed: 1, by_wind: false, mission: 5, target: 40, to: { x: 1200, y: 29 }, left: 70 }]], waiting: [{ fleet: 17, sails: true }], pieces: 3,
            plan: {
                fleet: 17, mission: 5, target: 40, id: 90, level: 2, from: { x: 1201, y: 29 }, start: 7000, to: { x: 1206, y: 31 }, goals: [7722], steps: Uint16Array.of(200, 300),
                old: { way: [7000, 7001], added: 1 }, known: [7000, 7001],
            },
            known: [{ port: 31, level: 2, way: Uint32Array.of(7000, 7001) }],
        },
        fleet_careers: [
            [13, { successes: 3, best_next: true, ahead: [44, 48], days: 0, ocean: 0, is_rich: true, guards: null, chase: null, let_go: [], lies_low: false, raid: null, raided_last: false, trails_hero: false, flees: 0 }],
            [67, {
                successes: 2, best_next: false, ahead: [57, 58], days: 0, ocean: null, is_rich: false, guards: null, chase: null, let_go: [{ fleet: 13, days: 2 }], lies_low: true, raid: { port: 57, stage: 1, days: 12 },
                raided_last: true, trails_hero: false, flees: 24,
            }],
            [18, {
                successes: 1, best_next: false, ahead: [], days: 0, ocean: null, is_rich: false, guards: { fleet: 13, admiral: 40, is_beside: false },
                chase: { pirate: 65, left: 30, before: { mission: 8, target: 40, x: 1200, y: 29 } }, let_go: [{ fleet: 66, days: 5 }], lies_low: false, raid: null, raided_last: false, trails_hero: false, flees: 0,
            }],
        ],
    } satisfies Omit<typeof parts, "memory" | "screen" | "palette">);
    host.int1c = null;
    restoreSnapshot(strange, none, none);
    assert.deepEqual(takeSnapshot("town", none, none), strange);
    assert.notEqual(host.int1c, null, "the colours cycle, if the memory says so");
});
