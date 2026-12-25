// Windows in which somebody speaks (port.md, core.md section 4). A person has his portrait on the left: in the upper or in the lower talk
// window, a king in the panel at the bottom of the palace. Whoever serves the hero in a building speaks in a window at the top, without one.
import { G, g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { MATES_MOST, PERSONS } from "../../gen/limits.ts";
import { gfx_fill_rect } from "../../kl/gfx/fill.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { rand_n } from "../../kl/math.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { type Speaker, speakers } from "../../machine/speakers.ts";
import { textOrigin } from "../../machine/text_trace.ts";
import { s16, u16, type u8 } from "../../x86/int.ts";
import { text_vprint_message1, text_vprint_message2 } from "../core/messages.ts";
import { type OurText, text_print_ours } from "../core/our_texts.ts";
import { person_ptr } from "../core/tables.ts";
import { ui_wait_key_caret } from "./caret.ts";
import { face_set, gfx_draw_sailor_portrait, kao_build_portrait, kao_draw_named, kao_draw_random } from "./portraits.ts";
import { ui_draw_frame, ui_save_background, ui_window_open } from "./window.ts";

const W_COLS = 39;
const H = 144;
const WHITE = 7;

/** A place for a talk window: its corner, in columns and rows. */
interface Place {
    readonly x_col: u8;
    readonly y: u8;
}
const UPPER: Place = { x_col: 13, y: 16 };
const LOWER: Place = { x_col: 20, y: 192 };

/** Where the portrait goes in a talk window. */
const portrait_place = ({ x_col, y }: Place): [x_col: u16, y: u16] => [u16(x_col + 2), u16(y + 16)];

/** Opens the window; there are two places for it on the screen. The text goes to the right of the portrait. @addr 0000:7ACD */
export function ui_talk_window(x_col: u8, y: u8): void {
    ui_save_background(x_col, y, W_COLS, H);
    ui_draw_frame(x_col, y, W_COLS, H, 0);
    g.text_right = u16(x_col + W_COLS - 3);
    g.text_left = u16(x_col + 11); // the portrait takes columns 2 to 9
    text_set_pos(x_col + 11, y + 16);
}

/** Opens a talk window for someone, and says so to those who listen. */
function talk_window_of(speaker: Speaker, { x_col, y }: Place): void {
    ui_talk_window(x_col, y);
    speakers.opened(speaker);
}

/** Someone without a name and with a face of random parts. */
function talk_with_anyone(place: Place): void {
    talk_window_of({ who: "stranger" }, place);
    const parts = u16(rand_n(0x3FFF) | 0xC000);
    const [x_col, y] = portrait_place(place);
    kao_draw_random(x_col, y, parts);
}

/** Someone with a random face speaks, in the upper window. @addr 0000:7B16 */
export function kao_draw_nameless(): void {
    talk_with_anyone(UPPER);
}

/** Someone with a random face speaks, in the lower window. @addr 0000:7B36 */
export function ui_talk_random_face(): void {
    talk_with_anyone(LOWER);
}

/**
 * Someone without a name speaks, in the lower window, always with the same face. `set`: the nation whose faces are used; for `parts` see
 * kao_build_portrait.
 * @addr 0000:7B56
 */
export function ui_lower_face_window(set: u16, parts: u16): void {
    talk_window_of({ who: "stranger" }, LOWER);
    const [x_col, y] = portrait_place(LOWER);
    kao_build_portrait(face_set(set), x_col, parts, y);
}

/** For those who listen: what this person is to the hero. */
export function who_is(person: PersonId): Speaker {
    if (person === g.hero_id) {
        return { who: "hero", person };
    }
    for (let i = 0; i < MATES_MOST; i++) {
        if (g.mate_roster(i) === person) {
            return { who: "mate", person };
        }
    }
    return { who: "person", person };
}

/** The same for a portrait in a story. Nobody in the table of persons shares his own with another one. */
export function who_has_face(face: u16): Speaker {
    for (let person: PersonId = 0; person < PERSONS.count; person++) {
        if (person_ptr(person).portrait === face) {
            return who_is(person);
        }
    }
    return { who: "named", face, name: undefined };
}

function person_speaks(person: PersonId, place: Place): void {
    talk_window_of(who_is(person), place);
    const [x_col, y] = portrait_place(place);
    gfx_draw_sailor_portrait(x_col, y, person_ptr(person));
}

/**
 * This person speaks, in the upper window; with ID_NONE somebody with a random face. The caller writes the text.
 * @addr 0000:7BF9
 */
export function ui_protagonist_window_open(person: PersonId): void {
    if (person < PERSONS.count) {
        person_speaks(person, UPPER);
    } else {
        kao_draw_nameless();
    }
}

/**
 * This person speaks, in the lower window; with ID_NONE somebody with a random face. The caller writes the text, waits for a key and closes
 * the window: `ui_person_say(mate); text_print_message(838, ...); ui_wait_key_caret(); ui_window_close();`
 * @addr 0000:7C27
 */
export function ui_person_say(person: PersonId): void {
    if (person < PERSONS.count) {
        person_speaks(person, LOWER);
    } else {
        ui_talk_random_face();
    }
}

/**
 * Opens the lower window for someone with a name who isn't in the table of persons: a barmaid, a collector, ... `face`: number of the
 * portrait. The name is written at the top; ui_talk_message writes below it.
 * @addr 0000:7BCD
 */
export function ui_named_panel_open(face: u16, name: u16): void {
    talk_window_of({ who: "named", face, name: textOrigin(name).source }, LOWER);
    const [x_col, y] = portrait_place(LOWER);
    kao_draw_named(x_col, y, face);
    text_printf(G.fmt_speaker_name, name);
}

/**
 * Draws the panel of a king at the bottom of the screen, with his portrait and his name. What was there isn't saved. ui_ruler_say writes into
 * it.
 * @addr 0000:7B81
 */
export function ui_ruler_panel_open(face: u16, name: u16): void {
    speakers.ruler = { who: "ruler", face, name: textOrigin(name).source };
    gfxContext.during({ speaker: speakers.ruler }, () => {
        ui_draw_frame(12, 288, 47, 104, 0);
        kao_draw_named(14, 300, face);
        g.text_right = 56;
        g.text_left = 23;
        text_set_pos(23, 296);
        text_printf(G.fmt_ruler_name, name);
    });
}

/** The white area for a text, in columns and rows. */
interface TextArea {
    readonly x_col: u8;
    readonly y: s16;
    readonly w_cols: u8;
    readonly h: u8;
}
/** The text leaves the last two columns free. */
const last_column = ({ x_col, w_cols }: TextArea): u16 => u16(x_col + w_cols - 2);

/** Empties the area. The next text begins in its corner, black on white (`colors`), or a column further right with `indent`. */
function clear_area(area: TextArea, colors: u16, indent: u8 = 0): void {
    g.text_right = last_column(area);
    g.text_left = u16(area.x_col + indent);
    text_set_pos(area.x_col + indent, area.y);
    text_puts(colors);
    gfx_fill_rect(area.x_col, u16(area.y), area.w_cols, area.h, WHITE);
}

/** Empties the upper talk window, for the next thing that the same person says. @addr 0000:7C55 */
export function ui_clear_talk_top(): void {
    clear_area({ x_col: UPPER.x_col + 11, y: UPPER.y + 16, w_cols: 27, h: 112 }, G.str_talk_top_colors);
}

/** Empties the lower talk window, for the next thing that the same person says. @addr 0000:7C8F */
export function ui_clear_window_text(): void {
    clear_area({ x_col: LOWER.x_col + 11, y: LOWER.y + 16, w_cols: 27, h: 112 }, G.str_talk_colors);
}

/** From this number on a message is in MESSAGE2.DAT. Unlike in text_print_message 1000 itself isn't, but nobody asks for it. */
const MESSAGE2_AFTER = 1000; // not a table size

/** Writes a message into the `h` rows from `y` on. Only a text in pages (in stories) looks at that. */
function print_message(y: u16, h: u16, id: u16, args: readonly number[]): void {
    in_rows(y, h, () => (id <= MESSAGE2_AFTER ? text_vprint_message1(id, args) : text_vprint_message2(u16(id - MESSAGE2_AFTER), args)));
}

/** What `print` writes goes into the `h` rows from `y` on. */
function in_rows(y: u16, h: u16, print: () => void): void {
    const before = [g.text_top, g.text_bottom] as const;
    [g.text_top, g.text_bottom] = [y, u16(y + h)];
    print();
    [g.text_top, g.text_bottom] = before;
}

/** print_message with one of our texts (core/our_texts.ts). */
const print_ours = (name: OurText, args: readonly number[]) => (y: u16, h: u16): void => in_rows(y, h, () => text_print_ours(name, ...args));

/** The king says something, in place of what he said before. See text_print_message for `args`. @addr 0000:7CC9 */
export function ui_ruler_say(id: u16, ...args: number[]): void {
    const area: TextArea = { x_col: 22, y: 320, w_cols: 36, h: 64 };
    mouse_hide();
    gfxContext.during({ speaker: speakers.ruler }, () => {
        clear_area(area, G.str_ruler_colors, 1);
        print_message(u16(area.y), area.h, id, args);
    });
    mouse_show();
}

/**
 * The person of ui_named_panel_open says something, in place of what she said before; the name stays. See text_print_message for `args`.
 * @addr 0000:7D57
 */
export function ui_talk_message(id: u16, ...args: number[]): void {
    talk_message((y, h) => print_message(y, h, id, args));
}

/** ui_talk_message with one of our texts (core/our_texts.ts). */
export function ui_talk_ours(name: OurText, ...args: number[]): void {
    talk_message(print_ours(name, args));
}

function talk_message(print: (y: u16, h: u16) => void): void {
    const area: TextArea = { x_col: LOWER.x_col + 11, y: LOWER.y + 40, w_cols: 27, h: 88 };
    mouse_hide();
    clear_area(area, G.str_talk_message_colors);
    print(u16(area.y), area.h);
    mouse_show();
}

/**
 * Whoever serves the hero in this building says something, in the window at the top right, which is drawn again each time and stays.
 * See text_print_message for `args`.
 * @addr 0000:8D95
 */
export function dialog_vendor_say(id: u16, ...args: number[]): void {
    vendor_say((y, h) => print_message(y, h, id, args));
}

/** dialog_vendor_say with one of our texts (core/our_texts.ts). */
export function dialog_vendor_say_ours(name: OurText, ...args: number[]): void {
    vendor_say(print_ours(name, args));
}

/** Right after dialog_vendor_say: the vendor goes on in the same window, in a new paragraph, with one of our texts. */
export function dialog_vendor_adds_ours(name: OurText, ...args: number[]): void {
    dialog_vendor_adds(() => text_print_ours(name, ...args));
}

/** The same with whatever `print` writes. */
export function dialog_vendor_adds(print: () => void): void {
    mouse_hide();
    gfxContext.during({ speaker: { who: "vendor" } }, () => {
        text_set_pos(s16(g.text_left), s16(g.text_y + 24));
        print();
    });
    mouse_show();
}

function vendor_say(print: (y: u16, h: u16) => void): void {
    const [x_col, y, w_cols, h] = [30, 8, 30, 128] as const;
    mouse_hide();
    gfxContext.during({ speaker: { who: "vendor" } }, () => {
        ui_draw_frame(x_col, y, w_cols, h, 0);
        g.text_right = u16(x_col + w_cols - 4);
        g.text_left = u16(x_col + 2);
        text_set_pos(x_col + 2, y + 8);
        text_puts(G.str_vendor_colors);
        print(y + 8, h - 8);
    });
    mouse_show();
}

/** dialog_vendor_say, until the player has read it. */
export function vendor_says(id: u16, ...args: number[]): void {
    dialog_vendor_say(id, ...args);
    ui_wait_key_caret();
}

/** vendor_says with one of our texts (core/our_texts.ts). */
export function vendor_says_ours(name: OurText, ...args: number[]): void {
    dialog_vendor_say_ours(name, ...args);
    ui_wait_key_caret();
}

/** vendor_says_ours, and right behind it in the same window `more`, another of our texts. */
export function vendor_says_ours_and(more: OurText | undefined, name: OurText, ...args: number[]): void {
    vendor_say((y, h) => in_rows(y, h, () => {
        text_print_ours(name, ...args);
        if (more) {
            text_print_ours(more);
        }
    }));
    ui_wait_key_caret();
}

/** An empty window for a short message, e.g. what an item does. @addr 1E5F:B77F */
export function ui_small_msg_window(): void {
    ui_window_open(18, 48, 28, 96, 0);
}
