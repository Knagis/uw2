// The Shipyard: ships are bought, sold and repaired. The hero must be inside (Hands.enter).
import { g } from "../../src/game/gen/globals.ts";
import type { ShipSlotId, ShipTypeId } from "../../src/game/gen/ids.ts";
import { ID_NONE, SHIP_TEMPLATE_FIRST } from "../../src/game/gen/limits.ts";
import type { ShipType } from "../../src/game/gen/types.ts";
import { ship_ptr, ship_slot_ptr, ship_type_ptr, used_ships_ptr } from "../../src/game/main_exe/core/tables.ts";
import { USED_SHIPS_FOR_SALE } from "../../src/game/main_exe/port/shipyard_buy.ts";
import { in_gold, resale_value } from "../../src/game/main_exe/port/shipyard_trade_in.ts";
import { List } from "../../src/game/main_exe/ui/list.ts";
import { Keys, Stuck } from "./device.ts";
import { active_ships } from "./fleet.ts";
import type { Script } from "./game.ts";
import { type Hands, MenuOf } from "./hands.ts";

const Command = { new_ship: 0, used_ship: 1, repair: 2, sell: 3, remodel: 4, invest: 5 } as const;
const REMODEL = 23, LOAD_CAPACITY = 2;

/** A model of ship that can be bought here. */
export interface Model {
    readonly type: ShipTypeId;
    readonly data: ShipType;
}
/** What a used ship of this type costs here, before haggling. */
export const used_price = (type: ShipTypeId): number => in_gold(ship_type_ptr(type).price);
/** What the Shipyard gives for a ship of the fleet. */
export const value_of = (slot: ShipSlotId): number => resale_value(slot);
/** The used ships for sale in this port, up to five. */
export const used_ships = (): Model[] => Array.from({ length: USED_SHIPS_FOR_SALE }, (_, i) => used_ships_ptr(0).types(i)).filter((type) => type !== ID_NONE)
    .map((type) => ({ type, data: ship_type_ptr(type) }));

/** What a player of a guide knows: from this offer on the Shipyard agrees. A lower one makes it so angry one time in five that the hero isn't welcome for the rest of the day. */
export const lowest_offer = (price: number): number => Math.floor(price * (500 - g.hero.charm) / 500);

/** The price is asked: haggles, or pays it. If he hasn't got enough he makes no offer: Esc means the whole price, and for that he only hears that he hasn't got enough. */
function* agree_on_price(h: Hands, price: number, haggles: boolean): Script {
    yield* h.say(!haggles);
    if (h.sees_number) {
        const offer = lowest_offer(price);
        if (offer <= g.numpad_max) {
            yield* h.enter_number(offer);
        } else {
            yield* h.answer({ key: Keys.esc });
        }
    }
}

/** Gives a ship in part payment, if the Shipyard wants one: there is no mate without a ship, or the fleet has ten. False: it wants one, and `slot` is undefined. */
function* trade_in(h: Hands, slot: ShipSlotId | undefined): Script<boolean> {
    if (!h.sees_list(List.ship)) {
        return true;
    }
    if (slot === undefined) {
        return false;
    }
    yield* h.choose_in_list(List.ship, slot);
    while (h.sees_yes_no) { // this one? and your own ship?
        yield* h.say(true);
    }
    return true;
}

/** Back to the menu of the Shipyard. After a trade-in the player can share out what was on the old ship among the others; it's left behind here, so its goods should be sold before. */
function* done(h: Hands): Script {
    while (!h.sees_menu(MenuOf.shipyard)) {
        if (h.now.kind === "street") {
            throw new Stuck("the Shipyard has thrown him out");
        }
        if (h.sees_yes_no) {
            yield* h.say(true); // "Is it all right that this is left?"
        } else {
            yield* h.answer({ key: Keys.esc });
        }
    }
}

export interface Purchase {
    readonly name: string;
    /** Which ship is given in part payment if one has to be; without it nothing is bought then. */
    readonly instead_of?: ShipSlotId;
    readonly haggles?: boolean;
}

/**
 * Used Ship: buys one of this type. Its captain is the first mate who isn't one yet, also if he has a duty. Returns its place, or undefined if nothing came of it: also when the shipwright keeps such
 * ships for somebody else (option `earned_ships`).
 */
export function* buy_used(h: Hands, type: ShipTypeId, { name, instead_of, haggles = true }: Purchase): Script<ShipSlotId | undefined> {
    const before = active_ships(), gold = g.gold;
    yield* h.choose(MenuOf.shipyard, Command.used_ship);
    if (yield* trade_in(h, instead_of)) {
        if (!(yield* h.choose_in_list(List.ship_model, type + SHIP_TEMPLATE_FIRST))) {
            throw new Stuck(`there is no used ship of type ${type}`);
        }
        if (h.sees_yes_no) { // else he has refused, and shows the list again
            yield* h.say(true); // this one
            yield* agree_on_price(h, used_price(type), haggles);
        }
        if (h.sees_name) {
            yield* h.answer({ name });
        }
    }
    yield* done(h);
    return g.gold === gold ? undefined : active_ships().find((slot) => !before.includes(slot)) ?? instead_of;
}

/** The models that this Shipyard can build, as New Ship lists them; none while it's building one. */
export function* new_models(h: Hands): Script<Model[]> {
    yield* h.choose(MenuOf.shipyard, Command.new_ship);
    const models: Model[] = [];
    if (h.sees_list(List.ship_model)) {
        for (let i = 0; i < h.items; i++) {
            const type = (g.list_result(i) - SHIP_TEMPLATE_FIRST) as ShipTypeId;
            models.push({ type, data: ship_type_ptr(type) });
        }
    }
    yield* h.back_to(MenuOf.shipyard);
    return models;
}

export interface Order {
    readonly type: ShipTypeId;
    readonly name: string;
    /** 0 Teak to 5 Steel; what isn't there becomes the best that there is. */
    readonly hull: number;
    readonly bunks: number;
    readonly guns: number;
    readonly haggles?: boolean;
}

/** New Ship: orders one. Returns in how many days it's ready, or undefined, also when the shipwright refuses (see buy_used). The hero must come back for it: collect. */
export function* order(h: Hands, { type, name, hull, bunks, guns, haggles = true }: Order): Script<number | undefined> {
    yield* h.choose(MenuOf.shipyard, Command.new_ship);
    let bought = false;
    if (h.sees_list(List.ship_model) && (yield* h.choose_in_list(List.ship_model, type + SHIP_TEMPLATE_FIRST)) && h.sees_yes_no) {
        yield* h.say(true); // this model
        const chosen = Math.min(hull, h.items - 1);
        yield* h.choose_in_list(List.hull, chosen);
        yield* h.say(true);
        const price = in_gold(Math.floor(4 * ship_type_ptr(type).price / 5) + Math.floor(chosen * ship_type_ptr(type).price / 10));
        yield* agree_on_price(h, price, haggles);
        if (h.sees_name) {
            bought = true;
            yield* h.answer({ name });
            yield* capacity(h, bunks, guns);
        }
    }
    yield* done(h);
    return bought ? g.cur_port_economy.build_days : undefined;
}

/** Bunks and guns; what is left is for cargo. */
function* capacity(h: Hands, bunks: number, guns: number): Script {
    yield* h.enter_number(Math.min(bunks, g.numpad_max));
    yield* h.enter_number(Math.min(guns, g.numpad_max));
    yield* h.say(true);
}

/** New Ship, when the one that was ordered here is ready: it joins the fleet. Returns its place, or undefined. */
export function* collect(h: Hands, instead_of?: ShipSlotId): Script<ShipSlotId | undefined> {
    if (g.cur_port_economy.build_days !== 0) {
        return undefined;
    }
    const before = active_ships();
    yield* h.choose(MenuOf.shipyard, Command.new_ship);
    if (h.sees_yes_no) {
        yield* h.say(true);
        yield* trade_in(h, instead_of);
    }
    yield* done(h);
    return active_ships().find((slot) => !before.includes(slot)) ?? (g.cur_port_economy.build_days === ID_NONE ? instead_of : undefined);
}

/** Invests so much in the Shipyard, or as much as it takes this month. Returns how much: 0 in a capital, or when it has had enough. */
export function* invest_in_yard(h: Hands, gold: number): Script<number> {
    const before = g.gold;
    yield* h.choose(MenuOf.shipyard, Command.invest);
    if (h.sees_number) {
        yield* h.enter_number(Math.min(gold, g.numpad_max));
    }
    yield* h.back_to(MenuOf.shipyard);
    return before - g.gold;
}

/** How many points a ship has lost; each costs 20 gold. */
export function damage(slot: ShipSlotId): number {
    const place = ship_slot_ptr(slot), type = ship_type_ptr(ship_ptr(place.ship).type);
    return (place.max_durability - place.durability) + (type.turn - place.turn) + (type.power - place.power);
}

/** Repair: these ships, as far as the gold allows. Returns what it cost. */
export function* repair(h: Hands, slots: readonly ShipSlotId[] = active_ships()): Script<number> {
    const damaged = slots.filter((slot) => damage(slot) > 0), gold = g.gold;
    if (damaged.length === 0) {
        return 0;
    }
    yield* h.choose(MenuOf.shipyard, Command.repair);
    for (const slot of damaged) {
        yield* h.choose_in_list(List.ship, slot);
        if (h.sees_yes_no) {
            yield* h.say(true);
        }
    }
    yield* h.back_to(MenuOf.shipyard);
    return gold - g.gold;
}

/** Sells a ship of the fleet with everything on board; its captain is an ordinary mate again. `new_flagship`: needed if it's the hero's own. Not the last one. Returns the gold. */
export function* sell_ship(h: Hands, slot: ShipSlotId, new_flagship?: ShipSlotId): Script<number> {
    const gold = g.gold;
    yield* h.choose(MenuOf.shipyard, Command.sell);
    if (h.sees_list(List.ship)) {
        yield* h.choose_in_list(List.ship, slot);
        while (h.sees_yes_no || (h.sees_list(List.ship) && new_flagship !== undefined && g.gold === gold)) { // this one? your own ship, and which one then? the cargo? the crew? the price
            if (h.sees_yes_no) {
                yield* h.say(true);
            } else {
                yield* h.choose_in_list(List.ship, new_flagship!);
            }
        }
    }
    yield* h.back_to(MenuOf.shipyard);
    return g.gold - gold;
}

/** Remodel > Load Capacity: other bunks and guns for a ship, so more or less room for cargo. Costs a tenth of its basic price. */
export function* remodel(h: Hands, slot: ShipSlotId, bunks: number, guns: number): Script<number> {
    const gold = g.gold;
    yield* h.choose(MenuOf.shipyard, Command.remodel);
    yield* h.choose(REMODEL, LOAD_CAPACITY);
    yield* h.choose_in_list(List.ship, slot);
    yield* h.say(true);
    if (h.sees_number) {
        yield* capacity(h, bunks, guns);
    }
    yield* h.back_to(REMODEL);
    yield* h.answer({ key: Keys.esc });
    yield* h.back_to(MenuOf.shipyard);
    return gold - g.gold;
}
