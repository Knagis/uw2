// The scenes of the intro without people in the foreground: 0 the logos, 1 the title logo, 2 the sea, 11 the boarding and 12 the title (decomp repo,
// docs/re/open_end.md section 3). Scenes 3 to 10, the heroes and the others, are in people.ts.
import { OG, og } from "../gen/open_globals.ts";
import { gfx_clear_screen } from "../kl/gfx/fill.ts";
import { gfx_put_planar_far_open } from "../kl/gfx/planar.ts";
import { vga_set_border_color } from "../kl/gfx/registers.ts";
import { mem_get_seg } from "../kl/mem/mem.ts";
import { timer_get } from "../kl/timer/timer.ts";
import { logosBegin } from "../machine/scene_trace.ts";
import { mul16, s16, u16, type u8 } from "../x86/int.ts";
import { gfx_pan_left_3planes, gfx_texture_to_3planes, op_blit_dissolve } from "./blit.ts";
import {
    input_get_key_or_click_open, op_fade_to_skippable, op_poll_skip, op_timer_reset, op_wait_esc, op_wait_skippable, timer_add, timer_wait_open,
} from "./input.ts";
import { snd_music_fade_out_open, snd_music_is_playing_open, snd_music_set_loop_open, snd_play_music_open } from "./music.ts";
import {
    op_fade_in_koei, op_fade_out, op_fade_out_clear, op_fade_out_slowly, pal_fade_step_open, pal_fade_step_uneven, pal_fade_to_black_open,
} from "./palette.ts";
import { load_part, unpack } from "./parts.ts";

/** Draws the picture in buffer `picture`. */
function put(picture: u16, x_col: u16, y: u16, w_cols: u16, h: u16): void {
    gfx_put_planar_far_open(x_col, y, w_cols, h, 0, 0, mem_get_seg(s16(picture)));
}

/** Two seconds, and the wait in the logos that Esc can skip. */
const LOGO_TICKS = 120;

/**
 * Scene 0: "KOEI presents", "An Eiji Fukuzawa production" and "From its Recoeition series" (part 0), each faded in and out. Only Esc skips the intro
 * here, and only when the logos are over.
 * @addr OPEN:0000:5202
 */
export function open_scene_logos(): void {
    pal_fade_to_black_open();
    gfx_clear_screen();
    load_part(og.part_buf0, 0);
    unpack(og.part_buf0, 0, og.pic_buf0);
    put(og.pic_buf0, 27, 96, 26, 112);
    unpack(og.part_buf0, 1, og.pic_buf0);
    put(og.pic_buf0, 27, 224, 26, 24);
    logosBegin?.();
    op_timer_reset();
    op_fade_in_koei();
    op_wait_esc(LOGO_TICKS);
    op_fade_out_slowly();
    gfx_clear_screen();
    unpack(og.part_buf0, 2, og.pic_buf0);
    put(og.pic_buf0, 15, 188, 50, 24);
    op_fade_in_koei();
    op_wait_esc(LOGO_TICKS);
    op_fade_out();
    gfx_clear_screen();
    unpack(og.part_buf0, 3, og.pic_buf0);
    put(og.pic_buf0, 31, 120, 18, 56);
    unpack(og.part_buf0, 4, og.pic_buf0);
    put(og.pic_buf0, 16, 192, 48, 40);
    op_fade_in_koei();
    op_wait_esc(LOGO_TICKS);
    op_fade_out();
    op_wait_esc(LOGO_TICKS);
    gfx_clear_screen();
}

/** Rows of the water texture of "Uncharted Waters", and where it ends. */
const WATER_FRAMES = 0x6A, WATER_BLUE_FRAMES = 0x5A, WATER_ROW = 200, WATER_END = 0xAF00;

/**
 * Scene 1: the music begins; water flows into the letters of "Uncharted Waters", which turn white, and "New Horizons" fades in below (part 1).
 * @addr OPEN:0000:5419
 */
export function open_scene_title_logo(): void {
    op_timer_reset();
    snd_play_music_open(0);
    timer_add(4);
    load_part(og.part_buf0, 1);
    unpack(og.part_buf0, 0, og.pic_buf0);
    put(og.pic_buf0, 15, 88, 50, 224);
    unpack(og.part_buf0, 1, og.pic_buf0);
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    og.uneven_step = 0;
    op_poll_skip();
    for (let frame: u16 = 0; frame < WATER_FRAMES; frame++) {
        timer_add(5);
        const seg = mem_get_seg(s16(og.pic_buf0));
        gfx_texture_to_3planes(15, 88, 50, 224, u16(mul16(frame, WATER_ROW)), WATER_END, seg);
        if (frame < WATER_BLUE_FRAMES) {
            pal_fade_step_uneven(OG.pal_water_blue);
            pal_fade_step_uneven(OG.pal_water_blue);
        } else {
            pal_fade_step_open(OG.pal_water_white);
        }
        op_poll_skip();
        if (og.skip !== 0) {
            return;
        }
    }
    timer_add(4);
    unpack(og.part_buf0, 2, og.pic_buf0);
    put(og.pic_buf0, 15, 88, 50, 224);
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    while (pal_fade_step_open(OG.pal_white) !== 0) {
        // each step waits
    }
    if (og.skip !== 0) {
        return;
    }
    unpack(og.part_buf0, 3, og.pic_buf0);
    while (pal_fade_step_open(OG.pal_black) !== 0) {
        op_wait_esc(2);
    }
    if (og.skip !== 0) {
        return;
    }
    put(og.pic_buf0, 13, 80, 53, 232);
    op_fade_to_skippable(4, OG.pal_new_horizons);
}

/** Frames of the panorama's movement; the caption comes in this one, and the fade to black begins in that one. */
const PAN_FRAMES = 0x50, CAPTION_FRAME = 8, DARK_FRAME = 0x40;

/**
 * Scene 2: a panorama of the sea appears plane by plane, moves to the left with its caption (part 15, picture 0), and fades to black (parts 3 and 4).
 * @addr OPEN:0000:564A
 */
export function open_scene_sea_panorama(): void {
    timer_add(180);
    load_part(og.part_buf0, 3);
    load_part(og.part_buf1, 4);
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    timer_add(120);
    unpack(og.part_buf2, 0, og.pic_buf2);
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    timer_add(120);
    unpack(og.part_buf0, 0, og.pic_buf0);
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    op_fade_out_slowly();
    if (og.skip !== 0) {
        return;
    }
    gfx_clear_screen();
    op_fade_to_skippable(2, OG.pal_panorama);
    if (og.skip !== 0) {
        return;
    }
    timer_add(12);
    op_blit_dissolve(0, 100, 80, mem_get_seg(s16(og.pic_buf0)), 200);
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    timer_add(12);
    unpack(og.part_buf1, 0, og.pic_buf0);
    unpack(og.part_buf1, 1, og.pic_buf1);
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    for (let frame: u16 = 0; frame < PAN_FRAMES; frame++) {
        if (frame === CAPTION_FRAME) {
            put(og.pic_buf2, 12, 330, 55, 40);
        }
        timer_add(8);
        const seg = mem_get_seg(s16(frame & 1 ? og.pic_buf0 : og.pic_buf1)); // the second is never used
        if (frame & 1) {
            gfx_pan_left_3planes(0, 100, 80, 200, (frame & 0xFE) << 1, seg, 160);
        }
        op_poll_skip();
        if (og.skip !== 0) {
            return;
        }
        if (frame >= DARK_FRAME) {
            pal_fade_step_open(OG.pal_black);
        }
    }
    vga_set_border_color(0);
    gfx_clear_screen();
}

/** Frames of the boarding's movement; the caption comes in this one, and the fade to white begins in that one. */
const BOARDING_FRAMES = 0x40, BOARDING_CAPTION_FRAME = 12, WHITE_FRAME = 0x30;

/** Fades to a palette with a wait of 4 ticks after each step, each of which a key can end (op_wait_skippable). */
function fade_waiting(palette: u16): void {
    while (pal_fade_step_open(palette) !== 0) {
        op_wait_skippable(4);
    }
}

/**
 * Scene 11: the panorama of a boarding (parts 13 and 14) fades in, moves to the left with its caption (part 15, picture 9), and fades to white. The last
 * of the scenes that a key skips; only open_play_loop calls it, through the table of scenes.
 * @addr OPEN:0000:79C2
 */
export function open_scene_boarding_panorama(): void {
    timer_add(60);
    load_part(og.part_buf0, 13);
    load_part(og.part_buf1, 14);
    unpack(og.part_buf0, 0, og.pic_buf0);
    unpack(og.part_buf1, 1, og.pic_buf1);
    unpack(og.part_buf2, 9, og.pic_buf2);
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    op_fade_out_clear();
    timer_add(60);
    fade_waiting(OG.pal_black); // black already: one tick
    if (og.skip !== 0) {
        return;
    }
    put(og.pic_buf0, 0, 100, 80, 200);
    fade_waiting(OG.pal_panorama);
    if (og.skip !== 0) {
        return;
    }
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    timer_add(60);
    unpack(og.part_buf1, 0, og.pic_buf0);
    op_poll_skip();
    if (og.skip !== 0) {
        return;
    }
    for (let frame: u16 = 0; frame < BOARDING_FRAMES; frame++) {
        if (frame === BOARDING_CAPTION_FRAME) {
            put(og.pic_buf2, 9, 330, 62, 24);
        }
        timer_add(5);
        const seg = mem_get_seg(s16(frame & 1 ? og.pic_buf0 : og.pic_buf1)); // the second, the ship's other picture, is never used
        if (frame & 1) {
            gfx_pan_left_3planes(0, 100, 80, 200, (frame & 0xFE) << 1, seg, 128);
        }
        op_poll_skip();
        if (og.skip !== 0) {
            return;
        }
        if (frame >= WHITE_FRAME) {
            pal_fade_step_open(OG.pal_white_fade);
        }
    }
}

/**
 * Scene 12: the title, "(c) 1994" and "Hit Any Button" (part 2). It waits 2 seconds, shows "Hit Any Button", waits 2 more, and then until the song ends
 * (it doesn't begin again). A key or click on it skips the next round of the intro: g_skip says whether there was one.
 * @addr OPEN:0000:7BEF
 */
export function open_scene_title(): void {
    while (pal_fade_step_open(OG.pal_black) !== 0) {
        timer_wait_open(4);
    }
    gfx_clear_screen();
    timer_add(4);
    load_part(og.part_buf0, 2);
    unpack(og.part_buf0, 0, og.pic_buf0);
    put(og.pic_buf0, 8, 54, 63, 256);
    unpack(og.part_buf0, 2, og.pic_buf0);
    unpack(og.part_buf0, 1, og.pic_buf1);
    op_poll_skip();
    put(og.pic_buf1, 20, 350, 40, 40);
    while (pal_fade_step_open(OG.pal_title) !== 0) {
        // each step waits
    }
    timer_add(120);
    let key = wait_for_key();
    put(og.pic_buf0, 21, 310, 40, 40);
    if (key === 0) {
        timer_add(120);
        key = wait_for_key();
    }
    snd_music_set_loop_open(0);
    if (key === 0) {
        for (;;) {
            key = input_get_key_or_click_open();
            if (key !== 0 || snd_music_is_playing_open() === 0) {
                break;
            }
            timer_wait_open(1);
        }
    }
    og.skip = key !== 0 ? 1 : 0;
    snd_music_fade_out_open(0x14);
    op_fade_out();
    gfx_clear_screen();
}

/** A key or click until the countdown is over: what it was, or 0. */
function wait_for_key(): u8 {
    let key: u8;
    do {
        key = input_get_key_or_click_open();
    } while (key === 0 && timer_get() !== 0);
    return key;
}
