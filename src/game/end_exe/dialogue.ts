// END.EXE's dialogue scene (decomp repo, docs/re/open_end.md section 4): the frame of ENDGRP 56, two windows with a face each, and the epilogue below. The
// Duke's ending has the ruler's congratulation in them; the stories' dialogues are stories.ts.
import { g } from "../gen/globals.ts";
import { EG, eg } from "../gen/end_globals.ts";
import { gfx_clear_screen, gfx_fill_rect, gfx_fill_tile_far } from "../kl/gfx/fill.ts";
import { gfx_put_3plane_seg_end, gfx_put_planar_far_open, gfx_put_planar_seg_end } from "../kl/gfx/planar.ts";
import { mem_get_seg } from "../kl/mem/mem.ts";
import { text_set_pos } from "../kl/text/console.ts";
import { timer_wait } from "../kl/timer/timer.ts";
import { call_far } from "../machine/far_call.ts";
import { ram } from "../machine/mem.ts";
import { idiv16, mul16, s16, shl16, u16, u32, u8 } from "../x86/int.ts";
import { snd_music_fade_out_end, snd_play_music_end } from "./music.ts";
import { pal_fade_to_black_end, pal_fade_to_end } from "./palette.ts";
import { endgrp_draw } from "./pictures.ts";
import { mouse_hide_end, mouse_show_end, text_printf_end, text_puts_end, text_vprintf_end, ui_save_background_end, ui_wait_key_caret_end } from "./text.ts";

const WHITE = 7;
/** The pieces of the windows' frames in END_PUT.DAT, 8 x 8 pixels each: four corners, then four edges for each style. */
const PIECE = 0x20;
const TOP_LEFT = 0x9DA0, TOP_RIGHT = 0x9DC0, BOTTOM_LEFT = 0x9DE0, BOTTOM_RIGHT = 0x9E00;
const EDGES = 0x9E20;
const Edge = { top: 0, left: 1, right: 2, bottom: 3 } as const;

/**
 * Opens a window: what is under it goes onto the window stack, and it grows from the middle to both sides, one column a tick. Its text area begins 2
 * columns and 16 rows inside, bold and black on white. `style`: 0 to 2, the pattern of the edges.
 * @addr END:0000:3740
 */
export function ui_open_window_end(x_col: u16, y: u16, w_cols: u16, style: u16, h: u16): void {
    const edges = u16(shl16(style, 7) + EDGES);
    const edge = (which: number): u16 => u16(edges + which * PIECE);
    ui_save_background_end(x_col, y, w_cols, h);
    text_puts_end(EG.s_window_colors);
    let left = u16(idiv16(s16(w_cols - 1), 2) + x_col - 1);
    let right = u16(idiv16(s16(1 - w_cols), 2) + w_cols + x_col);
    const [inner_y, inner_h, bottom] = [u16(y + 8), u16(h - 16), u16(h + y - 8)];
    for (let i = 0; idiv16(s16(w_cols - 1), 2) > i; i++) {
        const piece = (x: u16, row: u16, off: u16): void => {
            gfx_put_planar_far_open(x, row, 1, 8, 0, off, mem_get_seg(s16(eg.put_handle)));
        };
        const [after_left, before_right] = [u16(left + 1), u16(right - 1)];
        piece(left, y, TOP_LEFT);
        piece(after_left, y, edge(Edge.top));
        piece(right, y, TOP_RIGHT);
        piece(before_right, y, edge(Edge.top));
        gfx_fill_tile_far(left, inner_y, 1, inner_h, edge(Edge.left), mem_get_seg(s16(eg.put_handle)));
        gfx_fill_tile_far(right, inner_y, 1, inner_h, edge(Edge.right), mem_get_seg(s16(eg.put_handle)));
        gfx_fill_rect(after_left, inner_y, 1, inner_h, WHITE);
        gfx_fill_rect(before_right, inner_y, 1, inner_h, WHITE);
        piece(left, bottom, BOTTOM_LEFT);
        piece(after_left, bottom, edge(Edge.bottom));
        piece(right, bottom, BOTTOM_RIGHT);
        piece(before_right, bottom, edge(Edge.bottom));
        timer_wait(1);
        left = u16(left - 1);
        right = u16(right + 1);
    }
    g.text_right = u16(w_cols + x_col - 3);
    g.text_left = u16(x_col + 2);
    text_set_pos(s16(g.text_left), s16(y + 16));
}

/**
 * Takes the window that was saved last off the window stack and puts back what was under it, in bands of 8 rows from the top and the bottom towards the
 * middle, one of each a tick. A height that isn't a multiple of 16 gets one band pair more than it needs.
 * @addr END:0000:39A0
 */
export function ui_close_window_end(): void {
    mouse_hide_end();
    const seg = mem_get_seg(g.window_stack);
    const header = g.window_stack_top;
    const x_col = ram.rd8(seg, u16(header - 8));
    const y = ram.rd16(seg, u16(header - 6));
    const w_cols = ram.rd8(seg, u16(header - 4));
    const h = ram.rd16(seg, u16(header - 2));
    g.window_stack_top = u16(g.window_stack_top - u16(mul16(u16(mul16(w_cols, h) + 2), 4)));
    let upper = g.window_stack_top;
    let lower = u16(mul16(u16(mul16(u16(h - 8), w_cols)), 4) + g.window_stack_top);
    const band = u16(shl16(w_cols, 5));
    const bands = idiv16(s16(h), 16) + 1;
    for (let i = 0; bands > i; i++) {
        gfx_put_planar_seg_end(x_col, u16(shl16(i, 3) + y), w_cols, 8, seg, upper);
        gfx_put_planar_seg_end(x_col, u16(shl16(u16(-1 - i), 3) + h + y), w_cols, 8, seg, lower);
        timer_wait(1);
        upper = u16(upper + band);
        lower = u16(lower - band);
    }
    mouse_show_end();
}

/** Closes all open windows. @addr END:0000:3BB7 */
export function end_close_windows(): void {
    while (g.window_stack_top !== 0) {
        ui_close_window_end();
    }
    eg.dialogue_windows = 0;
}

/** Bytes of a face in END_PUT.DAT: 64 x 80 pixels with 8 colours. */
const FACE_SIZE = 0x780;

/** Draws face `face` of END_PUT.DAT (0 to 5 the heroes, 6 to 11 the rulers, then the others of the stories) at column x, row y. @addr END:0000:3A9C */
export function end_draw_face(x_col: u16, y: u16, face: u8): void {
    gfx_put_3plane_seg_end(x_col, y, 8, 80, mem_get_seg(s16(eg.put_handle)), u16(mul16(face, FACE_SIZE)));
}

/** Where the two windows of the dialogue are: the window, the face in it, and the text beside the face. */
const UPPER = { window: [0x0D, 0x10], face: [0x0F, 0x20], text: [0x18, 0x20], right: 0x31, open: 1 } as const;
const LOWER = { window: [0x14, 0xB0], face: [0x16, 0xC0], text: [0x1F, 0xC0], right: 0x38, open: 2 } as const;
const WINDOW_W: u16 = 0x27, WINDOW_H: u16 = 0x90;

/** One person's words in the upper or the lower window: the window opens the first time, the face, the text, the blinking arrow. */
function say(where: typeof UPPER | typeof LOWER, face: u8, fmt: u16, args: readonly number[]): void {
    if ((eg.dialogue_windows & where.open) === 0) {
        ui_open_window_end(where.window[0], where.window[1], WINDOW_W, 0, WINDOW_H);
    }
    end_draw_face(where.face[0], where.face[1], face);
    gfx_fill_rect(where.text[0], where.text[1], 0x1A, 0x70, WHITE);
    text_set_pos(where.text[0], where.text[1]);
    g.text_left = where.text[0];
    g.text_right = where.right;
    text_vprintf_end(args, fmt);
    ui_wait_key_caret_end();
    eg.dialogue_windows = u8(eg.dialogue_windows | where.open);
}

/** Face `face` says the text in the upper window: `fmt` with `args` filled in. @addr END:0000:3ACB */
export function end_say_upper(face: u8, fmt: u16, ...args: number[]): void {
    say(UPPER, face, fmt, args);
}

/** The same in the lower window. @addr END:0000:3B41 */
export function end_say_lower(face: u8, fmt: u16, ...args: number[]): void {
    say(LOWER, face, fmt, args);
}

/** Where the epilogue's picture goes: column 28, row 96, 192 x 144 pixels. */
export const EPILOGUE_PICTURE = { x: 0x1C, y: 0x60, w: 0x18, h: 0x90 } as const;

/**
 * The epilogue below the picture: written from column 24, row 248, up to column `right`, `line_h` rows apart, with `fmt` and `args`; then the blinking
 * arrow.
 */
export function epilogue(right: u16, line_h: u16, fmt: u16, ...args: number[]): void {
    g.text_right = right;
    g.text_left = 0x18;
    text_set_pos(0x18, 0xF8);
    g.text_line_height = line_h;
    text_printf_end(fmt, ...args);
    ui_wait_key_caret_end();
}

/** The epilogue beside a picture of the hero's book (buffer 0 to 4). */
export function book_epilogue(picture: u16, right: u16, line_h: u16, fmt: u16, ...args: number[]): void {
    const at = EPILOGUE_PICTURE;
    gfx_put_planar_far_open(at.x, at.y, at.w, at.h, 0, 0, mem_get_seg(s16(eg.buf_handles(picture))));
    epilogue(right, line_h, fmt, ...args);
}

/** The first ruler's face; that of nation n is 6 + n. */
const RULERS = 6;
const CATALINA = 1;

/**
 * The Duke's ending: the ruler of the hero's nation congratulates him and makes him a Duke, in four lines of the two windows; then the epilogue on the
 * dialogue's frame. "her" for Catalina, "his" for the others: by the hero, not by the nation.
 * @addr END:0000:13F3
 */
export function end_duke_dialogue(hero: u16): void {
    const ruler = u8(eg.end_nation + RULERS);
    end_say_upper(ruler, EG.s_duke_congratulations, EG.hero_given, EG.hero_family);
    end_say_lower(u8(eg.end_code), EG.s_duke_honor);
    end_say_upper(u8(eg.end_nation + RULERS), EG.s_duke_new_rank, EG.hero_given);
    end_say_lower(u8(eg.end_code), EG.s_duke_honor_sir);
    end_close_windows();
    book_epilogue(4, 0x36, 0x14, hero === CATALINA ? EG.s_duke_epilogue_her : EG.s_duke_epilogue_his, EG.hero_given, EG.hero_family);
}

/**
 * The scene of the dialogue: no CD music from now on, song 0 over and over, the frame (ENDGRP 56), the Duke's or the story's dialogue with the epilogue,
 * the music fades out, black. Afterwards texts go over the whole width, 24 rows apart.
 * @addr END:0000:14BC
 */
export function end_dialogue_scene(): void {
    eg.cd_audio_end = 0;
    snd_play_music_end(0);
    endgrp_draw(0, 0, 0x38);
    pal_fade_to_end(EG.pal_dialogue);
    if (eg.story_ending === 0) {
        end_duke_dialogue(eg.end_code);
    } else {
        text_set_pos(10, 100);
        text_printf_end(EG.s_blank_dialogue, eg.cd_audio_end);
        const at = u16(shl16(eg.end_code, 1));
        call_far(u32((eg.story_dialogues(u16(at + 1)) << 16) | eg.story_dialogues(at)));
    }
    snd_music_fade_out_end(0x14);
    text_set_pos(10, 100);
    text_printf_end(EG.s_blank_after_dialogue, eg.cd_audio_end);
    pal_fade_to_black_end();
    gfx_clear_screen();
    g.text_left = 0;
    g.text_right = 0x50;
    g.text_line_height = 0x18;
}
