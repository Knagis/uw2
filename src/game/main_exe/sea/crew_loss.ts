// The hero's fleet loses sailors: to the Sirens, in the fight for a village, or because they like it there.
import { G, g } from "../../gen/globals.ts";
import { FLEET_SHIPS } from "../../gen/limits.ts";
import { text_puts } from "../../kl/text/console.ts";
import { gameEvent } from "../../machine/game_events.ts";
import { idiv16, imul16, s16, u16 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";
import { ship_slot_ptr } from "../core/tables.ts";
import { is_ship } from "../port/ships.ts";

/** What sea_fleet_lose_crew_pct says about it. */
export const CrewLoss = { nothing: 0, how_many: 1, want_to_stay: 2 } as const;

/**
 * Every ship of the hero loses this share of its crew, rounded down, so none with few sailors. Writes how many that were into the window that is
 * open, behind what it says already; `report`: see CrewLoss. @addr 2DFF:6EFA
 */
export function sea_fleet_lose_crew_pct(percent: s16, report: s16): void {
    if (g.text_x !== g.text_left) {
        text_puts(G.str_crew_loss_space);
    }
    let lost: s16 = 0;
    for (let i = 0; i < FLEET_SHIPS; i++) {
        const ship = ship_slot_ptr(i);
        if (is_ship(ship)) {
            const gone = idiv16(s16(imul16(percent, ship.sailors)), 100);
            lost = s16(lost + gone);
            ship.sailors = u16(ship.sailors - gone);
        }
    }
    if (lost !== 0) {
        gameEvent?.({ kind: "sailorsLost", sailors: u16(lost) });
    }

    if (report === CrewLoss.want_to_stay) {
        if (lost === 1) {
            text_print_message(1136, lost, G.str_crew_man, G.str_crew_wants, G.str_crew_he_is);
        } else if (lost !== 0) {
            text_print_message(1136, lost, G.str_crew_men, G.str_crew_want, G.str_crew_they_are);
        }
    } else if (report !== CrewLoss.nothing) {
        if (lost === 0) {
            text_print_message(584);
        } else {
            text_print_message(427, lost, lost === 1 ? G.str_crew_member : G.str_crew_members);
        }
    }
}
