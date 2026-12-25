// The voyage log, which the player reads with Info > Journal: the last 48 things that happened. It has its own memory block, which is saved with
// the game.
//
// An entry has 16 bytes: the date as one number, the kind, and four values, whose meaning depends on the kind. The last four bytes are free.
import { g } from "../../gen/globals.ts";
import { LOG_SIZE } from "../../gen/limits.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { ram } from "../../machine/mem.ts";
import { mul16, s16, shl16, u16, udiv16, type u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { FIRST_MISSION, Job, job } from "../port/job.ts";
import { STORY_OVER } from "../story/script.ts";

const ENTRY_SIZE = 16;
export const ENTRIES = udiv16(LOG_SIZE, ENTRY_SIZE);
const FREE = 0xFFFF; // in place of the date

/** Kinds of entries, and their values. The game writes only the first five; Info > Journal (port/journal_window.ts) knows all of them. Option `journal_jobs` writes the others. */
export const LogKind = {
    /** Came into a port: days at sea, port. */
    arrived: 0,
    /** Left a port: for how many days there were supplies, port. */
    departed: 1,
    /** A battle: the enemy's fleet, how it ended (0 won, 1 a draw at sunset, 2 fled). */
    battle: 2,
    /** Found a port: the port. */
    port_found: 9,
    /** Goods ID, price for one (32 bits, the high word first), amount. */
    goods_bought: 12,
    /** The Guild's jobs. Letter: port, months. */
    job_letter: 13,
    /** Months, how many pirates. */
    job_pirates: 14,
    /** Who owes it: the person for the first name, for the last name; months. */
    job_debt: 15,
    /** Port, goods, months, amount. With 217h in place of the port: buy them and bring them here. */
    job_goods: 16,
    /** How a job ended (19 turned down, 20 done, 21 done late, 22 failed, 23 the money is spent), which job (Job). */
    job_over: 17,
    /** The ruler's orders: which one (19 to 30), and what it was about. */
    order: 18,
} as const;

/** Writes an entry of today at this place, 0..47. journal_add_entry finds the place. @addr 0FC4:E31B */
export function journal_write_record(entry: u16, kind: u16, arg1: u16, arg2: u16, arg3: u16, arg4: u16): void {
    const seg = mem_get_seg(g.log_buffer_handle);
    const { year, month, day } = g.date;
    let at = shl16(entry, 4);
    for (const value of [u16(mul16(year * 12 + month, 31) + day), kind, arg1, arg2, arg3, arg4]) {
        ram.wr16(seg, at, value);
        at = u16(at + 2);
    }
}

// ------------------------------------------------------------ option `journal_jobs`
/** The kind of the entry that says what the job of this chapter of the story is (see Job), and for a mission the first of its values. */
export function job_entry_kind(chapter: u8): { readonly kind: u16; readonly order?: u16 } {
    switch (chapter) {
        case Job.transport:
        case Job.buy_goods:
            return { kind: LogKind.job_goods };
        case Job.letter:
            return { kind: LogKind.job_letter };
        case Job.pirates:
            return { kind: LogKind.job_pirates };
        case Job.debt:
            return { kind: LogKind.job_debt };
        default:
            return { kind: LogKind.order, order: u16(chapter + FIRST_ORDER - FIRST_MISSION) };
    }
}
/** LogKind.order: the first one that a ruler gives, for the first mission. */
const FIRST_ORDER = 24;

/**
 * From this part of its chapter on the hero has agreed to the job: in the Market for goods, in the bank of Venice for a debt, in the audience for a mission. At once for a letter and for the
 * pirates, in the Guild.
 */
export function agreed_part(chapter: u8): u8 {
    return chapter >= FIRST_MISSION ? 2 : chapter === Job.letter || chapter === Job.pirates ? 0 : 1;
}

/** The entry that says what the job is that goes on now, if it is in the journal: the last one of its kind. -1: none. */
function job_entry(seg: u16): s16 {
    const chapter = job.chapter;
    if (chapter === 0 || chapter === STORY_OVER || g.snr_shared.subsection < agreed_part(chapter)) {
        return -1;
    }
    const { kind, order } = job_entry_kind(chapter);
    for (let entry = s16(ENTRIES - 1); entry >= 0; entry--) {
        const at = shl16(entry, 4);
        if (ram.rd16(seg, u16(at + 2)) === kind && (order === undefined || ram.rd16(seg, u16(at + 4)) === order)) {
            return entry;
        }
    }
    return -1;
}

/**
 * Writes something into the voyage log; for the values see LogKind. If it is full, the oldest entry goes. Option `journal_jobs`: not the one of a job that goes on, then the next oldest one goes.
 * @addr 0FC4:E3A1
 */
export function journal_add_entry(kind: u16, arg1: u16, arg2: u16, arg3: u16, arg4: u16): void {
    const seg = mem_get_seg(g.log_buffer_handle);
    let entry: u16 = 0;
    while (entry < ENTRIES && ram.rd16(seg, shl16(entry, 4)) !== FREE) {
        entry++;
    }
    if (entry === ENTRIES) {
        const gone = opt.journal_jobs && job_entry(seg) === 0 ? ENTRY_SIZE : 0;
        ram.write((seg << 4) + gone, ram.readCopy((seg << 4) + gone + ENTRY_SIZE, LOG_SIZE - gone - ENTRY_SIZE));
        entry = u16(ENTRIES - 1);
    }
    journal_write_record(entry, kind, arg1, arg2, arg3, arg4);
}
