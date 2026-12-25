// What several parts of a battle show: the message box below the map, YES and NO, and the colours with the shimmer of the water (battle.md section 12).
import { G, g } from "../../gen/globals.ts";
import { file_close, file_read_far } from "../../kl/fileio/file.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { gfx_palette_cycle_unhook, pal_cycle_start } from "../../kl/pal/cycle.ts";
import { pal_fade_to, pal_fade_to_black } from "../../kl/pal/fade.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { type s16, u16 } from "../../x86/int.ts";
import { file_open_or_exit } from "../core/files.ts";
import { ui_yes_no } from "../ui/menu.ts";
import { ui_window_open } from "../ui/window.ts";

// ------------------------------------------------------------ colours and pictures
const FRAMES = 4; // of the shimmer, g.battle_shimmer_frame_ptrs
const FRAME_TIME = 16; // timer ticks of 1/18.2 s
/** Nobody can see the water shimmer: the game is about to end, or the colours are inverted. */
const is_still = (): boolean => g.exit_code !== 0 || g.pal_invert !== 0;

/** Fades to the colours of battles, and from then on the water shimmers: g.battle_palette. @addr 0000:BBBE */
export function battle_fade_in_hook_shimmer(): void {
    pal_fade_to(G.battle_palette);
    if (!is_still()) {
        pal_cycle_start(G.battle_shimmer_frame_ptrs, FRAMES, FRAME_TIME);
    }
}

/** The water stops shimmering, and the screen fades to black. @addr 0000:BBEA */
export function battle_unhook_shimmer_fade_out(): void {
    if (!is_still()) {
        gfx_palette_cycle_unhook();
    }
    pal_fade_to_black();
}

const HDAT_BYTES = 0x7B88;

/** Reads the tiles, the ships and the small pictures of battles (HDAT.PUT) to g.map_tiles, where the tiles of the sea were. sea_enter reads those again. @addr 0000:BCDF */
export function battle_load_hdat(): void {
    const fd = file_open_or_exit(G.str_hdat_put);
    file_read_far(fd, u16(g.map_tiles >>> 16), 0, HDAT_BYTES);
    file_close(fd);
}

// ------------------------------------------------------------ the message box, and a window for news
const BOX = { x_col: 53, y: 328, w_cols: 24, h: 64 } as const;

/** Empties the message box in the lower right corner; the next text begins at its top, white on black, and stays inside. @addr 0000:C1A8 */
export function battle_clear_message_box(): void {
    gfx_fill_rect(BOX.x_col, BOX.y, BOX.w_cols, BOX.h, 0);
    g.text_right = u16(BOX.x_col + BOX.w_cols - 2);
    g.text_left = BOX.x_col + 1;
    text_set_pos(BOX.x_col + 1, BOX.y + 8);
    text_puts(G.str_battle_box_colors);
}

/** Opens a window in the middle of the screen, for what the hero gets or loses at the end of a battle. ui_window_close closes it. */
export function note_window(): void {
    ui_window_open(20, 128, 30, 96, 0);
}

/**
 * Asks YES or NO about what is in the message box. Returns 1 for YES. While the pointer is in its resting place, the buttons appear in the middle of the screen; see ui_yes_no.
 * @addr 0000:BB68
 */
export function battle_yes_no(): s16 {
    const { text_left, text_right, text_x, text_y } = g;
    g.text_right = 79;
    g.text_left = g.text_x = 0;
    g.text_y = 200;
    const answer = ui_yes_no();
    [g.text_left, g.text_right, g.text_x, g.text_y] = [text_left, text_right, text_x, text_y];
    return answer;
}
