// A saved moment of the running game, as plain data (decomp repo, docs/port/architecture.md 12.4 P1): all of the PC's memory, and what the
// port keeps outside of it. It can be copied to another thread or stored, and another process can go on from it.
//
// `npm run check` looks for variables of the game's thread that are missing here (scripts/unsaved.ts).
import { mouse_attach } from "../kl/input/pointer.ts";
import { shown_pictures } from "../kl/gfx/tile.ts";
import { text_pen } from "../kl/text/console.ts";
import { pal_cycle_attach } from "../kl/pal/cycle.ts";
import { assets, type Piece } from "../machine/assets.ts";
import { dos, type DosState } from "../machine/dos.ts";
import { dosMemory, type DosMemoryState } from "../machine/dosmem.ts";
import { ems, type EmsState } from "../machine/ems.ts";
import { type DrawContext, gfxContext } from "../machine/gfx_trace.ts";
import { ram, RAM_SIZE } from "../machine/mem.ts";
import { type ItemLabels, itemLabels } from "../machine/menu_trace.ts";
import { speakers } from "../machine/speakers.ts";
import { dac, type RegisterValues, screen, vga } from "../machine/vga.ts";
import { shown_on_map } from "./battle/battle_scene.ts";
import { locals, type LocalsState, type ResumePoint } from "./core/resume.ts";
import { merchants_given_up } from "./battle/given_up.ts";
import { head_start } from "./battle/head_start.ts";
import { job_terms } from "./port/job_terms.ts";
import { market_month } from "./port/market_month.ts";
import { port_notes } from "./port/port_notes.ts";
import { recent_jobs } from "./port/recent_jobs.ts";
import { royal } from "./port/royal_terms.ts";
import { ruler_ships } from "./port/ruler_ships.ts";
import { shown_sprites } from "./port/town_draw.ts";
import { chart_cursor } from "./sea/chart.ts";
import { hero_course } from "./sea/course.ts";
import { fleet_courses } from "./sea/fleet_courses.ts";
import { wheel_reading } from "./sea/wheel_position.ts";
import { slot_memory } from "./ui/menu_memory.ts";
import { fleet_careers } from "./world/fleet_careers.ts";

/** Something that can be saved and brought back. */
export interface Saves<T> {
    save(): T;
    restore(state: T): void;
}
/** The states of everything that exists once in the game's thread. */
interface Parts {
    /** All of the PC's memory. */
    memory: Uint8Array;
    // the graphics card
    screen: Uint8Array;
    palette: Uint8Array;
    vga: RegisterValues;
    // what DOS and the EMS driver know
    dos: DosState;
    dosMemory: DosMemoryState;
    ems: EmsState;
    // the game's functions
    locals: LocalsState;
    // for those who draw, play or read aloud in their own way
    assets: readonly Piece[];
    text_pen: ReturnType<typeof text_pen.save>;
    shown_sprites: ReturnType<typeof shown_sprites.save>;
    shown_on_map: ReturnType<typeof shown_on_map.save>;
    gfxContext: readonly DrawContext[];
    itemLabels: readonly ItemLabels[];
    speakers: ReturnType<typeof speakers.save>;
    /** Option `detailed_land`: which cells of the map view show another picture than that of their tile. */
    shown_pictures: ReturnType<typeof shown_pictures.save>;
    /** Option `menus_remember`: where the list of saved games begins. */
    slot_memory: ReturnType<typeof slot_memory.save>;
    /** Option `wheel_position`: the last reading under the wheel. */
    wheel_reading: ReturnType<typeof wheel_reading.save>;
    /** Option `charting_needs_cartography`: where the frame was last on the world map. */
    chart_cursor: ReturnType<typeof chart_cursor.save>;
    /** Options `market_purse`, `market_stock`, `market_two_levels`: what the Markets have paid and sold this month, and their second price levels. */
    market_month: ReturnType<typeof market_month.save>;
    /** Option `guild_jobs`: what the hero has agreed to. */
    job_terms: ReturnType<typeof job_terms.save>;
    /** Options `dearer_ports`, `earned_ships`: which ports have brought the hero trade fame, and his gold in the Shipyards. */
    port_notes: ReturnType<typeof port_notes.save>;
    /** Option `guild_jobs`: the last jobs that he has taken. */
    recent_jobs: ReturnType<typeof recent_jobs.save>;
    /** Option `royal_missions`: what the ruler wants, and the last refusal that he has overlooked. */
    royal: ReturnType<typeof royal.save>;
    /** Option `ruler_ships`: for which titles the ruler still has a ship. */
    ruler_ships: ReturnType<typeof ruler_ships.save>;
    /** Option `merchant_gives_up_fame`: who has already given up this month. */
    merchants_given_up: ReturnType<typeof merchants_given_up.save>;
    /** Option `flee_head_start`: from whom the hero has just got away. */
    head_start: ReturnType<typeof head_start.save>;
    /** Option `navigator_routes`: the way to the fleet's destination. */
    hero_course: ReturnType<typeof hero_course.save>;
    /** Option `livelier_seas`: those of the computer's fleets, and who is planning one. */
    fleet_courses: ReturnType<typeof fleet_courses.save>;
    /** Option `livelier_seas`: what the nations' fleets have to remember. */
    fleet_careers: ReturnType<typeof fleet_careers.save>;
}

export const PARTS: { readonly [K in keyof Parts]: Saves<Parts[K]> } = {
    memory: { save: () => ram.readCopy(0, RAM_SIZE), restore: (memory) => ram.write(0, memory) },
    palette: { save: () => dac.readCopy(), restore: (levels) => dac.write(levels) },
    screen, vga, dos, dosMemory, ems, locals, assets, text_pen, shown_sprites, shown_on_map, gfxContext, itemLabels, speakers, shown_pictures, slot_memory, wheel_reading,
    chart_cursor, market_month, job_terms, port_notes, recent_jobs, royal, ruler_ships, merchants_given_up, head_start, hero_course, fleet_courses, fleet_careers,
};

/** H, S: the states of the device behind `host` and of the sound driver. */
export interface Snapshot<H, S> {
    /** Where in the program the game goes on. */
    readonly from: ResumePoint;
    readonly parts: Parts;
    readonly device: H;
    readonly sound: S;
}

/** Only possible where `resumable` says so (core/resume.ts). */
export function takeSnapshot<H, S>(from: ResumePoint, device: Saves<H>, sound: Saves<S>): Snapshot<H, S> {
    const parts = Object.fromEntries(Object.entries(PARTS).map(([name, part]) => [name, part.save()])) as unknown as Parts;
    return { from, parts, device: device.save(), sound: sound.save() };
}

/**
 * Brings everything back. The program must have been loaded (loadMainResources), and the device must be the one behind `host`. The game goes on
 * with main(snapshot.from). The snapshot stays as it is and can be used again.
 */
export function restoreSnapshot<H, S>(snapshot: Snapshot<H, S>, device: Saves<H>, sound: Saves<S>): void {
    for (const [name, part] of Object.entries(PARTS)) {
        (part as Saves<unknown>).restore(snapshot.parts[name as keyof Parts]);
    }
    device.restore(snapshot.device);
    sound.restore(snapshot.sound);
    pal_cycle_attach();
    mouse_attach();
}
