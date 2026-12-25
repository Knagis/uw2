// The kinds of land of the whole world in a few bytes, for land_kinds.ts and for the script that writes them (scripts/gen-land.ts): 2.3 million tiles in some 11 KB. It is an arithmetic code like that of
// LZMA: the better a tile can be guessed from those before it, the less it takes, and most take nearly nothing.
import { u16, u32, u8 } from "../../x86/int.ts";

/** Chances out of 65536; they follow what comes, by a 32nd each time. */
const EVEN: u16 = 0x8000, WHOLE = 0x10000, FOLLOW = 5;
/** Below this the range has too few digits left, and the next byte is needed. */
const SMALLEST: u32 = 0x1000000;

/** For each question of `fill_tiles` in each situation the chance of a yes. */
export const even_chances = (kinds: number): Uint16Array => new Uint16Array((kinds + 1) * kinds ** 4).fill(EVEN);
export const chance_after = (chance: u16, is_yes: boolean): u16 => (is_yes ? u16(chance + ((WHOLE - chance) >> FOLLOW)) : u16(chance - (chance >> FOLLOW)));

/** The part of the range that stands for a yes. */
export const part_for_yes = (range: u32, chance: u16): u32 => u32((range >>> 16) * chance);
export const is_too_small = (range: u32): boolean => range < SMALLEST;

/**
 * Fills a map with kinds of land, row by row, by asking about each tile: is it of this kind? First comes the kind that the tile on the left or the one above has. `context`: which question it is, and what the
 * tiles around are; it is the same number wherever the answer is as likely.
 */
export function fill_tiles(tiles: Uint8Array, width: number, kinds: number, is_it: (context: number, kind: u8, at: number) => boolean): void {
    const situations = kinds ** 4;
    for (let at = 0; at < tiles.length; at++) {
        const left = at === 0 ? 0 : tiles[at - 1]!, above = at < width ? 0 : tiles[at - width]!, corner = at <= width ? 0 : tiles[at - width - 1]!, next = at < width ? 0 : tiles[at - width + 1]!;
        const around = left + kinds * (above + kinds * (corner + kinds * next)), likely = corner === left ? above : left;
        let kind = likely;
        if (!is_it(around, u8(likely), at)) {
            for (kind = 0; kind < kinds - 1 && (kind === likely || !is_it(around + (kind + 1) * situations, u8(kind), at)); kind++) {
                // the next one
            }
        }
        tiles[at] = kind;
    }
}

/** Reads the answers. */
export function read_tiles(bytes: readonly u8[], width: number, height: number, kinds: number): Uint8Array {
    const chances = even_chances(kinds), tiles = new Uint8Array(width * height);
    let range = u32(-1), code = u32(0), next = 0;
    const read = (): void => {
        code = u32((code << 8) | (bytes[next++] ?? 0));
    };
    for (let i = 0; i < 4; i++) {
        read();
    }
    fill_tiles(tiles, width, kinds, (context) => {
        const chance = u16(chances[context]!), part = part_for_yes(range, chance), is_yes = code < part;
        if (is_yes) {
            range = part;
        } else {
            range = u32(range - part);
            code = u32(code - part);
        }
        while (is_too_small(range)) {
            range = u32(range << 8);
            read();
        }
        chances[context] = chance_after(chance, is_yes);
        return is_yes;
    });
    return tiles;
}
