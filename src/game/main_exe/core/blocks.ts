// The memory blocks that the game keeps as long as it runs (core.md section 1), and what is loaded into them at the start.
import { G, g } from "../../gen/globals.ts";
import { file_close, file_read_far } from "../../kl/fileio/file.ts";
import { ls11_decode_far, ls11_read_dict } from "../../kl/ls11/ls11.ts";
import { mem_alloc, mem_free, mem_get_seg, mem_set_prefer_ems } from "../../kl/mem/mem.ts";
import { snd_fmdrv_set_data } from "../../kl/snd/music.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { type s16, type u16, u32 } from "../../x86/int.ts";
import { file_open_or_exit, sys_exit0 } from "./files.ts";

const NO_BLOCK: s16 = -1;
const UI_PICTURES = 14; // entry of DATA1.LZW
const WIND_TABLE_SIZE = 450;

/** A new block. `handle_at`: where its handle is stored. Without enough memory the program ends. */
function block(paras: u16, mode: s16, handle_at: u16): s16 {
    const handle = mem_alloc(paras, mode);
    ds.wr16(handle_at, handle);
    return handle === NO_BLOCK ? sys_exit0() : handle;
}

/** In EMS if there is any. Its address has to be asked for before each use: mem_get_seg. */
const hidden_block = (paras: u16, handle_at: u16): void => void block(paras, 0, handle_at);

/** In DOS memory, so it never moves. `pointer_at`: a far pointer that gets its segment. */
function visible_block(paras: u16, handle_at: u16, pointer_at: u16): void {
    ds.wr16(pointer_at + 2, mem_get_seg(block(paras, 1, handle_at)));
}

/**
 * Takes all memory blocks, then loads the pictures of windows and menus and the music. Without enough memory the program ends without
 * a message. @addr 0FC4:7102
 */
export function game_alloc_blocks(): void {
    mem_set_prefer_ems(1);
    hidden_block(0x62A, G.frame_gfx);
    hidden_block(0xE40, G.window_stack);
    hidden_block(0x400, G.snr_code_handle);
    hidden_block(0x30, G.log_buffer_handle);
    hidden_block(0x300, G.nav_graph_handle);
    visible_block(0x900, G.map_tiles_handle, G.map_tiles);
    block(0x400, 1, G.duel_canvas);
    visible_block(0x240, G.tile_map_handle, G.tile_map);
    visible_block(0x700, G.worldmap_part_handle, G.worldmap_part_buf);
    visible_block(0x20, G.position_hash_handle, G.position_hash);
    visible_block(0x20, G.coast_table_handle, G.coast_table);
    visible_block(0x40, G.bigtile_table_handle, G.bigtile_table);
    visible_block(0x39, G.wind_table_handle, G.wind_table_ptr);
    visible_block(0x6D6, G.mml_buf_handle, G.mml_buf_off);
    g.blocks_allocated = 1;
    // the currents follow the winds in the same block
    g.current_table_ptr = u32(g.wind_table_ptr + WIND_TABLE_SIZE);

    withBuffer(0x100, (dict) => {
        const fd = file_open_or_exit(G.str_data1_lzw);
        ls11_read_dict(fd, dict);
        ls11_decode_far(fd, mem_get_seg(g.frame_gfx), 0, 0x3EA0, UI_PICTURES, dict);
        file_close(fd);
    });
    const fd = file_open_or_exit(G.str_d2_mml);
    file_read_far(fd, g.mml_buf_seg, 0, 28000);
    file_close(fd);
    g.fmdrv_present = snd_fmdrv_set_data(g.mml_buf_off, g.mml_buf_seg);
}

/** Gives all memory blocks back, before the program ends. @addr 0FC4:735F */
export function game_free_blocks(): void {
    for (const handle of [
        g.frame_gfx, g.window_stack, g.duel_canvas, g.snr_code_handle, g.log_buffer_handle, g.map_tiles_handle, g.tile_map_handle,
        g.worldmap_part_handle, g.nav_graph_handle, g.position_hash_handle, g.coast_table_handle, g.bigtile_table_handle,
        g.wind_table_handle, g.mml_buf_handle,
    ]) {
        mem_free(handle);
    }
    g.blocks_allocated = 0;
}
