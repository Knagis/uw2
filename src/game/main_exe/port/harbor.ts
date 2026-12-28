// The Harbor: setting sail, and everything before and around it (port.md section 6). Supplies are in harbor_supply.ts, the dock in moor.ts.
import { G, g } from "../../gen/globals.ts";
import type { PersonId, ShipSlotId } from "../../gen/ids.ts";
import { ID_NONE, MATES_MOST, NATION_NONE, PORT_SUPPLY_FIRST, PORTS } from "../../gen/limits.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { gfx_sea_view_wipe } from "../../kl/gfx/tile.ts";
import { mouse_get_motion } from "../../kl/input/mouse.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { pal_fade_to_black, pal_fade_to_target } from "../../kl/pal/fade.ts";
import { str_cmp, str_copy } from "../../kl/str.ts";
import { text_set_pos } from "../../kl/text/console.ts";
import { call_handler } from "../../machine/far_call.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, imul16, s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { ldiv, uldiv } from "../../x86/longmath.ts";
import { save_automatically } from "../core/auto_save.ts";
import { crew_say_first_mate_first, fleet_list_free_mates, Post } from "../core/crew.ts";
import { journal_add_entry, LogKind } from "../core/journal.ts";
import { text_print_message } from "../core/messages.ts";
import { nation_ptr, person_ptr, port_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { sea_enter } from "../sea/enter.ts";
import { SeaState } from "../sea/sea_state.ts";
import { sea_fleet_food_pass, sea_fleet_water_pass } from "../sea/supplies.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { name_entry, Named, ui_name_entry_prompt } from "../ui/name_entry.ts";
import { CANCELLED } from "../ui/picker.ts";
import { text_print_message_red } from "../ui/red_value.ts";
import { dialog_vendor_say, ui_person_say, vendor_says } from "../ui/talk.ts";
import { ui_window_close, ui_window_no_save } from "../ui/window.ts";
import { building_draw_screen, is_greeted, port_building_menu, with_menu } from "./building.ts";
import { commanders_nation, CONTROLLER, own_nation, port_is_capital } from "./controller.ts";
import { fair_split } from "./crew_split.ts";
import { job, Mission } from "./job.ts";
import { fleet_count_active_ships, helm_in_red, lookouts_in_red, ship_cargo_used } from "./ships.ts";
import { Building } from "./town.ts";

const ANIMATED = 1; // g.options
const NO_COURSE = 8; // fleet_t.heading

/** Messages. */
const Say = {
    no_crew: 57, half_year: 58, starve: 59, not_long: 60, days: 61, table_title: 1390, table_row: 1391,
    greeting: 56, ruler_looks_for_you: 410, unhappy: 798, convince: 799, convince_me: 800, raise: 801,
    name_port: 926, name_taken: 927, nice_name: 928,
} as const;
const MENU = 9, SUPPLY_PORT_MENU = 57;

// ------------------------------------------------------------ setting sail
/** What the fleet has on board, for the question whether it should sail. */
interface Provisions {
    readonly water: u16;
    readonly food: u16;
    readonly sailors: u16;
    /** There is a ship without anyone at the helm. */
    readonly unmanned: boolean;
}

/**
 * Writes a row of the table: the ship's name, its sailors by what they do, how full it is in percent, and barrels of water and food. Option `helm_shown_red`: too few at the helm
 * in red; `lookouts_shown_red`: more than 12 on lookout in red.
 */
function draw_ship(slot: ShipSlotId, row: number): { readonly helm: s16 } {
    const [supply, place] = [supply_ptr(slot), ship_slot_ptr(slot)];
    const ship = ship_ptr(place.ship);
    const sailors = s16(place.sailors);
    const helm = s16(ldiv(imul16(supply.helm, sailors), 100));
    const lookout = s16(ldiv(imul16(supply.lookout, sailors), 100));
    text_set_pos(15, s16((row + 3) * 24));
    const full = u16(uldiv(imul16(ship_cargo_used(slot), 100), s16(ship.max_cargo)));
    const shown = fair_split(place.sailors, supply) ?? { helm, lookout };
    text_print_message_red([false, helm_in_red(slot), lookouts_in_red(s16(shown.lookout))], Say.table_row, ship.name, shown.helm, shown.lookout, s16(sailors - shown.lookout - shown.helm), full, idiv16(s16(supply.water), 10),
        idiv16(s16(supply.food), 10));
    return { helm };
}

/** Shows the table of the fleet where the town was. `animated`: the town is wiped away. Else the picture is black, until harbor_depart shows it again. */
function draw_fleet(animated: boolean): Provisions {
    const ships = s16(fleet_count_active_ships());
    if (animated) {
        gfx_sea_view_wipe();
    } else {
        pal_fade_to_black();
        gfx_fill_rect(12, 8, 48, 384, 0);
    }
    ui_window_no_save(13, 32, 46, s16((ships + 2) * 24));
    text_set_pos(25, 48);
    text_print_message(Say.table_title);
    let [water, food, sailors, unmanned]: [u16, u16, u16, boolean] = [0, 0, 0, false];
    for (let row = 0; row < ships; row++) {
        const slot = u8(g.list_result(row));
        const supply = supply_ptr(slot);
        water = u16(water + supply.water);
        food = u16(food + supply.food);
        sailors = u16(sailors + ship_slot_ptr(slot).sailors);
        unmanned = draw_ship(slot, row).helm === 0 || unmanned;
    }
    return { water, food, sailors, unmanned };
}

/**
 * Harbor > Sail: shows the fleet, and the first mate asks whether to set sail: for how many days there is enough to eat and drink. Returns 1 when
 * the hero comes back from the sea, 0 if he didn't sail. Option `auto_save` saves the game as soon as he has said yes.
 * @addr 1E5F:99A3
 */
export function harbor_depart(): s16 {
    const animated = (g.options & ANIMATED) !== 0; // the page can switch it while the table is drawn: then the picture would stay black
    const { water, food, sailors, unmanned } = draw_fleet(animated);
    const reveal = (): void => {
        if (!animated) {
            pal_fade_to_target();
        }
    };
    const refuse = (id: u16): s16 => {
        text_print_message(id);
        reveal();
        ui_wait_key_caret();
        ui_window_close();
        return 0;
    };
    crew_say_first_mate_first();
    if (unmanned) {
        return refuse(Say.no_crew);
    }
    const days = s16(udiv16(uint_min(water, food), sailors || 1)); // with full rations a sailor takes a tenth of a barrel of each a day
    if (days === 0) {
        return refuse(Say.starve);
    }
    if (days < 10) {
        text_print_message(Say.not_long);
    } else if (days > 180) {
        text_print_message(Say.half_year);
    } else {
        text_print_message(Say.days, days);
    }
    reveal();
    const sails = ui_yes_no() !== 0;
    ui_window_close();
    if (!sails) {
        return 0;
    }
    save_automatically();
    journal_add_entry(LogKind.departed, u16(days), g.cur_port, 0, 0);
    g.days_at_sea = 0;
    g.hero_fleet.heading = NO_COURSE;
    withBuffer(4, (motion) => mouse_get_motion(motion, u16(motion + 2))); // forget how far it was moved in the port
    g.sea_state &= ~SeaState.anchored;
    sea_fleet_food_pass(1);
    sea_fleet_water_pass(1);
    gameEvent?.({ kind: "portLeft", port: g.cur_port, days });
    sea_enter();
    g.prev_port = ID_NONE;
    return 1;
}

/** Harbor > Sail, for a hero who has ships. If he stays after all, the Harbor is drawn again. Returns 1 when he comes back from the sea. @addr 1E5F:9C0D */
export function harbor_cmd_sail(): s16 {
    if (fleet_count_active_ships() === 0) {
        return 0;
    }
    const sailed = harbor_depart();
    if (sailed === 0) {
        building_draw_screen(Building.harbor);
    }
    return sailed;
}

// ------------------------------------------------------------ who waits at the Harbor
const BLOCKADE = 0x10; // nation_t.diplomacy
/** The people who stand in the streets are behind the four walkers. */
const FIRST_STANDING = 4;
const STANDING_AT = [Building.market, Building.pub, Building.shipyard, Building.lodge] as const;

/**
 * In the port of a nation that blockades the hero's, guards stand at the Harbor (town_spawn_actors). In one of three visits between 18:00 and 6:20
 * they have gone home afterwards, and the usual people are in their places. After Defect it goes by the hero's old nation; option `defector_helpers`.
 */
function send_guards_home(): void {
    const nation = port_ptr(g.cur_port).flags & CONTROLLER;
    if ((g.time_tick > 18 && g.time_tick < 54) || rand_n(3) !== 0 || nation >= NATION_NONE) {
        return;
    }
    if ((nation_ptr(nation).diplomacy(commanders_nation(g.hero_id)) & BLOCKADE) === 0) {
        return;
    }
    for (let i: u8 = 0; i < STANDING_AT.length; i++) {
        const building = STANDING_AT[i]!;
        const [actor, door] = [g.town_actors(FIRST_STANDING + i), g.building_entrances.e(building)];
        const nobody = building === Building.shipyard;
        actor.x = nobody ? ID_NONE : u8(door.x + 2);
        actor.y = nobody ? ID_NONE : u8(door.y + 1);
        actor.dir_or_kind = i;
    }
}

/** A mate leaves the hero's service and stays in this port. @addr 1E5F:A7D3 */
export function harbor_mates_leave(mate: PersonId): void {
    for (let place = 0; place < MATES_MOST; place++) {
        if (g.mate_roster(place) === mate) {
            g.set_mate_roster(place, ID_NONE);
            g.set_mate_wages(place, 0);
            break;
        }
    }
    const person = person_ptr(mate);
    person.post = Post.none;
    person.fleet = ID_NONE;
    person.port = g.cur_port;
}

/** Loyalty below which a mate may want to leave, and to which a raise brings him. */
const UNHAPPY = 30;
/** g.mate_wages counts tens of gold from 10 on. Who gets 200 already doesn't ask for more. */
const HIGHEST_WAGE = 19;

/** This mate wants to leave. Does the hero stop him, and pay him more? Returns whether he stays. */
function persuades(mate: PersonId, wage: u8): boolean {
    ui_person_say(mate);
    text_print_message(Say.unhappy);
    ui_wait_key_caret();
    ui_window_close();
    if (crew_say_first_mate_first() === mate) {
        text_print_message(Say.convince_me);
    } else {
        text_print_message(Say.convince, person_ptr(mate).given_name);
    }
    const tries = ui_yes_no() !== 0;
    ui_window_close();
    if (!tries) {
        return false;
    }
    ui_person_say(mate);
    text_print_message(Say.raise, (wage + 1) * 10);
    const pays = ui_yes_no() !== 0;
    ui_window_close();
    return pays;
}

/** Mates who aren't captains and are unhappy may want to stay in this port. */
function unhappy_mates(): void {
    const mates = s16(fleet_list_free_mates());
    for (let i = 0; i < mates; i++) {
        const mate = u8(g.list_result(i));
        const person = person_ptr(mate);
        if (person.loyalty >= UNHAPPY || rand_n(u16(4 - (person.traits & 3))) !== 0) {
            continue;
        }
        for (let place = 0; place < MATES_MOST; place++) {
            const wage = g.mate_wages(place);
            if (g.mate_roster(place) !== mate || wage >= HIGHEST_WAGE) {
                continue;
            }
            if (persuades(mate, wage)) {
                g.set_mate_wages(place, u8(wage + 1));
                person.loyalty = UNHAPPY;
            } else {
                harbor_mates_leave(mate);
                gameEvent?.({ kind: "mateLeft", port: g.cur_port, mate });
            }
        }
    }
}

// ------------------------------------------------------------ the menus
function greet(): void {
    if (is_greeted()) {
        dialog_vendor_say(Say.greeting);
    }
}

/** In a port of his own nation the hero hears that the ruler is looking for him. Returns whether he did. */
function ruler_looks_for_him(): boolean {
    const own_port = ((port_ptr(g.cur_port).flags & CONTROLLER) ^ g.hero.nation_flags) & 15;
    if (job.chapter !== 0 || (job.mission & (Mission.waits | Mission.invited)) === 0 || (job.mission & Mission.offered) !== 0 || own_port !== 0) {
        return false;
    }
    vendor_says(u16(Say.ruler_looks_for_you + own_nation()));
    job.mission = u8(job.mission | Mission.invited);
    return true;
}

/** Bits of g.menu_disabled_mask. */
const GREY = { sail_and_supply: 3, moor: 4 } as const;

/**
 * The Harbor of a port, or of a supply port: first the mates who want to leave, then Sail, Supply and Moor, until the player leaves the menu or the
 * hero has been at sea.
 * @addr 1E5F:A96F
 */
export function harbor_main(): void {
    if (g.cur_port >= PORT_SUPPLY_FIRST && g.cur_port < PORTS.count) {
        harbor_supply_port_main();
        return;
    }
    send_guards_home();
    unhappy_mates();
    with_menu(MENU, (items) => {
        if (!ruler_looks_for_him()) {
            greet();
        }
        for (let sailed = 0; sailed === 0; ) {
            if (port_is_capital() === 0) {
                g.menu_disabled_mask = GREY.moor;
            }
            if (fleet_count_active_ships() === 0) {
                g.menu_disabled_mask |= GREY.sail_and_supply;
            }
            const item = port_building_menu(60, 104, 3, items);
            if (item === CANCELLED) {
                break;
            }
            sailed = call_handler<s16>(g.harbor_cmds(item));
        }
    });
}

/** The harbor of a supply port, its only building: Sail, Supply and Rename Port. @addr 1E5F:A8F8 */
export function harbor_supply_port_main(): void {
    with_menu(SUPPLY_PORT_MENU, (items) => {
        greet();
        for (let leaves = 0; leaves === 0; ) {
            const item = port_building_menu(60, 104, 3, items);
            if (item === CANCELLED) {
                break;
            }
            leaves = call_handler<u16>(g.supply_port_cmds(item));
        }
    });
}

const PORT_NAME_LENGTH = 8;

/** Does another port have the same name as this one? */
function name_is_taken(name: u16): boolean {
    for (let port = 0; port < PORTS.count; port++) {
        if (port !== g.cur_port && str_cmp(u16(port_ptr(port).name), name) === 0) {
            return true;
        }
    }
    return false;
}

/** What ui_wait_key_caret has left in the register AX. 0 without a mouse driver; its last mouse_show puts the number of its question to the driver there, or how often the pointer was shown already. */
function left_by_caret(): u16 {
    const before = u8(g.mouse_show_count - 1);
    return g.mouse_present ? (before === 0 ? 3 : before) : 0;
}

/**
 * Rename Port, in a supply port: a name that no other port has. The original forgets to return something, so harbor_supply_port_main gets what is left in the register. That is only 0 (stay in
 * the menu) after a new name on a PC without a mouse driver. Otherwise the menu ends as if the hero had set sail, and he stands in the street.
 * @addr 1E5F:A821
 */
export function harbor_cmd_rename_port(): u16 {
    const name = u16(port_ptr(g.cur_port).name);
    return withBuffer(18, (old_name): u16 => {
        str_copy(old_name, name);
        vendor_says(Say.name_port);
        ui_name_entry_prompt(3, PORT_NAME_LENGTH);
        const answer = name_entry(PORT_NAME_LENGTH, name);
        ui_window_close();
        if (answer !== Named.done) {
            const left_in_register = str_copy(name, old_name);
            return opt.rename_port_esc ? 0 : left_in_register;
        }
        if (name_is_taken(name)) {
            str_copy(name, old_name);
            vendor_says(Say.name_taken);
        } else {
            vendor_says(Say.nice_name, name);
        }
        return opt.rename_port_esc ? 0 : left_by_caret();
    });
}
