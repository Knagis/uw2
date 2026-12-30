// New game setup (core.md section 3).
import {
    DISCOVERIES_ACTIVE, DISCOVERIES_RANDOM, ITEM_MAP_FIRST, ITEM_TREASURE_COUNT, ITEM_TREASURE_FIRST, LOG_SIZE,
} from "../../gen/limits.ts";
import { G, g } from "../../gen/globals.ts";
import { file_close, file_read_far_at } from "../../kl/fileio/file.ts";
import { mouse_set_speed } from "../../kl/input/mouse.ts";
import { ls11_decode_far, ls11_decode_near, ls11_read_dict } from "../../kl/ls11/ls11.ts";
import { rand_n } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { plainText } from "../../machine/text_trace.ts";
import { u16, type u32, u8 } from "../../x86/int.ts";
import { merchants_given_up } from "../battle/given_up.ts";
import { head_start } from "../battle/head_start.ts";
import { job_terms } from "../port/job_terms.ts";
import { market_month } from "../port/market_month.ts";
import { port_notes } from "../port/port_notes.ts";
import { recent_jobs } from "../port/recent_jobs.ts";
import { royal } from "../port/royal_terms.ts";
import { ruler_ships } from "../port/ruler_ships.ts";
import { chart_cursor, chart_init_new_game, sea_view_recentre } from "../sea/chart.ts";
import { hero_course } from "../sea/course.ts";
import { fleet_courses } from "../sea/fleet_courses.ts";
import { fleet_careers } from "../world/fleet_careers.ts";
import { use_resume_date } from "./calendar.ts";
import { file_open_or_exit, snr_open_files } from "./files.ts";
import { game_set_hero_record_ptrs } from "./hero.ts";
import { discovery_ptr, item_ptr, port_ptr } from "./tables.ts";

const DISABLED = 0x80; // discovery_t.flags

/** Picks the discoveries of this game: 50 of 98 exist, and 10 of the others become treasure map sites. @addr 0FC4:6762 */
export function newgame_select_discoveries(): void {
    for (let i = 0; i < DISCOVERIES_RANDOM; i++) {
        discovery_ptr(i).flags |= DISABLED;
    }

    for (let n = 0; n < DISCOVERIES_ACTIVE; ) {
        const d = discovery_ptr(u8(rand_n(DISCOVERIES_RANDOM)));
        if (d.flags & DISABLED) {
            d.flags &= ~DISABLED;
            n++;
        }
    }

    for (let n = 0; n < ITEM_TREASURE_COUNT; ) {
        const id = u8(rand_n(DISCOVERIES_RANDOM));
        const d = discovery_ptr(id);
        if (d.flags & DISABLED && d.item < ITEM_TREASURE_FIRST) {
            d.item = ITEM_TREASURE_FIRST + n; // what is buried there
            item_ptr(ITEM_MAP_FIRST + n).stat = id; // the map that leads to it
            n++;
        }
    }
}

/**
 * Makes a new game of the freshly loaded state tables, for the hero in g.hero_id. The random numbers come from the general generator,
 * so they depend on how long the player has been in the menus. @addr 0FC4:6856
 */
export function newgame_init(): void {
    game_set_hero_record_ptrs();
    g.hero_fleet.flags |= FLEET_ACTIVE;
    g.hero.luck = u8(rand_n(101)); // not a table size
    g.cur_port = g.hero_fleet.home_port;
    port_ptr(g.cur_port).flags |= PORT_KNOWN;
    newgame_select_discoveries();
    sea_view_recentre();
    game_init_runtime_state();
    chart_init_new_game();
    const log = mem_get_seg(g.log_buffer_handle);
    for (let i = 0; i < LOG_SIZE; i++) {
        ram.wr8(log, i, 0xFF);
    }
    gameEvent?.({
        kind: "newGame", hero: g.hero_id, port: g.cur_port,
        name: `${plainText(u16(g.hero.given_name))} ${plainText(u16(g.hero.family_name))}`,
    });
}

const FLEET_ACTIVE = 0x01; // fleet_t.flags
const PORT_KNOWN = 0x50; // port_t.flags

/** Where the digit is in G.str_event_dat. */
const EVENT_DIGIT = 7;

/** What a new game and a loaded one have in common: everything that isn't in the state tables. @addr 0FC4:6728 */
export function game_init_runtime_state(): void {
    use_resume_date();
    snr_open_files();
    game_load_world_data();
    const steps = u16((g.mouse_sensitivity + 2) * 2);
    mouse_set_speed(steps, steps);
    ds.wr8(G.str_event_dat + EVENT_DIGIT, u8(0x31 + g.hero_id));
    chart_cursor.cell = undefined;
    hero_course.course = undefined;
    fleet_courses.forget();
    fleet_careers.forget();
    market_month.forget();
    job_terms.forget();
    port_notes.forget();
    recent_jobs.forget();
    merchants_given_up.forget();
    head_start.forget();
    royal.forget();
    ruler_ships.forget();
}

/** Entries of DATA1.LZW. */
const NAV_GRAPH = 4, NAV_NODE_COUNT = 5, COAST_TABLE = 10, POSITION_HASH = 12, TITLES = 16, TITLES_ALI = 17, BIGTILE_TABLE = 18;
const ALI = 5;

/** Bytes of one wind table. */
export const WINDS = 0x1C2;

/** Loads the tables of the world map, the navigation points, the titles, and the winds of the season (April to September or not). @addr 0FC4:657A */
export function game_load_world_data(): void {
    withBuffer(0x100, (dict) => {
        const fd = file_open_or_exit(G.str_data1_lzw);
        ls11_read_dict(fd, dict);
        const decode = (entry: u16, seg: u16, limit: u16): u16 => ls11_decode_far(fd, seg, 0, limit, entry, dict);
        ls11_decode_near(fd, G.nav_node_count, 0, NAV_NODE_COUNT, dict);
        decode(NAV_GRAPH, mem_get_seg(g.nav_graph_handle), 0);
        decode(COAST_TABLE, segment(g.coast_table), 0x200);
        decode(POSITION_HASH, segment(g.position_hash), 0x200);
        ls11_decode_near(fd, G.noble_titles, 81, g.hero_id === ALI ? TITLES_ALI : TITLES, dict);
        decode(BIGTILE_TABLE, segment(g.bigtile_table), 0x400);
        file_close(fd);
    });
    const fd = file_open_or_exit(G.str_windcur_dat);
    const summer = g.date.month >= 3 && g.date.month < 9;
    file_read_far_at(fd, segment(g.wind_table_ptr), u16(g.wind_table_ptr), WINDS, summer ? 0 : WINDS);
    file_read_far_at(fd, segment(g.current_table_ptr), u16(g.current_table_ptr), WINDS, 2 * WINDS);
    file_close(fd);
}

const segment = (pointer: u32): u16 => u16(pointer >>> 16);
