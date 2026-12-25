// What our options for investments remember of each port and the original has no place for (decomp repo, docs/port/earned_ships.md): kept beside the game's memory, and with a saved game behind the slots of
// KOUKAI2.DAT. Only while the option is on: which ports have brought the hero trade fame (`dearer_ports`), and how much gold he has put into which Shipyard (`earned_ships`).
import type { PortId } from "../../gen/ids.ts";
import { PORT_SUPPLY_FIRST } from "../../gen/limits.ts";
import { PATRON_GOLD } from "../../shared/rules.ts";
import { is_object } from "../../shared/save_extras.ts";
import { type u16, u32 } from "../../x86/int.ts";
import type { KeptWithSave } from "../core/save_extras.ts";
import { opt } from "../options.ts";

interface NotesState {
    readonly won: readonly PortId[];
    readonly gold: readonly (readonly [PortId, u32])[];
}

/** More gold in a Shipyard doesn't count. */
const MOST_GOLD: u32 = PATRON_GOLD.at(-1)!;

class PortNotes {
    #won = new Set<PortId>();
    #gold = new Map<PortId, u32>();

    /** Option `dearer_ports`: the port has come to the hero's nation by his gold. True: for the first time. */
    public wins(port: PortId): boolean {
        const is_first = !this.#won.has(port);
        this.#won.add(port);
        return is_first;
    }

    /** Option `earned_ships`: the gold that the hero has put into this Shipyard, up to MOST_GOLD. */
    public gold_in(port: PortId): u32 {
        return this.#gold.get(port) ?? 0;
    }
    public puts_gold(port: PortId, gold: u32): void {
        const all = u32(this.gold_in(port) + gold);
        this.#gold.set(port, all < MOST_GOLD ? all : MOST_GOLD);
    }

    /** Another game, new or loaded. */
    public forget(): void {
        this.#won.clear();
        this.#gold.clear();
    }
    public save(): NotesState {
        return { won: [...this.#won], gold: [...this.#gold] };
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: NotesState | undefined): void {
        this.#won = new Set(state?.won);
        this.#gold = new Map(state?.gold);
    }
}
export const port_notes = new PortNotes();

const FILE_VERSION = 1;
const PORTS: readonly PortId[] = Array.from({ length: PORT_SUPPLY_FIRST }, (_, port) => port);

/** For a saved game, by the number of the port: `{ v: 1, won: [2, 17] }`. */
export const ports_won_in_file: KeptWithSave = {
    save() {
        const { won } = port_notes.save();
        return opt.dearer_ports && won.length > 0 ? { v: FILE_VERSION, won } : undefined;
    },
    /** What doesn't look right is left out. */
    load(data) {
        const won: unknown = is_object(data) && data.v === FILE_VERSION ? data.won : undefined;
        for (const port of PORTS.filter((id) => Array.isArray(won) && won.includes(id))) {
            port_notes.wins(port);
        }
    },
};

/** The same: `{ v: 1, gold: { "2": 50000 } }`. */
export const shipyard_gold_in_file: KeptWithSave = {
    save() {
        const { gold } = port_notes.save();
        return opt.earned_ships && gold.length > 0 ? { v: FILE_VERSION, gold: Object.fromEntries(gold) } : undefined;
    },
    load(data) {
        const all = is_object(data) && data.v === FILE_VERSION && is_object(data.gold) ? data.gold : {};
        for (const port of PORTS) {
            const gold = all[port];
            if (typeof gold === "number" && gold > 0 && gold === u32(gold)) {
                port_notes.puts_gold(port, u32(gold));
            }
        }
    },
};
