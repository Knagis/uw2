// Option `map_scroll`: the arrows move the map of the town and that of a place in the chart. Not in the original, where any key closes them.
// With a mouse the pointer is shown meanwhile: near a side of the map it's the arrow with which the hero walks, and a click scrolls there.
import { g } from "../../gen/globals.ts";
import { kbd_get_game_key, Key } from "../../kl/input/kbd.ts";
import { mouse_any_button, mouse_hide, mouse_right_down, mouse_show } from "../../kl/input/mouse.ts";
import { timer_get, timer_set } from "../../kl/timer/timer.ts";
import { irem16, s16, type u16, type u8 } from "../../x86/int.ts";
import { opt } from "../options.ts";
import { forget_input, input_poll, pointer_position, ui_wait_key_no_caret } from "../ui/input.ts";
import { ARROW_POINTER, set_pointer, WALKING_POINTERS } from "../ui/menu.ts";
import { Digit } from "../ui/picker.ts";
import { map_arrow, map_key } from "../ui/shortcuts.ts";
import { next_notch, with_wheel } from "../ui/wheel.ts";

/** Where the upper left corner of the map on the screen is, counted in steps of MapSize. */
export interface MapPlace {
    readonly column: s16;
    readonly row: s16;
}

/** A whole map, counted in the steps that an arrow takes. `shown`: so many fit on the screen, both ways. `around`: the first column follows after the last one. */
export interface MapSize {
    readonly columns: s16;
    readonly rows: s16;
    readonly shown: s16;
    readonly around: boolean;
}

/** To the right and down. */
const STEPS: Readonly<Record<number, Step>> = {
    [Key.up]: [0, -1], [Digit.up]: [0, -1],
    [Key.down]: [0, 1], [Digit.down]: [0, 1],
    [Key.left]: [-1, 0], [Digit.left]: [-1, 0],
    [Key.right]: [1, 0], [Digit.right]: [1, 0],
};

type Step = readonly [right: s16, down: s16];

// ------------------------------------------------------------ the mouse
/** The map on the screen in pixels, and how wide the strip along each side is in which a click scrolls. */
const MAP = { left: 96, right: 480, top: 8, bottom: 392 } as const, STRIP = 96;
/** While the button is held, the map moves on after so many ticks of 1/60 s. */
const MOVES_ON_AFTER = 20;

/** The sides of the map, in the order of WALKING_POINTERS. */
const SIDES: readonly Step[] = [[0, -1], [1, 0], [0, 1], [-1, 0]];

/** The side of the map at which the pointer is, as a number of SIDES; undefined: in the middle, or beside the map. */
function side_under_pointer(): number | undefined {
    const [x, y] = pointer_position();
    const from_sides = [y - MAP.top, MAP.right - 1 - x, MAP.bottom - 1 - y, x - MAP.left];
    const nearest = Math.min(...from_sides);
    return nearest >= 0 && nearest < STRIP ? from_sides.indexOf(nearest) : undefined;
}

/** What the player wants: a step of the map, or a key with which he closes it; 0 for a click. */
type Wish = { readonly step: Step } | { readonly key: u8 };

/**
 * Waits for a key or a click while the pointer is shown. `can_go`: does the map move with this step? `button`: whether one is still held since the last step. Option `mouse_wheel`: a notch is a
 * step up or down.
 */
function key_or_click(can_go: (step: Step) => boolean, button: { is_held: boolean }): Wish {
    const before = g.mouse_picture;
    mouse_show();
    const wish = ((): Wish => {
        for (;;) {
            const side = side_under_pointer();
            const step = side === undefined ? undefined : SIDES[side]!;
            const picture: u16 = step && can_go(step) ? WALKING_POINTERS[side!]! : ARROW_POINTER;
            if (g.mouse_picture !== picture) {
                mouse_hide();
                set_pointer(picture);
                mouse_show();
            }
            switch (input_poll()) {
                case 1:
                    if ((!step && !button.is_held) || mouse_right_down()) {
                        while (mouse_any_button()) {
                            // else the hero would take a step
                        }
                        return { key: 0 };
                    }
                    if (step && can_go(step) && (!button.is_held || timer_get() === 0)) {
                        button.is_held = true;
                        timer_set(MOVES_ON_AFTER);
                        return { step };
                    }
                    button.is_held = true; // at the edge of the map, or it has just moved
                    break;
                case 2: {
                    button.is_held = false;
                    const key = kbd_get_game_key();
                    const to = STEPS[map_arrow(key)];
                    return to ? { step: to } : { key };
                }
                default: {
                    button.is_held = false;
                    const notch = opt.mouse_wheel ? next_notch() : 0;
                    if (notch !== 0) {
                        return { step: [0, s16(notch)] };
                    }
                }
            }
        }
    })();
    mouse_hide();
    set_pointer(before);
    return wish;
}

// ------------------------------------------------------------
/** Waits for the next key and takes it. undefined: a mouse button. Unlike ui_wait_key_no_caret it loses none. */
function next_key(): u8 | undefined {
    for (;;) {
        switch (input_poll()) {
            case 1:
                return undefined;
            case 2:
                return kbd_get_game_key();
        }
    }
}

/**
 * Where the map is after a step: it stays at the edges. One that begins in the last row is half outside, which happens when the fleet is in the far south; the first
 * step brings it back.
 */
function moved(place: MapPlace, [right, down]: Step, { columns, rows, shown, around }: MapSize): MapPlace {
    const within = (at: s16, all: s16): s16 => s16(Math.min(Math.max(at, 0), all - shown));
    const [column, row] = [s16(place.column + right), s16(place.row + down)];
    return { column: around ? irem16(s16(column + columns), columns) : within(column, columns), row: within(row, rows) };
}

/**
 * Waits until the player closes the map on the screen: with any key or click, as ui_wait_key_no_caret does. With option `map_scroll` an arrow moves the map by one
 * step, and `draw` draws it there, over what was there before; so does a click near a side of the map, and with option `mouse_wheel` the wheel. Returns the place that was shown last. Option
 * `more_shortcuts`: map_key.take() says whether it was M; W, A, S and D are arrows.
 */
export function wait_or_scroll(place: MapPlace, size: MapSize, draw: (place: MapPlace) => void): MapPlace {
    if (!opt.map_scroll && !opt.more_shortcuts) {
        ui_wait_key_no_caret();
        return place;
    }
    const wait = (): MapPlace => scroll(place, size, draw);
    return opt.map_scroll && opt.mouse_wheel && g.mouse_present ? with_wheel(wait) : wait();
}

/** The waiting of wait_or_scroll, when keys or the mouse can scroll. */
function scroll(place: MapPlace, size: MapSize, draw: (place: MapPlace) => void): MapPlace {
    forget_input();
    const button = { is_held: false };
    const is_other = (next: MapPlace): boolean => next.column !== place.column || next.row !== place.row;
    for (;;) {
        const key = opt.map_scroll && g.mouse_present ? undefined : next_key() ?? 0;
        const wish: Wish = key === undefined ? key_or_click((step) => is_other(moved(place, step, size)), button) : opt.map_scroll && STEPS[map_arrow(key)] ? { step: STEPS[map_arrow(key)]! } : { key };
        if ("key" in wish) {
            map_key.closes(wish.key);
            return place;
        }
        const next = moved(place, wish.step, size);
        if (is_other(next)) {
            place = next;
            draw(place);
        }
    }
}
