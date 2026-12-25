// Portraits and pictures of discoveries and items from KAO.LZW (formats.md, "KAO.LZW"). The file is an archive of finished pictures,
// followed by seven sets of face parts. People without a portrait of their own get a face put together from such parts. All
// pictures have 8 colours and are unpacked in g_duel_canvas. Here x counts columns of 8 pixels.
import { g } from "../../gen/globals.ts";
import type { PersonId } from "../../gen/ids.ts";
import { PERSONS } from "../../gen/limits.ts";
import type { Person } from "../../gen/types.ts";
import { file_read, file_read_far, file_seek } from "../../kl/fileio/file.ts";
import { gfx_put_3plane_seg } from "../../kl/gfx/planar.ts";
import { ls11_decode_far_tracked, ls11_read_dict_at } from "../../kl/ls11/ls11.ts";
import { rand_n } from "../../kl/math.ts";
import { mem_get_seg } from "../../kl/mem/mem.ts";
import { assets } from "../../machine/assets.ts";
import { dos } from "../../machine/dos.ts";
import { gfxContext } from "../../machine/gfx_trace.ts";
import { ds, ram } from "../../machine/mem.ts";
import { withBuffer } from "../../machine/stack.ts";
import { mul16, s32, u16, u32, u8, udiv16, urem16 } from "../../x86/int.ts";

/** Sizes in columns, rows and bytes. */
const PORTRAIT = { w: 8, h: 80, bytes: 0x780 } as const;
const DISCOVERY = { w: 6, h: 48 } as const;
const DISCOVERY_FIRST = 128; // archive entry

const FACE_SETS = 7;
const FACE_SET_SIZE = 0x60C0;
/** Where a face set is in the file. */
export const face_set = (set: u16): u32 => u32(mul16(set, FACE_SET_SIZE) + 0x49F01);

const LARGEST_PART = 0x240; // of those that kao_read_part_or reads

/** A portrait number with one of these bits is a choice of face parts. */
const COMPOSED = 0xC000;

const seek_part = (base: u32, index: u16, size: u16): void => {
    file_seek(g.fh_kao, s32(base + u16(index * size)), 0);
};

/**
 * Adds part number `index` to the face in g_kao_buf: its 1 bits are set. `base` is where the parts of this kind start in the file, `dst`
 * the part's place in the picture.
 * @addr 0000:782B
 */
export function kao_read_part_or(base: u32, index: u16, dst: u16, size: u16): void {
    withBuffer(LARGEST_PART, (part) => {
        seek_part(base, index, size);
        file_read(g.fh_kao, part, size);
        const [seg, off] = [u16(g.kao_buf >>> 16), u16(g.kao_buf + dst)];
        for (let i = 0; i < size; i++) {
            ram.wr8(seg, off + i, ram.rd8(seg, off + i) | ds.rd8(part + i));
        }
        assets.markModified(seg, off, size);
    });
}

/** Like kao_read_part_or, but the part replaces what is there. @addr 0000:789A */
export function kao_read_part(base: u32, index: u16, dst: u16, size: u16): void {
    seek_part(base, index, size);
    file_read_far(g.fh_kao, u16(g.kao_buf >>> 16), dst, size);
}

/**
 * Puts a face together and draws it. `base`: where the face set starts in the file. `parts` chooses: bits 0-2 hair, 3-5 chin and
 * clothes, 6-7 nose, 8-10 eyes, 11-13 mouth.
 * @addr 0000:78D6
 */
export function kao_build_portrait(base: u32, x_col: u16, parts: u16, y: u16): void {
    const seg = mem_get_seg(g.duel_canvas);
    g.kao_buf = u32(seg << 16);
    const [hair, chin, nose] = [u16(parts & 7), u16((parts >> 3) & 7), u16((parts >> 6) & 3)];
    const [eyes, mouth] = [u16((parts >> 8) & 7), u16((parts >> 11) & 7)];
    // where parts of this kind start, which one, where it goes in the picture (24 bytes per row), its size
    kao_read_part(base, hair, 0, 0x318);
    kao_read_part(u32(base + 0x18C0), chin, 0x318, 0x468);
    kao_read_part_or(u32(base + 0x3C00), eyes, 0x1F8, 0x1B0);
    kao_read_part_or(u32(base + 0x4980), nose, 0x2B8, LARGEST_PART);
    kao_read_part_or(u32(base + 0x5280), mouth, 0x438, 0x1C8);
    const set = udiv16(base - face_set(0), FACE_SET_SIZE);
    assets.loaded(seg, 0, PORTRAIT.bytes, { kind: "face", file: dos.nameOf(g.fh_kao), set, hair, chin, eyes, nose, mouth });
    gfx_put_3plane_seg(x_col, y, PORTRAIT.w, PORTRAIT.h, seg, 0);
}

/** Tells the trace whose face is being drawn, if it's someone in the table of persons. */
function show_person(p: Person, draw: () => void): void {
    const at = u16(p.p - PERSONS.base);
    const person: PersonId | undefined = at < PERSONS.count * PERSONS.size && urem16(at, PERSONS.size) === 0 ? u8(udiv16(at, PERSONS.size)) : undefined;
    gfxContext.during({ person }, draw);
}

/** The face of someone without a portrait of their own. It's always the same; the face set is that of the nation. @addr 0000:79B6 */
export function kao_draw_random_by_person(x_col: u16, y: u16, p: Person): void {
    show_person(p, () => kao_build_portrait(face_set(p.nation_flags & 15), x_col, p.portrait, y));
}

/** A face from a random set; see kao_build_portrait for `parts`. @addr 0000:79DA */
export function kao_draw_random(x_col: u16, y: u16, parts: u16): void {
    kao_build_portrait(face_set(rand_n(FACE_SETS)), x_col, parts, y);
}

/** Unpacks and draws an entry of the archive. `limit`: the most bytes, 0 = all. */
function draw_entry(x_col: u16, y: u16, entry: u16, limit: u16, { w, h }: { w: u16; h: u16 }): void {
    const seg = mem_get_seg(g.duel_canvas);
    withBuffer(0x100, (dict) => {
        ls11_read_dict_at(g.fh_kao, dict);
        ls11_decode_far_tracked(g.fh_kao, seg, 0, limit, entry, dict);
    });
    gfx_put_3plane_seg(x_col, y, w, h, seg, 0);
}

/** A portrait by its number, 0..127. @addr 0000:79FE */
export function kao_draw_named(x_col: u16, y: u16, face: u16): void {
    draw_entry(x_col, y, face, PORTRAIT.bytes, PORTRAIT);
}

/** Anyone's portrait. @addr 0000:7A5A */
export function gfx_draw_sailor_portrait(x_col: u16, y: u16, p: Person): void {
    if (p.portrait & COMPOSED) {
        kao_draw_random_by_person(x_col, y, p);
    } else {
        show_person(p, () => kao_draw_named(x_col, y, p.portrait));
    }
}

/** The picture of a discovery (its picture number) or of an item (99 + its picture number), 48 x 48. @addr 0000:7A6D */
export function kao_draw_discovery(x_col: u16, y: u16, id: u16): void {
    draw_entry(x_col, y, u16(id + DISCOVERY_FIRST), 0, DISCOVERY);
}
