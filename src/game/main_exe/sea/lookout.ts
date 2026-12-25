// The lookout: ports and villages that come in sight, and the places where something strange happens (sea.md section 8).
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId, PortId } from "../../gen/ids.ts";
import { DISCOVERIES, ID_NONE, PORTS, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { file_close, file_read, file_seek } from "../../kl/fileio/file.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n, uint_max, uint_min } from "../../kl/math.ts";
import { text_puts } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { le16, lt16, mul16, s16, u16, u8 } from "../../x86/int.ts";
import { mates } from "../core/crew.ts";
import { file_open_or_exit } from "../core/files.ts";
import { journal_add_entry, LogKind } from "../core/journal.ts";
import { text_print_message } from "../core/messages.ts";
import { discovery_ptr, fame_ptr, person_ptr, port_economy_ptr, port_ptr } from "../core/tables.ts";
import { MOST_FAME } from "../port/collector.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_window_close } from "../ui/window.ts";
import { fleet_within_radius } from "./nearby.ts";
import { Weather, weather_now } from "./sea_state.ts";
import { sea_event_dispatch, sea_lookout_window } from "./sea_events.ts";
import { sea_draw_tiles } from "./sea_tiles.ts";
import { worldmap_build_window } from "./world_map.ts";

const CLOSE = 2; // tiles: nobody can overlook that
const VIEW = 24; // tiles: the part of the map that is on the screen

/** port_t.flags and discovery_t.flags. Places with one of the other bits aren't looked for. */
const PORT_KNOWN = 0x10, PORT_HIDDEN = 0x20;
const VILLAGE_SEEN = 0x40, NOT_IN_THIS_GAME = 0x80;

const EVENTS = 10;
const EVENT_SIZE = 5; // in MONSTER.DAT: x, y, kind

const FAME = { discovery: 50, per_region: 25 } as const;
const MORE_FAMOUS = 476; // MESSAGE.DAT

/**
 * Could the lookout see this place now? Not in fog; it must be at most `range` tiles away, and within the 24 x 24 tiles that the screen shows.
 * @addr 2DFF:3495
 */
export function sea_lookout_candidate(range: s16, x: u16, y: u16): boolean {
    const is_in_view = (at: u16, first: u16): boolean => le16(first, at) && lt16(at, first + VIEW);
    return weather_now() !== Weather.fog && fleet_within_radius(range, x, y) && is_in_view(x, g.view_x) && is_in_view(y, g.view_y);
}

/**
 * The lookout has found a port (`index`) or a village, and the hero's fame grows: by 25 for each step of the port's region, or by 50 for a supply
 * port or a village. @addr 2DFF:304A
 */
export function sea_announce_sighting(is_village: s16, index: s16): void {
    let fame: u16 = FAME.discovery;
    worldmap_build_window(g.window_block); // with the new place on it
    mouse_hide();
    sea_draw_tiles();
    const [left, right] = [g.text_left, g.text_right];
    sea_lookout_window();
    if (is_village === 0) {
        text_printf(G.str_port_found, port_ptr(u8(index)).name);
        if (index < PORT_SUPPLY_FIRST) {
            fame = u16(mul16(FAME.per_region, port_economy_ptr(u8(index)).region));
        }
    } else {
        text_puts(G.str_village_found);
    }
    if (fame !== 0) {
        const hero = fame_ptr(g.hero_id);
        hero.adventure = u16(hero.adventure + uint_min(u16(MOST_FAME - hero.adventure), fame));
        text_print_message(MORE_FAMOUS, fame);
    }
    ui_wait_key_caret();
    ui_window_close();
    mouse_show();
    [g.text_left, g.text_right] = [left, right];
}

/** Does the lookout see this place, with the best intuition on board? */
function look_at({ x, y }: { readonly x: u16; readonly y: u16 }, intuition: number): "seen" | "overlooked" | "out of sight" {
    if (fleet_within_radius(CLOSE, x, y)) {
        return "seen";
    }
    if (!sea_lookout_candidate(s16(uint_max(g.lookout_range, CLOSE)), x, y)) {
        return "out of sight";
    }
    return rand_n(200) < intuition ? "seen" : "overlooked";
}

/** What happens at the place number `i`, where the fleet is. The next one of MONSTER.DAT takes its place. */
function meet(i: u16): void {
    const at = u16(2 * i);
    g.set_sea_event_pos(at, 0);
    g.set_sea_event_pos(u16(at + 1), 0);
    sea_event_dispatch(g.sea_event_type(i));
    const file = file_open_or_exit(G.str_monster_dat);
    file_seek(file, g.sea_event_queue_pos * EVENT_SIZE, 0);
    file_read(file, u16(G.sea_event_pos + u16(2 * at)), 4);
    file_read(file, u16(G.sea_event_type + i), 1);
    file_close(file);
    g.sea_event_queue_pos = u8(g.sea_event_queue_pos + 1);
}

/**
 * Every 20 minutes at sea. If the fleet is exactly at one of ten places, something strange happens. Otherwise the lookout looks for ports that the
 * hero doesn't know, then for villages. He finds what is at most 2 tiles away; what is farther, but in sight (sea_lookout_candidate), with a chance of
 * half the best intuition on board in percent. Only the first place in sight counts: while he fails to see it, he sees no other one.
 * @addr 2DFF:34E9
 */
export function sea_lookout_tick(): void {
    if (g.cur_port !== ID_NONE) {
        return;
    }
    const { x, y } = g.hero_fleet;
    for (let i = 0; i < EVENTS; i++) {
        if (g.sea_event_pos(2 * i) === x && g.sea_event_pos(2 * i + 1) === y) {
            meet(i);
            return;
        }
    }

    const intuition = Math.max(g.hero.intuition, ...mates().map((mate) => person_ptr(mate).intuition));
    for (let id: PortId = 0; id < PORTS.count; id++) {
        const port = port_ptr(id);
        if (port.flags & (PORT_KNOWN | PORT_HIDDEN)) {
            continue;
        }
        const look = look_at(port, intuition);
        if (look === "seen") {
            journal_add_entry(LogKind.port_found, id, 0, 0, 0);
            port.flags |= PORT_KNOWN;
            gameEvent?.({ kind: "portSighted", port: id });
            sea_announce_sighting(0, id);
        }
        if (look !== "out of sight") {
            return;
        }
    }
    for (let id: DiscoveryId = 0; id < DISCOVERIES.count; id++) {
        const place = discovery_ptr(id);
        if (place.flags & (VILLAGE_SEEN | NOT_IN_THIS_GAME)) {
            continue;
        }
        const look = look_at(place, intuition);
        if (look === "seen") {
            place.flags |= VILLAGE_SEEN;
            gameEvent?.({ kind: "villageSighted", discovery: id });
            sea_announce_sighting(1, 0);
        }
        if (look !== "out of sight") {
            return;
        }
    }
}
