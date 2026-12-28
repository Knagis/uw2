// Options > Settings: animations, music, and three numbers (info_options.md section 4). The player clicks on the words, or on < and > beside a bar.
import { G, g } from "../../gen/globals.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { mouse_set_speed } from "../../kl/input/mouse.ts";
import { uint_min } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { snd_sfx_silence } from "../../kl/snd/effects.ts";
import { snd_music_fade_out, snd_music_is_playing, snd_play_music } from "../../kl/snd/music.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { itemLabels } from "../../machine/menu_trace.ts";
import { plainText } from "../../machine/text_trace.ts";
import { idiv16, s16, u16, u8 } from "../../x86/int.ts";
import { storm_howls, Weather, weather_now } from "../sea/sea_state.ts";
import { gfx_draw_short_bar_frame, gfx_fill_short_bar } from "./bars.ts";
import { set_forgotten_window, set_hit_rect } from "./menu.ts";
import { type Bar, CANCELLED, Grid, ui_grid_picker, with_bars } from "./picker.ts";
import { ui_open_window, ui_window_close } from "./window.ts";

const ANIMATED = 1, MUSIC_ON = 4; // g.options
const NO_MUSIC = 0xFF; // g.music_track

/** The rows of the screen: two with a word, three with a bar. Each has two items for the cursor, also where both are the same word. */
const WORDS = 2, BARS = 3;
const ROW_H = 32;
const row_y = (row: number): s16 => s16(ROW_H * row + 48);
const WINDOW = { x_col: 24, y: 32, w_cols: 32, h: 192 } as const;
/** Columns of the pieces of a bar. */
const LESS_X = 39, BAR_X = 41, MORE_X = 50;
const LESS_PICTURE = 0x390, MORE_PICTURE = 0x410; // in g_frame_gfx

/** The most that the numbers can be: Mouse Delay, Scroll Range, Sail Delay. */
const MOUSE_DELAY_MOST = 4, OTHERS_MOST = 10;

/** Draws < and > with empty bars between them, and says where all items are for the cursor. @addr 1E5F:2DDE */
export function cmd_options_draw_buttons(): void {
    const item_h = 16;
    for (let bar = 0; bar < BARS; bar++) {
        const y = row_y(WORDS + bar);
        gfx_put_planar_far(LESS_X, u16(y), 2, item_h, 0, LESS_PICTURE, mem_get_seg(g.frame_gfx));
        gfx_put_planar_far(MORE_X, u16(y), 2, item_h, 0, MORE_PICTURE, mem_get_seg(g.frame_gfx));
        gfx_draw_short_bar_frame(BAR_X, s16(y + 4));
    }
    for (let row = 0; row < WORDS + BARS; row++) {
        for (let side = 0; side < 2; side++) {
            if (row < WORDS) {
                set_hit_rect(2 * row + side, 336, row_y(row), 48, item_h);
            } else {
                set_hit_rect(2 * row + side, s16(8 * (side === 0 ? LESS_X : MORE_X)), row_y(row), 16, item_h);
            }
        }
    }
    g.menu_count = 2 * (WORDS + BARS);
}

/** Writes ON or OFF and fills the bars. @addr 1E5F:2EE6 */
export function cmd_options_draw_values(): void {
    for (let row = 0; row < WORDS; row++) {
        text_set_pos(42, row_y(row));
        text_puts(g.options & (row === 0 ? ANIMATED : MUSIC_ON) ? G.str_on : G.str_off);
    }
    const percents = [
        idiv16(100 * g.mouse_sensitivity, MOUSE_DELAY_MOST), idiv16(100 * g.scroll_range, OTHERS_MOST), s16(10 * g.sea_speed),
    ];
    percents.forEach((percent, bar) => gfx_fill_short_bar(BAR_X, s16(row_y(WORDS + bar) + 4), percent));
}

/** Switches animations (items 0 and 1) or the music (2 and 3) on or off. Without music there is no sound of a storm either. @addr 1E5F:2F69 */
export function ui_options_screen(item: u8): void {
    switch (item >> 1) {
        case 0:
            g.options ^= ANIMATED;
            break;
        case 1:
            if (g.music_track === NO_MUSIC || g.fmdrv_present === 0) {
                break;
            }
            g.options ^= MUSIC_ON;
            if (g.options & MUSIC_ON) {
                if (weather_now() === Weather.storm) {
                    storm_howls();
                }
                snd_play_music(g.music_track);
            } else {
                snd_sfx_silence();
                snd_music_fade_out(5);
                while (snd_music_is_playing()) {
                    // the device lets time pass inside the call
                }
            }
            break;
    }
}

/** One step less (even items) or more (odd ones): 0 and 1 Mouse Delay, 2 and 3 Scroll Range, 4 and 5 Sail Delay. @addr 1E5F:2FD6 */
export function cmd_options_adjust_value(item: s16): void {
    const most = item < 2 ? MOUSE_DELAY_MOST : OTHERS_MOST;
    const changed = (value: u8): u8 => u8(item & 1 ? value + uint_min(u16(most - value), 1) : value - uint_min(value, 1));
    if (item < 2) {
        g.mouse_sensitivity = changed(g.mouse_sensitivity);
    } else if (item < 4) {
        g.scroll_range = changed(g.scroll_range);
    } else {
        g.sea_speed = changed(g.sea_speed);
    }
    const steps = u16(2 * (g.mouse_sensitivity + 2));
    mouse_set_speed(steps, steps);
}

/** What a screen reader says for each item. */
function item_names(labels: readonly u16[]): string[] {
    const on_off = (on: number): string => (on ? "on" : "off");
    const values = [
        on_off(g.options & ANIMATED), on_off(g.options & MUSIC_ON), `${g.mouse_sensitivity} of ${MOUSE_DELAY_MOST}`,
        `${g.scroll_range} of ${OTHERS_MOST}`, `${g.sea_speed} of ${OTHERS_MOST}`,
    ];
    return labels.flatMap((label, row) => {
        const name = `${plainText(label)}: ${values[row]!}`;
        return row < WORDS ? [name, name] : [`${name}, less`, `${name}, more`];
    });
}

/** Option `click_on_bars`: the three bars, with their numbers. */
const settings_bars = (): Bar[] => [() => g.mouse_sensitivity, () => g.scroll_range, () => g.sea_speed].map((value, bar) => ({
    x_col: BAR_X, y: s16(row_y(WORDS + bar) + 4), less: u8(2 * (WORDS + bar)), value, most: bar === 0 ? MOUSE_DELAY_MOST : OTHERS_MOST,
}));

/** Shows the settings and changes them, until Esc. Option `click_on_bars`: a click on a bar presses less or more until it is there. @addr 1E5F:3073 */
export function options_settings_screen(): void {
    const labels = [G.str_graphics_delay, G.str_bgm, G.str_mouse_delay, G.str_scroll_range, G.str_sail_delay];
    ui_open_window(WINDOW.x_col, WINDOW.y, WINDOW.w_cols, WINDOW.h, 1);
    labels.forEach((label, row) => {
        text_set_pos(26, row_y(row));
        text_printf(G.fmt_setting, label);
    });
    cmd_options_draw_buttons();
    set_forgotten_window(g.menu_count, 8 * WINDOW.x_col, WINDOW.y, 8 * WINDOW.w_cols, WINDOW.h);
    with_bars(settings_bars, () => {
        for (;;) {
            cmd_options_draw_values();
            const item = itemLabels.during({ names: item_names(labels) }, () => ui_grid_picker(u8(g.menu_count), 2, Grid.cancellable | Grid.keep_cursor));
            if (item === CANCELLED) {
                break;
            }
            if (item < 2 * WORDS) {
                ui_options_screen(item);
            } else {
                cmd_options_adjust_value(s16(item - 2 * WORDS));
            }
        }
    });
    ui_window_close();
}
