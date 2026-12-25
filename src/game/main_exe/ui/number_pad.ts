// The number pad, with which the game asks for an amount. It is a calculator: 789*? 456/> 123-, 0=+ Enter. Multiplication and division go
// before addition and subtraction. The bar above the number shows how much of the maximum it is; a click there sets that share.
import { G, g } from "../../gen/globals.ts";
import { gfx_fill_rect_planes } from "../../kl/gfx/fill.ts";
import { gfx_xor_rect_outline } from "../../kl/gfx/line.ts";
import { gfx_put_mono_far } from "../../kl/gfx/mono.ts";
import { kbd_get_key_flush, Key } from "../../kl/input/kbd.ts";
import { mouse_any_button, mouse_hide, mouse_right_down, mouse_show } from "../../kl/input/mouse.ts";
import { uint_min } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { text_puts, text_set_pos } from "../../kl/text/console.ts";
import { text_printf } from "../../kl/text/printf.ts";
import { host } from "../../machine/host.ts";
import { idiv16, imul16, irem16, s16, s32, shl16, u16, u8 } from "../../x86/int.ts";
import { ldiv, lmul } from "../../x86/longmath.ts";
import { opt } from "../options.ts";
import { input_poll, input_wait_release, pointer_position } from "./input.ts";
import { contains, pixels_to_columns } from "./picker.ts";
import { set_hit_rect } from "./menu.ts";
import { pic_draw_graph_record } from "./pictures.ts";
import { space_key } from "./shortcuts.ts";
import { next_notch, with_wheel } from "./wheel.ts";
import { ui_save_background, ui_window_close } from "./window.ts";

const PICTURE = 1; // record in GRAPH.DAT
const [W_COLS, H] = [17, 152] as const;
const [X_MAX, Y_MAX] = [0x1F8, 0xF8] as const;

/** The buttons: 5 in a row, the last one twice as wide. */
const BUTTONS = 19;
const COLUMNS = 5;
const BUTTON_SIZE = 24;
/** The places in g.menu_hit_rects behind those of the buttons: where the mouse drags the pad, and the bar. */
const [HANDLE, BAR] = [19, 20] as const;
const BAR_W = 100;
const BAR_COLOR = 2;
const INVERT = 0x107; // gfx_put_mono_core: XOR with colour 7

const char = (c: string): u8 => u8(c.charCodeAt(0));
const [TIMES, PLUS, COMMA, MINUS, DOT, DIVIDE, ZERO, NINE, EQUALS] =
    [char("*"), char("+"), char(","), char("-"), char("."), char("/"), char("0"), char("9"), char("=")] as const;
const OPERATORS: readonly u8[] = [TIMES, DIVIDE, PLUS, MINUS];
/** What ui_numpad_get_key returns for a click on the bar. The key B does the same, but then there is nothing to follow. */
const BAR_CLICKED = char("B");
/** Option `number_pad_steps`: what ui_numpad_get_key returns for a notch of the mouse wheel up and down. No key gives them. */
const [WHEEL_UP, WHEEL_DOWN] = [0xF1, 0xF2] as const;

/** 8 digits. */
const [LARGEST, SMALLEST] = [99_999_999, -99_999_999] as const;

/** numpad_draw_display: the bar shows the number, not the mouse pointer. */
const BAR_FROM_NUMBER: s16 = -1;

/** Remembers where texts go and how they look, for ui_numpad_restore_console. @addr 0000:4F25 */
export function ui_numpad_save_console(): void {
    g.numpad_saved_x = g.text_x;
    g.numpad_saved_y = g.text_y;
    g.numpad_saved_mode = g.con_mode;
    g.numpad_saved_color = g.text_color;
    g.numpad_saved_bg = g.con_bg;
    g.numpad_saved_left = g.text_left;
    g.numpad_saved_right = g.text_right;
}

/** @addr 0000:4F52 */
export function ui_numpad_restore_console(): void {
    g.text_x = g.numpad_saved_x;
    g.text_y = g.numpad_saved_y;
    g.con_mode = u8(g.numpad_saved_mode);
    g.text_color = u8(g.numpad_saved_color);
    g.con_bg = u8(g.numpad_saved_bg);
    g.text_left = g.numpad_saved_left;
    g.text_right = g.numpad_saved_right;
}

/** Draws the number pad at g.numpad_x, g.numpad_y and says where its buttons are. What is below goes on the window stack. @addr 0000:4F7D */
export function numpad_draw(): void {
    const [x, y] = [g.numpad_x, g.numpad_y];
    ui_save_background(u16(pixels_to_columns(x)), u16(y), W_COLS, H);
    pic_draw_graph_record(u16(x), u16(y), PICTURE);
    text_puts(G.str_numpad_colors);
    mouse_show();
    for (let n: s16 = 0; n < BUTTONS; n++) {
        const left = s16(imul16(irem16(n, COLUMNS), BUTTON_SIZE) + x + 8);
        const top = s16(imul16(idiv16(n, COLUMNS) + 2, BUTTON_SIZE) + y);
        set_hit_rect(n, left, top, n === BUTTONS - 1 ? 2 * BUTTON_SIZE : BUTTON_SIZE, BUTTON_SIZE);
    }
    set_hit_rect(HANDLE, s16(x + 18), s16(y + 24), 24, 16);
    set_hit_rect(BAR, s16(x + 21), s16(y + 8), BAR_W, 8);
}

/** @unsaved the number that the pad shows; nobody can save a game meanwhile */
let shown: s32 = 0;

/**
 * @unsaved options `pad_bookkeeper_offer`, `pad_present_amount` and `pad_last_bet`: the number with which the pad begins, only while starting_with runs; nobody can save a game
 * meanwhile
 */
let start: s32 | undefined;

/**
 * Options `pad_bookkeeper_offer`, `pad_present_amount` and `pad_last_bet`: each number pad that `ask` shows begins with `number`, as if it had been typed, in place of an empty display: Enter takes
 * it, and the other keys change it, except that the first digit takes its place. The caller keeps it within the limits of the pad. Undefined: the pad begins empty, as in the original.
 */
export function starting_with<T>(number: s32 | undefined, ask: () => T): T {
    const before = start;
    start = number;
    try {
        return ask();
    } finally {
        start = before;
    }
}

/** Option `number_pad_drag`: an outline moves with the mouse, and when the button is released the pad is there, with its number. */
function drag_with_outline(from_x: s16, from_y: s16): void {
    const held: readonly [x: s16, y: s16] = [s16(from_x - g.numpad_x), s16(from_y - g.numpad_y)];
    let [x, y] = [g.numpad_x, g.numpad_y];
    const outline = (): void => {
        mouse_hide();
        gfx_xor_rect_outline(x, y, s16(x + 8 * W_COLS - 1), s16(y + H - 1), 7);
        mouse_show();
    };
    const is_moved = (): boolean => x !== g.numpad_x || y !== g.numpad_y;
    while (mouse_any_button()) {
        const [pointer_x, pointer_y] = pointer_position();
        const to_x = s16(Math.min(Math.max(s16(pointer_x - held[0]), 0), X_MAX) & ~7), to_y = s16(Math.min(Math.max(s16(pointer_y - held[1]), 0), Y_MAX));
        if (to_x !== x || to_y !== y) {
            if (is_moved()) {
                outline();
            }
            [x, y] = [to_x, to_y];
            if (is_moved()) {
                outline();
            }
        }
    }
    if (!is_moved()) {
        return;
    }
    outline();
    mouse_hide();
    ui_window_close();
    [g.numpad_x, g.numpad_y] = [x, y];
    numpad_draw();
    numpad_draw_display(shown, BAR_FROM_NUMBER);
}

/**
 * A mouse button is pressed. Returns the key of the button under the pointer, after it is released; BAR_CLICKED for the bar; else 0. The
 * upper left corner drags the pad around, without an outline, and afterwards the number isn't there until the next key. Option `number_pad_drag`.
 * @addr 0000:504E
 */
export function ui_numpad_mouse_click(): u8 {
    let [x, y] = pointer_position();
    for (let n = 0; n < BUTTONS; n++) {
        const r = g.menu_hit_rects(n);
        if (contains(r, x, y)) {
            const x_col = pixels_to_columns(r.left);
            const w_cols = u16(pixels_to_columns(r.right) - x_col);
            const invert = (): void => {
                gfx_put_mono_far(u16(x_col), u16(r.top), w_cols, BUTTON_SIZE, INVERT, mem_get_seg(g.frame_gfx), 0);
            };
            mouse_hide();
            invert();
            input_wait_release();
            invert();
            mouse_show();
            return g.numpad_keys(n);
        }
    }
    if (contains(g.menu_hit_rects(HANDLE), x, y) && opt.number_pad_drag) {
        drag_with_outline(x, y);
        return 0;
    }
    if (contains(g.menu_hit_rects(HANDLE), x, y)) {
        /** Where the pointer holds the pad. */
        const [held_x, held_y] = [s16(x - g.numpad_x), s16(y - g.numpad_y)];
        mouse_hide();
        ui_window_close();
        mouse_show();
        while (mouse_any_button()) {
            // until it is released
        }
        mouse_hide();
        [x, y] = pointer_position();
        x = s16(held_x < x ? x - held_x : x);
        y = s16(held_y < y ? y - held_y : y);
        g.numpad_x = s16(uint_min(u16(x), X_MAX) & ~7);
        g.numpad_y = s16(uint_min(u16(y), Y_MAX));
        numpad_draw();
    }
    return contains(g.menu_hit_rects(BAR), x, y) ? BAR_CLICKED : 0;
}

/**
 * Waits for a key or a click on the number pad; what was pressed before doesn't count. A dot counts as "=". Unlike in menus, waiting here
 * takes no random numbers. Option `more_shortcuts`: Space is Enter. Option `number_pad_steps`: also a notch of the mouse wheel, WHEEL_UP or WHEEL_DOWN.
 * @addr 0000:5204
 */
export function ui_numpad_get_key(): u8 {
    input_wait_release();
    for (;;) {
        switch (input_poll()) {
            case 1:
                return mouse_right_down() ? Key.esc : ui_numpad_mouse_click();
            case 2: {
                const key = space_key.translated(kbd_get_key_flush());
                return key === DOT ? EQUALS : key;
            }
        }
        const notch = next_notch(); // 0 without the option
        if (notch !== 0) {
            return notch < 0 ? WHEEL_UP : WHEEL_DOWN;
        }
    }
}

/** `a op b` for * + - and /. x / 0 = 0. Any other `op`, also 0 for "none yet", gives b. @addr 0000:5247 */
export function numpad_apply_op(a: s32, op: u8, b: s32): s32 {
    switch (op) {
        case TIMES:
            return lmul(a, b);
        case PLUS:
            return s32(a + b);
        case MINUS:
            return s32(a - b);
        case DIVIDE:
            return b === 0 ? 0 : ldiv(a, b);
        default:
            return b;
    }
}

/**
 * Writes the number and draws the bar: up to the pixel column `x`, or for BAR_FROM_NUMBER as much of it as the number is of the maximum. If
 * that is more than all, e.g. because the number times 100 doesn't fit into 32 bits, the bar is full.
 * @addr 0000:52B4
 */
export function numpad_draw_display(value: s32, x: s16): void {
    shown = value;
    const bar = g.menu_hit_rects(BAR);
    let end = value < 0 ? bar.left : x;
    if (end === BAR_FROM_NUMBER && g.numpad_max !== 0) {
        end = s16(ldiv(lmul(value, 100), g.numpad_max) + bar.left);
    }
    if (end < bar.left || end > bar.right) {
        end = bar.right;
    }
    mouse_hide();
    gfx_fill_rect_planes(bar.left, bar.top, bar.right, bar.bottom, 0);
    gfx_fill_rect_planes(bar.left, bar.top, end, bar.bottom, BAR_COLOR);
    text_set_pos(s16(pixels_to_columns(g.numpad_x) + 6), s16(g.numpad_y + 24));
    text_printf(G.fmt_numpad, value);
    mouse_show();
}

const within_limits = (number: s32): s32 => (number > LARGEST ? LARGEST : number < SMALLEST ? SMALLEST : number);

/** The number with one more digit. From 99,999,990 on it becomes the largest one. */
function append_digit(number: s32, digit: u8): s32 {
    const longer = lmul(number, 10);
    if (number >= 0) {
        return longer < 99_999_990 && longer >= number ? s32(longer + digit) : LARGEST;
    }
    return longer > -99_999_990 && longer <= number ? s32(longer - digit) : SMALLEST;
}

// ------------------------------------------------------------ option `number_pad_steps`
/** Timer interrupts, a second: so long a key must be held, or the wheel turned on, until it changes the number by the next larger step: 10, 100, ... */
const NEXT_STEP = 291;
/** Notches of the wheel that come at most so many timer interrupts apart, a quarter of a second, are one turn. */
const TURN_GAP = 73;
/** At least so many of the largest steps from 0 to the maximum, so that the number doesn't run away. */
const STEPS_TO_MAX = 10;
/** While a key is held the number changes at most ten times a second, or nobody could stop in time: so many timer interrupts apart. */
const APART = 29;

/** Left and Right change the number by 1, and the longer they are held, the faster. So does the mouse wheel, the longer it is turned on without a pause. */
class Steps {
    #since = 0;
    /** When the number changed the last time. */
    #changed = 0;
    /** When the last notch of the wheel came. */
    #notched = -TURN_GAP - 1;

    /** The number after this key: the next one below or above that is a multiple of the step, from 0 to `max`. */
    public after(key: u8, number: s32, max: s32): s32 {
        if (!host.arrowIsHeld) {
            this.#since = host.irq0;
        }
        if (host.arrowIsHeld && host.irq0 - this.#changed < APART) {
            return number;
        }
        this.#changed = host.irq0;
        return this.#step(key === Key.right, number, max);
    }

    /** The same for a notch of the wheel: WHEEL_UP is more. Every notch counts. */
    public turned(key: u8, number: s32, max: s32): s32 {
        if (host.irq0 - this.#notched > TURN_GAP) {
            this.#since = host.irq0;
        }
        this.#notched = host.irq0;
        return this.#step(key === WHEEL_UP, number, max);
    }

    #step(more: boolean, number: s32, max: s32): s32 {
        let step: s32 = 1;
        for (let held = host.irq0 - this.#since; held >= NEXT_STEP && step <= ldiv(max, 10 * STEPS_TO_MAX); held -= NEXT_STEP) {
            step = lmul(step, 10);
        }
        const steps = more ? ldiv(number, step) + 1 : ldiv(s32(number + step - 1), step) - 1;
        return Math.min(Math.max(lmul(s32(steps), step), 0), max, LARGEST) as s32;
    }
}

/** The player holds the mouse button on the bar: follows the pointer, in the original only while that is on the bar. Returns that share of `max`, or `entry` if he didn't move. */
function follow_bar(max: s32, entry: s32): s32 {
    let [last_x, last_y]: [s16, s16] = [-1, -1];
    while (mouse_any_button()) {
        const [at_x, y] = pointer_position();
        const bar = g.menu_hit_rects(BAR);
        const x = opt.number_pad_drag ? s16(Math.min(Math.max(at_x, bar.left), bar.right)) : at_x; // else a quick hand leaves the bar before its end
        if ((x !== last_x || y !== last_y) && bar.left <= x && x <= bar.right) {
            [last_x, last_y] = [x, y];
            entry = ldiv(lmul(s16(x - g.numpad_x - 21), max), 100);
            numpad_draw_display(entry, x);
        }
    }
    return entry;
}

/**
 * The calculator: takes keys until Enter, or Esc if g.numpad_cancellable allows it, and returns the number. ? (also Up and Page Up) takes the
 * maximum, > (Down, Page Down) clears everything, a comma changes the sign. An operator right after another one replaces it.
 *
 * The result is what was calculated up to the last = + or -, or if that is 0, the number typed last. So Enter doesn't finish a calculation:
 * 5 + 3 Enter gives 5, and 5 * 3 Enter gives 3. Option `number_pad_enter`, with which Backspace takes the last digit away as well, and Del clears everything. Option `number_pad_steps`: Left and Right change the number, and so does the
 * mouse wheel. Options `pad_bookkeeper_offer`, `pad_present_amount` and `pad_last_bet`: it may begin with a number (starting_with).
 * @addr 0000:5379
 */
export function numpad_handle_key(max: s32): s32 {
    let entry: s32 = start === undefined ? 0 : Math.min(start, max) as s32; // what is being typed
    let replaced = start === undefined; // or else the first digit takes the place of the number to begin with
    let product: s32 = 0; // left side of times_op
    let sum: s32 = 0; // left side of plus_op
    let times_op: u8 = 0; // * or /, or 0
    let plus_op: u8 = 0; // + or -, or 0, or = when the calculation is done
    let after_operator = false;
    const steps = new Steps();

    g.numpad_max = max;
    numpad_draw_display(entry, BAR_FROM_NUMBER);
    g.numpad_cancelled = 0;
    let key: u8;
    do {
        key = ui_numpad_get_key();
        if (!replaced && key !== 0) { // 0: the pad was moved, or a click on nothing
            replaced = true;
            entry = key >= ZERO && key <= NINE ? 0 : entry;
        }
        if (key === Key.esc) {
            if (g.numpad_cancellable === 0) {
                continue;
            }
            g.numpad_cancelled = 1;
            break;
        }
        if (key === Key.enter && opt.number_pad_enter && plus_op !== EQUALS) {
            const rest = after_operator ? product : numpad_apply_op(product, times_op, entry);
            return within_limits(after_operator && times_op === 0 ? sum : numpad_apply_op(sum, plus_op, rest));
        }
        if (key === Key.backspace && opt.number_pad_enter) {
            if (after_operator) {
                continue; // what is shown is the sum or the product so far
            }
            if (plus_op === EQUALS) { // the result becomes the number that is being typed
                sum = 0;
                plus_op = 0;
            }
            entry = ldiv(entry, 10);
            numpad_draw_display(entry, BAR_FROM_NUMBER);
            continue;
        }
        const wheel = key === WHEEL_UP || key === WHEEL_DOWN;
        if (((key === Key.left || key === Key.right) && opt.number_pad_steps) || wheel) {
            if (plus_op === EQUALS) {
                sum = 0;
                plus_op = 0;
            }
            after_operator = false;
            entry = wheel ? steps.turned(key, entry, max) : steps.after(key, entry, max);
            numpad_draw_display(entry, BAR_FROM_NUMBER);
            continue;
        }
        after_operator &&= OPERATORS.includes(key);

        if (key === BAR_CLICKED) {
            entry = follow_bar(max, entry);
        }
        if (key === Key.down || key === Key.page_down || (key === Key.del && opt.number_pad_enter)) {
            entry = product = sum = 0;
            times_op = plus_op = 0;
            key = ZERO;
        }
        if (key === Key.up || key === Key.page_up) {
            entry = max;
            numpad_draw_display(entry, BAR_FROM_NUMBER);
        }
        if (key === COMMA && plus_op === 0 && times_op === 0) {
            entry = s32(-entry);
            numpad_draw_display(entry, BAR_FROM_NUMBER);
        }
        if (key >= ZERO && key <= NINE) {
            if (plus_op === EQUALS) {
                entry = sum = 0;
                plus_op = 0;
            }
            entry = append_digit(entry, u8(key - ZERO));
            numpad_draw_display(entry, BAR_FROM_NUMBER);
        }
        if (key === PLUS || key === MINUS || key === EQUALS) {
            if (after_operator) {
                plus_op = key;
                if (times_op !== 0) {
                    sum = product; // and what stood before it is forgotten: 2 + 3 * + gives 3
                    times_op = 0;
                }
            } else {
                sum = within_limits(numpad_apply_op(sum, plus_op, numpad_apply_op(product, times_op, entry)));
                entry = product = 0;
                plus_op = key;
                times_op = 0;
                numpad_draw_display(sum, BAR_FROM_NUMBER);
                if (key === EQUALS) {
                    entry = sum;
                } else {
                    after_operator = true;
                }
            }
        }
        if (key === TIMES || key === DIVIDE) {
            if (after_operator) {
                if (plus_op !== 0) {
                    product = sum;
                    plus_op = 0;
                }
            } else {
                product = numpad_apply_op(product, times_op, entry);
                numpad_draw_display(product, BAR_FROM_NUMBER);
                entry = 0;
                after_operator = true;
            }
            times_op = key;
        }
    } while (key !== Key.enter);
    return sum !== 0 ? sum : entry;
}

/**
 * Asks for a number from `min` to `max` with the number pad; other numbers are not accepted, it just starts again. A negative number counts as
 * 0 then. Esc does nothing, unless g.numpad_cancellable was set to 1 before; g.numpad_cancelled says whether it was used. In a building,
 * ask_number does all of that.
 * @addr 0000:5742
 */
export function ui_number_pad(min: s32, max: s32): s32 {
    ui_numpad_save_console();
    g.text_left = 0;
    g.text_right = 78;
    numpad_draw();
    const ask = (): s32 => {
        let number: s32;
        do {
            number = numpad_handle_key(max);
        } while (!(g.numpad_cancellable !== 0 && g.numpad_cancelled !== 0) && (number < min || number > max));
        return number;
    };
    const number = opt.number_pad_steps && g.mouse_present ? with_wheel(ask) : ask();
    mouse_hide();
    ui_window_close();
    ui_numpad_restore_console();
    g.numpad_cancellable = 0;
    return number < 0 ? 0 : number;
}

/** Asks for a number from `min` to `max` with the number pad. Undefined: the player pressed Esc. */
export function ask_number(min: s32, max: s32): s32 | undefined {
    g.numpad_cancellable = 1;
    const number = ui_number_pad(min, max);
    return g.numpad_cancelled !== 0 ? undefined : number;
}
