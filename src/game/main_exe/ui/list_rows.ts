// The rows of the list windows (list.ts): one function for each kind of list, called through g.list_row_formats. Each gets an entry of
// g.list_result and writes the row where the cursor is. It returns how many columns that took, and ui_list_draw_rows blanks out the rest, so
// that nothing of the row that stood there before is left.
//
// The columns of the tables are counted from the start of the row in columns of 8 pixels, so they stand where they do in the original with
// every font; only names that are wider than in the original font could reach into the next column.
import { G, g } from "../../gen/globals.ts";
import type { DiscoveryId, GoodsId, ItemId, PersonId, PortId, ShipId, ShipSlotId } from "../../gen/ids.ts";
import { LIST_GOODS_NUMBERS, SLOT_DOCK_FIRST } from "../../gen/limits.ts";
import { text_columns, text_fill_to, text_pen, text_puts } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { withBuffer } from "../../machine/stack.ts";
import { columnX } from "../../machine/vga.ts";
import { idiv16, s16, u16 } from "../../x86/int.ts";
import { COLONY_RECORD_SIZE, file_read_colony } from "../core/colony.ts";
import { worn_instrument } from "../core/instrument.ts";
import { text_print_message } from "../core/messages.ts";
import { item_ptr, person_ptr, port_ptr, ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { ship_cargo_used } from "../port/ships.ts";

const ship_name = (ship: ShipId): u16 => u16(ship_ptr(ship).name);

/** Names of persons are cut into two fields, but always written as one. */
function write_person(fmt: u16, id: PersonId): s16 {
    const person = person_ptr(id);
    const [first, last] = [u16(person.given_name), u16(person.family_name)];
    text_printf(fmt, first, last);
    return s16(text_columns(first) + text_columns(last) + 1);
}

/** An entry of a table of names in the program. */
function write_name(name: u16): s16 {
    text_puts(name);
    return s16(text_columns(name));
}

/** Ships by their place in the fleet or in dock: the name. Says 2 columns more than it takes. @addr 0FC4:471D */
export function ui_list_fmt_ship(slot: ShipSlotId): s16 {
    const name = ship_name(ship_slot_ptr(slot).ship);
    text_printf(G.fmt_list_ship, name);
    return s16(text_columns(name) + 2);
}

/** Ships to repair: red if something is broken or no longer as good as new. Says 2 columns more than it takes. @addr 0FC4:474E */
export function ui_list_fmt_ship_repair(slot: ShipSlotId): s16 {
    const at = ship_slot_ptr(slot);
    const ship = ship_ptr(at.ship);
    const type = ship_type_ptr(ship.type);
    if (at.durability < at.max_durability || type.turn > at.turn || type.power > at.power) {
        text_puts(G.str_list_damaged);
    }
    const name = u16(ship.name);
    text_printf(G.fmt_list_repair, name);
    text_puts(G.str_list_repair_end);
    return s16(text_columns(name) + 2);
}

/** Models of ships: the names of the templates, from SHIP_TEMPLATE_FIRST on. @addr 0FC4:47BD */
export function ui_list_fmt_ship_type(ship: ShipId): s16 {
    return write_name(ship_name(ship));
}

/** Ships by their place in the fleet or in dock: only the name. @addr 0FC4:47E1 */
export function ui_list_fmt_ship_plain(slot: ShipSlotId): s16 {
    return write_name(ship_name(ship_slot_ptr(slot).ship));
}

/** Persons: first and last name. @addr 0FC4:480B */
export function ui_list_fmt_person(person: PersonId): s16 {
    return write_person(G.fmt_list_person, person);
}

/** Goods: the name, and from column 15 on the number in g.list_result(LIST_GOODS_NUMBERS + goods). @addr 0FC4:483D */
export function ui_list_fmt_goods(goods: GoodsId): s16 {
    const start = text_pen.x;
    text_puts(g.goods_names(goods));
    text_fill_to(start + columnX(15), G.str_list_goods_space);
    text_printf(G.fmt_list_goods, g.list_result(LIST_GOODS_NUMBERS + goods));
    return 21;
}

/** Ships: the name, and how much more the ship can load. @addr 0FC4:4889 */
export function ui_list_fmt_ship_cargo(slot: ShipSlotId): s16 {
    const ship = ship_ptr(ship_slot_ptr(slot).ship);
    text_printf(G.fmt_list_room, ship.name, ship.max_cargo - ship_cargo_used(slot));
    return 23;
}

/** Ports: the name. @addr 0FC4:48CF */
export function ui_list_fmt_port(port: PortId): s16 {
    return write_name(u16(port_ptr(port).name));
}

/** Persons: first and last name. @addr 0FC4:48EA */
export function ui_list_fmt_person_2(person: PersonId): s16 {
    return write_person(G.fmt_list_mate, person);
}

/** Mates: the first name, and from column 9 on what they do: their post, or for captains in orange the name of their ship. @addr 0FC4:491C */
export function ui_list_row_sailor(id: PersonId): s16 {
    const person = person_ptr(id);
    let ship: ShipSlotId | undefined;
    for (let slot = 0; slot < SLOT_DOCK_FIRST; slot++) {
        if (supply_ptr(slot).captain === id) {
            ship = slot;
        }
    }
    const start = text_pen.x;
    text_puts(ship === undefined ? G.str_list_no_captain : G.str_list_captain);
    const name = u16(person.given_name);
    text_puts(name);
    text_fill_to(start + columnX(9), G.str_list_mate_space);
    const what = ship === undefined ? g.post_names(person.post) : ship_name(g.hero_fleet.ships(ship).ship);
    text_puts(what);
    text_puts(G.str_list_mate_end);
    return s16(Math.max(text_columns(name), 9) + text_columns(what));
}

/** Writes "  12/  50" behind the name of a ship, from column 17 on. */
function write_share(name: u16, space: u16, fmt: u16, part: () => readonly [number, number]): s16 {
    const start = text_pen.x;
    text_puts(name);
    text_fill_to(start + columnX(17), space);
    text_printf(fmt, ...part());
    return 26;
}

/** Ships of the fleet (places 0 to 9): the name, sailors on board and bunks. @addr 0FC4:49F1 */
export function ui_list_fmt_ship_sailors(slot: ShipSlotId): s16 {
    const at = g.hero_fleet.ships(slot);
    const ship = ship_ptr(at.ship);
    return write_share(u16(ship.name), G.str_list_sailors_space, G.fmt_list_sailors, () => [at.sailors, ship.max_sailors]);
}

/** Ships of the fleet (places 0 to 9): the name, barrels of water on board and how many it could be if all free room was for water. @addr 0FC4:4A56 */
export function ui_list_fmt_ship_water(slot: ShipSlotId): s16 {
    const ship = ship_ptr(g.hero_fleet.ships(slot).ship);
    return write_share(u16(ship.name), G.str_list_water_space, G.fmt_list_water, () => {
        const used = ship_cargo_used(slot);
        const barrels = idiv16(s16(supply_ptr(slot).water), 10);
        return [barrels, ship.max_cargo - used + barrels];
    });
}

/** Kinds of goods in the Market: "Spices", "Luxury goods" ... @addr 0FC4:4ADA */
export function ui_list_fmt_goods_category(category: u16): s16 {
    return write_name(g.price_category_names(category));
}

const WORN = 0x10; // bit of item.kind

/** Items: the name, with a red star in front of what the hero wears or holds (option `wheel_position`: also the instrument). @addr 0FC4:4AF7 */
export function ui_list_fmt_item(id: ItemId): s16 {
    const item = item_ptr(id);
    text_puts(item.kind & WORN || worn_instrument() === id ? G.str_list_equipped : G.str_list_not_equipped);
    return s16(write_name(u16(item.name)) + 1);
}

/** Wood for the hull. @addr 0FC4:4B25 */
export function ui_list_fmt_hull(wood: u16): s16 {
    return write_name(g.hull_material_names(wood));
}

/** @addr 0FC4:4B42 */
export function ui_list_fmt_figurehead(figurehead: u16): s16 {
    return write_name(g.figurehead_names(figurehead));
}

/** Kinds of guns. @addr 0FC4:4B5F */
export function ui_list_fmt_gun_kind(kind: u16): s16 {
    return write_name(g.gun_names(kind));
}

/** Discoveries: the name, which is in COLONY.DAT. ui_list_window opens the file. @addr 0FC4:4B7C */
export function ui_list_fmt_discovery(discovery: DiscoveryId): s16 {
    return withBuffer(COLONY_RECORD_SIZE, (record: u16) => {
        file_read_colony(discovery, record);
        return write_name(record);
    });
}

/** Plain numbers. The game has no such list. @addr 0FC4:4BA7 */
export function ui_list_fmt_number(n: s16): s16 {
    text_printf(G.fmt_list_number, n);
    return 4;
}

const FIRST_REGION_NAME = 465; // message number

/** Parts of the world: Europe, New World, ... Says 14 columns for each. @addr 0FC4:4BB7 */
export function ui_list_fmt_region(region: u16): s16 {
    text_print_message(u16(region + FIRST_REGION_NAME));
    return 14;
}
