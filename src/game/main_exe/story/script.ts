// The story scripts (core.md section 5). There is one for each hero, SNR1 to SNR6, and one that all of them share, SNR0: the jobs of the Guild and the missions
// for a king. A script is a program for a small machine (operations.ts). This is what it works with: the part of the script that is loaded, its variables and
// flags, and how an operation names them.
import { g } from "../../gen/globals.ts";
import { file_read_at, file_read_far_at } from "../../kl/fileio/file.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s32, u16, u32, u8 } from "../../x86/int.ts";

/** snr_state_t.section of a story that is over. */
export const STORY_OVER = 0xFF; // not a table size

/** If this variable of one of the two stories isn't 0, nobody greets the hero in the building that he has entered, because something has just happened there. */
export const STORY_HERE = 63;

// ------------------------------------------------------------ variables and flags
/** A variable of the story that runs now, 0 to 63. It can also hold the address of something in a table (operations D0 and DC). */
export const story_var = (n: number): u16 => ds.rd16(g.snr_vars_ptr + 2 * n);
export const set_story_var = (n: u8, value: u16): void => ds.wr16(g.snr_vars_ptr + 2 * n, value);

const flag_byte = (flag: u8): number => g.snr_flags_ptr + (flag >> 3);
const flag_bit = (flag: u8): u8 => u8(1 << (flag & 7));

/** A flag of the story that runs now. */
export const story_flag = (flag: u8): boolean => (ds.rd8(flag_byte(flag)) & flag_bit(flag)) !== 0;
export function set_story_flag(flag: u8, on: boolean): void {
    const others = ds.rd8(flag_byte(flag)) & ~flag_bit(flag);
    ds.wr8(flag_byte(flag), u8(on ? others | flag_bit(flag) : others));
}
/** What the original does in place of `set_story_flag(flag, false)` after NO: the flags before it in the same byte are cleared, too. */
export function clear_flags_up_to(flag: u8): void {
    ds.wr8(flag_byte(flag), u8(ds.rd8(flag_byte(flag)) & (0xFE << (flag & 7))));
}

// ------------------------------------------------------------ operands
/** How an operation names a value: a variable, the address in a variable, a flag, or the number itself. */
export const Operand = { variable: 0, pointer: 1, flag: 2, number: 3 } as const;

/** Address of the value that an operand means. `tmp`: two bytes for a flag (FFFFh or 0) and for a number. @addr 2DFF:509B */
export function snr_resolve_src(mode: u8, operand: u8, tmp: u16): u16 {
    switch (mode) {
        case Operand.variable:
            return u16(g.snr_vars_ptr + 2 * operand);
        case Operand.pointer:
            return story_var(operand);
        case Operand.flag:
            ds.wr16(tmp, story_flag(operand) ? 0xFFFF : 0);
            return tmp;
        case Operand.number:
            ds.wr16(tmp, operand);
            return tmp;
        default:
            return tmp;
    }
}

/** Address where the result of an operation goes. For a flag that's `tmp`, with the bit of the flag in it. @addr 2DFF:5107 */
export function snr_resolve_dst(mode: u8, operand: u8, tmp: u16): u16 {
    switch (mode) {
        case Operand.variable:
            return u16(g.snr_vars_ptr + 2 * operand);
        case Operand.pointer:
            return story_var(operand);
        case Operand.flag:
            ds.wr16(tmp, flag_bit(operand));
            return tmp;
        default:
            return tmp;
    }
}

// ------------------------------------------------------------ reading the script
/** The next byte of the script. @addr 2DFF:4CC7 */
export function snr_read_byte(): u8 {
    mem_get_seg(g.snr_code_handle); // it can be in EMS
    const at = g.snr_stream;
    const [seg, off] = [u16(at >>> 16), u16(at)];
    g.snr_stream = u32((seg << 16) | u16(off + 1));
    return ram.rd8(seg, off);
}

/** The next two bytes, the high one first. @addr 2DFF:4CDB */
export function snr_fetch_word(): u16 {
    const high = snr_read_byte();
    return u16((high << 8) | snr_read_byte());
}

/** From now on the script is read from g.snr_ip on. @addr 2DFF:4D06 */
export function snr_sync_stream(): void {
    g.snr_stream = u32((mem_get_seg(g.snr_code_handle) << 16) | g.snr_ip);
}

const CHAPTERS = 0x10; // in the file: where each chapter begins, 4 bytes each
const NO_CHAPTER = 0xFFFF_FFFF;
/** So much of the file is read, though hardly any part is that long. Behind the end of the file the memory keeps what it had. */
const PART_SIZE = 0x4000;

/** A number in a file, the high byte first. */
export function read_number(fd: u16, size: 2 | 4, at: number): u32 {
    return withBuffer(4, (p) => {
        file_read_at(fd, p, size, s32(at));
        let n = 0;
        for (let i = 0; i < size; i++) {
            n = (n << 8) | ds.rd8(p + i);
        }
        return u32(n);
    });
}

/**
 * Reads the part of the running story that g.snr_section and g.snr_subsection name. If there is no such chapter, the story is over: g.snr_section is
 * STORY_OVER afterwards. Nothing checks the number of the part.
 * @addr 2DFF:4FA3
 */
export function snr_load_section(): void {
    if (g.snr_section === STORY_OVER) {
        return;
    }
    const fd = g.snr_dat_handle;
    const chapter = read_number(fd, 4, CHAPTERS + 4 * g.snr_section);
    if (chapter === NO_CHAPTER) {
        g.snr_section = STORY_OVER;
        return;
    }
    const part = chapter + read_number(fd, 2, chapter + 2 * g.snr_subsection);
    file_read_far_at(fd, mem_get_seg(g.snr_code_handle), 0, PART_SIZE, s32(part));
    g.snr_ip = 0;
    snr_sync_stream();
}
