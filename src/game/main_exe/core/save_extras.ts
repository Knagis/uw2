// What options keep with a saved game, behind the slots of KOUKAI2.DAT (shared/save_extras.ts). With all of them off the file is the original's, to the last byte.
import { SAVE_HEADER_SIZE, SAVE_SLOT_SIZE, SAVE_SLOTS } from "../../gen/limits.ts";
import { dos } from "../../machine/dos.ts";
import { checksum, type Extras, readExtras, type SlotExtras, writeExtras } from "../../shared/save_extras.ts";
import type { u16, u8 } from "../../x86/int.ts";
import { merchants_given_up_in_file } from "../battle/given_up.ts";
import { head_start_in_file } from "../battle/head_start.ts";
import { job_terms_in_file } from "../port/job_terms.ts";
import { market_purse_in_file } from "../port/market_month.ts";
import { ports_won_in_file, shipyard_gold_in_file } from "../port/port_notes.ts";
import { recent_jobs_in_file } from "../port/recent_jobs.ts";
import { royal_in_file } from "../port/royal_terms.ts";
import { ruler_ships_in_file } from "../port/ruler_ships.ts";
import { fleet_careers_in_file } from "../world/fleet_careers.ts";

/** What one option keeps. */
export interface KeptWithSave {
    /** As plain data, with a version. Undefined: nothing, or the option is off. */
    save(): unknown;
    /** Of the game that has just been loaded; `data` can be anything, because the file can come from anywhere. Not called if there is nothing. */
    load(data: unknown): void;
}
/** By the option's name; `guild_job` is the one job that he has with the option `guild_jobs`, `guild_recent` are his last ones. */
const KEPT: Readonly<Record<string, KeptWithSave>> = {
    market_purse: market_purse_in_file, guild_job: job_terms_in_file, guild_recent: recent_jobs_in_file, dearer_ports: ports_won_in_file, earned_ships: shipyard_gold_in_file, royal_missions: royal_in_file,
    merchant_gives_up_fame: merchants_given_up_in_file, flee_head_start: head_start_in_file, livelier_seas: fleet_careers_in_file, ruler_ships: ruler_ships_in_file,
};

const END_OF_SLOTS = SAVE_HEADER_SIZE + SAVE_SLOTS * SAVE_SLOT_SIZE;
const slot_sum = (file: Uint8Array, slot: number): number => checksum(file.subarray(SAVE_HEADER_SIZE + slot * SAVE_SLOT_SIZE).subarray(0, SAVE_SLOT_SIZE));

/** Those of the slots that are still the ones with which they were written. */
function valid_extras(file: Uint8Array): Extras | undefined {
    const extras = readExtras(file.subarray(END_OF_SLOTS));
    return extras && Object.fromEntries(Object.entries(extras).filter(([number, { slot }]) => slot === slot_sum(file, Number(number) - 1)));
}

/** The running game has just been written to this slot. Nothing happens if no option has anything to keep; what belonged to the slot before doesn't count any more then, by its checksum. */
export function save_extras(fd: u16, slot: u8): void {
    const parts: SlotExtras = Object.fromEntries(Object.entries(KEPT).map(([name, kept]) => [name, kept.save()]).filter(([, data]) => data !== undefined));
    const file = dos.contentsOf(fd), others = file && valid_extras(file);
    if (Object.keys(parts).length > 0 && others) {
        dos.endWith(fd, END_OF_SLOTS, writeExtras({ ...others, [slot + 1]: { ...parts, slot: slot_sum(file, slot) } }));
    }
}

/** The game in this slot has just been loaded, and everything about the last one is forgotten. */
export function load_extras(fd: u16, slot: u8): void {
    const file = dos.contentsOf(fd), entry = file && valid_extras(file)?.[slot + 1];
    for (const [name, kept] of Object.entries(KEPT)) {
        if (entry?.[name] !== undefined) {
            kept.load(entry[name]);
        }
    }
}
