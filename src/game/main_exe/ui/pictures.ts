// Pictures from GRAPH.DAT and its relatives (formats.md, "GRAPH pictures"). One such file is open at a time: GRAPH.DAT, for the start
// menu GRAPH2.DAT, for story pictures EVENT0.DAT to EVENT6.DAT.
import { g } from "../../gen/globals.ts";
import type { ShipTypeId } from "../../gen/ids.ts";
import { file_read_at, file_read_far_at } from "../../kl/fileio/file.ts";
import { gfx_graph_draw } from "../../kl/gfx/graph.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { dos } from "../../machine/dos.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { imul16, s16, s32, u16, u32, u8 } from "../../x86/int.ts";

const BUFFER_SIZE = 0x4000;
const FIRST_SHIP = 28; // record in GRAPH.DAT

/** The next byte of the GRAPH file, from g_graph_record_offset on. It reads 16 KB at a time into g_duel_canvas. @addr 0000:5869 */
export function pic_graph_read_byte(): u8 {
    if (g.graph_bytes_left === 0) {
        const seg = mem_get_seg(g.duel_canvas);
        g.kao_buf = u32(seg << 16);
        g.graph_bytes_left = file_read_far_at(g.graph_dat_handle, seg, 0, BUFFER_SIZE, s32(g.graph_record_offset));
        g.graph_record_offset = u32(g.graph_record_offset + BUFFER_SIZE);
    }
    g.graph_bytes_left = u16(g.graph_bytes_left - 1);
    const [seg, off] = [u16(g.kao_buf >>> 16), u16(g.kao_buf)];
    g.kao_buf = u32((seg << 16) | u16(off + 1));
    return ram.rd8(seg, off);
}

/**
 * Draws picture `rec` of the open GRAPH file with its corner at pixel x, y; x is rounded down to a multiple of 4. Nothing happens if it
 * doesn't fit on the screen.
 * @addr 0000:58B7
 */
export function pic_draw_graph_record(x: u16, y: u16, rec: s16): void {
    withBuffer(4, (p) => {
        file_read_at(g.graph_dat_handle, p, 4, imul16(rec, 4));
        g.graph_record_offset = u32((ds.rd8(p) << 24) | (ds.rd8(p + 1) << 16) | (ds.rd8(p + 2) << 8) | ds.rd8(p + 3));
    });
    g.graph_bytes_left = 0;
    gfx_graph_draw(x, y, pic_graph_read_byte, { kind: "graph", file: dos.nameOf(g.graph_dat_handle), record: rec });
}

/** The picture of a type of ship. x counts columns of 8 pixels. @addr 0000:7DE5 */
export function pic_draw_ship(x_col: u16, y: u16, type: ShipTypeId): void {
    pic_draw_graph_record(u16(x_col * 8), y, s16(type + FIRST_SHIP));
}
