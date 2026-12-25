// What a story scene shows: up to two of four panels with a portrait and what that person says, pictures, menus, and its music.
import { G, g } from "../../gen/globals.ts";
import { type Person, SnrPanel } from "../../gen/types.ts";
import { file_close, file_hook_nop } from "../../kl/fileio/file.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { snd_play_music, snd_set_music_repeat } from "../../kl/snd/music.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { speakers } from "../../machine/speakers.ts";
import { GAME_H } from "../../machine/vga.ts";
import { s16, u16, u8 } from "../../x86/int.ts";
import { file_open_graph_dat, file_open_or_exit } from "../core/files.ts";
import { id_of_person } from "../core/tables.ts";
import { ui_menu } from "../ui/menu.ts";
import { pic_draw_graph_record } from "../ui/pictures.ts";
import { gfx_draw_sailor_portrait, kao_draw_named } from "../ui/portraits.ts";
import { who_has_face, who_is } from "../ui/talk.ts";
import { ui_draw_frame, ui_save_background, ui_window_close } from "../ui/window.ts";
import { set_story_var } from "./script.ts";

/**
 * The panels. `building`: whoever serves the hero there; it stays until something else is drawn over it, and is never saved or closed. `picture`: a frame for an event
 * picture, with its text below.
 */
export const Panel = { building: 0, upper: 1, lower: 2, picture: 3 } as const;
const PANELS = 4;
const OPEN_AT_ONCE = 2;
const NOT_OPEN = 0xFF; // in g.snr_panel_stack

const NO_PANEL = new SnrPanel(0);
const WHITE = 7;

/** The current panel is the one where texts and portraits go. */
function make_current(pos: u8 | undefined): void {
    g.snr_panel_cur = pos === undefined ? NO_PANEL : g.snr_panel_recs(pos);
    speakers.choosePanel(pos);
}

const last_opened = (): u8 => g.snr_panel_stack(u16(g.snr_panel_count - 1));
const is_open = (pos: u8): boolean => pos === g.snr_panel_stack(0) || pos === g.snr_panel_stack(1);

// ------------------------------------------------------------ the text area
/** Black on white. @addr 2DFF:4161 */
export function snr_text_reset_colour(): void {
    text_puts(G.str_snr_text_colors);
}

/** Empties the text area of the current panel. @addr 2DFF:416B */
export function snr_panel_clear_text(): void {
    const { text_col, text_y, text_cols, text_h } = g.snr_panel_cur;
    gfx_fill_rect(text_col, text_y, text_cols, text_h, WHITE);
}

/** Empties it, and the next text begins at its top left corner. @addr 2DFF:4188 */
export function snr_panel_reset_text(): void {
    const { text_col, text_y, text_cols } = g.snr_panel_cur;
    g.text_left = text_col;
    g.text_right = u16(text_cols + text_col - 2);
    text_set_pos(s16(text_col), s16(text_y));
    snr_panel_clear_text();
    snr_text_reset_colour();
}

/** Writes g.snr_text_buf into the current panel. If it's longer than the panel, the player has to press a key for the rest. @addr 2DFF:4330 */
export function snr_print_message_paged(): void {
    const { text_y, text_h } = g.snr_panel_cur;
    g.text_paging = 1;
    g.text_top = text_y;
    g.text_bottom = u16(text_h + text_y);
    text_puts(G.snr_text_buf);
    g.text_paging = 0;
    g.text_top = GAME_H; // meant for g.text_bottom, probably. Only texts in pages look at either
}

// ------------------------------------------------------------ opening and closing
/** Draws the panel that was opened last, which is also the current one. @addr 2DFF:41B1 */
export function snr_panel_draw(): void {
    const { frame_col, frame_y, frame_cols, frame_h } = g.snr_panel_cur;
    if (last_opened() !== Panel.building) {
        ui_save_background(frame_col, frame_y, frame_cols, frame_h);
    }
    ui_draw_frame(frame_col, frame_y, frame_cols, frame_h, 0);
    if (last_opened() !== Panel.picture) {
        snr_panel_reset_text();
    }
}

/**
 * The next text goes to this panel. It is opened if it isn't open yet; but only two can be open. The text in the one before disappears: only one person
 * speaks at a time.
 * @addr 2DFF:4204
 */
export function snr_panel_open(pos: u8): void {
    if (pos >= PANELS) {
        return;
    }
    const before = g.snr_panel_cur.p;
    if (before !== NO_PANEL.p && before !== g.snr_panel_recs(Panel.picture).p) {
        snr_panel_clear_text();
    }
    make_current(pos);
    if (is_open(pos)) {
        snr_panel_reset_text();
    } else if (g.snr_panel_count < OPEN_AT_ONCE) {
        g.set_snr_panel_stack(g.snr_panel_count, pos);
        g.snr_panel_count = u8(g.snr_panel_count + 1);
        snr_panel_draw();
        make_current(pos); // now that its window is open
        speakers.inPanel(pos === Panel.building ? { who: "vendor" } : undefined);
    }
}

function close_last(): void {
    if (last_opened() === Panel.building) {
        make_current(Panel.building);
        snr_panel_clear_text();
    } else {
        ui_window_close();
    }
    g.snr_panel_count = u8(g.snr_panel_count - 1);
    g.set_snr_panel_stack(g.snr_panel_count, NOT_OPEN);
}

/** Closes the panel that was opened last. The other one is the current one then, if there is one. @addr 2DFF:4260 */
export function snr_panel_close_top(): void {
    if (g.snr_panel_count !== 0) {
        close_last();
    }
    make_current(g.snr_panel_count === 0 ? undefined : last_opened());
}

/** @addr 2DFF:42BD */
export function snr_panels_close_all(): void {
    while (g.snr_panel_count !== 0) {
        close_last();
    }
    make_current(undefined);
}

/** A panel that is open becomes the current one, and its text area is emptied. Any other one: nothing happens. No script uses this. @addr 2DFF:4305 */
export function snr_panel_select(pos: u8): void {
    if (pos < PANELS && is_open(pos)) {
        make_current(pos);
        snr_panel_reset_text();
    }
}

// ------------------------------------------------------------ portraits, pictures, menus, music
/** Puts a portrait into the current panel, if there is one. @addr 2DFF:43FA */
export function snr_panel_draw_portrait(face: u16): void {
    const { p, face_col, face_y } = g.snr_panel_cur;
    if (p !== NO_PANEL.p) {
        speakers.inPanel(who_has_face(face));
        kao_draw_named(face_col, face_y, face);
    }
}

/** Puts the portrait of this person into the current panel, if there is one. Only people in battles are shown in this way. @addr 2DFF:441B */
export function snr_draw_window_face(person: Person): void {
    const { p, face_col, face_y } = g.snr_panel_cur;
    if (p !== NO_PANEL.p) {
        speakers.inPanel(who_is(id_of_person(person)));
        gfx_draw_sailor_portrait(face_col, face_y, person);
    }
}

/** Draws an event picture of the hero's story, with its corner at pixel x, y. For that, its file takes the place of GRAPH.DAT. @addr 2DFF:43AA */
export function snr_cmd_event_picture(x: u16, y: u16, rec: u8): void {
    file_close(g.graph_dat_handle);
    file_hook_nop();
    g.graph_dat_handle = file_open_or_exit(G.str_event_dat);
    pic_draw_graph_record(x, y, rec);
    file_close(g.graph_dat_handle);
    file_hook_nop();
    file_open_graph_dat();
}

/** A menu with the first `count` lines of g.snr_menu_lines. The player must choose one; its number goes into the variable. @addr 2DFF:4361 */
export function snr_op_menu(variable: u8, count: u8): void {
    const item = ui_menu(60, 80, count, G.snr_menu_lines, 0);
    set_story_var(variable, item);
}

const PLAYED_ONCE = 0x15;

/** @addr 2DFF:4390 */
export function snr_play_music(track: u8): void {
    snd_play_music(track);
    if (track === PLAYED_ONCE) {
        snd_set_music_repeat(0);
    }
}
