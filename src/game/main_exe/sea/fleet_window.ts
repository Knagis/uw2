// Navigation > View (sea.md section 14): the player chooses a place in the view at sea, and the game says which port that is, or who sails there.
import { G, g } from "../../gen/globals.ts";
import type { NationId, PersonId, PortId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEET_SHIPS, ID_NONE, NATION_NONE, PORT_SUPPLY_FIRST, PORTS } from "../../gen/limits.ts";
import type { Fleet, Person } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { text_set_x, text_set_y } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, imul16, s16, u16, u8, urem16 } from "../../x86/int.ts";
import { first_mate_says, fleet_count_mates } from "../core/crew.ts";
import { menu_load, text_print_message } from "../core/messages.ts";
import { nation_ptr, person_ptr, port_ptr, ship_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { CONTROLLER, NATIONS_WITH_PORTS } from "../port/controller.ts";
import { is_ship } from "../port/ships.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_map_cursor } from "../ui/map_cursor.ts";
import { ui_window_close, ui_window_open } from "../ui/window.ts";
import { fleet_of, FleetKind, kind_of, nation_of } from "../world/fleets.ts";
import { fleet_calc_speed } from "./fleet_speed.ts";
import { fleet_list_at_tile, is_at_cell, TILE, VIEW_LEFT, VIEW_TILES, VIEW_TOP } from "./nearby.ts";
import { sea_note } from "./notes.ts";
import { direction_of, strength_of } from "./steps.ts";

const Message = {
    nobody: 215, supply_port: 380, really_pirates: 766, neutral_port: 930, port_of: 956, capital_of: 961, slow: 1401, fast: 1402, at_anchor: 1403,
} as const;

// ------------------------------------------------------------ the place
const KNOWN = 0x10; // port_t.flags

/** What sea_view_pick_tile returns in place of a person. */
const NOBODY: u8 = 0x80, ESC: u8 = 0xFF;

/** Says what the hero knows about a port: whose it is, and if it's a capital. */
function describe_port(id: PortId): void {
    const { name, flags } = port_ptr(id);
    if (id >= PORT_SUPPLY_FIRST) {
        sea_note(Message.supply_port, name);
        return;
    }
    const capital_of = NATIONS_WITH_PORTS.find((nation) => nation_ptr(nation).capital_port === id);
    const nation = flags & CONTROLLER;
    if (capital_of !== undefined) {
        sea_note(Message.capital_of, name, g.nation_names(capital_of));
    } else if (nation < NATION_NONE) {
        sea_note(Message.port_of, name, g.nation_names(nation));
    } else {
        sea_note(Message.neutral_port, name);
    }
}

/**
 * The player chooses a place, beginning at his own fleet. A port that he knows is described. Returns the commander of the fleet there, whom the player chooses if there are
 * several; NOBODY: there is none, or it was a port; ESC. @addr 1E5F:1880
 */
export function sea_view_pick_tile(): u8 {
    const { x, y } = g.hero_fleet;
    const here = s16(imul16(s16(y - g.view_y), VIEW_TILES) - g.view_x + x);
    const cell = ui_map_cursor(VIEW_LEFT, VIEW_TOP, VIEW_TILES, here, TILE, TILE, VIEW_TILES);
    if (cell < 0) {
        return ESC;
    }
    for (let id: PortId = 0; id < PORTS.count; id++) {
        const port = port_ptr(id);
        if (is_at_cell(cell, port) && port.flags & KNOWN) {
            describe_port(id);
            return NOBODY;
        }
    }
    const count = fleet_list_at_tile(cell);
    if (count === 0) {
        sea_note(Message.nobody);
        return NOBODY;
    }
    if (count === 1) {
        return u8(g.list_result(0));
    }
    const chosen = choose_from_list(List.commodore, count);
    return chosen === undefined ? NOBODY : u8(chosen);
}

// ------------------------------------------------------------ the fleet
const KINDS_MENU = 39, DIRECTIONS_MENU = 40; // MENU.DAT
const KINDS = 3, DIRECTIONS = 8, ENTRY_SIZE = 0x100;

/**
 * A fleet that has just found out that there is no way to where it wants to go has the heading 255 (option `fleet_no_way_heading`). The original looks for its name far behind its
 * list, on the stack and then around the end of the segment at its beginning. There are only zeros, so View says nothing about the direction.
 */
const NO_WAY = 255, NAME_OF_NO_WAY = 0x0004;

/** The nation that a commander seems to sail for. Pirates show the flag of another one, always the same. */
function flag_of(id: PersonId, { nation_flags }: Person): NationId {
    const nation = nation_flags & 0xF;
    return nation === NATION_NONE ? urem16(id, NATIONS_WITH_PORTS.length) as NationId : nation as NationId;
}

/** How fast a fleet sails, in half knots. The original mixes up direction and strength of wind and current: option `view_speed`. */
function speed_of(fleet: Fleet): u8 {
    const { wind, current } = g;
    return opt.view_speed
        ? fleet_calc_speed(direction_of(wind), strength_of(wind), fleet, direction_of(current), strength_of(current))
        : fleet_calc_speed(wind & 7, wind >> 3, fleet, current & 7, current >> 3);
}

/** The names of a fleet's ships, in two columns. */
function write_ships(fleet: Fleet): void {
    text_set_y(152);
    g.text_line_height = 16;
    let is_second = false;
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const slot = fleet.ships(i);
        if (is_ship(slot)) {
            text_set_x(is_second ? 33 : 15);
            text_printf(G.fmt_view_ship, ship_ptr(slot.ship).name);
            if (is_second) {
                text_printf(G.str_view_newline);
            }
            is_second = !is_second;
        }
    }
}

/** Does a mate see through the false flag of pirates? The cleverest one counts. Nobody doubts the flag of Antonio Khan, the leader of the pirates. */
function mate_knows_better(commander: Person): boolean {
    const { fleet } = commander;
    if (nation_of(fleet) !== NATION_NONE || fleet === FLEET_PIRATE_FIRST) {
        return false;
    }
    const count = u8(fleet_count_mates());
    let cleverest: u8 = 0;
    for (let i = 0; i < count; i++) {
        cleverest = Math.max(cleverest, person_ptr(u8(g.list_result(i))).knowledge) as u8;
    }
    return rand_n(90) < cleverest;
}

/** The window about the fleet of this commander. `kinds`, `directions`: addresses of the two menus. */
function show_fleet(id: PersonId, kinds: u16, directions: u16): void {
    const commander = person_ptr(id);
    const fleet = fleet_of(id);
    const nation = flag_of(id, commander);
    const place = kind_of(commander.fleet);
    const kind = ds.rd16(kinds + 2 * (place === 0 ? 0 : place < FleetKind.convoy ? 1 : 2));

    ui_window_open(13, 32, 38, 216, 1);
    g.text_left = 15;
    g.text_right = 51;
    text_set_y(48);
    text_printf(G.fmt_view_commander, commander.given_name, commander.family_name);
    text_printf(G.fmt_view_fleet, g.nation_adjectives(nation), kind);
    const knots = idiv16(speed_of(fleet), 2);
    g.text_y = u16(g.text_y + 18);
    if (knots === 0) {
        text_print_message(Message.at_anchor, commander.family_name);
    } else {
        text_print_message(knots < 10 ? Message.slow : Message.fast, knots);
    }
    const { heading } = fleet;
    text_printf(G.fmt_view_direction, ds.rd16(heading === NO_WAY ? NAME_OF_NO_WAY : u16(directions + 2 * heading)));
    write_ships(fleet);
    ui_wait_key_caret();
    ui_window_close();
    g.text_line_height = 18;
    if (mate_knows_better(commander)) {
        first_mate_says(Message.really_pirates, kind, g.nation_names(nation));
    }
}

/** Navigation > View: one place after another, until Esc. @addr 1E5F:1A09 */
export function sea_view_fleet_window(): void {
    withBuffer(2 * DIRECTIONS + 2 * KINDS + 2 * ENTRY_SIZE, (directions) => {
        const kinds = u16(directions + 2 * DIRECTIONS);
        const texts = u16(kinds + 2 * KINDS);
        menu_load(KINDS_MENU, kinds, texts);
        menu_load(DIRECTIONS_MENU, directions, u16(texts + ENTRY_SIZE));
        for (let chosen = sea_view_pick_tile(); chosen !== ESC; chosen = sea_view_pick_tile()) {
            if (chosen !== NOBODY) {
                show_fleet(chosen, kinds, directions);
            }
        }
    });
}
