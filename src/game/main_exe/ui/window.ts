// Windows (core.md section 4). What is under an open window is kept on the window stack, a memory block: its pixels, then its
// position and size in four words. Here x and w count columns of 8 pixels; y and h are rows of pixels, in the game always multiples of 8.
import { g, G } from "../../gen/globals.ts";
import { gfx_fill_rect, gfx_fill_rect_sorted, gfx_fill_tile_far } from "../../kl/gfx/fill.ts";
import { gfx_get_planar_far, gfx_put_planar, gfx_put_planar_far, gfx_put_planar_seg } from "../../kl/gfx/planar.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { mem_get_seg, mem_peek16 } from "../../kl/mem/mem.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { timer_wait } from "../../kl/timer/timer.ts";
import { traceAsOne, WINDOW_SHADOW } from "../../machine/gfx_trace.ts";
import { host } from "../../machine/host.ts";
import { ram } from "../../machine/mem.ts";
import { speakers } from "../../machine/speakers.ts";
import { columnX, GAME_H, gameRow, SCREEN_W } from "../../machine/vga.ts";
import type { Area } from "../../shared/front_buffer.ts";
import { idiv16, le16, mul16, s16, shl16, u16, u8 } from "../../x86/int.ts";
import { text_print_message } from "../core/messages.ts";

/** Bytes behind the pixels of a saved rectangle. */
const HEADER_SIZE = 8;

/** Bit of g.options: windows grow when they open and shrink when they close. */
const ANIMATED = 1;

const BLACK = 0, WHITE = 7;
const AND = 2;

/** The pieces of the frames in g_frame_gfx, 8 x 8 pixels each. */
const PIECE_SIZE = 0x20;
const CORNERS = 0x2C20;
const Corner = { top_left: 0, top_right: 1, bottom_left: 2, bottom_right: 3 } as const;
const EDGES = CORNERS + 4 * PIECE_SIZE;
/** The edges of style n begin 4 * n pieces further on. */
const Edge = { top: 0, left: 1, right: 2, bottom: 3 } as const;

const corner = (which: number): u16 => u16(CORNERS + which * PIECE_SIZE);
const edge = (style: u16, which: number): u16 => u16(EDGES + shl16(style, 7) + which * PIECE_SIZE);

/** Puts a rectangle of the screen on the window stack. @addr 0000:4E98 */
export function ui_save_background(x_col: u16, y: u16, w_cols: u16, h: u16): void {
    host.sailing("covered"); // for the page's Speed at sea and its clouds, until the next step of the time at sea
    mouse_hide();
    const start = g.window_stack_top;
    speakers.covered(start);
    g.window_stack_top = u16(start + mul16(h, w_cols) * 4);
    gfx_get_planar_far(x_col, y, w_cols, h, mem_get_seg(g.window_stack), start);
    const seg = mem_get_seg(g.window_stack);
    [x_col, y, w_cols, h].forEach((value, i) => ram.wr16(seg, g.window_stack_top + 2 * i, value));
    g.window_stack_top = u16(g.window_stack_top + HEADER_SIZE);
    mouse_show();
}

/** Reports a window to the drawing trace as one thing while `draw` draws it, or leaves the reports to its pieces; see WindowFrame. */
function trace_window(x_col: u16, y: u16, w_cols: u16, h: u16, style: u16, shadow: boolean, draw: () => void): void {
    const extra = shadow ? WINDOW_SHADOW : 0;
    const [w, rows] = [columnX(w_cols) + extra, h + extra];
    const whole = w_cols >= 2 && h >= 16 && ((y | h) & 7) === 0 && columnX(x_col) + w <= SCREEN_W && y + rows <= GAME_H;
    if (!whole) {
        draw();
        return;
    }
    traceAsOne(() => ({
        kind: "window", x: columnX(x_col), y: gameRow(y), w, h: rows, style, shadow, source: { seg: mem_get_seg(g.frame_gfx), off: CORNERS },
    }), draw);
}

/** The text area of a window: `border` columns and `rows` rows inside it, and black on white. */
function set_text_area(x_col: u16, y: u16, w_cols: u16, border: u16, rows: u16): void {
    g.text_left = u16(x_col + border);
    g.text_right = u16(x_col + w_cols - border - 1);
    text_set_pos(s16(g.text_left), s16(y + rows));
}

/**
 * Draws a window without shadow. What is under it isn't saved. The text area begins 1 column and 8 rows inside, and texts are black on
 * white from now on. `style`: 0 to 2, the pattern of the edges.
 * @addr 0000:707B
 */
export function ui_draw_frame(x_col: u16, y: u16, w_cols: u16, h: u16, style: u16): void {
    mouse_hide();
    trace_window(x_col, y, w_cols, h, style, false, () => {
        const seg = mem_get_seg(g.frame_gfx);
        const [inner_x, inner_y, inner_w, inner_h] = [u16(x_col + 1), u16(y + 8), u16(w_cols - 2), u16(h - 16)];
        const [right, bottom] = [u16(x_col + w_cols - 1), u16(y + h - 8)];
        gfx_put_planar_far(x_col, y, 1, 8, 0, corner(Corner.top_left), seg);
        gfx_fill_tile_far(inner_x, y, inner_w, 8, edge(style, Edge.top), seg);
        gfx_put_planar_far(right, y, 1, 8, 0, corner(Corner.top_right), seg);
        gfx_fill_tile_far(x_col, inner_y, 1, inner_h, edge(style, Edge.left), seg);
        gfx_fill_rect(inner_x, inner_y, inner_w, inner_h, WHITE);
        gfx_fill_tile_far(right, inner_y, 1, inner_h, edge(style, Edge.right), seg);
        gfx_put_planar_far(x_col, bottom, 1, 8, 0, corner(Corner.bottom_left), seg);
        gfx_fill_tile_far(inner_x, bottom, inner_w, 8, edge(style, Edge.bottom), seg);
        gfx_put_planar_far(right, bottom, 1, 8, 0, corner(Corner.bottom_right), seg);
    });
    const place = { x_col, y, w_cols, h };
    if (![...open_windows(), ...over_view].some((other) => is_inside(place, other))) {
        covers_view(place);
    }
    set_text_area(x_col, y, w_cols, 1, 8);
    text_puts(G.str_frame_colors);
    mouse_show();
}

/**
 * Opens a window without shadow. If the player wants animations, it grows from the middle to both sides. The text area begins 2 columns
 * and 16 rows inside. ui_window_close takes it away again.
 * @addr 0000:721A
 */
export function ui_open_window(x_col: u16, y: u16, w_cols: u16, h: u16, style: u16): void {
    style &= 0xFF;
    ui_save_background(x_col, y, w_cols, h);
    text_puts(G.str_window_colors);
    if (g.options & ANIMATED) {
        const steps = idiv16(s16(w_cols - 1), 2);
        const last_left = u16(x_col + steps);
        const last_right = u16(x_col + w_cols + idiv16(s16(1 - w_cols), 2));
        for (let i = 1; i <= steps; i++) {
            const [left, right] = [u16(last_left - i), u16(last_right + i - 1)];
            with_part({ grows: true, x_col: left, y, w_cols: right - left + 1, h }, () => {
                draw_grown_window(left, right, y, h, style);
                timer_wait(1);
            });
        }
    } else {
        ui_draw_frame(x_col, y, w_cols, h, style);
    }
    set_text_area(x_col, y, w_cols, 2, 16);
}

/** One step of the animation: the window reaches from column `left` to `right` now. Only its two outer columns on each side change. */
function draw_grown_window(left: u16, right: u16, y: u16, h: u16, style: u16): void {
    trace_window(left, y, u16(right - left + 1), h, style, false, () => {
        const seg = mem_get_seg(g.frame_gfx);
        const [after_left, before_right] = [u16(left + 1), u16(right - 1)];
        const [inner_y, inner_h, bottom] = [u16(y + 8), u16(h - 16), u16(y + h - 8)];
        gfx_put_planar_far(left, y, 1, 8, 0, corner(Corner.top_left), seg);
        gfx_put_planar_far(after_left, y, 1, 8, 0, edge(style, Edge.top), seg);
        gfx_put_planar_far(right, y, 1, 8, 0, corner(Corner.top_right), seg);
        gfx_put_planar_far(before_right, y, 1, 8, 0, edge(style, Edge.top), seg);
        gfx_fill_tile_far(left, inner_y, 1, inner_h, edge(style, Edge.left), seg);
        gfx_fill_tile_far(right, inner_y, 1, inner_h, edge(style, Edge.right), seg);
        gfx_fill_rect(after_left, inner_y, 1, inner_h, WHITE);
        gfx_fill_rect(before_right, inner_y, 1, inner_h, WHITE);
        gfx_put_planar_far(left, bottom, 1, 8, 0, corner(Corner.bottom_left), seg);
        gfx_put_planar_far(after_left, bottom, 1, 8, 0, edge(style, Edge.bottom), seg);
        gfx_put_planar_far(right, bottom, 1, 8, 0, corner(Corner.bottom_right), seg);
        gfx_put_planar_far(before_right, bottom, 1, 8, 0, edge(style, Edge.bottom), seg);
    });
}

/**
 * Draws a window with a shadow, which adds a column on the right and 4 rows below. What is under it isn't saved. The text area begins 2
 * columns and 16 rows inside.
 * @addr 0000:749C
 */
export function ui_open_shadow_window(x_col: u16, y: u16, w_cols: u16, h: u16, style: u16): void {
    trace_window(x_col, y, w_cols, h, style, true, () => {
        ui_draw_frame(x_col, y, w_cols, h, style);
        const pairs = idiv16(s16(h), 2); // the shadow is drawn in pairs of rows
        for (let i = 0; i < pairs; i++) {
            gfx_put_planar(u16(x_col + w_cols), u16(y + 4 + 2 * i), 1, 2, AND, G.shadow_right);
        }
        const below = u16(y + 2 * Math.max(pairs, 0));
        for (const row of [below, u16(below + 2)]) {
            gfx_put_planar(x_col, row, 1, 2, AND, G.shadow_corner);
            for (let col = 1; col < w_cols; col++) {
                gfx_put_planar(u16(x_col + col), row, 1, 2, AND, G.shadow_checker);
            }
        }
    });
    set_text_area(x_col, y, w_cols, 2, 16);
}

/** Opens a window with a shadow; ui_window_close takes it away again. It is never animated. @addr 0000:756C */
export function ui_window_open(x_col: u16, y: u16, w_cols: u16, h: u16, style: u16): void {
    ui_save_background(x_col, y, u16(w_cols + 1), u16(h + 4));
    ui_open_shadow_window(x_col, y, w_cols, h, style);
}

const BLACK_ON_WHITE = 1389; // message: only the colours

/**
 * Draws a window of a table, black on white, without saving what is under it: building_restore_screen brings that back. The text area begins 1
 * column and 8 rows inside.
 * @addr 1E5F:9960
 */
export function ui_window_no_save(x_col: s16, y: s16, w_cols: s16, h: s16): void {
    ui_draw_frame(u16(x_col), u16(y), u16(w_cols), u16(h), 0);
    text_print_message(BLACK_ON_WHITE);
}

/** What ui_save_background saved last, taken off the window stack. The pixels are still there, at seg:off. */
function pop_background(): { x_col: u16; y: u16; w_cols: u16; h: u16; seg: u16; off: u16 } {
    const seg = mem_get_seg(g.window_stack);
    const header = u16(g.window_stack_top - HEADER_SIZE);
    const [x_col, y, w_cols, h] = [
        ram.rd8(seg, header), ram.rd16(seg, u16(header + 2)), ram.rd8(seg, u16(header + 4)), ram.rd16(seg, u16(header + 6)),
    ];
    g.window_stack_top = u16(header - mul16(w_cols, h) * 4);
    return { x_col, y, w_cols, h, seg, off: g.window_stack_top };
}

/** The place of a window: columns of 8 pixels, and rows. */
interface Place {
    readonly x_col: number;
    readonly y: number;
    readonly w_cols: number;
    readonly h: number;
}

/** Where the windows are that are open now, and anything else that goes away again; the last one first. Changes nothing, not even which EMS pages are mapped: the page asks at any time. */
function open_windows(): Place[] {
    const all: Place[] = [];
    for (let top = g.window_stack_top; top !== 0; ) {
        const header = u16(top - HEADER_SIZE), word = (n: number): u16 => mem_peek16(g.window_stack, u16(header + 2 * n));
        const [x_col, y, w_cols, h] = [u8(word(0)), s16(word(1)), u8(word(2)), s16(word(3))];
        all.push({ x_col, y, w_cols, h });
        const below = u16(header - mul16(w_cols, h) * 4);
        if (below >= top) {
            break; // no window stack: a comparison test has other things there
        }
        top = below;
    }
    return all;
}

/** Is this place of the screen on one of them? */
export const is_on_window = (x: s16, y: s16): boolean => open_windows().some(({ x_col, y: row, w_cols, h }) => 8 * x_col <= x && x < 8 * (x_col + w_cols) && row <= y && y < row + h);

/** The part of a window that can be seen now, while it grows (it is on the window stack already) or closes (it isn't any more). @unsaved nothing is saved inside of that, and it is only for the page */
let moving: Place & { readonly grows: boolean } | undefined;

/**
 * What lies over the view at sea without being on the window stack, until the view is drawn again: frames that were drawn beside the open windows (the card of a mate or a ship, the table of the ships),
 * pictures (a storm, rats), and what takes all of its place (a map). In a town they count for nothing.
 * @unsaved only for the page, and the view is drawn when a game goes on
 */
let over_view: readonly Place[] = [];
const MOST_OVER_VIEW = 4;
/** All of the view. */
const VIEW: Place = { x_col: 12, y: 8, w_cols: 48, h: 384 };
/** This, or all of it, is covered until the view is drawn again. */
export function covers_view(place = VIEW): void {
    over_view = [place, ...over_view].slice(0, MOST_OVER_VIEW);
}
/** The view at sea was drawn. */
export function view_is_clear(): void {
    over_view = [];
}
const is_inside = (a: Place, b: Place): boolean => b.x_col <= a.x_col && a.x_col + a.w_cols <= b.x_col + b.w_cols && b.y <= a.y && a.y + a.h <= b.y + b.h;

/** What `draw` draws is only this part of a window. */
function with_part(part: NonNullable<typeof moving>, draw: () => void): void {
    moving = part;
    try {
        draw();
    } finally {
        moving = undefined; // also if another game is loaded in there
    }
}

/** The same places for the page's clouds, which stay beside them (Picture.windows). Only in MAIN.EXE. */
export function windows_now(): Area[] {
    const all = open_windows();
    const seen = moving ? [moving, ...all.slice(moving.grows ? 1 : 0)] : all;
    return [...seen, ...over_view].map(({ x_col, y, w_cols, h }) => ({ left: columnX(u16(x_col)), top: gameRow(u16(y)), width: columnX(u16(w_cols)), height: h }));
}

/**
 * Darkens a rectangle of the screen, so that what is there can still be seen, and draws an edge around it: bright at the top and left, dark at the bottom
 * and right.
 * @addr 0000:759B
 */
export function ui_window_unframed(x_col: s16, y: s16, w_cols: s16, h: s16): void {
    for (let row = 0; row < h; row += 2) {
        for (let col = 0; col < w_cols; col++) {
            gfx_put_planar(u16(x_col + col), u16(y + row), 1, 2, AND, G.shadow_checker);
        }
    }
    const [left, right, bottom] = [s16(shl16(x_col, 3)), s16(shl16(x_col + w_cols, 3) - 1), s16(y + h - 1)];
    gfx_fill_rect_sorted(left, bottom, right, bottom, BLACK);
    gfx_fill_rect_sorted(right, y, right, bottom, BLACK);
    gfx_fill_rect_sorted(left, y, right, y, WHITE);
    gfx_fill_rect_sorted(left, y, left, bottom, WHITE);
}

/** Opens a dark window for one line of text, through which the picture can be seen. ui_window_close takes it away again. @addr 0000:7648 */
export function ui_draw_label_box(x_col: s16, y: s16, w_cols: s16, h: s16): void {
    g.text_right = u16(x_col + w_cols - 3);
    g.text_left = u16(x_col + 2);
    text_set_pos(s16(g.text_left), s16(y + 8));
    ui_save_background(u16(x_col), u16(y), u16(w_cols), u16(h));
    ui_window_unframed(x_col, y, w_cols, h);
}

/**
 * Takes the last window off the screen. If the player wants animations and it is higher than 16 rows, what was under it comes back in bands of
 * 8 rows, from the top and the bottom at the same time.
 * @addr 0000:7690
 */
export function ui_window_close(): void {
    mouse_hide();
    const { x_col, y, w_cols, h, seg, off } = pop_background();
    if (le16(h, 16) || (g.options & ANIMATED) === 0) {
        gfx_put_planar_seg(x_col, y, w_cols, h, seg, off);
    } else {
        const put_band = (row: u16): void => {
            gfx_put_planar_seg(x_col, u16(y + row), w_cols, 8, seg, u16(off + mul16(row, w_cols) * 4));
        };
        const last = idiv16(s16(h), 16); // they meet in the middle, and one more
        for (let i = 0; i <= last; i++) {
            const row = shl16(i, 3);
            const gone = u16(row + 8);
            with_part({ grows: false, x_col, y: u16(y + gone), w_cols, h: Math.max(s16(h - shl16(gone, 1)), 0) }, () => {
                put_band(row);
                put_band(u16(h - 8 - row));
                timer_wait(1);
            });
        }
    }
    mouse_show();
}

/** Puts back what ui_save_background saved last. */
export function restore_background(): void {
    const { x_col, y, w_cols, h, seg, off } = pop_background();
    gfx_put_planar_seg(x_col, y, w_cols, h, seg, off);
}

/** ui_window_close without an animation. @addr 0000:77B1 */
export function ui_close_top_window(): void {
    mouse_hide();
    restore_background();
    mouse_show();
}
