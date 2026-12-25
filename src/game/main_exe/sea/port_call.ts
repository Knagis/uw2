// Navigation > Port Call: the hero's fleet is beside a port and goes in. What the voyage was good for is counted then: experience for everybody (JohanLi's levels.md).
import { G, g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { ID_NONE, MATES_MOST, PORT_SUPPLY_FIRST, USED_SHIPS } from "../../gen/limits.ts";
import { UsedShips } from "../../gen/types.ts";
import { MAP_WIDTH } from "../../kl/gfx/tile.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { snd_sfx_silence } from "../../kl/snd/effects.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { s16, u16, u8, udiv16 } from "../../x86/int.ts";
import { crew_say_first_mate_first, Post } from "../core/crew.ts";
import { journal_add_entry, LogKind } from "../core/journal.ts";
import { level_add_exp, level_navigation_up } from "../core/levels.ts";
import { text_print_message } from "../core/messages.ts";
import { person_ptr, port_economy_ptr, port_ptr, ship_type_ptr, used_ships_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { town_enter } from "../port/walk.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ui_window_close } from "../ui/window.ts";
import { nav_mark_charted_nodes } from "./chart.ts";
import { fleet_in_window, port_find_at_position, tile_in_window } from "./nearby.ts";
import { SeaState } from "./sea_state.ts";

const IS_THIS_OK = 365; // "We're going to stop in %s."
const KNOWN = 0x10, VISITED = 0x40; // port_t.flags
const WEATHER = 0x3F; // g.weather: storm, calm or fog; rats, scurvy

// ------------------------------------------------------------ what the voyage was good for
/** person_t: navigation level and experience. */
const SEA_LEVEL = 0x1C, SEA_EXP = 0x1E;

/** The hero or a mate has learned something on the voyage. */
function has_learned(id: PersonId, experience: s16, is_mate: s16): void {
    const person = person_ptr(id);
    if (level_add_exp(u16(person.p + SEA_LEVEL), u16(person.p + SEA_EXP), person, experience) !== 0) {
        gameEvent?.({ kind: "levelGained", person: id, skill: "navigation", level: person.sea_level });
        level_navigation_up(is_mate, person);
    }
}

const square = (n: u16): s16 => s16(n * n);

/**
 * The longer the voyage, the more: the days squared, and twice that for the hero, his captains and his first mate, with option `mate_jobs` his chief navigator in place of the first mate. But not more
 * than 100 days count, and 70 for those.
 */
function everybody_has_learned(): void {
    const days = g.days_at_sea;
    const in_command = s16(2 * square(uint_min(days, 70)));
    const others = square(uint_min(days, 100));
    const officer = opt.mate_jobs ? Post.chief_navigator : Post.first_mate;
    has_learned(g.hero_id, in_command, 0);
    for (let i = 0; i < MATES_MOST; i++) {
        const mate = g.mate_roster(i);
        if (mate !== ID_NONE) {
            const { post } = person_ptr(mate);
            has_learned(mate, post === Post.captain || post === officer ? in_command : others, 1);
        }
    }
}

// ------------------------------------------------------------ used ships
const SHIPYARD_MODELS = 8, OFFERS = 5;

/** Moves the first `count` offers one place further, so that the first is free. */
function make_room(count: number): void {
    for (let i = count; i > 0; i--) {
        ds.write(used_ships_ptr(u8(i)).p, ds.readCopy(used_ships_ptr(u8(i - 1)).p, UsedShips.size));
    }
}

/** Five used ships for the shipyard of this port: three that could be built here, and two which depend on how rich it is. */
function new_offer(): void {
    const stock = used_ships_ptr(0);
    stock.port = g.cur_port;
    for (let i = 0; i < OFFERS; i++) {
        stock.set_types(i, ID_NONE);
    }
    const economy = port_economy_ptr(g.cur_port);
    const models = g.shipyard_model_rows(economy.shipyard_level);
    let can_build: u16 = 0;
    for (let i = 0; i < SHIPYARD_MODELS; i++) {
        const type = models.type(i);
        if (type !== ID_NONE && ship_type_ptr(type).industry_div10 * 10 <= economy.industry) {
            can_build++;
        }
    }
    let offered: u16 = 0;
    for (let i = 0; i < 3 && can_build !== 0; i++) {
        stock.set_types(offered++, models.type(rand_n(can_build)));
    }
    for (let i = 0; i < 2; i++) {
        stock.set_types(offered++, g.used_ship_shared_models(rand_n(u16(udiv16(uint_min(economy.commerce, 680), 40) + 1))));
    }
}

/**
 * The used ships for sale in the current port. The offers of the last three ports are kept. Of the models that the shipyard can build the first ones in its list are taken,
 * as many as there are: in two lists they aren't in the order of the industry that they need, so it can offer one that it can't build yet.
 */
function put_used_ships_on_offer(): void {
    for (let i = 0; i < USED_SHIPS.count; i++) {
        const { port, p } = used_ships_ptr(i);
        if (port === g.cur_port) {
            const offer = ds.readCopy(p, UsedShips.size);
            make_room(i);
            ds.write(used_ships_ptr(0).p, offer);
            return;
        }
    }
    make_room(USED_SHIPS.count - 1);
    new_offer();
}

// ------------------------------------------------------------ into the port
/** The hero arrives in the current port: he knows it now, the weather, rats and scurvy are forgotten, everybody gets his experience, and there are used ships. @addr 0FC4:BD4B */
export function port_arrive(): void {
    port_ptr(g.cur_port).flags |= KNOWN | VISITED;
    g.sea_state |= SeaState.anchored;
    g.weather = u8(g.weather & ~WEATHER);
    snd_sfx_silence();
    everybody_has_learned();
    nav_mark_charted_nodes();
    if (g.cur_port < PORT_SUPPLY_FIRST) {
        put_used_ships_on_offer();
    }
}

/** "Commodore, we're going to stop in Lisbon. Is this OK?" About the current port. True: YES. @addr 0FC4:BF81 */
export function sea_ask_enter_port(): boolean {
    crew_say_first_mate_first();
    text_print_message(IS_THIS_OK, port_ptr(g.cur_port).name);
    const yes = ui_yes_no() !== 0;
    ui_window_close();
    return yes;
}

const PLACES = 12;
const PORT = 0x74, SUPPLY_PORT = 0x78; // tiles: the upper left ones
const in_map = (at: s16): boolean => at >= 0 && at < MAP_WIDTH;

/**
 * Port Call: looks for a port that the hero knows on the tiles beside the fleet, not at its corners, and goes in if the player says YES; then g.cur_port is that port. It even
 * goes on looking afterwards, now in the map of the town, where none of these tiles is in that place. @addr 0FC4:BFAE
 */
export function sea_cmd_port_call(): void {
    const { column, row } = fleet_in_window();
    g.port_adjacent_ptr = G.port_adjacent_offsets;
    for (let i = 0; i < PLACES; i++) {
        const [dx, dy] = [ds.rds8(g.port_adjacent_ptr), ds.rds8(g.port_adjacent_ptr + 1)];
        const [x, y] = [s16(column + dx), s16(row + dy)];
        if (in_map(x) && in_map(y) && [PORT, SUPPLY_PORT].includes(tile_in_window(x, y))) {
            const fleet = g.hero_fleet;
            g.cur_port = u8(port_find_at_position(u16(fleet.x + dx), u16(fleet.y + dy)));
            if (!sea_ask_enter_port()) {
                g.cur_port = ID_NONE;
                return;
            }
            g.sea_state |= SeaState.anchored;
            journal_add_entry(LogKind.arrived, g.days_at_sea, g.cur_port, 0, 0);
            port_arrive();
            town_enter();
        }
        g.port_adjacent_ptr = u16(g.port_adjacent_ptr + 2);
    }
}
