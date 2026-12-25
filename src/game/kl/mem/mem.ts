// KOEI's memory blocks (crt_and_lowlevel.md): up to 20 of them (END.EXE: 25), in EMS or in ordinary DOS memory. A handle is the number of a
// MemBlock record. Sizes are in paragraphs of 16 bytes.
//
// All EMS blocks appear at the same address, so mem_get_seg has to be called before each use of a block; that hides the others.
import { runningProgram } from "../../machine/programs.ts";
import { g } from "../../gen/globals.ts";
import { MemBlock } from "../../gen/types.ts";
import { dosMemory } from "../../machine/dosmem.ts";
import { ems, PAGE_SIZE } from "../../machine/ems.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, s16, u16, type u8, udiv16, urem16 } from "../../x86/int.ts";
import { ems_alloc_pages, ems_free, ems_init, ems_map_pages } from "./ems.ts";

/** How many blocks a program can have: END.EXE's copy of the library has room for 25. */
const handles = (): u8 => (runningProgram() === "END" ? 25 : 20);
const BAD_HANDLE = -1;
const NULL = new MemBlock(0);

const DOS = 0; // MemBlock.kind
const EMS = 1;
const FREE = 0xFF;

const LARGEST_EMS_BLOCK = 0x1000; // what the four windows can show

/** A block of DOS memory. Returns its segment, or 0. @addr 0000:29FA */
export function dos_alloc(paras: u16): u16 {
    return dosMemory.alloc(paras) ?? 0;
}

/** Returns 1, or 0 if there's no such block. @addr 0000:2A0D */
export function dos_free(seg: u16): s16 {
    return dosMemory.free(seg) ? 1 : 0;
}

/** NULL if the handle is out of range. @addr 2DFF:812A */
export function mem_handle_entry(handle: s16): MemBlock {
    return handle >= 0 && handle < handles() ? g.mem_handles(u16(handle)) : NULL;
}

/** The opposite of mem_handle_entry. @addr 2DFF:8148 */
export function mem_entry_index(block: MemBlock): s16 {
    return block.p === 0 ? BAD_HANDLE : idiv16(s16(block.p - g.mem_handles(0).p), MemBlock.size);
}

/** @addr 2DFF:815C */
export function mem_find_free_entry(): MemBlock {
    for (let i: u16 = 0; i < handles(); i++) {
        if (g.mem_handles(i).kind === FREE) {
            return g.mem_handles(i);
        }
    }
    return NULL;
}

/** @addr 2DFF:8249 */
export function mem_init(): void {
    g.dos_paras_used = 0;
    g.ems_pages_used = 0;
    g.mem_prefer_ems = 1;
    for (let i: u16 = 0; i < handles(); i++) {
        g.mem_handles(i).kind = FREE;
    }
    ems_init();
}

/** @addr 2DFF:82BF */
export function mem_alloc_ems(paras: u16): MemBlock {
    if (g.ems_frame_seg === 0 || paras === 0 || paras > LARGEST_EMS_BLOCK) {
        return NULL;
    }
    const pages = (paras >> 10) + ((paras & 0x3FF) !== 0 ? 1 : 0);
    const block = mem_find_free_entry();
    if (block.p === 0) {
        return NULL;
    }
    return withBuffer(2, (handle) => {
        if (ems_alloc_pages(pages, handle) === 0) {
            return NULL;
        }
        block.kind = EMS;
        block.seg = g.ems_frame_seg;
        block.size = pages;
        block.ems_handle = ds.rd16(handle);
        g.ems_pages_used = u16(g.ems_pages_used + pages);
        return block;
    });
}

/** @addr 2DFF:8323 */
export function mem_alloc_dos(paras: u16): MemBlock {
    if (paras === 0) {
        return NULL;
    }
    const block = mem_find_free_entry();
    if (block.p === 0) {
        return NULL;
    }
    const seg = dos_alloc(paras);
    if (seg === 0) {
        return NULL;
    }
    block.kind = DOS;
    block.seg = seg;
    block.size = paras;
    block.ems_handle = 0xFFFF;
    g.dos_paras_used = u16(g.dos_paras_used + paras);
    return block;
}

/**
 * Returns a handle, or -1. Mode 1: only DOS memory, for blocks that must stay visible. Other modes: EMS if possible, else DOS
 * memory (the other way round if g_mem_prefer_ems is 0). @addr 2DFF:836C
 */
export function mem_alloc(paras: u16, mode: s16): s16 {
    const ems_allowed = mode !== 1;
    let block = NULL;
    if (g.mem_prefer_ems !== 0) {
        if (ems_allowed) {
            block = mem_alloc_ems(paras);
        }
        if (block.p === 0) {
            block = mem_alloc_dos(paras);
        }
    } else {
        block = mem_alloc_dos(paras);
        if (block.p === 0 && ems_allowed) {
            block = mem_alloc_ems(paras);
        }
    }
    return mem_entry_index(block);
}

/** Returns 0, or -1 if the handle is out of range. Freeing a block twice does no harm. @addr 2DFF:83C2 */
export function mem_free(handle: s16): s16 {
    const block = mem_handle_entry(handle);
    if (block.p === 0) {
        return BAD_HANDLE;
    }
    if (block.kind === DOS) {
        dos_free(block.seg);
        g.dos_paras_used = u16(g.dos_paras_used - block.size);
    } else if (block.kind === EMS) {
        ems_free(block.ems_handle);
        g.ems_pages_used = u16(g.ems_pages_used - block.size);
    }
    block.ems_handle = 0xFFFF;
    block.kind = FREE;
    return 0;
}

/** Whether mem_alloc tries EMS first. @addr 2DFF:8408 */
export function mem_set_prefer_ems(on: u16): void {
    g.mem_prefer_ems = on;
}

/** Where a block is. Brings an EMS block into view, so call it before each use. 0 for a bad handle. @addr 2DFF:843F */
export function mem_get_seg(handle: s16): u16 {
    const block = mem_handle_entry(handle);
    if (block.p === 0) {
        return 0;
    }
    if (block.kind === EMS) {
        ems_map_pages(block.ems_handle, s16(block.size), 0);
        return g.ems_frame_seg;
    }
    return block.kind === DOS ? block.seg : 0;
}

/**
 * Not in the original: a word at an even offset of a block, without mapping it as mem_get_seg does. For what looks at the game at any time (the page's clouds) or from a function
 * that doesn't map this block itself: another block may be in the page frame just then. 0 if there is no such block.
 */
export function mem_peek16(handle: s16, offset: u16): u16 {
    const block = mem_handle_entry(handle);
    if (block.p === 0) {
        return 0;
    }
    if (block.kind === EMS) {
        return ems.peek16(block.ems_handle, udiv16(offset, PAGE_SIZE), urem16(offset, PAGE_SIZE));
    }
    return block.kind === DOS ? ram.rd16(block.seg, offset) : 0;
}
