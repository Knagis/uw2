// Option `wheel_position`: at sea the latitude and longitude under the wheel, as exactly as the worn instrument measures them (5, 2 or 1 degrees), written
// as Item > Use writes them. They stand in the black rows below the game's picture, where the original never draws: under the wheel the panel has only 10 rows left. A new
// reading comes only when the fleet is farther from the place of the last one than the instrument's step. Nothing of it is in the game's memory: no random numbers, nothing
// that the game reads (decomp repo, docs/port/conveniences.md "The position under the wheel").
import { g } from "../../gen/globals.ts";
import type { ItemId } from "../../gen/ids.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { mouse_hide, mouse_show } from "../../kl/input/mouse.ts";
import { int_abs } from "../../kl/math.ts";
import { font_embolden, font_get_ascii_glyph, GLYPH_H } from "../../kl/text/font.ts";
import { gfxTrace } from "../../machine/gfx_trace.ts";
import { ds } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { plainText, type TextArg, textShown } from "../../machine/text_trace.ts";
import { Op, screen } from "../../machine/vga.ts";
import { BELOW_WHEEL } from "../../shared/front_buffer.ts";
import { idiv16, imul16, irem16, s16, shl16, u16, urem16 } from "../../x86/int.ts";
import { hero_knows_instruments, worn_instrument } from "../core/instrument.ts";
import { with_message } from "../core/messages.ts";
import { OUR_TEXTS } from "../core/our_texts.ts";
import { item_ptr } from "../core/tables.ts";
import { opt } from "../options.ts";
import { WORLD_W } from "./position.ts";

const HALF_WORLD = 1080, TILES_PER_DEGREE = 6, EDGE_EAST_OF_GREENWICH = 0x7BD, EQUATOR_Y = 640; // as in item_use_instrument
/** Rows of the world map for 8 degrees of latitude. */
const ROWS_PER_8_DEGREES = 57;
const Message = { north: 126, south: 127, east: 128, west: 129 } as const; // "\n%d@N", "%d@E": @ is the font's sign for degrees; not a table size

/** What is cleared before a reading is written, in pixels of the whole picture; the widest one, "90@N 180@W", is 80 pixels. In small windows the page moves it up into the picture (shell/present.ts). */
const AREA = { x: BELOW_WHEEL.left, w: BELOW_WHEEL.width } as const;
const TOP = BELOW_WHEEL.top, MIDDLE_X = AREA.x + 48;
/** The light colour of the panels. */
const COLOR = 7;

interface Reading {
    /** Where the fleet was. */
    readonly x: u16;
    readonly y: u16;
    readonly item: ItemId;
    readonly latitude: TextArg & { readonly text: string };
    readonly longitude: TextArg & { readonly text: string };
}

/** The last reading, and whether it stands below the wheel. */
class WheelReading {
    #reading: Reading | undefined;
    #shown = false;

    public get reading(): Reading | undefined {
        return this.#reading;
    }
    public set reading(reading: Reading | undefined) {
        this.#reading = reading;
    }
    public get shown(): boolean {
        return this.#shown;
    }
    public set shown(shown: boolean) {
        this.#shown = shown;
    }

    public save(): { readonly reading?: Reading; readonly shown: boolean } {
        return { ...(this.#reading && { reading: this.#reading }), shown: this.#shown };
    }
    /** Undefined: a snapshot from before it existed. */
    public restore(state: { readonly reading?: Reading; readonly shown: boolean } | undefined): void {
        this.#reading = state?.reading;
        this.#shown = state?.shown ?? false;
    }
}

export const wheel_reading = new WheelReading();

/** A message with one %d, without the new line before it: "33@N". */
function filled(message: u16, value: s16): TextArg & { readonly text: string } {
    const text = with_message(message, (template) => plainText(template)).trim().replace("%d", String(value));
    return { text, source: { kind: "message", number: message } };
}

/** Where the fleet is, in whole steps of the instrument, as item_use_instrument works it out. */
function measure(item: ItemId): Reading {
    const step = item_ptr(item).stat; // in degrees
    const { x, y } = g.hero_fleet;
    const to_east = irem16(s16(x + EDGE_EAST_OF_GREENWICH), WORLD_W);
    const [side, tiles]: [u16, s16] = to_east > HALF_WORLD ? [Message.west, s16(WORLD_W - to_east)] : [Message.east, to_east];
    const to_north = s16(EQUATOR_Y - y);
    const longitude = s16(imul16(idiv16(tiles, u16(step * TILES_PER_DEGREE)), step));
    const latitude = s16(imul16(idiv16(s16(shl16(int_abs(to_north), 3)), u16(step * ROWS_PER_8_DEGREES)), step));
    return { x, y, item, latitude: filled(to_north < 0 ? Message.south : Message.north, latitude), longitude: filled(side, longitude) };
}

/** Is the fleet farther from the place of this reading than the instrument's step: 6 tiles a degree east or west, 57 rows for 8 degrees north or south? */
function has_moved({ x, y, item }: Reading): boolean {
    const step = item_ptr(item).stat;
    const east = urem16(u16(g.hero_fleet.x - x + WORLD_W), WORLD_W);
    const across = Math.min(east, WORLD_W - east);
    const down = int_abs(s16(g.hero_fleet.y - y)); // rows, at most 1080
    return across > u16(step * TILES_PER_DEGREE) || u16(shl16(down, 3)) > u16(step * ROWS_PER_8_DEGREES);
}

/** Black where a reading stands. The mouse pointer is hidden meanwhile, as the original does where it draws. */
function erase(): void {
    mouse_hide();
    gfxTrace?.({ kind: "fill", x: AREA.x, y: TOP, w: AREA.w, h: GLYPH_H, color: 0, planes: 15 });
    for (let row = TOP; row < TOP + GLYPH_H; row++) {
        for (let x = AREA.x; x < AREA.x + AREA.w; x++) {
            screen.put(x, row, 0);
        }
    }
    mouse_show();
}

/** Writes a reading in the middle under the wheel, in the game's bold font. */
function write({ latitude, longitude }: Reading): void {
    erase();
    mouse_hide();
    const text = OUR_TEXTS.wheel_position.replace("%s", latitude.text).replace("%s", longitude.text);
    const left = MIDDLE_X - 4 * text.length;
    textShown?.({ source: { kind: "ours", name: "wheel_position" }, args: [latitude, longitude], text, x: left, y: TOP });
    withBuffer(GLYPH_H, (rows) => {
        for (let i = 0; i < text.length; i++) {
            const code = u16(text.charCodeAt(i));
            const x = left + 8 * i;
            font_get_ascii_glyph(code, rows);
            font_embolden(rows);
            gfxTrace?.({ kind: "glyph", x, y: TOP, w: 8, h: GLYPH_H, code, color: COLOR, op: Op.copy, bold: true, shadow: false });
            for (let row = 0; row < GLYPH_H; row++) {
                const bits = ds.rd8(rows + row);
                for (let bit = 0; bit < 8; bit++) {
                    if (bits & (0x80 >> bit)) {
                        screen.put(x + bit, TOP + row, COLOR);
                    }
                }
            }
        }
    });
    mouse_show();
}

/** The reading goes away, if one is there; the next one is taken anew. When the hero leaves the sea, and when he takes the instrument off. */
export function wheel_position_hide(): void {
    if (wheel_reading.shown) {
        erase();
        wheel_reading.shown = false;
    }
    wheel_reading.reading = undefined;
}

/**
 * Option `wheel_position`: after each step at sea, and `again` after the panels were drawn or the hero has put on an instrument. A new reading if there is none yet, the instrument
 * is another one, or the fleet has moved farther than its step; written if it is new or `again`. Without the option, an instrument, Celestial Navigation or at sea, it goes away.
 */
export function sea_wheel_position(again = false): void {
    if (!opt.wheel_position && !wheel_reading.shown) {
        return;
    }
    const item = worn_instrument();
    if (item === undefined || !hero_knows_instruments() || g.cur_port !== ID_NONE) {
        wheel_position_hide();
        return;
    }
    const last = wheel_reading.reading;
    if (last === undefined || last.item !== item || has_moved(last)) {
        wheel_reading.reading = measure(item);
    } else if (!again && wheel_reading.shown) {
        return;
    }
    write(wheel_reading.reading!);
    wheel_reading.shown = true;
}
