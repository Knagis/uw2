// What the game has to know about a mission of the option `royal_missions` (decomp repo, docs/port/royal_missions.md) and the variables of the shared story have no room for, and when the ruler has overlooked
// a refusal. The variables (port/job.ts) have what the DOS game needs to go on with the mission in its own way. This is kept beside the game's memory, and in a saved game behind the slots of KOUKAI2.DAT.
// While it is there, the mission belongs to the port's own code (royal_talks.ts), also with the option off; without it the story script goes on with it.
import { g } from "../../gen/globals.ts";
import type { DiscoveryId, FleetId, GoodsId, ItemId, NationId, PersonId, PortId } from "../../gen/ids.ts";
import { DISCOVERIES, FLEETS, GOODS_COUNT, ITEMS, NATION_NONE, PERSONS, PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { is_object } from "../../shared/save_extras.ts";
import { type u16, u8 } from "../../x86/int.ts";
import { LETTERS_OF_MARQUE, TAX_FREE_PERMITS } from "../core/documents.ts";
import type { KeptWithSave } from "../core/save_extras.ts";
import { discovery_ptr } from "../core/tables.ts";
import { kind_of, nation_of } from "../world/fleets.ts";
import { Beaten } from "./job_terms.ts";
import { Job, job, MissionPart } from "./job.ts";

const REPORTED = 0x10; // discovery_t.flags

/** Goods for the ruler. How many are still missing is in the script's variable (job.amount). */
export interface GoodsWanted {
    readonly kind: typeof Job.royal_trade;
    /** The goods. */
    readonly about: GoodsId;
    /** What each costs where they are sold: the ruler pays a part of it. */
    readonly price: u16;
}
/** One certain discovery. */
export interface DiscoveryWanted {
    readonly kind: typeof Job.discoveries;
    /** The discovery. */
    readonly about: DiscoveryId;
    /** The port that the collector names, always the same one. */
    readonly near: PortId;
}
/** A letter for another ruler, or a treaty with him: the hero has to see him, and before that or afterwards the Guild of a town far away. */
export interface Errand {
    readonly kind: typeof Job.royal_letter | typeof Job.treaty;
    /** The other ruler's nation. Whether he has the letter or has agreed is in the script's flag (job.is_heard_abroad). */
    readonly about: NationId;
    /** Where the letter is, or where the treaty has to be read out: this one the other ruler names when he agrees. */
    readonly town: PortId | undefined;
    /** The Guild there has done its part. */
    readonly is_town_done: boolean;
}
/** A fleet to beat: that of one certain captain. */
export interface FleetWanted {
    readonly kind: typeof Job.fleet;
    /** Its nation, or NATION_NONE for a pirate. */
    readonly about: NationId;
    readonly captain: PersonId;
    readonly fleet: FleetId;
    /** person_t.portrait: with another one it isn't he any more, but somebody new in his record. */
    readonly face: u16;
    /** There is no deadline, so nobody is beaten late. */
    readonly beaten: Beaten;
}
export type RoyalTerms = GoodsWanted | DiscoveryWanted | Errand | FleetWanted;

/** A Letter of Marque or a Tax Free Permit that the hero couldn't carry, and the ruler who has it for him. */
export interface Kept {
    readonly item: ItemId;
    readonly by: NationId;
}

/** The month in which the ruler has overlooked a refusal, as g.date counts. */
export interface Overlooked {
    readonly year: u16;
    readonly month: u16;
}
interface RoyalState {
    readonly mission: RoyalTerms | null;
    readonly overlooked: Overlooked | null;
    /** Not if there are none. */
    readonly documents?: { readonly kept: readonly Kept[]; readonly lasting: readonly ItemId[] };
}

/** Do they belong to the mission that the hero has now? */
function is_for_mission(terms: RoyalTerms): boolean {
    if (job.chapter !== terms.kind || g.snr_shared.subsection !== MissionPart.goes_on) {
        return false;
    }
    switch (terms.kind) {
        case Job.discoveries:
            return (discovery_ptr(terms.about).flags & REPORTED) === 0;
        case Job.royal_trade:
        case Job.fleet:
            return job.subject === terms.about;
        case Job.royal_letter: // he can't have a letter that the hero hasn't got
            return job.subject === terms.about && (terms.is_town_done || !job.is_heard_abroad);
        case Job.treaty:
            return job.subject === terms.about && (terms.town !== undefined) === job.is_heard_abroad;
    }
}

class Royal {
    #mission: RoyalTerms | undefined;
    /** The last refusal that was free. */
    public overlooked: Overlooked | undefined;
    /** Documents that wait for the hero. */
    public kept: readonly Kept[] = [];
    /** Tax Free Permits that don't expire at the end of the next March or September, but half a year later. */
    public lasting: readonly ItemId[] = [];

    /** Undefined: the hero has no mission, or one that the story script knows. */
    public get mission(): RoyalTerms | undefined {
        return this.#mission && is_for_mission(this.#mission) ? this.#mission : undefined;
    }
    public agree(terms: RoyalTerms): void {
        this.#mission = terms;
    }
    /** The mission, if it's a letter or a treaty. */
    public get errand(): Errand | undefined {
        const { mission } = this;
        return mission?.kind === Job.royal_letter || mission?.kind === Job.treaty ? mission : undefined;
    }
    /** The ruler offers a new mission, so the last one is over. */
    public end(): void {
        this.#mission = undefined;
    }
    /** This is another game. */
    public forget(): void {
        this.#mission = undefined;
        this.overlooked = undefined;
        this.kept = [];
        this.lasting = [];
    }
    public save(): RoyalState {
        const { kept, lasting } = this;
        return { mission: this.#mission ?? null, overlooked: this.overlooked ?? null, ...(kept.length + lasting.length > 0 ? { documents: { kept, lasting } } : {}) };
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: RoyalState | undefined): void {
        this.#mission = state?.mission ?? undefined;
        this.overlooked = state?.overlooked ?? undefined;
        this.kept = state?.documents?.kept ?? [];
        this.lasting = state?.documents?.lasting ?? [];
    }
}
export const royal = new Royal();

const FILE_VERSION = 1, MOST = 0xFFFF, LAST_MONTH = 11;

/** The whole number with this name, up to `last`. Undefined: it isn't there, or not right. */
function number_in(data: unknown, name: string, last: number): number | undefined {
    const value = is_object(data) ? data[name] : undefined;
    return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= last ? value : undefined;
}
function errand_in(data: unknown): Errand | undefined {
    const kind = number_in(data, "kind", MOST), about = number_in(data, "about", NATION_NONE - 1), town = number_in(data, "town", PORT_SUPPLY_FIRST - 1);
    const is_town_done = is_object(data) && data.is_town_done === true;
    if (about === undefined || !((kind === Job.royal_letter && town !== undefined) || (kind === Job.treaty && (town !== undefined || !is_town_done)))) {
        return undefined;
    }
    return { kind, about, town, is_town_done };
}
function fleet_in(data: unknown): FleetWanted | undefined {
    const kind = number_in(data, "kind", MOST), about = number_in(data, "about", NATION_NONE), captain = number_in(data, "captain", PERSONS.count - 1);
    const fleet = number_in(data, "fleet", FLEETS.count - 1), face = number_in(data, "face", MOST), beaten = [Beaten.no, Beaten.in_time, Beaten.by_others].find((how) => how === number_in(data, "beaten", MOST));
    if (kind !== Job.fleet || captain === undefined || fleet === undefined || face === undefined || beaten === undefined || nation_of(u8(fleet)) !== about || kind_of(u8(fleet)) === 0) {
        return undefined;
    }
    return { kind, about, captain, fleet, face, beaten };
}
/** What is right in a list. */
const list_in = <T>(data: unknown, name: string, read: (one: unknown) => T | undefined): T[] =>
    (is_object(data) && Array.isArray(data[name]) ? data[name] : []).flatMap((one: unknown) => read(one) ?? []);
/** A document, by the number of its item. */
const is_document = (item: number | undefined): item is ItemId => item !== undefined && item >= LETTERS_OF_MARQUE && item < TAX_FREE_PERMITS + NATION_NONE;
function kept_in(data: unknown): Kept | undefined {
    const item = number_in(data, "item", ITEMS.count), by = number_in(data, "by", NATION_NONE - 1);
    return is_document(item) && by !== undefined ? { item, by } : undefined;
}
function mission_in(data: unknown): RoyalTerms | undefined {
    const kind = number_in(data, "kind", MOST), goods = number_in(data, "about", GOODS_COUNT - 1), price = number_in(data, "price", MOST);
    if (kind === Job.royal_trade && goods !== undefined && price !== undefined) {
        return { kind, about: goods, price };
    }
    const discovery = number_in(data, "about", DISCOVERIES.count - 1), near = number_in(data, "near", PORT_SUPPLY_FIRST - 1);
    return kind === Job.discoveries && discovery !== undefined && near !== undefined ? { kind, about: discovery, near } : errand_in(data) ?? fleet_in(data);
}

/** For a saved game: `{ v: 1, mission: { kind: 10, about: 72, near: 81 }, overlooked: { year: 22, month: 4 } }`. With the option off, too. */
export const royal_in_file: KeptWithSave = {
    save() {
        const { mission } = royal, { overlooked, documents } = royal.save();
        return mission || overlooked || documents ? { v: FILE_VERSION, mission, overlooked: overlooked ?? undefined, ...(documents ? { documents } : {}) } : undefined;
    },
    /** Nothing that doesn't look right. */
    load(data) {
        if (!is_object(data) || data.v !== FILE_VERSION) {
            return;
        }
        const mission = mission_in(data.mission), year = number_in(data.overlooked, "year", MOST), month = number_in(data.overlooked, "month", LAST_MONTH);
        if (mission) {
            royal.agree(mission);
        }
        if (year !== undefined && month !== undefined) {
            royal.overlooked = { year, month };
        }
        royal.kept = list_in(data.documents, "kept", kept_in);
        royal.lasting = list_in(data.documents, "lasting", (item) => (typeof item === "number" && is_document(item) ? item : undefined));
    },
};
