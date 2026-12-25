// The fight in a duel (battle.md section 10): a window of 24 x 120, in columns of 8 pixels and rows, that moves over a strip of 48 columns. Each picture is put together in
// memory from the strip, the hero, his opponent and, at sea, what is in front of them; then it goes to the screen in one piece.
//
// The fencers come from LZW archives with 7 poses: 0 stands, walks, is hit, falls and cheers, 1 to 3 are the attacks, 4 to 6 the defences. Each pose has an entry for the body and one
// for the weapon of each family. The 6 pictures of pose 0 stay in the cells of the sprite buffers during the whole duel; of the others only the pose of the current move is in memory.
// The hero's archive is his own (IAP1 to 6.LZW) and the opponent's that of the common captain (IAE1.LZW); with option duel_hero_pictures an opponent who is one of the other heroes has his
// own, turned round.
import { g, G } from "../../gen/globals.ts";
import { ID_NONE } from "../../gen/limits.ts";
import { gfx_put_planar_far } from "../../kl/gfx/planar.ts";
import { gfx_vbuf_fill, gfx_vbuf_get, gfx_vbuf_put, gfx_vbuf_put_masked, gfx_vbuf_set } from "../../kl/gfx/vbuf.ts";
import { ls11_decode_far, ls11_decode_far_tracked, ls11_read_dict } from "../../kl/ls11/ls11.ts";
import { uint_min } from "../../kl/math.ts";
import { mem_alloc, mem_free, mem_get_seg } from "../../kl/mem/mem.ts";
import { file_close } from "../../kl/fileio/file.ts";
import { assets, type Source } from "../../machine/assets.ts";
import { ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { idiv16, imul16, irem16, s16, shl16, shr16, u16, u32, u8 } from "../../x86/int.ts";
import { file_open_or_exit, sys_close_files_exit } from "../core/files.ts";
import { duel_arms } from "./duel_rules.ts";
import { foe_pictures, type ShownFencer, shown_in_duel } from "./duel_scene.ts";

// ------------------------------------------------------------ the drawing areas
/** The area in which the pictures are put together, in columns and rows. */
const MAIN = { columns: 90, rows: 120, paragraphs: 0x2A3 } as const;
/** What is in it: the strip on which they fight, from column 0 on, a place for one fencer or for both halves of the window, and what is in front of them at sea on the left and on the right. */
const STRIP_COLUMNS = 48, ALONE = 48, LEFT_FRONT = 73, RIGHT_FRONT = 81;
/** The window that the player sees, and half of it: while both come, each has his own. */
export const WINDOW = 24, HALF = 12, ROWS = 120;
const FRONT_COLUMNS = 9;

/** One of the three sprite buffers: 8 cells of 9 columns. */
const SPRITES = { columns: 72, rows: 88, paragraphs: 0x18C } as const;
const CELLS = 8, CELL_COLUMNS = 9;
const TRANSPARENT = 8;

/** Bytes of a picture outside of the drawing areas: 4 for 8 pixels. */
const bytes = (columns: number, rows: number): u16 => u16(columns * rows * 4);

interface DrawingArea {
    readonly columns: u16;
    readonly rows: u16;
    /** Of each of its four planes. */
    readonly paragraphs: u16;
}
function select(block: s16, { columns, rows, paragraphs }: DrawingArea): void {
    const plane0 = mem_get_seg(block), plane1 = u16(plane0 + paragraphs), plane2 = u16(plane1 + paragraphs);
    gfx_vbuf_set(plane0, plane1, plane2, u16(plane2 + paragraphs), columns, rows);
}

/** From now on the gfx_vbuf functions work in the area where pictures are put together. @addr 0FC4:1304 */
export function duel_select_main_canvas(): void {
    select(g.duel_main_buf, MAIN);
}
/** The same for the cells 0 to 7: the hero. @addr 0FC4:1333 */
export function duel_select_sprite_canvas0(): void {
    select(g.duel_sprite_bufs(0), SPRITES);
}
/** The same for the cells 8 to 15: both. @addr 0FC4:1362 */
export function duel_select_sprite_canvas1(): void {
    select(g.duel_sprite_bufs(1), SPRITES);
}
/** The same for the cells 16 to 23: the opponent. @addr 0FC4:1391 */
export function duel_select_sprite_canvas2(): void {
    select(g.duel_sprite_bufs(2), SPRITES);
}
/** One of these three: 0, 1, and 2 for every other number. @addr 0FC4:13C0 */
export function duel_sprite_buffer(which: s16): void {
    const choose = which === 0 ? duel_select_sprite_canvas0 : which === 1 ? duel_select_sprite_canvas1 : duel_select_sprite_canvas2;
    choose();
}

const MAIN_PARAGRAPHS = 4 * MAIN.paragraphs, SPRITE_PARAGRAPHS = 4 * SPRITES.paragraphs, WINDOW_STACK_PARAGRAPHS = 0xE40;

/** mem_alloc, but without memory the program ends. */
function take(paragraphs: u16): s16 {
    const block = mem_alloc(paragraphs, 0);
    return block === -1 ? sys_close_files_exit() : block;
}

/** Gives the memory of the window stack to the drawing areas, so no window can be opened during a duel. @addr 0FC4:13E5 */
export function duel_alloc_buffers(): void {
    mem_free(g.window_stack);
    g.duel_main_buf = take(MAIN_PARAGRAPHS);
    for (let i: u16 = 0; i < 3; i++) {
        g.set_duel_sprite_bufs(i, take(SPRITE_PARAGRAPHS));
    }
}

/** @addr 0FC4:144D */
export function duel_free_buffers(): void {
    mem_free(g.duel_main_buf);
    for (let i: u16 = 0; i < 3; i++) {
        mem_free(g.duel_sprite_bufs(i));
    }
    g.window_stack = take(WINDOW_STACK_PARAGRAPHS);
    g.window_stack_top = 0;
}

// ------------------------------------------------------------ where they fight
const AT_SEA = 0, IN_PORT = 1, LEFT_PICTURE = 2, RIGHT_PICTURE = 3; // entries of DATA1.LZW
const STRIP_BYTES = bytes(STRIP_COLUMNS, ROWS), FRONT_BYTES = bytes(FRONT_COLUMNS, ROWS);
const LEFT_AT = STRIP_BYTES, RIGHT_AT = u16(LEFT_AT + FRONT_BYTES); // where they are unpacked behind g.map_tiles
const LAST_COLUMN = 4 * (FRONT_COLUMNS - 1);

export const is_at_sea = (): boolean => g.cur_port === ID_NONE;

/** Unpacks the strip and what is in front of it, and puts them into the area. The tiles of the town or of the sea are gone then. */
export function load_place_of_duel(): void {
    const seg = u16(g.map_tiles >>> 16);
    const fd = file_open_or_exit(G.str_data1_lzw);
    withBuffer(0x100, (dict) => {
        ls11_read_dict(fd, dict);
        ls11_decode_far(fd, seg, 0, STRIP_BYTES, is_at_sea() ? AT_SEA : IN_PORT, dict);
        ls11_decode_far(fd, seg, LEFT_AT, FRONT_BYTES, LEFT_PICTURE, dict);
        ls11_decode_far(fd, seg, RIGHT_AT, FRONT_BYTES, RIGHT_PICTURE, dict);
    });
    file_close(fd);

    duel_select_main_canvas();
    gfx_vbuf_fill(0, 0, MAIN.columns, MAIN.rows, TRANSPARENT);
    for (let i = 0; i < 3; i++) {
        duel_sprite_buffer(i);
        gfx_vbuf_fill(0, 0, SPRITES.columns, SPRITES.rows, TRANSPARENT);
    }
    duel_select_main_canvas();
    gfx_vbuf_put(0, 0, STRIP_COLUMNS, ROWS, 0, 0, seg);
    // The last column of the left picture lies before its others
    gfx_vbuf_put_masked(LEFT_FRONT - 1, 0, 1, ROWS, u16(LEFT_AT + LAST_COLUMN), seg, FRONT_COLUMNS);
    gfx_vbuf_put_masked(LEFT_FRONT, 0, FRONT_COLUMNS - 1, ROWS, LEFT_AT, seg, FRONT_COLUMNS);
    gfx_vbuf_put_masked(RIGHT_FRONT, 0, FRONT_COLUMNS - 1, ROWS, RIGHT_AT, seg, FRONT_COLUMNS);
    gfx_vbuf_put_masked(RIGHT_FRONT + FRONT_COLUMNS - 1, 0, 1, ROWS, u16(RIGHT_AT + LAST_COLUMN), seg, FRONT_COLUMNS);
    sources.place = [assets.find(seg, 0), assets.find(seg, LEFT_AT), assets.find(seg, RIGHT_AT)];
}

// ------------------------------------------------------------ the fencers
/** The hero or his opponent, as the functions below number them. */
export const Fencer = { hero: 0, foe: 1 } as const;
type FencerId = typeof Fencer[keyof typeof Fencer];
/** Where the pictures of their poses are unpacked behind g.map_tiles: body and weapon. */
const BODY = [0, 0x4780] as const, WEAPON = [0x2C90, 0x70B0] as const;
const ENTRIES_PER_POSE = 5; // the body, and a weapon of each family
/** Frames 0 to 5 are pictures of pose 0, from the cells; from 6 on those of the current move. */
const FIRST_OF_MOVE = 6;
const STANDING = 6; // pictures of pose 0

/**
 * The weapon of an opponent with a hero's pictures, which are bigger: after the biggest body of the heroes' archives (11,408 bytes). Their biggest weapon (6,896 bytes) ends at 0x8F00, inside
 * the 0x9000 bytes of g.map_tiles.
 */
const WEAPON_OF_HERO_FOE = 0x7410;

/** Where the weapon of the current pose of a fencer is unpacked. */
const weapon_at = (fencer: FencerId): u16 => (fencer === Fencer.foe && foe_pictures.of_hero ? WEAPON_OF_HERO_FOE : WEAPON[fencer]);

/** Unpacks the pictures of a pose, 0 to 6, with the weapon that this fencer has in his hands. Option duel_hero_pictures: a hero as the opponent is turned round. @addr 0FC4:19C9 */
export function duel_load_anim(fencer: s16, pose: s16): void {
    const seg = u16(g.map_tiles >>> 16);
    const body = s16(imul16(ENTRIES_PER_POSE, pose));
    const { hero, foe } = duel_arms();
    if (fencer === Fencer.hero) {
        ls11_decode_far_tracked(g.duel_anim_file, seg, BODY[Fencer.hero], 0, u16(body), G.duel_anim_dict);
        ls11_decode_far_tracked(g.duel_anim_file, seg, WEAPON[Fencer.hero], 0, u16(body + hero.family + 1), G.duel_anim_dict);
    } else {
        const weapon = weapon_at(Fencer.foe);
        const body_size = ls11_decode_far_tracked(g.duel_anim_file2, seg, BODY[Fencer.foe], 0, u16(body), G.duel_anim_dict2);
        const weapon_size = ls11_decode_far_tracked(g.duel_anim_file2, seg, weapon, 0, u16(body + foe.family + 1), G.duel_anim_dict2);
        if (foe_pictures.of_hero) {
            turn_round(BODY[Fencer.foe], body_size);
            turn_round(weapon, weapon_size);
        }
    }
}

/** The bits of a byte in the opposite order: its 8 pixels from right to left. */
function mirrored_byte(byte: u8): u8 {
    let mirrored: u8 = 0;
    for (let bit = 0; bit < 8; bit++) {
        mirrored = u8(shl16(mirrored, 1) | (shr16(byte, bit) & 1));
    }
    return mirrored;
}

/**
 * Turns the pictures of an entry that was unpacked behind g.map_tiles to face the other way: each row from right to left, and their places in the window of 24 columns mirrored, so that
 * a hero who stands on the right and looks left stands on the left and looks right. `size`: of the entry.
 */
function turn_round(entry: u16, size: u16): void {
    const seg = u16(g.map_tiles >>> 16);
    const count = s16(shr16(read_frame(frame_at(entry, 0)).pixels, 3)); // the pictures begin after the descriptions of all
    for (let n: s16 = 0; n < count; n++) {
        const frame = frame_at(entry, n);
        const { x, w, h, pixels } = read_frame(frame);
        ram.wr8(seg, u16(frame), u8(WINDOW - x - w));
        for (let row: u16 = 0; row < h; row++) {
            const start = u16(entry + pixels + bytes(w, row));
            // 4 bytes for 8 pixels: the columns swap their places, and each byte is mirrored
            for (let left: s16 = 0, right = s16(w - 1); left <= right; left++, right--) {
                for (let plane: u16 = 0; plane < 4; plane++) {
                    const [at_left, at_right] = [u16(start + shl16(left, 2) + plane), u16(start + shl16(right, 2) + plane)];
                    const [on_left, on_right] = [ram.rd8(seg, at_left), ram.rd8(seg, at_right)];
                    ram.wr8(seg, at_left, mirrored_byte(on_right));
                    ram.wr8(seg, at_right, mirrored_byte(on_left));
                }
            }
        }
    }
    assets.markModified(seg, entry, size);
}

/** One of the pictures in an entry that was unpacked behind g.map_tiles: its place in the window, its size in columns and rows, and where its pixels are in the entry. */
interface Frame {
    readonly x: u8;
    readonly y: u8;
    readonly w: u8;
    readonly h: u8;
    readonly pixels: u16;
}

/** `frame`: far pointer to a duel_frame_t. */
function read_frame(frame: u32): Frame {
    const [seg, off] = [u16(frame >>> 16), u16(frame)];
    const [x, y, w, h] = [ram.rd8(seg, off), ram.rd8(seg, off + 1), ram.rd8(seg, off + 2), ram.rd8(seg, off + 3)];
    return { x, y, w, h, pixels: u16(ram.rd8(seg, off + 6) << 8 | ram.rd8(seg, off + 7)) }; // it's a number of 32 bits, but the upper half doesn't matter
}

/** Far pointer to picture n of the entry that begins at `entry` behind g.map_tiles. */
const frame_at = (entry: u16, n: s16): u32 => u32((g.map_tiles & 0xFFFF0000) | u16(entry + imul16(8, n)));

/**
 * Draws a picture of pose 0 into one of the 24 cells, where it stays during the whole duel, and writes down its place and size in g.duel_cells. `entry`: where the archive entry begins,
 * `frame`: far pointer to the picture's duel_frame_t in it.
 * @addr 0FC4:1737
 */
export function duel_draw_frame_cell(cell: s16, entry: u16, frame: u32): void {
    const { pixels, ...place } = read_frame(frame);
    Object.assign(g.duel_cells(u16(cell)), place);
    duel_sprite_buffer(idiv16(cell, CELLS));
    const seg = u16(g.map_tiles >>> 16), at = u16(entry + pixels);
    gfx_vbuf_put_masked(u16(irem16(cell, CELLS) * CELL_COLUMNS), 0, place.w, place.h, at, seg, place.w);
    sources.cells[cell] = assets.find(seg, at);
}

/** The cells: for each picture that of the body and then that of the weapon, first all of the hero. */
const cell_of = (fencer: FencerId, frame: number): s16 => s16(2 * (frame + (fencer === Fencer.hero ? 0 : STANDING)));

/** Draws all pictures of pose 0, which has just been unpacked, into the cells. @addr 0FC4:1805 */
export function duel_load_walk_frames(): void {
    for (const fencer of [Fencer.hero, Fencer.foe]) {
        for (let n = 0; n < STANDING; n++) {
            duel_draw_frame_cell(cell_of(fencer, n), BODY[fencer], frame_at(BODY[fencer], n));
            duel_draw_frame_cell(s16(cell_of(fencer, n) + 1), weapon_at(fencer), frame_at(weapon_at(fencer), n));
        }
    }
}

/** Draws a picture of the current move into the place for one fencer, dx columns and dy rows further. See duel_draw_frame_cell for `entry` and `frame`. @addr 0FC4:1887 */
export function duel_draw_layer(entry: u16, dx: s16, dy: s16, frame: u32): void {
    const { x, y, w, h, pixels } = read_frame(frame);
    duel_select_main_canvas();
    gfx_vbuf_put_masked(u16(ALONE + x + dx), u16(y + dy), w, h, u16(entry + pixels), u16(g.map_tiles >>> 16), w);
}

/** Draws one fencer alone, with a picture of his current move: body and weapon. `frame`: from 6 on. @addr 0FC4:1925 */
export function duel_compose_action(fencer: s16, frame: s16): void {
    duel_select_main_canvas();
    gfx_vbuf_fill(ALONE, 0, WINDOW, ROWS, TRANSPARENT);
    const who = fencer === Fencer.hero ? Fencer.hero : Fencer.foe;
    const [dx, dy] = shift_of(who);
    for (const entry of [BODY[who], weapon_at(who)]) {
        duel_draw_layer(entry, dx, dy, frame_at(entry, s16(frame - FIRST_OF_MOVE)));
    }
}

/** How far a fencer is shifted in the window now, in columns and rows. */
const shift_of = (fencer: FencerId): readonly [s16, s16] => (fencer === Fencer.hero ? [g.duel_hero_dx, g.duel_hero_dy] : [g.duel_foe_dx, g.duel_foe_dy]);

// ------------------------------------------------------------ the window
/** Where the window begins on the strip at position 0, and the last such column at which the right end isn't in it yet. */
const FIRST_COLUMN = 7, LAST_WITHOUT_FRONT = 15;

/** Draws a part of the area, `columns` wide, into the picture of the window from this column on. `pitch`: how wide that picture is. */
function add_part(x: s16, columns: s16, to: s16, pitch: u16 = WINDOW): void {
    duel_select_main_canvas();
    gfx_vbuf_get(u16(x), 0, u16(columns), ROWS, shl16(to, 2), mem_get_seg(g.duel_canvas), pitch);
}

/**
 * Draws what is in front of the fencers: the left end of the strip and its right end, as far as they are in the window when it is at `pos` (as g.duel_window_pos). Only at sea.
 * @addr 0FC4:1A59
 */
export function duel_draw_sea_foreground(pos: s16): void {
    if (!is_at_sea()) {
        return;
    }
    const first = s16(pos + FIRST_COLUMN); // the column of the strip where the window begins
    if (first < FRONT_COLUMNS) {
        const seen = s16(FRONT_COLUMNS - first);
        add_part(LEFT_FRONT - 1, 1, s16(seen - 1));
        if (seen > 1) {
            add_part(s16(LEFT_FRONT + first), s16(seen - 1), 0);
        }
    }
    if (first > LAST_WITHOUT_FRONT) {
        const seen = s16(first - LAST_WITHOUT_FRONT);
        const some = s16(uint_min(u16(seen), FRONT_COLUMNS - 1));
        add_part(RIGHT_FRONT, some, s16(WINDOW - seen));
        if (seen > some) {
            add_part(RIGHT_FRONT + FRONT_COLUMNS - 1, s16(seen - some), s16(WINDOW - seen + some));
        }
    }
}

/** Draws the body and the weapon in the cells `cell` and the next one into the picture of the window, dx columns and dy rows further. @addr 0FC4:1B71 */
export function duel_blit_sprites(cell: s16, dx: s16, dy: s16): void {
    for (const at of [cell, s16(cell + 1)]) {
        const { x, y, w, h } = g.duel_cells(u16(at));
        duel_sprite_buffer(idiv16(at, CELLS));
        gfx_vbuf_get(u16(irem16(at, CELLS) * CELL_COLUMNS), 0, u16(w), u16(h), shl16(imul16(s16(y + dy), WINDOW) + x + dx, 2), mem_get_seg(g.duel_canvas), WINDOW);
    }
}

const SCREEN_X = 23, SCREEN_Y = 176; // where position 0 of the window is, in columns and rows

/** Draws a fencer into the picture of the window. */
function add_fencer(fencer: FencerId, frame: s16): void {
    if (frame < FIRST_OF_MOVE) {
        duel_blit_sprites(cell_of(fencer, frame), ...shift_of(fencer));
    } else {
        duel_compose_action(fencer, frame);
        add_part(ALONE, WINDOW, 0);
    }
}

/**
 * Draws the window with both, at g.duel_window_pos. The frames: 0 and 1 stand or walk, 2 is hit, 3 is down, 4 and 5 cheers; 6, 7 and 8 are the pictures of the current move.
 * @addr 0FC4:1C5A
 */
export function duel_draw_frame(hero_frame: s16, foe_frame: s16): void {
    const pos = g.duel_window_pos;
    add_part(s16(pos + FIRST_COLUMN), WINDOW, 0);
    add_fencer(Fencer.hero, hero_frame);
    add_fencer(Fencer.foe, foe_frame);
    duel_draw_sea_foreground(pos);
    const seg = mem_get_seg(g.duel_canvas);
    assets.loaded(seg, 0, bytes(WINDOW, ROWS), { kind: "composed", layers: layers(hero_frame, foe_frame) });
    gfx_put_planar_far(u16(pos + SCREEN_X), SCREEN_Y, WINDOW, ROWS, 0, 0, seg);
    shown_in_duel.fencers(fencer_at(pos, Fencer.hero, hero_frame), fencer_at(pos, Fencer.foe, foe_frame));
}

/**
 * The same while they come: the right half of the window at hero_pos with the hero, and the left half at foe_pos with his opponent. At sea, what is in front of them is drawn for a whole window at each
 * of the two places.
 * @addr 0FC4:1D5B
 */
export function duel_draw_frame_apart(hero_frame: s16, foe_frame: s16, hero_pos: s16, foe_pos: s16): void {
    add_part(s16(hero_pos + FIRST_COLUMN + HALF), HALF, HALF);
    add_part(s16(foe_pos + FIRST_COLUMN), HALF, 0);
    duel_blit_sprites(cell_of(Fencer.hero, hero_frame), ...shift_of(Fencer.hero));
    duel_blit_sprites(cell_of(Fencer.foe, foe_frame), ...shift_of(Fencer.foe));
    duel_draw_sea_foreground(hero_pos);
    duel_draw_sea_foreground(foe_pos);

    // Cuts the picture into its halves
    duel_select_main_canvas();
    gfx_vbuf_put(ALONE, 0, WINDOW, ROWS, 0, 0, mem_get_seg(g.duel_canvas));
    add_part(ALONE + HALF, HALF, HALF * ROWS, HALF);
    add_part(ALONE, HALF, 0, HALF);
    const seg = mem_get_seg(g.duel_canvas);
    assets.loaded(seg, 0, bytes(WINDOW, ROWS), { kind: "composed", layers: layers(hero_frame, foe_frame) });
    gfx_put_planar_far(u16(hero_pos + SCREEN_X + HALF), SCREEN_Y, HALF, ROWS, 0, bytes(HALF, ROWS), seg);
    gfx_put_planar_far(u16(foe_pos + SCREEN_X), SCREEN_Y, HALF, ROWS, 0, 0, seg);
    shown_in_duel.fencers(fencer_at(hero_pos, Fencer.hero, hero_frame), fencer_at(foe_pos, Fencer.foe, foe_frame));
}

// ------------------------------------------------------------ for those who draw it in another way
/** Where the pictures in the drawing areas come from. @unsaved no snapshot is taken during a duel, and each one loads them again */
const sources: { place: readonly (Source | undefined)[]; cells: (Source | undefined)[] } = { place: [], cells: [] };

/** What the picture of the window was made of, the lowest first. */
function layers(hero_frame: s16, foe_frame: s16): readonly (Source | undefined)[] {
    const seg = u16(g.map_tiles >>> 16);
    const of_fencer = (fencer: FencerId, frame: s16): (Source | undefined)[] => {
        const cell = cell_of(fencer, frame);
        return frame < FIRST_OF_MOVE
            ? [sources.cells[cell], sources.cells[cell + 1]]
            : [BODY[fencer], weapon_at(fencer)].map((entry) => assets.find(seg, u16(entry + read_frame(frame_at(entry, s16(frame - FIRST_OF_MOVE))).pixels)));
    };
    const [strip, ...front] = sources.place;
    return [strip, ...of_fencer(Fencer.hero, hero_frame), ...of_fencer(Fencer.foe, foe_frame), ...(is_at_sea() ? front : [])];
}

/** A fencer as he is drawn now. */
const fencer_at = (pos: s16, fencer: FencerId, frame: s16): ShownFencer => {
    const [dx, dy] = shift_of(fencer);
    return { column: s16(pos + FIRST_COLUMN + dx), row: dy, frame };
};
