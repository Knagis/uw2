// Option `livelier_seas` (decomp repo, docs/port/livelier_seas.md): what the fleets of the six nations and the pirates have to remember beside fleet_t: to which ports a merchant, a patrol or a pirate goes next, whom an
// escort guards, which pirate a war fleet is after, whether a pirate is on a raid or has to lie low, how much is missing until one of its ships gets better. Kept beside the game's memory, and with a saved game behind the
// slots of KOUKAI2.DAT. A fleet can do without any of it, as in the DOS game or with the option off: then it goes home after what it does now, and gets new orders there.
import type { FleetId, PersonId, PortId } from "../../gen/ids.ts";
import { FLEET_PIRATE_FIRST, FLEETS, PERSONS, PORTS } from "../../gen/limits.ts";
import { is_object } from "../../shared/save_extras.ts";
import { OCEAN_TRADES } from "../../shared/rules.ts";
import type { u16, u8 } from "../../x86/int.ts";
import type { KeptWithSave } from "../core/save_extras.ts";
import { opt } from "../options.ts";

/** The merchant whom an escort guards. With another commander it's another fleet. */
export interface Guarded {
    readonly fleet: FleetId;
    readonly admiral: PersonId;
    /** They sail together. False: the escort is on its way to him. */
    readonly is_beside: boolean;
}
/** What a fleet had to do, see fleet_t.mission, and where. */
export interface Orders {
    readonly mission: u8;
    readonly target: u8;
    readonly x: u16;
    readonly y: u16;
}
/** A war fleet has seen a pirate and goes after him. */
export interface Chase {
    readonly pirate: FleetId;
    /** So many steps of the time it still tries. */
    readonly left: u8;
    /** What it goes back to. */
    readonly before: Orders;
}
export interface LetGo {
    readonly fleet: FleetId;
    readonly days: u8;
}
/** How far a raid is: he sails there and attacks nobody; he hunts there; nobody came, and on the way home he attacks the first one whom he meets; or he has had his fight and sails home. */
export const RaidStage = { out: 0, there: 1, hungry: 2, home: 3 } as const;
/** A pirate hunts around a port far from his own. */
export interface Raid {
    readonly port: PortId;
    /** See RaidStage. */
    readonly stage: u8;
    /** So many days he has been there. */
    readonly days: u8;
}
/** Data only: null where there is nothing. */
export interface Career {
    /** Trades, or battles won, since one of its ships has last become better. */
    readonly successes: u8;
    /** The next time it's the turn of the best ship that can still get better, not of the weakest. */
    readonly best_next: boolean;
    /** The ports after the present one. For a pirate those in front of which he looks for prey, with the present one; none: he sails home. */
    readonly ahead: readonly PortId[];
    /** So many days a patrol has been in front of the present port, or a merchant has waited in it for his escort. */
    readonly days: u8;
    /** A merchant: where it trades, see OCEAN_TRADES, until it is at home again. */
    readonly ocean: u8 | null;
    /** A merchant who has left home with an escort and hasn't been robbed since. */
    readonly is_rich: boolean;
    readonly guards: Guarded | null;
    readonly chase: Chase | null;
    /** A war fleet has let these pirates go, or a pirate these fleets, and doesn't go after them again for so many days. */
    readonly let_go: readonly LetGo[];
    /** A pirate has robbed somebody or was beaten: he sails home and stays there for a long time. */
    readonly lies_low: boolean;
    readonly raid: Raid | null;
    /** Of those who raid by turns he was the last. */
    readonly raided_last: boolean;
    /** He sails to where the hero is, anywhere in the world. */
    readonly trails_hero: boolean;
    /** He flees from a stronger war fleet: so many steps of the time after he has lost sight of it he goes on with what he did. */
    readonly flees: u8;
}
const NEW: Career = {
    successes: 0, best_next: false, ahead: [], days: 0, ocean: null, is_rich: false, guards: null, chase: null, let_go: [], lies_low: false, raid: null, raided_last: false, trails_hero: false, flees: 0,
};

class FleetCareers {
    readonly #all = new Map<FleetId, Career>();
    /** Who guards this merchant: `guards` the other way round, because it's asked in every step of the time. */
    readonly #escorts = new Map<FleetId, FleetId>();

    public of(id: FleetId): Career {
        return this.#all.get(id) ?? NEW;
    }
    /** The fleet that guards this one, wherever it is and whether it still can. */
    public guard_of(merchant: FleetId): FleetId | undefined {
        return this.#escorts.get(merchant);
    }
    public change(id: FleetId, changes: Partial<Career>): void {
        const before = this.of(id), now = { ...before, ...changes };
        this.#all.set(id, now);
        if (now.guards !== before.guards) {
            this.#forgets_merchant(id, before);
            if (now.guards) {
                this.#escorts.set(now.guards.fleet, id);
            }
        }
    }
    #forgets_merchant(id: FleetId, { guards }: Career): void {
        if (guards && this.#escorts.get(guards.fleet) === id) {
            this.#escorts.delete(guards.fleet);
        }
    }
    /** The fleet has lost its commander and its ships. */
    public ends(id: FleetId): void {
        this.#forgets_merchant(id, this.of(id));
        this.#all.delete(id);
    }

    /** Another game, new or loaded. */
    public forget(): void {
        this.#all.clear();
        this.#escorts.clear();
    }
    public save(): readonly (readonly [FleetId, Career])[] {
        return [...this.#all];
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: readonly (readonly [FleetId, Career])[] | undefined): void {
        this.forget();
        for (const [id, career] of state ?? []) {
            this.change(id, career);
        }
    }
}
export const fleet_careers = new FleetCareers();

// ------------------------------------------------------------ in a saved game
const FILE_VERSION = 1, MOST_PORTS = 8, MOST_TILES = 2160;
const is_below = (value: unknown, end: number): value is u8 => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < end;
const number_in = (value: unknown, end: number): u8 => (is_below(value, end) ? value : 0);

function guarded_in(value: unknown): Guarded | null {
    if (!is_object(value) || !is_below(value.fleet, FLEET_PIRATE_FIRST) || !is_below(value.admiral, PERSONS.count)) {
        return null;
    }
    return { fleet: value.fleet, admiral: value.admiral, is_beside: value.is_beside === true };
}
function orders_in(value: unknown): Orders | null {
    if (!is_object(value) || !is_below(value.mission, 0x100) || !is_below(value.target, 0x100) || !is_below(value.x, MOST_TILES) || !is_below(value.y, MOST_TILES)) {
        return null;
    }
    return { mission: value.mission, target: value.target, x: value.x, y: value.y };
}
const is_pirate = (value: unknown): value is FleetId => is_below(value, FLEETS.count) && value > FLEET_PIRATE_FIRST;
function raid_in(value: unknown): Raid | null {
    return is_object(value) && is_below(value.port, PORTS.count) && is_below(value.stage, Object.keys(RaidStage).length) ? { port: value.port, stage: value.stage, days: number_in(value.days, 0x100) } : null;
}
function chase_in(value: unknown): Chase | null {
    const before = is_object(value) ? orders_in(value.before) : null;
    return is_object(value) && before && is_pirate(value.pirate) ? { pirate: value.pirate, left: number_in(value.left, 0x100), before } : null;
}
/** What doesn't look right is left out. */
function career_in(value: Readonly<Record<string, unknown>>): Career {
    const { ahead, let_go } = value;
    return {
        successes: number_in(value.successes, 0x100), best_next: value.best_next === true, days: number_in(value.days, 0x100), is_rich: value.is_rich === true,
        ahead: Array.isArray(ahead) ? ahead.filter((port: unknown): port is PortId => is_below(port, PORTS.count)).slice(0, MOST_PORTS) : [],
        ocean: is_below(value.ocean, OCEAN_TRADES.length) ? value.ocean : null, guards: guarded_in(value.guards), chase: chase_in(value.chase),
        let_go: Array.isArray(let_go) ? let_go.flatMap((one: unknown) => (is_object(one) && is_below(one.fleet, FLEETS.count) ? [{ fleet: one.fleet, days: number_in(one.days, 0x100) }] : [])) : [],
        lies_low: value.lies_low === true, raid: raid_in(value.raid), raided_last: value.raided_last === true, trails_hero: value.trails_hero === true, flees: number_in(value.flees, 0x100),
    };
}

/** For a saved game: `{ v: 1, fleets: [[13, { successes: 2, ahead: [44, 48], ocean: 0, is_rich: true, ... }], ...] }`. */
export const fleet_careers_in_file: KeptWithSave = {
    save() {
        const fleets = fleet_careers.save();
        return opt.livelier_seas && fleets.length > 0 ? { v: FILE_VERSION, fleets } : undefined;
    },
    load(data) {
        if (!is_object(data) || data.v !== FILE_VERSION || !Array.isArray(data.fleets)) {
            return;
        }
        fleet_careers.restore(data.fleets.flatMap((one: unknown) => (Array.isArray(one) && is_below(one[0], FLEETS.count) && is_object(one[1]) ? [[one[0], career_in(one[1])] as const] : [])));
    },
};
