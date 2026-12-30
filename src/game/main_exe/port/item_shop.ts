// The Item Shop (port.md section 6). Each port sells up to three items, and a secret one between 2:00 and 3:00 in the night.
import { g } from "../../gen/globals.ts";
import type { ItemId } from "../../gen/ids.ts";
import { ID_NONE, INVENTORY_SIZE, SHOP_ITEM_SECRET } from "../../gen/limits.ts";
import type { Item } from "../../gen/types.ts";
import { rand_n } from "../../kl/math.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, imul16, s16, s32, u16, u32, u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { worn_instrument } from "../core/instrument.ts";
import { fill_list, find_in_inventory, inventory_count_items, items_by_name } from "../core/lists.ts";
import { item_ptr, port_economy_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { choose_from_list, List } from "../ui/list.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { CANCELLED } from "../ui/picker.ts";
import { dialog_vendor_say, vendor_says } from "../ui/talk.ts";
import { building_command, building_restore_screen, is_greeted, ui_draw_parchment, with_menu } from "./building.ts";
import { item_draw_info } from "./items.ts";
import { ui_refresh_panels } from "./side_panels.ts";

const MENU = 5; // in MENU.DAT
const MOST_GOLD = 600_000_000;

const KIND = 0x0F, WORN = 0x10; // item_t.kind
const INSTRUMENTS = 7; // the first kind of which one can have several of the same; before it are weapons and armor

/** The secret hour: 2:00 to 2:59. */
const is_secret_hour = (): boolean => g.time_tick >= 6 && g.time_tick < 9;

/** Lists what the shop sells now, as item IDs; returns how many. @addr 0FC4:330B */
export function item_shop_build_buy_list(): u16 {
    const economy = port_economy_ptr(g.cur_port);
    const items: ItemId[] = [];
    for (let i = 0; i < (is_secret_hour() ? SHOP_ITEM_SECRET + 1 : SHOP_ITEM_SECRET); i++) {
        items.push(economy.shop_items(i));
    }
    return fill_list(items.filter((item) => item !== ID_NONE));
}

/** 1 if the hero has gold, and a place for another item. Otherwise he is told what is missing. @addr 1E5F:BDAE */
export function item_shop_check_can_buy(): s16 {
    if (g.gold === 0) {
        vendor_says(236);
        return 0;
    }
    if (inventory_count_items() === INVENTORY_SIZE) {
        vendor_says(237);
        return 0;
    }
    return 1;
}

/** Weapons and armour: the hero can't have two of the same. */
export const is_one_enough = ({ kind }: Item): boolean => (kind & KIND) < INSTRUMENTS;

/** The hero buys this item, if he wants to and can. Returns whether he has. */
function buy(item: ItemId, record: Item): boolean {
    if (is_one_enough(record) && find_in_inventory(item) !== -1) {
        vendor_says(332);
        return false;
    }
    item_draw_info(item, 0);
    const price = imul16(100, record.price_div100);
    dialog_vendor_say(240, record.name, price);
    if (!ui_yes_no()) {
        return false;
    }
    if (s32(g.gold) < price) {
        vendor_says(239);
        return false;
    }
    g.gold = u32(g.gold - price);
    const place = find_in_inventory(ID_NONE);
    if (place !== -1) { // item_shop_check_can_buy has looked
        g.set_inventory(u16(place), item);
    }
    gameEvent?.({ kind: "itemBought", port: g.cur_port, item, price });
    ui_refresh_panels();
    return true;
}

/** Buy. @addr 1E5F:BDDC */
export function item_shop_cmd_buy(): void {
    let has_bought = false;
    for (;;) {
        ui_draw_parchment();
        if (!item_shop_check_can_buy()) {
            return;
        }
        const count = item_shop_build_buy_list();
        dialog_vendor_say(has_bought ? 242 : 238);
        const chosen = choose_from_list(List.item, count);
        if (chosen === undefined) {
            return;
        }
        const item = u8(chosen);
        if (buy(item, item_ptr(item))) {
            has_bought = true;
        }
    }
}

/** What the shop offers for this item: half the price. 0: it doesn't buy such things. */
export const shop_offer = ({ stat, price_div100 }: Item): s32 => stat === 0 ? 0 : imul16(idiv16(s16(price_div100), 2), 100);

/**
 * The shop makes an offer for this item: half the price. If the hero declines and is lucky, it makes a better one: for each point of his Charm 0.5 %
 * more. Returns the price they agree on, or 0.
 */
function offer_for(item: Item): s32 {
    const offer = shop_offer(item);
    if (offer === 0) {
        vendor_says(929);
        return 0;
    }
    dialog_vendor_say(245, item.name, offer);
    if (ui_yes_no()) {
        return offer;
    }
    if (rand_n(100) > g.hero.luck) {
        return 0;
    }
    const better = s32(offer + ldiv(lmul(g.hero.charm, offer), 200));
    dialog_vendor_say(246, better);
    return ui_yes_no() ? better : 0;
}

/** Sell. What the hero wears can't be sold (option `wheel_position`: also the instrument). @addr 1E5F:BF13 */
export function item_shop_cmd_sell(): void {
    let has_sold = false;
    for (;;) {
        ui_draw_parchment();
        const count = items_by_name(inventory_count_items());
        if (count === 0) {
            vendor_says(243);
            return;
        }
        dialog_vendor_say(has_sold ? 248 : 244);
        const chosen = choose_from_list(List.item, count);
        if (chosen === undefined) {
            return;
        }
        const item = u8(chosen);
        item_draw_info(item, 0);
        const record = item_ptr(item);
        if (record.kind & WORN || worn_instrument() === item) {
            vendor_says(333);
            continue;
        }
        const price = offer_for(record);
        if (price === 0) {
            continue;
        }
        g.gold = u32(Math.min(s32(g.gold + price), MOST_GOLD));
        g.set_inventory(u16(find_in_inventory(item)), ID_NONE);
        has_sold = true;
        gameEvent?.({ kind: "itemSold", port: g.cur_port, item, price });
        ui_refresh_panels();
    }
}

/**
 * When the greeting tells of "really special items": meant for the secret hour, but the original says it from 4:00 to 5:59, when the shop is
 * closed (option item_shop_night_greeting).
 */
const tells_of_secret = (): boolean => opt.item_shop_night_greeting ? is_secret_hour() : g.time_tick >= 12 && g.time_tick < 18;

/** The Item Shop, from the greeting until the player presses Esc in its menu. @addr 1E5F:C0AA */
export function item_shop_main(): void {
    if (is_greeted()) {
        dialog_vendor_say(tells_of_secret() ? 764 : 235);
    }
    with_menu(MENU, (items) => {
        let item: u8;
        do {
            item = building_command(2, items, (i) => g.item_shop_cmds(i));
            building_restore_screen();
        } while (item !== CANCELLED);
    });
}
