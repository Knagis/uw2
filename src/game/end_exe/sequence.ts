// END.EXE's sequence after the check (decomp repo, docs/re/open_end.md section 4, "Control flow"): the dialogue scene, the book of a story, and
// the closing narration with the hero's picture, six pictures of the age, "The End" and KOEI's logo.
import { G, g } from "../gen/globals.ts";
import { EG, eg } from "../gen/end_globals.ts";
import { gfx_clear_screen, gfx_fill_rect } from "../kl/gfx/fill.ts";
import { gfx_put_mono_far } from "../kl/gfx/mono.ts";
import { gfx_put_planar_far_open } from "../kl/gfx/planar.ts";
import { mem_get_seg } from "../kl/mem/mem.ts";
import { pal_fade_step } from "../kl/pal/fade.ts";
import { mem_fill, mem_move } from "../kl/str.ts";
import { text_set_pos } from "../kl/text/console.ts";
import { timer_get, timer_set, timer_wait } from "../kl/timer/timer.ts";
import { withBuffer } from "../machine/stack.ts";
import { mul16, s16, u16, u8, udiv16 } from "../x86/int.ts";
import { gfx_get_3planes_end, gfx_get_plane_end, gfx_put_plane_masked, gfx_scroll_left_3planes } from "./blit.ts";
import {
    end_book_draw_picture, end_book_text, end_book_wipe_picture, end_clear_book, end_draw_book, PAGE, pal_fade_to_composed_animate, pal_fade_to_half,
    pal_set_upper, timer_wait_animate,
} from "./book.ts";
import { end_dialogue_scene } from "./dialogue.ts";
import { cd_audio_init_end, snd_music_fade_out_end, snd_play_music_end } from "./music.ts";
import { pal_compose, pal_fade_to_black_end, pal_fade_to_composed, pal_fade_to_default, pal_fade_to_end } from "./palette.ts";
import { endgrp_draw, endgrp_load } from "./pictures.ts";
import { text_printf_end } from "./text.ts";

/** Bytes of a palette, and of its first 8 colours. */
const SIZE: u16 = 0x30, HALF: u16 = 0x18;
const BLACK = 0;
/** The buffers, by their number in g_buf_handles. */
const seg_of = (buffer: u16): u16 => mem_get_seg(s16(eg.buf_handles(buffer)));

/** Unpacks records `first` to `first` + 2 into buffers 13 to 15: the hero's eyes in the closing. @addr END:0000:0431 */
export function end_load_3_records(first: u8): void {
    for (let i: u8 = 0; i < 3; i++) {
        endgrp_load(seg_of(13 + i), u16(i + first));
    }
}

/** The same into buffers 10 to 12: the hero's moving hand (or the like) in the closing. @addr END:0000:04A6 */
export function end_load_3_records_b(first: u8): void {
    for (let i: u8 = 0; i < 3; i++) {
        endgrp_load(seg_of(10 + i), u16(i + first));
    }
}

/** The first of each hero's three pictures of the eyes in ENDGRP.DAT. */
const EYES = [0x0C, 0x11, 0x18, 0x27, 0x1F, 0x2F] as const;
/** The first of their three pictures of a moving part; João has none. */
const MOVES = [undefined, 0x14, 0x1B, 0x2A, 0x22, 0x32] as const;

/** @addr END:0000:046F */
export function end_load_hero_sprites(): void {
    const first = EYES[eg.end_code];
    if (first !== undefined) {
        end_load_3_records(first);
    }
}

/** ENDGRP 8 and 9 (the book's turning pages) into buffers 8 and 9, and the hero's moving part. @addr END:0000:04E4 */
export function end_load_book_sprites(): void {
    endgrp_load(seg_of(8), 8);
    endgrp_load(seg_of(9), 9);
    const first = MOVES[eg.end_code];
    if (first !== undefined) {
        end_load_3_records_b(first);
    }
}

/** Unpacks record `record` into buffer 7, draws it at x, y (w columns, h rows) and keeps where it is. @addr END:0000:037C */
export function end_set_hero_picture(x_col: u16, y: u16, w_cols: u16, record: u8, h: u16): void {
    endgrp_load(seg_of(7), record);
    gfx_put_planar_far_open(x_col, y, w_cols, h, 0, 0, seg_of(7));
    eg.hero_pic_x = x_col;
    eg.hero_pic_y = y;
    eg.hero_pic_w = w_cols;
    eg.hero_pic_h = h;
}

/** The hero's picture in the closing: 384 x 300 pixels at column 32, row 30; Ernst's 304 x 384 at column 42, row 0. @addr END:0000:03D0 */
export function end_load_hero_picture(): void {
    const records = [0x0A, 0x0F, 0x17, 0x25, 0x1E, 0x2D] as const;
    const record = records[eg.end_code];
    if (record === undefined) {
        return;
    }
    if (eg.end_code === 3) {
        end_set_hero_picture(0x2A, 0, 0x26, record, 0x180);
    } else {
        end_set_hero_picture(0x20, 0x1E, 0x30, record, 300);
    }
}

/**
 * The hero's second picture (none for Otto and Pietro) is drawn at column 32, taken from the screen into its buffer, and blacked out again; the screen is
 * black meanwhile. Otto and Pietro get what is there.
 * @addr END:0000:05D4
 */
export function end_load_hero_picture2(): void {
    const records = [0x0B, 0x10, undefined, 0x26, undefined, 0x2E] as const;
    const record = records[eg.end_code];
    if (record !== undefined) {
        endgrp_draw(0x100, 0, record);
    }
    const w: u16 = eg.end_code === 3 ? 0x26 : 0x30, h: u16 = eg.end_code === 3 ? 0x180 : 300;
    gfx_get_3planes_end(0x20, 0, w, mem_get_seg(s16(eg.hero_pic2_buf)), h);
    gfx_fill_rect(0x20, 0, w, h, BLACK);
    eg.frame_count = 0;
}

/** ENDGRP 0 to 6, the pictures of the age (224 x 160), the same way into buffers 0 to 6: the book's pictures are gone. @addr END:0000:0672 */
export function end_load_closing_pictures(): void {
    for (let i: u16 = 0; i < 7; i++) {
        endgrp_draw(0x1A0, 0, s16(i));
        gfx_get_3planes_end(0x34, 0, 0x1C, seg_of(i), 0xA0);
    }
    gfx_fill_rect(0x34, 0, 0x1C, 0xA0, BLACK);
}

/** Rows of a page of the narration. */
const PAGE_H = 0x148;

/** The narration's two pages (ENDGRP 54 and 55, 240 x 328), only plane 0, one after the other into g_narration_buf. @addr END:0000:06CF */
export function end_load_narration(): void {
    for (const [record, at] of [[0x36, 0], [0x37, 0x2670]] as const) {
        endgrp_draw(0x190, 0, record);
        gfx_get_plane_end(0x32, 0, 0x1E, 0, at, mem_get_seg(s16(eg.narration_buf)), PAGE_H);
        gfx_fill_rect(0x32, 0, 0x1E, PAGE_H, BLACK);
    }
}

/** Where "The End" goes in g_narration_buf: in paragraphs, behind the narration. */
const THE_END = 0x4CE;

/** "The End" (ENDGRP 53, 192 x 80), planes 0 to 2. @addr END:0000:0755 */
export function end_load_the_end(): void {
    endgrp_draw(0x1C0, 0, 0x35);
    gfx_get_3planes_end(0x38, 0, 0x18, u16(mem_get_seg(s16(eg.narration_buf)) + THE_END), 0x50);
    gfx_fill_rect(0x38, 0, 0x18, 0x50, BLACK);
}

/** The hero's picture moves to the left edge, a column a tick. @addr END:0000:033F */
export function end_hero_slide_left(): void {
    for (let x = s16(eg.hero_pic_x - 1); x >= 0; x--) {
        timer_set(1);
        gfx_scroll_left_3planes(u16(x), eg.hero_pic_y, eg.hero_pic_w, eg.hero_pic_h);
        while (timer_get() !== 0) {
            // the device lets time pass inside the read
        }
    }
}

/** The narration: where it is in its buffer, in rows of 30 bytes, and how far it has risen from the bottom. */
const NARRATION_ROW = 0x1E;
const NARRATION_END = 0x4CE0, NARRATION_LAST = 0x3A20, RISEN = 0x12C0;
const NARRATION_X = 0x30, NARRATION_TOP = 0xD2, NARRATION_H = 0xA0, NARRATION_BOTTOM = 0x172;
const WHITE = 7;

/**
 * Every third frame the narration moves up a row: first it rises from below until 160 rows show, then it scrolls through both pages, and at their end the
 * last rows go up out of the window, which is cleared row by row.
 * @addr END:0000:2DB6
 */
export function end_narration_step(): void {
    eg.narration_tick = u8(eg.narration_tick + 1);
    if (eg.narration_tick < 3) {
        return;
    }
    eg.narration_tick = 0;
    const seg = (): u16 => mem_get_seg(s16(eg.narration_buf));
    if (eg.narration_scroll >= NARRATION_END) {
        gfx_fill_rect(NARRATION_X, NARRATION_TOP, NARRATION_ROW, 1, BLACK);
        return;
    }
    if (eg.narration_rise < RISEN) {
        const rows = udiv16(eg.narration_rise, NARRATION_ROW);
        gfx_put_mono_far(NARRATION_X, u16(NARRATION_BOTTOM - rows), NARRATION_ROW, rows, WHITE, seg(), 0);
        eg.narration_rise = u16(eg.narration_rise + NARRATION_ROW);
        return;
    }
    if (eg.narration_scroll < NARRATION_LAST) {
        gfx_put_mono_far(NARRATION_X, NARRATION_TOP, NARRATION_ROW, NARRATION_H, WHITE, seg(), eg.narration_scroll);
    } else {
        const rows = udiv16(u16(NARRATION_END - eg.narration_scroll), NARRATION_ROW);
        gfx_put_mono_far(NARRATION_X, NARRATION_TOP, NARRATION_ROW, rows, WHITE, seg(), eg.narration_scroll);
        gfx_fill_rect(NARRATION_X, u16(rows + NARRATION_TOP), NARRATION_ROW, 1, BLACK);
    }
    eg.narration_scroll = u16(eg.narration_scroll + NARRATION_ROW);
}

/** One step of the moving part of the hero's picture: buffers 10, 12, 10, 11 in turn. @addr END:0000:2F49 */
export function end_hero_frame(x_col: u16, y: u16, w_cols: u16, h: u16): void {
    const buffer: u16 = ([10, 12, 10, 11] as const)[eg.hero_frame] ?? 10;
    gfx_put_planar_far_open(x_col, y, w_cols, h, 0, 0, seg_of(buffer));
    eg.hero_frame = u8(eg.hero_frame + 1);
    if (eg.hero_frame > 3) {
        eg.hero_frame = 0;
    }
}

/** Where each hero's moving part is: x, y, w, h. João has none, Ali his own (end_ali_frame). */
const MOVING: readonly (readonly [u16, u16, u16, u16] | undefined)[] = [undefined, [4, 0xB6, 3, 0x20], [3, 0xCE, 3, 0x28], [4, 0x128, 2, 0x28], [4, 0xCE, 2, 0x20]];

/** @addr END:0000:2FB3 */
export function end_animate_hero(): void {
    const at = MOVING[eg.end_code];
    if (at) {
        end_hero_frame(...at);
    }
}

/** Ali's moving part: buffers 11, 12, 11, 10 in turn (none after a step beyond 3, which can't come). @addr END:0000:2FFC */
export function end_ali_frame(): void {
    const buffer: u16 | undefined = ([11, 12, 11, 10] as const)[eg.hero_frame];
    if (buffer !== undefined) {
        gfx_put_planar_far_open(0x1C, 0x56, 6, 0x18, 0, 0, seg_of(buffer));
    }
    eg.hero_frame = u8(eg.hero_frame + 1);
    if (eg.hero_frame > 3) {
        eg.hero_frame = 0;
    }
}

/** Ali's end_frames: after a whole round of his frames he waits 240 frames, else 3. @addr END:0000:3050 */
export function end_frames_ali(n: u8): void {
    for (let i: u8 = 0; i < n; i++) {
        timer_set(2);
        eg.frame_count = u8(eg.frame_count + 1);
        if (eg.frame_count > eg.hero_anim_period) {
            end_ali_frame();
            eg.hero_anim_period = eg.hero_frame === 0 ? 0xF0 : 3;
            eg.frame_count = 0;
        }
        end_narration_step();
        while (timer_get() !== 0) {
            // the device lets time pass inside the read
        }
    }
}

/** `n` frames of 2 ticks: the hero moves every g_hero_anim_period + 1 frames, and the narration goes on. @addr END:0000:30A7 */
export function end_frames(n: u8): void {
    if (eg.end_code === 5) {
        end_frames_ali(n);
        return;
    }
    for (let i: u8 = 0; i < n; i++) {
        timer_set(2);
        eg.frame_count = u8(eg.frame_count + 1);
        if (eg.frame_count > eg.hero_anim_period) {
            end_animate_hero();
            eg.frame_count = 0;
        }
        end_narration_step();
        while (timer_get() !== 0) {
            // the device lets time pass inside the read
        }
    }
}

/** The hero blinks: buffers 14, 15, 14 and 13 (his eyes), 3 frames each. @addr END:0000:3110 */
export function end_blink(x_col: u16, y: u16, w_cols: u16, h: u16): void {
    for (const buffer of [14, 15, 14, 13] as const) {
        gfx_put_planar_far_open(x_col, y, w_cols, h, 0, 0, seg_of(buffer));
        end_frames(3);
    }
}

/** Where each hero's eyes are: x, y, w, h. */
const EYES_AT: readonly (readonly [u16, u16, u16, u16])[] = [
    [0x1D, 0x56, 6, 0x18], [0x18, 0x5E, 3, 0x20], [0x1A, 0x4E, 7, 0x10], [0x0A, 0x38, 6, 0x14], [0x19, 0x96, 7, 0x18], [0x12, 0x56, 8, 0x10],
];

/** @addr END:0000:31BE */
export function end_hero_blink(): void {
    const at = EYES_AT[eg.end_code];
    if (at) {
        end_blink(...at);
    }
}

/** Otto's eyes close and stay closed, in place of a second picture. @addr END:0000:3231 */
export function end_otto_eyes(): void {
    for (const buffer of [14, 15] as const) {
        gfx_put_planar_far_open(0x1A, 0x4E, 7, 0x10, 0, 0, seg_of(buffer));
        end_frames(3);
    }
}

/** Pietro's, the same. @addr END:0000:3288 */
export function end_pietro_eyes(): void {
    for (const buffer of [14, 15] as const) {
        gfx_put_planar_far_open(0x19, 0x96, 7, 0x18, 0, 0, seg_of(buffer));
        end_frames(3);
    }
}

/** For Otto and Pietro, who have no second picture. @addr END:0000:32DF */
export function end_eyes_closing(): void {
    if (eg.end_code === 2) {
        end_otto_eyes();
    } else if (eg.end_code === 4) {
        end_pietro_eyes();
    }
}

/**
 * A step of a picture's appearing: in a story's book 5 ticks of its animation; in the closing, while the narration runs, 3 frames of it (6 ticks), after it
 * 5 ticks.
 * @addr END:0000:2B68
 */
export function end_closing_wait(): void {
    if (eg.closing_animated === 0) {
        timer_wait(5);
    } else if (eg.closing_frames === 0) {
        timer_wait_animate(5);
    } else if (eg.closing_frames === 1) {
        end_frames(3);
    }
}

/** Plane `plane` of a picture is written through a pattern of bits that starts with one bit of 16 and changes with each row and call. */
const FIRST_MASK = 0x8000;
const PLANES = [0xA800, 0xB000, 0xB800] as const;
/** The same for 16 colours. */
const PLANES16: readonly u16[] = [...PLANES, 0xE000];

/**
 * A picture of 8 colours (planes 0 to 2 at seg:0, w bytes by h rows) appears at x, y through patterns of bits, plane by plane, 16 steps each; during the
 * last plane colours 8 to 15 fade to the first 8 of `pal`, which the picture shows on plane 3 set. Returns `ret`.
 * @addr END:0000:2B94
 */
export function end_show_picture(x_col: u16, y: u16, w: u16, pal: u16, ret: u16, seg: u16, h: u16): u16 {
    withBuffer(SIZE, (target: u16) => {
        pal_compose(target, pal);
        const size = u16(mul16(h, w));
        PLANES.forEach((plane, i) => {
            gfx_put_plane_masked(0, 0, 0, 0, plane, 0, FIRST_MASK);
            for (let step = 0; step < 16; step++) {
                gfx_put_plane_masked(x_col, y, w, h, seg, u16(size * i), 0);
                if (i === 2) {
                    pal_fade_step(target);
                }
                end_closing_wait();
            }
        });
    });
    return ret;
}

/**
 * A picture of 16 colours (planes 0 to 3 at seg:0, w bytes by h rows) appears at x, y through patterns of bits, plane by plane, 16 steps each, like
 * end_show_picture, without a fade. Returns `ret`.
 * @addr END:0000:2C8B
 */
export function end_show_picture16(x_col: u16, y: u16, w: u16, ret: u16, seg: u16, h: u16): u16 {
    const size = u16(mul16(h, w));
    PLANES16.forEach((plane, i) => {
        gfx_put_plane_masked(0, 0, 0, 0, plane, 0, FIRST_MASK);
        for (let step = 0; step < 16; step++) {
            gfx_put_plane_masked(x_col, y, w, h, seg, u16(size * i), 0);
            end_closing_wait();
        }
    });
    return ret;
}

const PAGES = 5;

/**
 * The five pages of the book: the picture on the left is wiped, the page's picture comes from below and its colours fade in, its text is typed on the
 * right, and the empty page appears again over it.
 * @addr END:0000:0560
 */
export function end_book_sequence(): void {
    for (let page: u8 = 0; page < PAGES; page++) {
        end_book_wipe_picture();
        pal_set_upper(EG.pal_default);
        end_book_draw_picture(page);
        timer_wait_animate(0x78);
        pal_fade_to_composed_animate(EG.pal_book);
        timer_wait_animate(0x3C);
        end_book_text(page);
        end_show_picture16(PAGE.x, PAGE.y, PAGE.w, 0, mem_get_seg(s16(eg.buf_handles(PAGE.buffer))), PAGE.h);
        timer_wait_animate(0x3C);
    }
}

/** A story's book: it opens, the screen around it darkens, its five pages, black, and what is left of the book is cleared. */
function book(): void {
    end_draw_book();
    timer_wait_animate(0x32);
    pal_fade_to_half();
    timer_wait_animate(0x1E);
    end_book_sequence();
    withBuffer(SIZE, (pal: u16) => {
        pal_compose(pal, EG.pal_book);
        mem_fill(HALF, 0, pal);
        while (pal_fade_step(pal) !== 0) {
            timer_wait_animate(5);
        }
    });
    end_clear_book();
}

/** Fades to `pal`, with `ticks` more after each step. */
function fade_slowly(pal: u16, ticks: u16): void {
    while (pal_fade_step(pal) !== 0) {
        timer_wait(ticks);
    }
}

/** The palettes of the heroes' pictures in the closing, by the hero; else none. */
const HERO_PALETTES = [EG.pal_hero_joao, EG.pal_hero_catalina, EG.pal_default, EG.pal_default, EG.pal_hero_pietro, EG.pal_default] as const;
/** Where the six pictures of the age appear, and the seventh. */
const AGE = { x: 0x31, y: 0x32, w: 0x1C, h: 0xA0 } as const;

/**
 * The closing: the hero's picture fades in, slides to the left edge, and the six pictures of the age appear beside it, while the narration rises and
 * scrolls below and the hero moves and blinks; then his second picture (Otto and Pietro: his eyes close), the seventh picture, "The End", black, KOEI's
 * logo.
 */
function closing(): void {
    withBuffer(SIZE, (pal: u16) => {
        end_load_closing_pictures();
        end_load_narration();
        end_load_the_end();
        end_load_hero_picture2();
        end_load_hero_picture();
        const hero = HERO_PALETTES[eg.end_code];
        if (hero !== undefined) {
            mem_move(hero, pal, HALF);
        }
        mem_fill(HALF, 0, u16(pal + HALF));
        fade_slowly(pal, 0x13);
        timer_wait(0x14);
        gfx_fill_rect(1, 0x64, 0x18, 0x90, BLACK);
        end_hero_slide_left();
        eg.frame_count = 0;
        eg.hero_frame = 0;
        eg.closing_frames = 1;
        pal_fade_to_composed(eg.closing_palettes(0));
        gfx_fill_rect(AGE.x, AGE.y, AGE.w, AGE.h, 8);
        for (let i: u8 = 0; i < 6; i++) {
            end_show_picture(AGE.x, AGE.y, AGE.w, eg.closing_palettes(i), 0, seg_of(i), AGE.h);
            end_frames(0x1E);
            end_hero_blink();
            end_hero_blink();
            end_frames(0x5A);
            end_hero_blink();
            end_frames(0x1E);
        }
        end_frames(0xFA);
        end_frames(0xFA);
        end_frames(4);
        eg.closing_animated = 0;
        const second = (): u16 => mem_get_seg(s16(eg.hero_pic2_buf));
        if (eg.end_code < 2 || eg.end_code > 4) {
            end_show_picture(0, 0x1E, 0x30, eg.closing_palettes(5), 0, second(), 300);
        } else if (eg.end_code === 3) {
            end_show_picture(0, 0, 0x26, eg.closing_palettes(5), 0, second(), 0x180);
        } else {
            end_eyes_closing();
        }
        timer_wait(0x3C);
        pal_compose(pal, eg.closing_palettes(5));
        mem_fill(HALF, 0, pal);
        fade_slowly(pal, 0xB);
        end_show_picture(AGE.x, AGE.y, AGE.w, eg.closing_palettes(6), 0, seg_of(6), AGE.h);
        timer_wait(0x3C);
        gfx_fill_rect(0, 0, 0x30, 0x18F, BLACK);
        pal_compose(pal, eg.closing_palettes(6));
        mem_move(EG.pal_default, pal, HALF);
        pal_fade_to_end(pal);
        end_show_picture(0x35, 0xFA, 0x18, eg.closing_palettes(6), 0, u16(mem_get_seg(s16(eg.narration_buf)) + THE_END), 0x50);
        timer_wait(0x3C);
        mem_fill(HALF, 0, u16(pal + HALF));
        fade_slowly(pal, 0xB);
        mem_fill(HALF, 0, pal);
        snd_music_fade_out_end(0x78);
        fade_slowly(pal, 0xB);
        gfx_clear_screen();
        endgrp_draw(0xD8, 0x50, 0x39);
        endgrp_draw(0xA0, 0xE6, 0x3A);
        pal_fade_to_default();
    });
}

/**
 * The whole ending after the check: from black to END's colours (blank texts in between), the dialogue scene, the closing music, the book of a story,
 * the closing; the screen shows KOEI's logo at the end.
 * @addr END:0000:0796
 */
export function end_sequence(): void {
    g.window_stack_top = 0;
    eg.dialogue_windows = 0;
    mem_fill(SIZE, 0, G.pal_current);
    pal_fade_to_default();
    const blank = (text: u16): void => {
        text_set_pos(10, 100);
        text_printf_end(text, eg.cd_audio_end);
    };
    blank(EG.s_blank_start);
    pal_fade_to_black_end();
    end_dialogue_scene();
    end_load_book_sprites();
    end_load_hero_sprites();
    blank(EG.s_blank_cd);
    cd_audio_init_end();
    blank(EG.s_blank_music);
    snd_play_music_end(1);
    if (eg.story_ending !== 0) {
        book();
    }
    closing();
}
