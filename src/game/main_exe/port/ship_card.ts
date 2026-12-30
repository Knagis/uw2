// The card of a ship on the parchment in the Shipyard and the Harbor, and after a battle: a picture of its type, its name and its numbers.
import { G, g } from "../../gen/globals.ts";
import type { ShipSlotId } from "../../gen/ids.ts";
import { SHIP_TEMPLATE_FIRST } from "../../gen/limits.ts";
import type { Ship, ShipSlot, ShipType } from "../../gen/types.ts";
import { file_close, file_read_far, file_seek } from "../../kl/fileio/file.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { uint_min } from "../../kl/math.ts";
import { idiv16, imul16, s16, s32, u16, u8, udiv16 } from "../../x86/int.ts";
import { file_open_or_exit } from "../core/files.ts";
import { text_print_message } from "../core/messages.ts";
import { ship_ptr, ship_slot_ptr, ship_type_ptr, supply_ptr } from "../core/tables.ts";
import { pic_draw_ship } from "../ui/pictures.ts";
import { ui_draw_parchment } from "./building.ts";

/** Whose numbers are on the card. */
export const CardOf = {
    /** A ship of the hero that isn't in use. No part of the game asks for that. */
    ship: 0,
    /** A used ship of this type, as it would be sold. */
    used: 1,
    /** A new ship of this type: how strong, large and fast it can be. Nothing has been decided yet, so some numbers are 0. */
    model: 2,
    /** The ship in a place in the fleet or in the dock. */
    slot: 3,
} as const;

/** What isn't the same for all kinds of cards. Tacking and Power are always those of the type, even for a ship that has been damaged. */
interface Numbers {
    readonly ship: Ship;
    readonly type: ShipType;
    readonly durability: u8;
    readonly max_durability: u8;
    /** Room as it is fitted out. */
    readonly cargo: u16;
    readonly sailors: u16;
    readonly guns: u8;
}

const fitted_out = (ship: Ship): Pick<Numbers, "cargo" | "sailors" | "guns"> =>
    ({ cargo: ship.max_cargo, sailors: ship.max_sailors, guns: ship.max_guns });

/** A ship with a hull of the cheapest wood. */
export const nine_tenths = (type: ShipType): u8 => u8(udiv16(9 * type.durability, 10));

/** Durability of a new ship with this hull. */
export const durability_with_hull = (type: ShipType, hull: u8): u8 => u8(uint_min(u16(idiv16(imul16(hull + 8, type.durability), 10)), 100));

/** How durable a used ship of this type is. */
export function used_durability(type: ShipType): u8 {
    const unused = nine_tenths(type);
    return u8(unused - udiv16(unused, 15));
}

function numbers(id: u8, of: u16, slot: ShipSlot | undefined): Numbers {
    if (slot && of === CardOf.slot) {
        const ship = ship_ptr(slot.ship);
        return { ship, type: ship_type_ptr(ship.type), durability: slot.durability, max_durability: slot.max_durability, ...fitted_out(ship) };
    }
    const ship = ship_ptr(of === CardOf.ship ? id : u8(id + SHIP_TEMPLATE_FIRST));
    const type = ship_type_ptr(of === CardOf.ship ? ship.type : id);
    if (of === CardOf.model) {
        return { ship, type, durability: 0, max_durability: nine_tenths(type), cargo: type.capacity, sailors: 0, guns: 0 };
    }
    const durability = of === CardOf.used ? used_durability(type) : nine_tenths(type);
    return { ship, type, durability, max_durability: durability, ...fitted_out(ship) };
}

/**
 * Draws the card. `id`: a ship or a type of ship, see CardOf. For a ship in use it is `ship_card_draw(slot.ship, CardOf.slot, slot)`, and only
 * the slot counts.
 * @addr 1E5F:D289
 */
export function ship_card_draw(id: u8, of: u16, slot?: ShipSlot): void {
    const { ship, type, durability, max_durability, cargo, sailors, guns } = numbers(id, of, slot);
    ui_draw_parchment();
    pic_draw_ship(15, 160, ship.type);
    g.text_left = 32;
    g.text_right = 58;
    text_set_pos(41, 148);
    text_printf(G.fmt_card_name, ship.name);
    g.text_line_height = 16;
    text_set_pos(32, 168);
    text_print_message(1405, durability, max_durability);
    text_print_message(1406, type.turn);
    text_print_message(1411, type.power);
    text_print_message(1407, type.capacity, cargo);
    text_printf(G.fmt_card_max_guns, guns, type.max_guns);
    text_print_message(1409, type.min_sailors, sailors);
    text_print_message(1410, type.crew_div10);
    g.text_line_height = 18;
}

/** Shows another greatest durability on the card: that of the hull that the player has chosen. @addr 1E5F:D1E3 */
export function shipyard_draw_durability(durability: u8): void {
    g.text_left = 30;
    g.text_right = 57;
    text_set_pos(43, 168);
    text_printf(G.fmt_card_durability, durability);
}

/** Shows another distribution of the room on the card: for cargo, sailors and guns. @addr 1E5F:D213 */
export function shipyard_draw_capacity(cargo: s16, sailors: s16, guns: u8): void {
    g.text_line_height = 16;
    g.text_left = 54;
    g.text_right = 58;
    text_set_pos(53, 216);
    text_printf(G.fmt_card_cargo, cargo);
    text_set_pos(50, 232);
    text_printf(G.fmt_card_guns, guns);
    text_set_pos(54, 248);
    text_printf(G.fmt_card_sailors, sailors);
    g.text_line_height = 18;
    g.text_left = 31;
}

/** The pictures of the figureheads in TRANSIT.DAT, 48 x 48 pixels each. Number 0 is no figurehead but the end of another picture. */
const FIGUREHEADS_AT = 0x1980, FIGUREHEAD_BYTES = 0x480;
const FIGUREHEADS = 10;

/** Draws a figurehead. `figurehead`: 1 to 10. */
export function draw_figurehead(x_col: u16, y: u16, figurehead: u8): void {
    const fd = file_open_or_exit(G.str_transit_dat);
    file_seek(fd, s32(FIGUREHEADS_AT + u16(figurehead * FIGUREHEAD_BYTES)), 0);
    file_read_far(fd, mem_get_seg(g.duel_canvas), 0, FIGUREHEAD_BYTES);
    gfx_put_planar_far(x_col, y, 6, 48, 0, 0, mem_get_seg(g.duel_canvas));
    file_close(fd);
}

/** Draws the figurehead of a ship on its card, if it has one. @addr 1E5F:D48B */
export function shipyard_draw_figurehead(slot: ShipSlotId): void {
    const { figurehead } = supply_ptr(slot);
    if (figurehead !== 0 && figurehead <= FIGUREHEADS) {
        draw_figurehead(51, 156, figurehead);
    }
}

/** Draws the card of a ship in use, with its figurehead. Returns its place. */
export function ship_card_of_slot(slot: ShipSlotId): ShipSlot {
    const place = ship_slot_ptr(slot);
    ship_card_draw(place.ship, CardOf.slot, place);
    shipyard_draw_figurehead(slot);
    return place;
}
