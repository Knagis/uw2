// END.EXE's pictures: records of ENDGRP.DAT (or of an EVENTn.DAT, which has the same form), drawn to the screen or unpacked into a buffer (decomp repo,
// docs/re/open_end.md section 4, "Assets").
import { g } from "../gen/globals.ts";
import { eg } from "../gen/end_globals.ts";
import { file_read, file_read_far, file_seek } from "../kl/fileio/file.ts";
import { type FarReadByte, gfx_graph_decode_screen } from "../kl/gfx/graph.ts";
import { mem_get_seg } from "../kl/mem/mem.ts";
import type { GraphPicture } from "../machine/assets.ts";
import { dos } from "../machine/dos.ts";
import { host } from "../machine/host.ts";
import { ds, ram } from "../machine/mem.ts";
import { withBuffer } from "../machine/stack.ts";
import { graph_decode_buffer } from "../open_exe/parts.ts";
import { DRAW_CLOCKS, EVENT_DRAW_CLOCKS, LOAD_CLOCKS } from "./pauses.ts";
import { imul16, mul16, s16, s32, u16, u32, type u8 } from "../x86/int.ts";

const ENDGRP = "ENDGRP.DAT";
/** Bytes of the picture file that are read at a time. */
const CHUNK = 0x8000;
/** Where END keeps the fill patterns of the picture that is unpacked, in its code segment. */
const FILLS = 0x4B4E;
/** END's code for the fill commands of 16 colours, as MAIN's gfx_graph_draw has it at 0E46. */
const FILL_HANDLER = 0x4E08;

/** After a seek to 4 * record: where the record begins. The file starts with a big-endian offset for each. */
function read_offset(): u32 {
    let offset = 0;
    withBuffer(4, (p) => {
        file_read(eg.grp_fd, p, 4);
        for (let i = 0; i < 4; i++) {
            offset = u32(offset * 0x100 + ds.rd8(p + i));
        }
    });
    return u32(offset);
}

/**
 * The next byte of the picture that endgrp_draw draws, through a buffer of 32 KB: when that is used up, the next 32 KB of the file. At the end of the
 * file it goes on with what is still in the buffer.
 * @addr END:0000:2755
 */
export function endgrp_read_byte(): u8 {
    if (eg.grp_read_left === 0) {
        eg.grp_read_seg = mem_get_seg(s16(eg.grp_buf));
        eg.grp_read_ptr = 0;
        eg.grp_read_left = file_read_far(eg.grp_fd, mem_get_seg(s16(eg.grp_buf)), 0, CHUNK);
        eg.grp_read_pos = u32(eg.grp_read_pos + CHUNK);
    }
    eg.grp_read_left = u16(eg.grp_read_left - 1);
    const at = eg.grp_read_ptr;
    eg.grp_read_ptr = u16(at + 1);
    return ram.rd8(eg.grp_read_seg, at);
}

/** gfx_graph_draw with END's code for the fill commands. @addr END:0000:4F4A */
export function gfx_graph_draw_end(x: u16, y: u16, read_byte: FarReadByte, picture?: GraphPicture): s16 {
    g.pic_fill_handler = FILL_HANDLER;
    g.pic_use_fill_table = 1;
    return gfx_graph_decode_screen(x, y, read_byte, picture);
}

/**
 * Draws record `record` of the open picture file with its corner at pixel x, y (x rounded down to a multiple of 4). Nothing happens if the file
 * can't seek, or if the picture doesn't fit on the screen.
 * @addr END:0000:27A7
 */
export function endgrp_draw(x: u16, y: u16, record: s16): void {
    if (file_seek(eg.grp_fd, imul16(record, 4), 0) === -1) {
        return;
    }
    eg.grp_read_pos = read_offset();
    file_seek(eg.grp_fd, s32(eg.grp_read_pos), 0);
    eg.grp_read_left = 0;
    const file = dos.nameOf(eg.grp_fd);
    gfx_graph_draw_end(x, y, endgrp_read_byte, { kind: "graph", file, record });
    // the original computes a while (pauses.ts), and so does a live game
    host.busy((file === ENDGRP ? DRAW_CLOCKS[record] : EVENT_DRAW_CLOCKS[`${file} ${record}`]) ?? 0);
}

/** gfx_graph_decode_buffer_open as END has it: the fill patterns in its own code segment. The fourth argument is never given. @addr END:0000:4F86 */
export function gfx_graph_decode_buffer_end(seg: u16, off: u16, dest: u16): s16 {
    return graph_decode_buffer(seg, off, dest, FILLS);
}

/**
 * Unpacks record `record` of the open picture file into the buffer at `dest`:0, as gfx_put_planar draws it. Only the first 32 KB of the record count.
 * @addr END:0000:2857
 */
export function endgrp_load(dest: u16, record: u16): void {
    file_seek(eg.grp_fd, s32(mul16(record, 4)), 0);
    file_seek(eg.grp_fd, s32(read_offset()), 0);
    file_read_far(eg.grp_fd, mem_get_seg(s16(eg.grp_buf)), 0, CHUNK);
    gfx_graph_decode_buffer_end(mem_get_seg(s16(eg.grp_buf)), 0, dest);
    if (dos.nameOf(eg.grp_fd) === ENDGRP) {
        host.busy(LOAD_CLOCKS[record] ?? 0); // the book's pictures: end_load_story_pictures
    }
}
