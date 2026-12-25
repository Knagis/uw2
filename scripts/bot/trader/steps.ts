// Option `earned_ships` as the trader sees it (decomp repo, docs/port/earned_ships.md): which ships are open to him, and what the way to a closed one costs. He knows what the Details in the settings say, and all
// numbers are the game's own (shared/rules.ts).
//
// The ways of a trader: trade fame, for ports that he wins for his nation and, with Ali, for paid debts; gold for one Shipyard, whose patron he becomes; a title (titles.ts). His Navigation Level grows by itself.
import { g } from "../../../src/game/gen/globals.ts";
import type { PortId, ShipSlotId, ShipTypeId } from "../../../src/game/gen/ids.ts";
import { fame_ptr } from "../../../src/game/main_exe/core/tables.ts";
import { opt } from "../../../src/game/main_exe/options.ts";
import { port_notes } from "../../../src/game/main_exe/port/port_notes.ts";
import { own_steps, refusal } from "../../../src/game/main_exe/port/ship_steps.ts";
import { PATRON_GOLD, SHIPS, STEPS, TRACKS } from "../../../src/game/shared/rules.ts";
import type { ShipFacts } from "./guide.ts";
import { BIGGER, MOST_SHIPS, type Vessel, vessel_of } from "./ships.ts";

/** Does the Shipyard where he is sell him ships of this type? */
export const is_open = (type: ShipTypeId): boolean => !opt.earned_ships || refusal(type) === undefined;

/** Trade fame that he still needs to be on this step by himself; 0 if he is, by fame or by his level. */
export const missing_fame = (step: number): number => (own_steps().trade >= step ? 0 : STEPS[step - 1]!.fame - fame_ptr(g.hero_id).trade);

/** Where trade fame can be had, and for how much gold. */
export interface FameOffer {
    /** Undefined: a debt in Istanbul. */
    readonly port: PortId | undefined;
    readonly fame: number;
    readonly gold: number;
}
/** What so much fame costs, the cheapest first, and to how many places he has to go: all debts are in one. Undefined: there isn't so much. */
export function price_of_fame(missing: number, offers: readonly FameOffer[]): { readonly gold: number; readonly places: number } | undefined {
    let left = missing, gold = 0;
    const places = new Set<PortId | undefined>();
    for (const offer of offers.toSorted((a, b) => a.gold / a.fame - b.gold / b.fame)) {
        if (left <= 0) {
            break;
        }
        left -= offer.fame;
        gold += offer.gold;
        places.add(offer.port);
    }
    return left > 0 ? undefined : { gold, places: places.size };
}

/** A way to a type of ship that is closed to him. */
export interface Way {
    /** The Shipyard whose patron he has to be; undefined: fame alone, then every Shipyard sells it to him. */
    readonly patron: PortId | undefined;
    /** What it costs in all: for fame, and for the Shipyard. */
    readonly gold: number;
    readonly fame: number;
    readonly for_yard: number;
    /** How long it takes, about. */
    readonly days: number;
}
/** He wins a port about every so many days, if that's what he is after. No Shipyard takes more in a month. */
const DAYS_A_PLACE = 6, YARD_A_MONTH = 50_000, MONTH = 30;

/** The gold that is missing in this Shipyard until it treats him as somebody one step higher; undefined: that doesn't help to get this ship, or not without more fame. */
export function patron_gold(type: ShipTypeId, port: PortId): number | undefined {
    const ship = SHIPS[type]!, own = own_steps();
    const missing = TRACKS.filter((track) => ship[track] === own[track] + 1).map((track) => PATRON_GOLD[own[track] - 1]! - port_notes.gold_in(port));
    return missing.length > 0 ? Math.max(0, Math.min(...missing)) : undefined;
}

/** The ways to a ship that is closed to him. `yards`: Shipyards that sell it and take his gold. */
export function ways_to(type: ShipTypeId, yards: readonly PortId[], offers: readonly FameOffer[]): Way[] {
    const step = SHIPS[type]!.trade;
    if (step === undefined) {
        return [];
    }
    const ways: Way[] = [], fame = missing_fame(step), price = price_of_fame(fame, offers);
    if (price) {
        ways.push({ patron: undefined, gold: price.gold, fame, for_yard: 0, days: price.places * DAYS_A_PLACE });
    }
    const fame_before = missing_fame(step - 1), price_before = price_of_fame(fame_before, offers);
    for (const patron of yards) {
        const now = patron_gold(type, patron), later = fame_before > 0 && price_before ? PATRON_GOLD[step - 2]! - port_notes.gold_in(patron) : undefined;
        const for_yard = now ?? later, { gold, places } = now === undefined && price_before ? price_before : { gold: 0, places: 0 };
        if (for_yard !== undefined && for_yard > 0) {
            ways.push({ patron, gold: gold + for_yard, fame: now === undefined ? fame_before : 0, for_yard, days: places * DAYS_A_PLACE + (Math.ceil(for_yard / YARD_A_MONTH) - 1) * MONTH });
        }
    }
    return ways;
}

/** What he would get of a type of ship while it has to pay for itself: so many of them, the next one each time after so many days. */
export interface Supply {
    readonly most: number;
    readonly every: number;
}
/** With the whole coast to look for used ships and Shipyards that build. */
export const EVERYWHERE: Supply = { most: 4, every: 20 };

/** The fleet with `n` ships more of a kind: as long as there are captains, `adds`, one more each time, then in place of the smallest ones, if they are clearly smaller. How many it came to, and what is given away. */
export function with_ships(vessels: readonly Vessel[], ship: ShipFacts, n: number, adds: number): { readonly fleet: readonly Vessel[]; readonly n: number; readonly sold: readonly ShipSlotId[] } {
    const one = vessel_of(ship), fleet = vessels.toSorted((a, b) => b.room - a.room), sold: ShipSlotId[] = [];
    let got = 0, places = Math.min(adds, MOST_SHIPS - fleet.length);
    for (; got < n; got++) {
        if (places > 0) {
            places--;
        } else {
            const at = fleet.findLastIndex(({ room }) => room * BIGGER < one.room);
            if (at < 0) {
                break;
            }
            sold.push(fleet.splice(at, 1)[0]!.slot!); // never a new one: they are all as big as this one
        }
        fleet.push(one);
    }
    return { fleet: fleet.toSorted((a, b) => b.room - a.room), n: got, sold };
}

/** What `n` ships earn within `days`, if they come one after the other from `after` on, and all of them together earn so much a day. */
export function earned_until(days: number, a_day: number, n: number, after: number, every: number): number {
    const times = Array.from({ length: n }, (_, i) => Math.max(0, days - after - i * every));
    return a_day / n * times.reduce((sum, time) => sum + time, 0);
}
