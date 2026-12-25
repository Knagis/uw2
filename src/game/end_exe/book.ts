// END.EXE's book of a story's ending (decomp repo, docs/re/open_end.md section 4, "Found while porting the stories"): the open book, its five pages with a
// picture on the left and typed lines on the right, and the flame of the oil lamp beside it (ENDGRP 8 and 9), which flickers in every wait of the book.
// The pages' pictures have colours 8 to 15 of their own, which fade in by themselves.
import { g } from "../gen/globals.ts";
import { EG, eg } from "../gen/end_globals.ts";
import { gfx_fill_rect } from "../kl/gfx/fill.ts";
import { gfx_put_planar_far_open } from "../kl/gfx/planar.ts";
import { mem_get_seg } from "../kl/mem/mem.ts";
import { vga_set_dac_color } from "../kl/pal/dac.ts";
import { text_set_pos } from "../kl/text/console.ts";
import { timer_get, timer_set } from "../kl/timer/timer.ts";
import { ds } from "../machine/mem.ts";
import { opt } from "../main_exe/options.ts";
import { withBuffer } from "../machine/stack.ts";
import { mul16, s16, shl16, shr16, u16, u8 } from "../x86/int.ts";
import { gfx_get_plane_end } from "./blit.ts";
import { pal_compose, pal_fade_to_end } from "./palette.ts";
import { endgrp_draw } from "./pictures.ts";
import { text_putc_end, text_puts_end } from "./text.ts";

/** The buffers, by their number in g_buf_handles. */
const seg_of = (buffer: u16): u16 => mem_get_seg(s16(eg.buf_handles(buffer)));

/** The lamp's two pictures are buffers 8 and 9; where they are drawn. */
const FRAMES = 8;
const FRAME = { x: 0x3C, y: 0x1E, w: 0x14, h: 0x68 } as const;

/** The lamp's flame: its next picture (buffer 8 or 9) at column 60, row 30. @addr END:0000:2EC0 */
export function end_book_frame(): void {
    gfx_put_planar_far_open(FRAME.x, FRAME.y, FRAME.w, FRAME.h, 0, 0, seg_of(u16(FRAMES + eg.hero_frame)));
    eg.hero_frame = u8(eg.hero_frame ^ 1);
}

/** Waits this many ticks; after every g_anim_period + 1 of them (25) the lamp's flame changes. @addr END:0000:2EF4 */
export function timer_wait_animate(ticks: s16): void {
    for (let i = 0; i < ticks; i++) {
        timer_set(1);
        eg.frame_count = u8(eg.frame_count + 1);
        if (eg.frame_count > eg.anim_period) {
            end_book_frame();
            eg.frame_count = 0;
        }
        while (timer_get() !== 0) {
            // the device lets time pass inside the read
        }
    }
}

/** The lamp's flame changes if its time is over. @addr END:0000:2F36 */
export function end_book_frame_due(): void {
    if (eg.frame_count > eg.anim_period) {
        end_book_frame();
        eg.frame_count = 0;
    }
}

const COLORS = 16;
/** Bytes of a palette, and of its first 8 colours. */
const SIZE = 0x30, HALF = 0x18;

/** All 16 colours of g_pal_current to the graphics card, as levels or, with g_pal_invert, as 15 - level. */
function show_palette(): void {
    for (let i = 0; i < COLORS; i++) {
        const level = (n: u8): u16 => (g.pal_invert !== 0 ? u16(15 - g.pal_current(i * 3 + n)) : g.pal_current(i * 3 + n));
        vga_set_dac_color(i, u16(shl16(level(2), 8) | shl16(level(1), 4) | level(0)));
    }
}

/**
 * MAIN's pal_fade_step, which waits with timer_wait_animate: every level of the shown palette a step towards `pal`, then 6 ticks. Returns 0 if
 * nothing changed.
 * @addr END:0000:2193
 */
export function pal_fade_step_animate(pal: u16): u16 {
    let changed: u16 = 0;
    for (let i = 0; i < SIZE; i++) {
        const [level, target] = [g.pal_current(i), ds.rd8(pal + i)];
        if (level !== target) {
            g.set_pal_current(i, u8(level < target ? level + 1 : level - 1));
            changed = 1;
        }
    }
    if (changed !== 0) {
        show_palette();
        timer_wait_animate(6);
    }
    return changed;
}

/** Fades to `pal`, 6 ticks a step. @addr END:0000:2253 */
export function pal_fade_to_animate(pal: u16): void {
    while (pal_fade_step_animate(pal) !== 0) {
        // each step waits
    }
}

/** Colours 8 to 15 fade to the first 8 of `pal`, 6 ticks a step; colours 0 to 7 stay. @addr END:0000:22FC */
export function pal_fade_to_composed_animate(pal: u16): void {
    withBuffer(SIZE, (both: u16) => {
        pal_compose(both, pal);
        pal_fade_to_animate(both);
    });
}

/** Colours 0 to 7 fade to half their levels; 8 to 15 stay. @addr END:0000:228D */
export function pal_fade_to_half(): void {
    withBuffer(SIZE, (half: u16) => {
        for (let i = 0; i < HALF; i++) {
            ds.wr8(half + i, u8(shr16(g.pal_current(i), 1)));
            ds.wr8(half + HALF + i, g.pal_current(HALF + i));
        }
        pal_fade_to_end(half);
    });
}

/** Colours 8 to 15 become the first 8 of `pal` at once. @addr END:0000:2317 */
export function pal_set_upper(pal: u16): void {
    for (let i = 0; i < HALF; i++) {
        g.set_pal_current(HALF + i, ds.rd8(pal + i));
    }
    show_palette();
}

/** After the book: black over the left edge, everything right of column 25, and above and below the place of the book's pictures. @addr END:0000:02DE */
export function end_clear_book(): void {
    gfx_fill_rect(0, 0, 1, 400, 0);
    gfx_fill_rect(0x19, 0, 0x37, 400, 0);
    gfx_fill_rect(1, 0, 0x18, 100, 0);
    gfx_fill_rect(1, 0xF4, 0x18, 0x9C, 0);
}

/** Planes 0 to 3 of a rectangle of the screen to seg:0, one after the other. @addr END:0000:2AED */
export function gfx_get_4planes_end(x: u16, y: u16, w: u16, seg: u16, h: u16): void {
    const size = u16(mul16(w, h));
    for (let plane: u16 = 0; plane < 4; plane++) {
        gfx_get_plane_end(x, y, w, plane, u16(mul16(size, plane)), seg, h);
    }
}

/** The right page, where the text is typed: column 26, row 100, 34 columns, 208 rows. Its empty picture is kept in buffer 7. */
export const PAGE = { x: 0x1A, y: 100, w: 0x22, h: 0xD0, buffer: 7 } as const;

/** The open book (ENDGRP 7) at row 30; its empty right page is kept; its colours fade in. @addr END:0000:052E */
export function end_draw_book(): void {
    endgrp_draw(0, 0x1E, 7);
    gfx_get_4planes_end(PAGE.x, PAGE.y, PAGE.w, seg_of(PAGE.buffer), PAGE.h);
    pal_fade_to_end(EG.pal_open_book);
}

/** The left page's picture: column 1, row 100, 24 columns, 144 rows, 12 rows a tick; its background is colour 8. */
const PICTURE = { x: 1, y: 100, w: 0x18, h: 0x90, rows: 12 } as const;
const BACKGROUND = 8;
const OR = 3;
/** Bytes of a row of a picture in a buffer: 4 planes. */
const PICTURE_ROW = 0x60;

/** The left page's picture becomes colour 8, 12 rows a tick from the top. @addr END:0000:290E */
export function end_book_wipe_picture(): void {
    for (let step = 0; step < PICTURE.rows; step++) {
        for (let row = 0; row < PICTURE.rows; row++) {
            gfx_fill_rect(PICTURE.x, u16(step * PICTURE.rows + row + PICTURE.y), PICTURE.w, 1, BACKGROUND);
        }
        timer_wait_animate(1);
    }
    end_book_frame_due();
}

/** The page's picture (buffer `page`) comes from the bottom, 12 rows a tick: each row colour 8, and the picture ORed over it. @addr END:0000:2957 */
export function end_book_draw_picture(page: u8): void {
    const last = PICTURE.h - 1;
    for (let step = 0; step < PICTURE.rows; step++) {
        for (let row = 0; row < PICTURE.rows; row++) {
            const from_top = u16(last - step * PICTURE.rows - row);
            gfx_fill_rect(PICTURE.x, u16(from_top + PICTURE.y), PICTURE.w, 1, BACKGROUND);
            gfx_put_planar_far_open(PICTURE.x, u16(from_top + PICTURE.y), PICTURE.w, 1, OR, u16(mul16(from_top, PICTURE_ROW)), seg_of(page));
        }
        timer_wait_animate(1);
    }
    end_book_frame_due();
}

/** Types a line, a character each 2 ticks. Returns how many, cut to a byte. @addr END:0000:3694 */
export function end_type_line(s: u16): u8 {
    let n: u8 = 0;
    for (let at = s; ds.rd8(at) !== 0; at = u16(at + 1)) {
        text_putc_end(ds.rd8(at));
        timer_wait_animate(2);
        n = u8(n + 1);
    }
    return n;
}

const LINES = 11, PAGES = 5;
/** What the waits after a page count from: 3 ticks for each character fewer than this. */
const BUDGET = 0x150;

/**
 * Types the page's 11 lines at column 26, 16 rows apart, in colour 15, bold, with a shadow (that the OR mode doesn't draw); then waits 3 ticks for each
 * character less than 336, cut to a byte: from 0 to 4 seconds, by chance. Option `book_page_wait`: not cut, 2 to 11 seconds; none if a page had more.
 * @addr END:0000:36C1
 */
export function end_book_text(page: u8): void {
    let left = BUDGET;
    text_puts_end(EG.s_book_style);
    for (let line: u8 = 0; line < LINES; line++) {
        text_set_pos(PAGE.x, s16(shl16(line, 4) + PAGE.y));
        const at = u16(mul16(u16(mul16(PAGES, eg.end_code) + page), LINES) + line);
        left = u16(left - end_type_line(eg.book_lines(at)));
    }
    text_puts_end(EG.s_book_style_end);
    if (!opt.book_page_wait) {
        timer_wait_animate(u8(left * 3));
    } else if (left <= BUDGET) {
        timer_wait_animate(s16(left * 3));
    }
}

