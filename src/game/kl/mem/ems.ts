// KOEI's functions for expanded memory (EMS), used by mem.ts (crt_and_lowlevel.md). Addresses of results are DS offsets.
// The short ones return the driver's status: 0 = fine, 80h and up = error.
import { G, g } from "../../gen/globals.ts";
import { EmsWindow } from "../../gen/types.ts";
import { ems } from "../../machine/ems.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { s16, u16, u8 } from "../../x86/int.ts";
import { mem_move } from "../str.ts";

const WINDOWS = 4; // how many the game uses, and needs
const MAX_WINDOWS = 64; // as many as fit in ems_init's buffer
const FIRST_SEG_ABOVE_640K = 0xA000;
const WINDOW_PARAGRAPHS = 0x400; // 16 KB

const INT_67_SEG = 0x67 * 4 + 2;
const NAME_IN_DRIVER = 10;
const NAME_LENGTH = 8;

/** Is there an EMS driver? Its name is at a fixed place in the segment of INT 67h's handler. @addr 2DFF:8476 */
export function ems_detect(): s16 {
    const driver = ram.rd16(0, INT_67_SEG);
    for (let i = 0; i < NAME_LENGTH; i++) {
        if (ram.rd8(driver, NAME_IN_DRIVER + i) !== ds.rd8(G.s_emm_device_name + i)) {
            return 0;
        }
    }
    return 1;
}

/** @addr 2DFF:8496 */
export function ems_get_status(): s16 {
    return 0;
}

/** @addr 2DFF:84B7 */
export function ems_get_mappable_count(count: u16): s16 {
    ds.wr16(count, u16(ems.windows.length));
    return 0;
}

/** Total and free pages. @addr 2DFF:84D0 */
export function ems_get_page_counts(total: u16, free: u16): s16 {
    ds.wr16(total, ems.totalPages);
    ds.wr16(free, ems.freePages);
    return 0;
}

/** @addr 2DFF:84EF */
export function ems_get_page_frame(seg: u16): s16 {
    ds.wr16(seg, ems.frame);
    return 0;
}

/** @addr 2DFF:8509 */
export function ems_alloc(pages: u16, handle: u16): s16 {
    const result = ems.alloc(pages);
    if (result.handle !== undefined) {
        ds.wr16(handle, result.handle);
    }
    return result.status;
}

/** Lists all windows: EmsWindow records. @addr 2DFF:8524 */
export function ems_get_mappable_array(list: u16): s16 {
    for (let i: u16 = 0; i < ems.windows.length; i++) {
        const window = new EmsWindow(list).at(s16(i));
        window.seg = ems.windows[i]!;
        window.page = i;
    }
    return 0;
}

/** Shows page `logical` of this block in window `phys`. @addr 2DFF:853B */
export function ems_map_page(handle: u16, phys: u16, logical: u16): s16 {
    return ems.map(handle, u8(phys), logical);
}

/** @addr 2DFF:8551 */
export function ems_free(handle: u16): s16 {
    return ems.free(handle);
}

/**
 * Looks for EMS memory with four windows in a row and notes them in g_ems_windows. If it can't be used, g_ems_frame_seg is 0.
 * @addr 2DFF:8186
 */
export function ems_init(): void {
    if (!find_windows()) {
        g.ems_frame_seg = 0;
    }
}

function find_windows(): boolean {
    if (ems_detect() === 0 || ems_get_status() !== 0 || ems_get_page_frame(G.ems_frame_seg) !== 0 ||
        ems_get_mappable_count(G.ems_phys_pages) !== 0 || g.ems_phys_pages > MAX_WINDOWS) {
        return false;
    }
    return withBuffer(MAX_WINDOWS * EmsWindow.size, (list) => {
        if (ems_get_mappable_array(list) !== 0 || g.ems_frame_seg < FIRST_SEG_ABOVE_640K) {
            return false;
        }
        let first: u16 = 0;
        while (new EmsWindow(list).at(s16(first)).seg !== g.ems_frame_seg) {
            first++;
            if (first >= u16(g.ems_phys_pages - 1)) {
                return false;
            }
        }
        if (u16(g.ems_phys_pages - first) < WINDOWS) {
            return false;
        }
        mem_move(u16(new EmsWindow(list).at(s16(first)).p), G.ems_windows, WINDOWS * EmsWindow.size);
        for (let i = 0; i < WINDOWS - 1; i++) {
            if (u16(g.ems_windows(i + 1).seg - g.ems_windows(i).seg) !== WINDOW_PARAGRAPHS) {
                return false;
            }
        }
        return true;
    });
}

/** Returns 1, or 0 if there aren't enough free pages. `handle`: where the EMS handle goes. @addr 2DFF:8280 */
export function ems_alloc_pages(pages: s16, handle: u16): s16 {
    return withBuffer(4, (counts) => {
        const free = u16(counts + 2);
        if (ems_get_page_counts(counts, free) !== 0 || pages > ds.rds16(free)) {
            return 0;
        }
        return ems_alloc(u16(pages), handle) === 0 ? 1 : 0;
    });
}

/** Shows the first `count` pages of an EMS block, from window `first` on. @addr 2DFF:840C */
export function ems_map_pages(handle: u16, count: s16, first: u16): void {
    for (let i: s16 = 0; i < count; i++) {
        ems_map_page(handle, g.ems_windows(u16(first + i)).page, u16(i));
    }
}
