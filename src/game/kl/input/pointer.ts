// The mouse pointer. The game draws it itself, into the picture: 24 x 24 pixels in black and white, on top of everything, and it keeps what is behind it. Who wants to draw there
// hides it first (mouse_hide), so it is always drawn last. Its variables are in the library's code segment.
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { host } from "../../machine/host.ts";
import { ram } from "../../machine/mem.ts";
import { columnX, fromBits, gameRow, GAME_H, screen, SCREEN_W, vga } from "../../machine/vga.ts";
import { shr16, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";
import { C, CODE } from "../gfx/code_segment.ts";
import { vga_reset_gc } from "../gfx/registers.ts";

/** Rows of the pointer, and bytes in half of its picture. */
const HEIGHT = 24, HALF = HEIGHT * 3;
/** Bytes of a row on the screen, behind the pointer, and in the shifted picture. */
const PITCH = SCREEN_W >> 3, WIDTH = 4;
const PLANES = 4;
/** The last row where it can begin. */
const LAST_ROW = gameRow(GAME_H - 1);
/** The last column of 8 pixels with room for WIDTH of them. */
const LAST_COLUMN = PITCH - WIDTH;
/** pointer_at while it isn't on the screen. */
const NOWHERE = 0xFFFF;

const byte = (at: u16): u8 => ram.rd8(CODE, at);
const set_byte = (at: u16, value: u8): void => ram.wr8(CODE, at, value);
const word = (at: u16): u16 => ram.rd16(CODE, at);
const set_word = (at: u16, value: u16): void => ram.wr16(CODE, at, value);

/** Where a byte of video memory is in the picture. */
const place = (at: u16): { readonly x: number; readonly row: number } => ({ x: columnX(urem16(at, PITCH)), row: udiv16(at, PITCH) });

/** The pointer gets the picture at this far address: 72 bytes where it's white, then 72 where it's transparent. It changes on the screen when it is drawn the next time. @addr 0000:2EE9 */
export function mouse_set_cursor_shape(seg: u16, picture: u16): void {
    for (let i = 0; i < HALF; i++) {
        set_byte(u16(C.pointer_picture + i), ram.rd8(seg, u16(picture + HALF + i)));
    }
    for (let i = 0; i < HALF; i++) {
        set_byte(u16(C.pointer_picture + HALF + i), ram.rd8(seg, u16(picture + i)));
    }
}

/** From now on the driver calls mouse_event_handler when the mouse moves. Only once: after another reset of the driver it doesn't, and this doesn't notice. @addr 0000:2F1A */
export function mouse_install_handler(): void {
    if (byte(C.mouse_handler_on) !== 0) {
        return;
    }
    host.mouse(0x0C, 1, HANDLER);
    set_byte(C.mouse_handler_on, 1);
    mouse_attach();
}
/** Offset of mouse_event_handler. */
const HANDLER = 0x2FAC;

/** The driver no longer tells the game when the mouse moves; before the program ends. @addr 0000:2F3E */
export function mouse_remove_handler(): void {
    if (byte(C.mouse_handler_on) === 0) {
        return;
    }
    host.mouse(0x0C, 0, 0);
    set_byte(C.mouse_handler_on, 0);
    mouse_attach();
}

/** Makes host.mouseMoved agree with the game's memory. Also needed after memory was restored from a snapshot. */
export function mouse_attach(): void {
    host.mouseMoved = byte(C.mouse_handler_on) !== 0 ? mouse_event_handler : null;
}

/** Shows the pointer where the mouse is. @addr 0000:2F6A */
export function mouse_cursor_draw_at_pos(): void {
    set_byte(C.pointer_busy, 1);
    set_byte(C.pointer_on, 1);
    const { x, y } = host.mouse(0x03);
    set_word(C.pointer_x, u16(x));
    set_word(C.pointer_y, u16(y));
    mouse_cursor_draw();
    set_byte(C.pointer_busy, 0);
}

/** Removes the pointer until mouse_cursor_draw_at_pos. @addr 0000:2F90 */
export function mouse_cursor_remove(): void {
    set_byte(C.pointer_busy, 1);
    set_byte(C.pointer_on, 0);
    mouse_cursor_erase();
    set_byte(C.pointer_busy, 0);
}

/** Which bits of the colour number become 1 where the pointer is white. The game only uses 7. @addr 0000:2FA7 */
export function mouse_set_cursor_mode(planes: u8): void {
    set_byte(C.pointer_planes, planes);
}

/**
 * The mouse driver calls this when the mouse has moved: the pointer follows, if it is on the screen. The game may be drawing something else just then, so one of the card's registers is put
 * back as it was. The others aren't, which doesn't matter to the game. @addr 0000:2FAC
 */
export function mouse_event_handler(x: u16, y: u16): void {
    if (byte(C.pointer_busy) !== 0) {
        return;
    }
    set_byte(C.pointer_busy, 1);
    set_word(C.pointer_x, x);
    set_word(C.pointer_y, y);
    if (byte(C.pointer_on) !== 0) {
        const { chosen, op, byteIsColor, bitMask } = vga;
        mouse_cursor_draw(); // leaves them all plain
        vga.op = chosen === 3 ? op : vga.op;
        vga.byteIsColor = chosen === 5 && byteIsColor;
        vga.bitMask = chosen === 8 ? bitMask : vga.bitMask;
        vga.chosen = chosen;
    }
    set_byte(C.pointer_busy, 0);
}

/** What mouse_cursor_calc_addr finds out. */
interface PointerPlace {
    /** The first byte in video memory. */
    readonly at: u16;
    /** How far the picture is shifted to the right in it, 0..7. */
    readonly shift: u8;
    /** How many columns of 8 pixels of it are on the screen. */
    readonly columns: u8;
}

/** Where the pointer has to be drawn. The original returns it in the registers DI, CL and CH. @addr 0000:2FFB */
export function mouse_cursor_calc_addr(): PointerPlace {
    const x = word(C.pointer_x), y = Math.min(word(C.pointer_y), LAST_ROW);
    const shift = u8(x & 7), right = [0x269, 0x271, 0x279].filter((edge) => x >= edge).length;
    return { at: u16(y * PITCH + shr16(x, 3)), shift, columns: u8(3 - right + (shift > 0 ? 1 : 0)) };
}

/** Keeps what is on the screen where the pointer is going to be, unless something is kept already: 32 x 24 pixels, at the right edge those that end there. @addr 0000:3052 */
export function mouse_cursor_save_bg(): void {
    if (byte(C.pointer_behind_kept) !== 0) {
        return;
    }
    const at = u16(Math.min(word(C.pointer_y), LAST_ROW) * PITCH + Math.min(shr16(word(C.pointer_x), 3), LAST_COLUMN));
    set_word(C.pointer_behind_at, at);
    each_byte_behind(at, (memory, x, row, plane) => set_byte(memory, screen.readPlane(x, row, plane)));
    set_byte(C.pointer_behind_kept, 1);
}

/**
 * Puts back what was behind the pointer, if something is kept, with the registers that the last drawing function has left. In the game they are plain: whoever draws hides the pointer first,
 * so it was drawn last. If something else is drawn while it is on the screen, stripes stay here. @addr 0000:30EE
 */
export function mouse_cursor_restore_bg(): void {
    if (byte(C.pointer_behind_kept) === 0) {
        return;
    }
    const { planes } = vga, { x: left, row: top } = place(word(C.pointer_behind_at));
    gfxTrace?.({ kind: "cursor", x: left, y: top, w: columnX(WIDTH), h: HEIGHT, visible: false });
    each_byte_behind(word(C.pointer_behind_at), (memory, x, row, plane) => {
        vga.planes = u8(1 << plane);
        screen.writeByte(x, row, byte(memory), vga.latch); // nothing is read in between
    });
    vga.planes = planes;
    set_byte(C.pointer_behind_kept, 0);
}

/** For every byte of pointer_behind: its offset, and which pixels it is. */
function each_byte_behind(at: u16, what: (memory: u16, x: number, row: number, plane: number) => void): void {
    const { x, row } = place(at);
    let memory: u16 = C.pointer_behind;
    for (let line = 0; line < HEIGHT; line++) {
        for (let plane = 0; plane < PLANES; plane++) {
            for (let column = 0; column < WIDTH; column++) {
                what(memory, x + columnX(column), row + line, plane);
                memory++;
            }
        }
    }
}

/** Makes the picture that fits pointer_shift. What comes in at the left is transparent. With a shift of 0 the 4th byte of each row stays as it was, because nobody looks at it. @addr 0000:3155 */
export function mouse_cursor_preshift(): void {
    const shift = byte(C.pointer_shift), rows = HEIGHT * 2;
    for (let row = 0; row < rows; row++) {
        const from = u16(C.pointer_picture + row * 3), to = u16(C.pointer_shifted + row * WIDTH);
        const bytes = [0, 1, 2].map((i) => byte(u16(from + i)));
        if (shift === 0) {
            bytes.forEach((value, i) => set_byte(u16(to + i), value));
            continue;
        }
        const outside = row < HEIGHT ? 0xFF : 0; // what is transparent, and what is white
        [...bytes, outside].forEach((value, i) => {
            const left = i > 0 ? bytes[i - 1]! : outside;
            set_byte(u16(to + i), u8((left << 8 | value) >> shift));
        });
    }
}

/** Draws the pointer where the mouse is, and puts back what was behind it where it was before. Does nothing if it is there already. @addr 0000:31CD */
export function mouse_cursor_draw(): void {
    vga_reset_gc();
    const { at, shift, columns } = mouse_cursor_calc_addr();
    if (byte(C.pointer_drawn) !== 0) {
        if (at === word(C.pointer_at) && shift === byte(C.pointer_shift)) {
            return;
        }
        mouse_cursor_restore_bg();
    }
    mouse_cursor_save_bg();
    set_word(C.pointer_at, at);
    set_byte(C.pointer_shift, shift);
    set_byte(C.pointer_columns, columns);
    mouse_cursor_preshift();

    const { x, row } = place(at), white = byte(C.pointer_planes) & 15, { planes } = vga;
    vga.planes = 15;
    gfxTrace?.({ kind: "cursor", x, y: row, w: columnX(columns), h: HEIGHT, visible: true });
    const last_x = x + columnX(columns - 1), last_row = row + HEIGHT - 1, before = screen.read8(last_x, last_row);
    for (let line = 0; line < HEIGHT; line++) {
        for (let column = 0; column < columns; column++) {
            const from = u16(C.pointer_shifted + line * WIDTH + column);
            const transparent = byte(from), is_white = byte(u16(from + HEIGHT * WIDTH));
            for (let i = 0; i < 8; i++) {
                const bit = 0x80 >> i, at_x = x + columnX(column) + i;
                screen.put(at_x, row + line, (transparent & bit ? screen.get(at_x, row + line) : 0) | (is_white & bit ? white : 0));
            }
        }
    }
    vga.planes = planes;
    // plane 3 comes last, and is only read a second time if it is drawn white, too
    const transparent = ram.rd8(CODE, u16(C.pointer_shifted + (HEIGHT - 1) * WIDTH + columns - 1)), read = white & 8 ? before & fromBits(transparent, 15) : before;
    vga.latch = u32((screen.read8(last_x, last_row) & 0x77777777) | (read & 0x88888888));
    set_byte(C.pointer_drawn, 1);
}

/** Takes the pointer off the screen, if it's there. @addr 0000:32D8 */
export function mouse_cursor_erase(): void {
    if (byte(C.pointer_drawn) === 0) {
        return;
    }
    mouse_cursor_restore_bg();
    set_byte(C.pointer_drawn, 0);
    set_word(C.pointer_at, NOWHERE);
}
