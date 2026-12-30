// Takes pictures of the view at sea, at any place and on any day, and of the maps, drawn by the game itself with the option `detailed_land` (decomp repo, docs/port/snow.md, deserts.md).
//   node scripts/sea-view.ts <file.png> [--columns=2] [--scale=1] <latitude>,<longitude>,<month>-<day>[,<hour>][,off][,unknown][,screen][,fog][,ship][,chart][,treasure] ...
// The fleet is in the middle of the view, at the place as the game counts it. off: without the option. screen: with the panels around the view. All ports and villages are known, but not with
// unknown. chart: the closer view of the world map there. treasure: the treasure map of the village that is nearest.
import { writeFileSync } from "node:fs";
import { g } from "../src/game/gen/globals.ts";
import { DISCOVERIES, FLEETS, PORTS } from "../src/game/gen/limits.ts";
import type { DiscoveryId, ItemId } from "../src/game/gen/ids.ts";
import { host } from "../src/game/machine/host.ts";
import { setSceneShown } from "../src/game/machine/scene_trace.ts";
import { dac, GAME_H, GAME_Y, screen, SCREEN_W } from "../src/game/machine/vga.ts";
import { newgame_init } from "../src/game/main_exe/core/newgame.ts";
import { discovery_ptr, item_ptr, port_ptr } from "../src/game/main_exe/core/tables.ts";
import { setOption } from "../src/game/main_exe/options.ts";
import { sea_view_recentre } from "../src/game/main_exe/sea/chart.ts";
import { sea_enter } from "../src/game/main_exe/sea/enter.ts";
import { chart_command, item_use_treasure_map } from "../src/game/main_exe/sea/map_views.ts";
import { sea_view_redraw } from "../src/game/main_exe/sea/sea_view.ts";
import { ui_set_default_bar_colors } from "../src/game/main_exe/ui/bars.ts";
import type { u16, u8 } from "../src/game/x86/int.ts";
import { startGame } from "../test/game-state.ts";
import { Player } from "../test/typist.ts";
import { onlyArguments } from "./arguments.ts";
import { png } from "./snow-map.ts";

const FOG = 3, ENTER = 0x1C0D, VIEW = { x: 96, y: 48, w: 384, h: 384 }, WHOLE = { x: 0, y: GAME_Y, w: SCREEN_W, h: GAME_H };

interface Picture {
    readonly w: number;
    readonly h: number;
    readonly rgb: Uint8Array;
}

let reads = 0;
/** A new game in which the hero knows every port and village, or none, and nobody is at the keyboard. */
export function start_at_sea(knows_all = true): void {
    startGame();
    host.attach({ key: () => 0, sound: () => 0, io: () => (reads++ & 1 ? 8 : 0) }); // all waiting is over at once
    ui_set_default_bar_colors();
    newgame_init();
    for (let port = 0; port < PORTS.count; port++) {
        port_ptr(port as u8).flags = knows_all ? port_ptr(port as u8).flags | 0x10 : port_ptr(port as u8).flags & ~0x10;
    }
    for (let village = 0; village < DISCOVERIES.count; village++) {
        discovery_ptr(village as u8).flags = knows_all ? discovery_ptr(village as u8).flags | 0x40 : discovery_ptr(village as u8).flags & ~0x40;
    }
    for (let id = 1; id < FLEETS.count; id++) {
        g.fleets(id as u8).flags = 0;
    }
}

/** The tile of the world at this place, as the game counts latitude and longitude. */
export const place = (latitude: number, longitude: number): { x: u16; y: u16 } =>
    ({ x: Math.round((longitude * 6 + 2 * 2160 - 0x7BD) % 2160) as u16, y: Math.round(640 - latitude * 57 / 8) as u16 });

/** The hero comes to sea there. `month`, `day`: from 1 on. */
export function go_to(at: { x: u16; y: u16 }, month: number, day: number, hour = 12, weather = 0): void {
    Object.assign(g.hero_fleet, { ...at, heading: 2, flags: 1 });
    Object.assign(g.date, { month: month - 1, day: day - 1 });
    g.time_tick = 3 * hour as u8;
    g.weather = weather as u8;
    sea_view_recentre();
    sea_enter();
}

function photograph({ x, y, w, h }: typeof VIEW): Picture {
    const pixels = screen.readCopy(), levels = dac.readCopy(), rgb = new Uint8Array(3 * w * h);
    for (let i = 0; i < w * h; i++) {
        const color = pixels[(y + Math.floor(i / w)) * SCREEN_W + x + i % w]!;
        rgb.set(levels.subarray(3 * color, 3 * color + 3).map((level) => level * 255 / 63), 3 * i);
    }
    return { w, h, rgb };
}

class Photographed extends Error {}

/** The picture of one of the maps, when it waits for a key. `show` opens it; Enter chooses the place in the overview. The game ends there. */
function photograph_map(show: () => void): Picture {
    let is_shown = false, picture: Picture | undefined;
    host.attach(new class extends Player {
        public override key(ah: number): number {
            if (is_shown) {
                picture = photograph(VIEW);
                throw new Photographed();
            }
            return super.key(ah);
        }
    }([ENTER]));
    setSceneShown(() => {
        is_shown = true;
    });
    try {
        show();
    } catch (e) {
        if (!(e instanceof Photographed)) {
            throw e;
        }
    }
    setSceneShown(undefined);
    return picture!;
}

/** The village that is nearest to this tile of the world. */
function nearest_village({ x, y }: { x: u16; y: u16 }): DiscoveryId {
    const distance = (id: number): number => Math.hypot(discovery_ptr(id as u8).x - x, discovery_ptr(id as u8).y - y);
    return Array.from({ length: DISCOVERIES.count }, (_, id) => id).sort((a, b) => distance(a) - distance(b))[0] as DiscoveryId;
}

/** Several pictures of the same size on one sheet. */
function sheet(pictures: readonly Picture[], columns: number, scale: number): Picture {
    const GAP = 6, [first] = pictures;
    const [w, h] = [first!.w, first!.h].map((size) => size * scale + GAP) as [number, number];
    const [width, height] = [Math.min(columns, pictures.length) * w - GAP, Math.ceil(pictures.length / columns) * h - GAP], rgb = new Uint8Array(3 * width * height).fill(70);
    pictures.forEach((picture, n) => {
        for (let y = 0; y < picture.h * scale; y++) {
            for (let x = 0; x < picture.w * scale; x++) {
                const from = 3 * (Math.floor(y / scale) * picture.w + Math.floor(x / scale));
                rgb.set(picture.rgb.subarray(from, from + 3), 3 * ((Math.floor(n / columns) * h + y) * width + n % columns * w + x));
            }
        }
    });
    return { w: width, h: height, rgb };
}

if (import.meta.main) {
    onlyArguments(["--columns=", "--scale="], Infinity);
    const [file, ...rest] = process.argv.slice(2);
    const number = (name: string, usual: number): number => Number(rest.find((one) => one.startsWith(`--${name}=`))?.split("=")[1] ?? usual);
    const pictures = rest.filter((one) => !one.startsWith("--")).map((one) => {
        const [latitude, longitude, date, ...more] = one.split(",");
        const [month, day] = date!.split("-").map(Number) as [number, number];
        start_at_sea(!more.includes("unknown"));
        setOption("detailed_land", !more.includes("off"));
        const at = place(Number(latitude), Number(longitude));
        go_to(at, month, day, Number(more.find((word) => /^\d+$/.test(word)) ?? 12), more.includes("fog") ? FOG : 0);
        if (more.includes("ship")) {
            sea_view_redraw();
        }
        if (more.includes("chart")) {
            for (let i = 0; i < 45 * 12; i++) {
                g.set_explored_grid(Math.floor(i / 12) as u16, i % 12 as u16, i % 12 < 11 ? 0xFF : 0xC0);
            }
            return photograph_map(chart_command);
        }
        if (more.includes("treasure")) {
            const map = 0 as ItemId;
            item_ptr(map).stat = nearest_village(at);
            return photograph_map(() => item_use_treasure_map(map));
        }
        return photograph(more.includes("screen") ? WHOLE : VIEW);
    });
    const { w, h, rgb } = sheet(pictures, number("columns", 2), number("scale", 1));
    writeFileSync(file!, png(w, h, rgb));
}
