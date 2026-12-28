// What the hero gets after a victory: the gold of the enemy's commander and an item of his, ships that are in view, and what they have on board (battle.md section 9).
import { G, g } from "../../gen/globals.ts";
import type { FleetId, PersonId, ShipSlotId } from "../../gen/ids.ts";
import { CARGO_PLACES, FLEET_SHIPS, ID_NONE, INVENTORY_SIZE } from "../../gen/limits.ts";
import type { BattleSide, BattleUnit, Fleet, ShipSlot } from "../../gen/types.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { rand_n, uint_min } from "../../kl/math.ts";
import { gfx_palette_cycle_unhook } from "../../kl/pal/cycle.ts";
import { pal_fade_to_target, pal_set_target } from "../../kl/pal/fade.ts";
import { text_put_space } from "../../kl/text/console.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { ds } from "../../machine/mem.ts";
import { plainText } from "../../machine/text_trace.ts";
import { idiv16, imul16, mul16, s16, s32, u16, u32, u8, udiv16 } from "../../x86/int.ts";
import { ldiv } from "../../x86/longmath.ts";
import { fleet_list_free_mates, new_captain, Post } from "../core/crew.ts";
import { fill_list, find_in_inventory, inventory_count_items } from "../core/lists.ts";
import { text_print_message } from "../core/messages.ts";
import { item_ptr, person_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { CargoRows, Kind, ship_redistribute_leftover_2, with_cargo_rows } from "../port/cargo_dialog.ts";
import { fleet_draw_crew_list } from "../port/crew_table.ts";
import { CardOf, ship_card_draw } from "../port/ship_card.ts";
import { fleet_count_active_ships, free_fleet_places, is_free } from "../port/ships.ts";
import { free_ship_record } from "../port/shipyard_buy.ts";
import { Panel, snr_panel_open, snr_panels_close_all } from "../story/panels.ts";
import { ui_wait_key_caret } from "../ui/caret.ts";
import { List, NOTHING_CHOSEN, ui_list_window } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { name_ship } from "../ui/name_entry.ts";
import { ui_save_background, ui_window_close } from "../ui/window.ts";
import { is_merchant } from "../world/fleets.ts";
import { battle_fade_in_hook_shimmer, note_window } from "./box.ts";
import { battle_hex_in_view, col_of, row_of } from "./hexes.ts";
import { ATTACKER, DEFENDER, is_friend, is_heros, ships_of, UnitOrder } from "./units.ts";

/** MESSAGE.DAT */
const Say = {
    name_it: 557, captured: 558, enough: 559, gold: 560, item: 561, seized: 562, from_those: 1027, captured_one: 1413, circlet: 1422,
} as const;
const CIRCLET = 0x37; // an item with a message of its own

/** Does the name in memory at `name` begin with a vowel? 1: "an", 0: "a". @addr 0FC4:06A1 */
export function text_article_a_an(name: u16): s16 {
    return "aeiouAEIOU".includes(String.fromCharCode(ds.rd8(name))) ? 1 : 0;
}

/**
 * The spoils of a victory: gold, an item if the hero can carry it, then ships and goods; see battle_capture_ships. @addr 0FC4:06D2
 */
export function battle_victory_loot(): void {
    const [attacker, defender] = [g.battle_sides(ATTACKER), g.battle_sides(DEFENDER)];
    const beaten = is_heros(defender) ? attacker : is_heros(attacker) ? defender : undefined;
    if (!beaten) {
        return;
    }
    const has_room = !is_friend(beaten.flagship) && inventory_count_items() < INVENTORY_SIZE;
    const item = has_room ? beaten.fleet.items(0) : ID_NONE;
    const gold = mul16(u16(beaten.fleet.money + 1), 100);
    note_window();
    text_print_message(Say.seized);
    text_put_space();
    text_print_message(Say.gold, gold);
    if (item !== ID_NONE) {
        text_put_space();
        if (item === CIRCLET) {
            text_print_message(Say.circlet);
        } else {
            const { name } = item_ptr(item);
            text_print_message(Say.item, text_article_a_an(u16(name)) ? G.str_an : G.str_a, name);
        }
        g.set_inventory(u16(find_in_inventory(ID_NONE)), item);
    }
    if (item !== CIRCLET) {
        text_put_space();
        text_print_message(Say.from_those);
    }
    g.gold = u32(g.gold + gold);
    gameEvent?.({ kind: "spoils", gold: s32(gold), item });
    ui_wait_key_caret();
    ui_window_close();
    battle_capture_ships(beaten);
}

// ------------------------------------------------------------ ships
/**
 * A ship of the enemy joins the hero's fleet, and the player gives it a name. A tenth of its sailors stay on board; it has no supplies. The fleet and the ships of the hero must have a
 * free place. @addr 0FC4:0121
 */
export function battle_capture_ship(from: ShipSlot, captain: PersonId): void {
    const old_ship = ship_ptr(from.ship);
    let place: ShipSlotId = 0;
    while (place < FLEET_SHIPS && !is_free(ship_slot_ptr(place))) {
        place++;
    }
    const record = free_ship_record();
    const [slot, supply, ship] = [ship_slot_ptr(place), supply_ptr(place), ship_ptr(record)];
    slot.max_durability = from.max_durability;
    slot.durability = from.durability;
    slot.turn = from.turn;
    slot.power = from.power;
    slot.guns = from.guns;
    slot.sailors = uint_min(u16(idiv16(s16(from.sailors), 10)), old_ship.max_sailors);
    slot.ship = record;
    slot.status = from.status;
    ship.max_guns = old_ship.max_guns;
    ship.type = old_ship.type;
    ship.flags = old_ship.flags;
    ship.max_sailors = old_ship.max_sailors;
    ship.max_cargo = old_ship.max_cargo;

    supply.water = supply.food = supply.lumber = supply.shot = 0;
    supply.lookout = 25;
    supply.helm = 50;
    supply.captain = captain;
    supply.morale = 60;
    person_ptr(captain).post = Post.captain;
    supply.load = 0;
    for (let i = 0; i < CARGO_PLACES; i++) {
        supply.set_cargo_goods(i, ID_NONE);
        supply.set_cargo_qty(i, 0);
    }
    snr_panel_open(Panel.building);
    text_print_message(Say.name_it);
    name_ship(ship);
    gameEvent?.({ kind: "shipCaptured", type: ship.type, name: plainText(u16(ship.name)), captain });
}

const CARD = { x_col: 12, y: 128, w_cols: 48, h: 176, frame: 8, parchment: 15 } as const;

/** Shows the card of a ship. Does the player want it? */
function wants_ship(slot: ShipSlot, id: u8): boolean {
    if (g.pal_invert === 0) {
        gfx_palette_cycle_unhook();
    }
    pal_set_target(G.info_palette);
    pal_fade_to_target();
    ui_save_background(CARD.x_col, CARD.y, CARD.w_cols, CARD.h);
    gfx_fill_rect(CARD.x_col, CARD.y, CARD.w_cols, CARD.h, CARD.frame);
    gfx_fill_rect(CARD.x_col + 1, CARD.y + 8, CARD.w_cols - 2, CARD.h - 16, CARD.parchment);
    ship_card_draw(id, CardOf.slot, slot);
    const answer = ui_yes_no();
    ui_window_close();
    battle_fade_in_hook_shimmer();
    return answer !== 0;
}

/** "We captured 3 enemy ships! We can add 2 of them to our fleet." */
function say_captured(ships: u16, room: u8): void {
    snr_panel_open(Panel.building);
    if (ships === 1) {
        text_print_message(Say.captured_one);
    } else {
        text_print_message(Say.captured, ships, G.str_ships, room);
    }
}

/** The player chooses a ship from the list, until he wants one, or none any more: undefined. */
function choose_ship(ships: readonly ShipSlot[]): ShipSlot | undefined {
    for (;;) {
        const row = ui_list_window(List.ship_model, u16(ships.length));
        ui_window_close();
        const ship = row === NOTHING_CHOSEN ? undefined : ships[row];
        if (ship === undefined || wants_ship(ship, u8(g.list_result(u16(row))))) {
            return ship;
        }
    }
}

// ------------------------------------------------------------ cargo
/** Goods of merchants that have nothing written down: often something cheap, seldom something precious. */
const CHEAP = { first: 10, kinds: 6 } as const; // sugar to wine
const PRECIOUS = { first: 26, kinds: 7 } as const; // coral to silver

/**
 * The goods that the beaten fleet carries: the part of them that is on the ships in view, `seen` of the `afloat`. A merchant without goods may have some, as much as his ships have room
 * for. They are written into the record of the fleet.
 */
function find_goods(fleet: Fleet, id: FleetId, seen: u16, afloat: u16, room: s16): void {
    if (fleet.cargo_goods !== ID_NONE) {
        fleet.cargo_qty = u16(ldiv(imul16(s16(fleet.cargo_qty), s16(seen)), s16(afloat)));
    } else if (rand_n(2) !== 0 && is_merchant(id)) {
        let amount = room;
        if (rand_n(10) !== 0) {
            fleet.cargo_goods = u8(rand_n(CHEAP.kinds) + CHEAP.first);
        } else {
            fleet.cargo_goods = u8(rand_n(PRECIOUS.kinds) + PRECIOUS.first);
            amount = idiv16(amount, 4);
        }
        fleet.cargo_qty = u16(idiv16(amount, 5));
    } else {
        fleet.cargo_qty = 0;
    }
}

/** So many percent of the room. With more than 655 the original calculates with what is left in 16 bits. */
const percent_of = (percent: u16, room: u16): u16 => udiv16(u16(mul16(percent, room)), 100);

/** The rows of the cargo that the hero can have. */
const Row = { water: 0, food: 1, lumber: 2, shot: 3, goods: 4 } as const;
const KINDS = [Kind.water, Kind.food, Kind.lumber, Kind.shot] as const;

/** Writes down what the ships in view, `seen` of the `afloat`, have on board: their shots, their share of the goods, and supplies in a part of the room that is left. False: nothing at all. */
function find_cargo({ fleet, commander }: BattleSide, seen: readonly BattleUnit[], afloat: number, cargo: CargoRows): boolean {
    const room = seen.reduce<s16>((sum, { slot }) => s16(sum + ship_ptr(slot.ship).max_cargo), 0);
    find_goods(fleet, person_ptr(commander).fleet, u16(seen.length), u16(afloat), room);
    const share = idiv16(s16(fleet.cargo_qty), seen.length);

    cargo.clear();
    const add = (row: number, amount: u16): void => cargo.set_amount(row, u16(cargo.amount(row) + amount));
    for (const { slot, shots } of seen) {
        const empty = u16(ship_ptr(slot.ship).max_cargo - shots - share);
        add(Row.water, percent_of(u16(rand_n(5) + 30), empty));
        add(Row.food, percent_of(u16(rand_n(5) + 30), empty));
        add(Row.lumber, percent_of(u16(rand_n(2) + 2), empty));
        add(Row.shot, shots);
        add(Row.goods, u16(share));
    }
    let has_cargo = false;
    for (const [row, kind] of [...KINDS, fleet.cargo_goods].entries()) {
        if (cargo.amount(row) !== 0) {
            cargo.set_kind(row, kind);
            has_cargo = true;
        }
    }
    return has_cargo;
}

// ------------------------------------------------------------ both
/**
 * The player takes ships of these, as many as the hero has places and free mates for, or until he has enough. A ship that waits for him in a Shipyard isn't counted in the fleet, so the last one that he takes
 * can come behind the tenth place, over a ship in a dock: option `gift_ship_place`.
 */
function take_ships(ships: readonly ShipSlot[]): void {
    const free_places = opt.gift_ship_place ? free_fleet_places() : u16(FLEET_SHIPS - fleet_count_active_ships());
    let can_take = u8(uint_min(free_places, uint_min(fleet_list_free_mates(), u16(ships.length))));
    let left = ships;
    while (can_take !== 0) {
        say_captured(u16(opt.captured_count ? left.length : ships.length), can_take);
        const captain = new_captain(fleet_list_free_mates());
        fill_list(left.map((slot) => slot.ship));
        const ship = choose_ship(left);
        if (ship !== undefined) {
            battle_capture_ship(ship, captain);
            left = left.filter((slot) => slot.p !== ship.p);
            can_take--;
            continue;
        }
        snr_panel_open(Panel.building);
        text_print_message(Say.enough);
        if (ui_yes_no() !== 0) {
            break;
        }
    }
    snr_panels_close_all();
}

/**
 * The hero takes ships of the beaten fleet (not of its helper), as many as he has places and free mates for, then he can load what is left of their supplies and goods. Only ships
 * count that the player sees on the map now; also those without a crew, but not those that have sunk. A ship that has left the battle counts, too, if the place where it left is in view: option
 * `escaped_not_captured`. @addr 0FC4:0298
 */
export function battle_capture_ships(beaten: BattleSide): void {
    const afloat = [...ships_of(beaten)].filter((unit) => unit.slot.durability !== 0);
    const is_here = ({ orders }: BattleUnit): boolean => !opt.escaped_not_captured || (orders & UnitOrder.left) === 0;
    const seen = afloat.filter((unit) => is_here(unit) && battle_hex_in_view(col_of(unit.pos), row_of(unit.pos)) !== 0);
    if (seen.length === 0) {
        return;
    }
    with_cargo_rows((amounts, kinds) => {
        const cargo = new CargoRows(kinds, amounts);
        const has_cargo = find_cargo(beaten, seen, afloat.length, cargo); // before ships are taken away
        take_ships(seen.map((unit) => unit.slot));
        if (has_cargo) {
            const [water, food, lumber, shot, amount] = [Row.water, Row.food, Row.lumber, Row.shot, Row.goods].map((row) => cargo.amount(row)) as [u16, u16, u16, u16, u16];
            gameEvent?.({ kind: "goodsTaken", water, food, lumber, shot, goods: cargo.kind(Row.goods), amount });
            fleet_draw_crew_list();
            ship_redistribute_leftover_2(amounts, 1, kinds);
        }
    });
}
