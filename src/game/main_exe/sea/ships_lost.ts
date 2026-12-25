// The hero's fleet loses a ship at sea (sea.md section 7).
import { g } from "../../gen/globals.ts";
import type { PersonId, ShipSlotId } from "../../gen/ids.ts";
import { FLEET_SHIPS, ID_NONE, MATES_MOST } from "../../gen/limits.ts";
import type { Supply } from "../../gen/types.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n } from "../../kl/math.ts";
import { gameEvent, type ShipLost } from "../../machine/game_events.ts";
import type { u8 } from "../../x86/int.ts";
import { first_mate_says_his_way } from "../core/crew.ts";
import { person_ptr, ship_ptr, ship_slot_ptr, supply_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { is_ship, ship_name, ship_remove } from "../port/ships.ts";

const MISSING = 336; // MESSAGE.DAT

/** person_t.portrait: a face put together from parts. Those with a picture of their own play a part in the stories and are never lost. */
const MIXED_FACE = 0xC000;
export const is_nobody_special = (person: PersonId): boolean => (person_ptr(person).portrait & MIXED_FACE) !== 0;

const EXISTS = 0x20; // person_t.nation_flags

/** Tells the listeners. To be called before anything is changed. */
export function report_ship_lost(slot: ShipSlotId, cause: ShipLost["cause"], captain_lost: boolean): void {
    gameEvent?.({
        kind: "shipLost", cause, captain_lost, captain: supply_ptr(slot).captain, name: ship_name(slot), type: ship_ptr(ship_slot_ptr(slot).ship).type,
    });
}

/**
 * A mate says that a ship is missing. The ship that he names is the wrong one unless the ships are in their first order: the place in the fleet is
 * taken for the number of the ship. Option `missing_ship_name`. @addr 0FC4:97FD
 */
export function sea_msg_ship_lost(ship: u8): void {
    if (g.cur_port !== ID_NONE) {
        return;
    }
    mouse_hide();
    first_mate_says_his_way(MISSING, ship_ptr(ship).name);
    mouse_show();
    g.text_right = 80;
}

/** The ship in this place is gone with its captain: he is no mate any more and doesn't live anywhere. @addr 0FC4:984F */
export function fleet_ship_lost_captain(slot: ShipSlotId, supply: Supply): void {
    for (let i = 0; i < MATES_MOST; i++) {
        if (g.mate_roster(i) === supply.captain) {
            g.set_mate_roster(i, ID_NONE);
            const captain = person_ptr(supply.captain);
            captain.port = ID_NONE;
            captain.nation_flags &= ~EXISTS;
            break;
        }
    }
    ship_remove(slot);
}

/**
 * In a dangerous area a ship can get lost with everybody on board, one at most: the worse the luck of its captain, the likelier. Never the hero's
 * own, or that of somebody from a story. @addr 0FC4:9892
 */
export function sea_missing_ship_check(): void {
    for (let slot = 0; slot < FLEET_SHIPS; slot++) {
        const [place, supply] = [ship_slot_ptr(slot), supply_ptr(slot)];
        if (!is_ship(place) || supply.captain === g.hero_id) {
            continue;
        }
        const is_unlucky = rand_n(100) > person_ptr(supply.captain).luck;
        if (is_unlucky && is_nobody_special(supply.captain)) {
            const { ship } = place;
            report_ship_lost(slot, "missing", true);
            fleet_ship_lost_captain(slot, supply);
            sea_msg_ship_lost(opt.missing_ship_name ? ship : slot);
            return;
        }
    }
}
